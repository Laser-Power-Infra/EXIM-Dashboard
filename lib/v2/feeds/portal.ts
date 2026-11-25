/**
 * Step 8: DGFT and ICEGATE into the modules, per IEC. Daily (POST /api/v2/feeds/portal/run).
 *
 * The v1 fetch (collector on the office PC, DGFT eBRC API, ICEGATE public enquiry, manual upload)
 * keeps what the portals say in fetch_items. This maps those items into the modules:
 *   new key                       -> inserted with source 'portal', record_status 'entered'
 *   existing, not checked         -> the fields that differ are updated
 *   existing, checked             -> each difference goes to the review list (never overwritten)
 * One feed_runs row per portal and company, with counts per dataset. Read-only towards the
 * portals: nothing here calls them, and no password, OTP or session is stored.
 */
import type { PoolClient } from "pg";
import { db } from "@/lib/db";
import { FETCH_DATASETS, type Portal } from "@/lib/fetch/datasets";
import { withUser } from "@/lib/v2/tx";
import { feedUser, finishRun, startRun, toIsoDate, toNumber, toText, upsertFetched, zeroCounts, type Counts, type FieldSpec, type Value } from "./common";

type Data = Record<string, string>;

const digits = (v: string | undefined) => {
  const d = (v ?? "").replace(/\.0+$/, "").replace(/\D/g, "");
  return d.length >= 4 ? d : null;
};
const licence = (v: string | undefined) => {
  const d = (v ?? "").trim();
  return /^\d{8,10}$/.test(d) ? d.padStart(10, "0") : null;
};

function schemeCode(raw: string | undefined): string | null {
  const t = (raw ?? "").toUpperCase();
  if (!t) return null;
  if (/EPCG|CAPITAL GOODS/.test(t)) return "EPCG";
  if (/ADVANCE|\bAA\b/.test(t)) return "AA";
  if (/INVALIDATION/.test(t)) return "INVALIDATION";
  return "OTHER";
}

/** Portal wording -> the M8 status list value; null when it does not map (the status is left alone). */
function statusFor(list: string, raw: string | undefined, d: Data = {}): string | null {
  const t = (raw ?? "").trim().toUpperCase();
  switch (list) {
    case "application":
      if (/APPROV|ISSUED|GRANTED/.test(t)) return "Approved";
      if (/DEFICIEN/.test(t)) return "Deficient";
      if (/REJECT/.test(t)) return "Rejected";
      if (/WITHDRAW/.test(t)) return "Withdrawn";
      if (/SUBMIT|APPLIED|PENDING|PROCESS|UNDER/.test(t)) return "Applied";
      return null;
    case "aa":
      if (/CLOSED|REDEEM|EODC/.test(t)) return "Closed (EODC)";
      if (/SURRENDER/.test(t)) return "Surrendered";
      if (/ACTIVE|ISSUED|VALID/.test(t)) return "Active";
      return null;
    case "epcg":
      if (/CLOSED|REDEEM|EODC/.test(t)) return "Closed (EODC)";
      if (/ACTIVE|ISSUED|VALID/.test(t)) return "Issued";
      return null;
    case "be":
      if (/OUT OF CHARGE|\bOOC\b/.test(t) || toText(d.ooc_date)) return "Out of charge";
      if (/PAID|IDPMS/.test(t)) return "Duty paid";
      if (/ASSESS/.test(t)) return "Assessed";
      return null;
    case "sb":
      if (toText(d.egm_no)) return "EGM filed";
      if (toText(d.leo_date)) return "LEO";
      return null;
  }
  return null;
}

interface Ctx {
  c: PoolClient;
  company: string;
  ports: Set<string>;
}

const port = (ctx: Ctx, raw: string | undefined) => {
  const p = (raw ?? "").trim().toUpperCase().slice(0, 6);
  return ctx.ports.has(p) ? p : null;
};

interface Mapping {
  table: string;
  /** The record's key, or null to skip the item. */
  match: (d: Data, key: string) => Record<string, Value> | null;
  values: (d: Data, ctx: Ctx) => Record<string, Value | undefined>;
  fields: Record<string, FieldSpec>;
  insertOnly?: (d: Data, ctx: Ctx, key: string) => Promise<Record<string, Value>> | Record<string, Value>;
  /** Tables without record_status: protected unless the record came from the portal. */
  noRecordStatus?: boolean;
}

const T: FieldSpec = { type: "text" };
const N: FieldSpec = { type: "number" };
const D: FieldSpec = { type: "date" };

const MAPPINGS: Record<string, Mapping> = {
  "dgft-applications": {
    table: "dgft_applications",
    match: (d, key) => (key ? { arn: key } : null),
    values: (d) => ({
      file_no: toText(d.file_no),
      applied_on: toIsoDate(d.application_date) ?? toIsoDate(d.file_date),
      scheme_code: schemeCode(d.scheme),
      sub_scheme: toText(d.sub_scheme),
      ra_office: toText(d.ra_office),
      status: statusFor("application", d.status),
      licence_no: licence(d.licence_no),
    }),
    fields: { file_no: T, applied_on: D, scheme_code: T, sub_scheme: T, ra_office: T, status: T, licence_no: T },
  },
  "dgft-authorisations": {
    table: "authorisations",
    match: (d, key) => {
      const l = licence(key);
      return l ? { licence_no: l } : null;
    },
    values: (d) => {
      const type = schemeCode(d.scheme) === "EPCG" ? "EPCG" : "AA";
      const status = d.closure_status ?? d["Current Status"];
      return {
        file_no: toText(d.file_no),
        issued_on: toIsoDate(d.issue_date),
        import_valid_until: toIsoDate(d.import_validity),
        eo_due_on: toIsoDate(d.export_validity),
        cif_value: toNumber(d.import_value),
        ...(type === "EPCG" ? { eo_value: toNumber(d.eo_value) } : { fob_value: toNumber(d.eo_value) }),
        status: statusFor(type === "EPCG" ? "epcg" : "aa", status),
      };
    },
    fields: { file_no: T, issued_on: D, import_valid_until: D, eo_due_on: D, cif_value: N, fob_value: N, eo_value: N, status: T },
    insertOnly: (d) => {
      const s = schemeCode(d.scheme);
      return { auth_type: s === "EPCG" ? "EPCG" : s === "AA" ? "AA" : "OTHER" };
    },
  },
  "dgft-ebrc": {
    table: "ebrcs",
    match: (d, key) => (key ? { ebrc_no: key } : null),
    values: (d) => ({
      sb_no: digits(d.sb_no),
      realised_on: toIsoDate(d.realisation_date) ?? toIsoDate(d.brc_date),
      value_fc: toNumber(d.realised_value),
      currency: toText(d.currency)?.toUpperCase() ?? null,
      bank_name: toText(d.bank),
    }),
    fields: { sb_no: T, realised_on: D, value_fc: N, currency: T, bank_name: T },
    noRecordStatus: true,
    insertOnly: async (d, ctx): Promise<Record<string, Value>> => {
      const sb = digits(d.sb_no);
      if (!sb) return {};
      const { rows } = await ctx.c.query<{ id: string }>("SELECT id FROM realisations WHERE company_code = $1 AND sb_no = $2 LIMIT 2", [ctx.company, sb]);
      return rows.length === 1 ? { realisation_id: Number(rows[0].id) } : {};
    },
  },
  "icegate-boe": {
    table: "bills_of_entry",
    match: (d, key) => {
      const be = digits(d.be_no ?? key);
      return be ? { be_no: be } : null;
    },
    values: (d, ctx) => ({
      be_date: toIsoDate(d.be_date),
      port_code: port(ctx, d.port),
      assessable_value: toNumber(d.assessable_value),
      duty: toNumber(d.duty),
      payment_status: toText(d.payment_status),
      queue: toText(d.status),
      status: statusFor("be", d.status, d),
    }),
    fields: { be_date: D, port_code: T, assessable_value: N, duty: N, payment_status: T, queue: T, status: T },
  },
  "icegate-sb": {
    table: "shipping_bills",
    match: (d, key) => {
      const sb = digits(d.sb_no ?? key);
      return sb ? { sb_no: sb } : null;
    },
    values: (d, ctx) => ({
      sb_date: toIsoDate(d.sb_date),
      leo_date: toIsoDate(d.leo_date),
      port_code: port(ctx, d.port),
      egm_no: toText(d.egm_no),
      egm_date: toIsoDate(d.egm_date),
      fob_inr: toNumber(d["FOB (INR)"]),
      query_text: [d.query_raised, d.query_replied].map(toText).filter((q) => q && q !== "0" && !/^N(O)?$/i.test(q)).join(" / ") || null,
      status: statusFor("sb", d.status, d),
    }),
    fields: { sb_date: D, leo_date: D, port_code: T, egm_no: T, egm_date: D, fob_inr: N, query_text: T, status: T },
  },
  "icegate-rodtep": {
    table: "scrips",
    match: (d, key) => (key ? { scrip_no: key } : null),
    values: (d) => ({
      issued_on: toIsoDate(d.issue_date),
      expires_on: toIsoDate(d.expiry_date),
      duty_credit: toNumber(d.amount),
    }),
    fields: { issued_on: D, expires_on: D, duty_credit: N },
    insertOnly: () => ({ benefit: "RODTEP" }),
  },
};

const datasetsOf = (portal: Portal) => FETCH_DATASETS.filter((d) => d.portal === portal).map((d) => d.key);

interface ItemRow {
  key: string;
  data: Data;
}

/** Maps one dataset's items for one company. Each item in its own savepoint: one bad item is counted, not fatal. */
async function mapDataset(ctx: Ctx, portal: Portal, dataset: string, items: ItemRow[]): Promise<{ counts: Counts; firstError: string }> {
  const counts = zeroCounts();
  counts.items = items.length;
  counts.errors = 0;
  const m = MAPPINGS[dataset];
  let firstError = "";
  if (!m) return { counts, firstError };
  for (const it of items) {
    const match = m.match(it.data, it.key);
    if (!match) {
      counts.skipped++;
      continue;
    }
    await ctx.c.query("SAVEPOINT portal_item");
    try {
      const values = m.values(it.data, ctx);
      await upsertFetched(
        ctx.c,
        {
          feed: portal,
          table: m.table,
          company: ctx.company,
          match,
          keyLabel: `${dataset} ${it.key}`,
          values,
          fields: m.fields,
          insertOnly: { source: "portal", source_ref: `fetch:${dataset}:${it.key}`, ...(m.insertOnly ? await m.insertOnly(it.data, ctx, it.key) : {}) },
          canInsert: true,
          isProtected: m.noRecordStatus ? (row) => row.source !== "portal" : undefined,
        },
        counts,
      );
      await ctx.c.query("RELEASE SAVEPOINT portal_item");
    } catch (err) {
      await ctx.c.query("ROLLBACK TO SAVEPOINT portal_item");
      counts.errors++;
      if (!firstError) firstError = `${it.key}: ${err instanceof Error ? err.message : err}`;
    }
  }
  return { counts, firstError };
}

export interface PortalRunResult {
  portal: Portal;
  company: string;
  runId: number;
  ok: boolean;
  error: string | null;
  needsLogin: boolean;
  datasets: Record<string, Counts>;
}

/** Maps every portal and company that has fetched data or a session on record. */
export async function runPortalFeed(only?: { portal?: Portal; company?: string }): Promise<PortalRunResult[]> {
  const pool = await db();
  const ports = new Set((await pool.query<{ code: string }>("SELECT code FROM m_ports")).rows.map((r) => r.code.toUpperCase()));
  const companies = (await pool.query<{ code: string }>("SELECT code FROM companies ORDER BY sort, code")).rows.map((r) => r.code);
  const results: PortalRunResult[] = [];

  for (const portal of ["dgft", "icegate"] as Portal[]) {
    if (only?.portal && only.portal !== portal) continue;
    const sets = datasetsOf(portal);
    for (const company of companies) {
      if (only?.company && only.company !== company) continue;
      const [{ rows: items }, { rows: sess }, { rows: failed }] = await Promise.all([
        pool.query<{ dataset: string; key: string; data: Data }>(
          "SELECT dataset, key, data FROM fetch_items WHERE company_code = $1 AND dataset = ANY($2) ORDER BY dataset, key",
          [company, sets],
        ),
        pool.query<{ state: string; note: string }>("SELECT state, note FROM fetch_sessions WHERE portal = $1 AND company_code = $2", [portal, company]),
        // The latest fetch of each dataset, when it failed within the last 26 hours.
        pool.query<{ dataset: string; error: string | null }>(
          `SELECT dataset, error FROM (
             SELECT DISTINCT ON (dataset) dataset, error, ok FROM fetch_runs
              WHERE company_code = $1 AND portal = $2 AND finished_at > now() - interval '26 hours'
              ORDER BY dataset, finished_at DESC, id DESC) l
            WHERE NOT ok`,
          [company, portal],
        ),
      ]);
      const needsLogin = sess[0]?.state === "login-needed";
      if (items.length === 0 && sess.length === 0) continue;

      const runId = await startRun(portal, company);
      const datasets: Record<string, Counts> = {};
      const errors: string[] = [];
      try {
        await withUser(feedUser(portal), async (c) => {
          const ctx: Ctx = { c, company, ports };
          for (const ds of sets) {
            const r = await mapDataset(ctx, portal, ds, items.filter((i) => i.dataset === ds));
            datasets[ds] = r.counts;
            if (r.counts.errors) errors.push(`${ds}: ${r.counts.errors} item(s) could not be saved (first: ${r.firstError})`);
          }
        });
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
      }
      if (needsLogin) errors.push(`login needed${sess[0]?.note ? ` (${sess[0].note})` : ""}`);
      for (const f of failed) errors.push(`last ${f.dataset} fetch failed: ${f.error ?? "no error text"}`);
      const ok = errors.length === 0;
      await finishRun(runId, ok, { datasets, needsLogin }, ok ? null : errors.join(" | "));
      results.push({ portal, company, runId, ok, error: ok ? null : errors.join(" | "), needsLogin, datasets });
    }
  }
  return results;
}
