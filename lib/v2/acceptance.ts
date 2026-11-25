/**
 * Step 9: the 11 go-live checks of Section 8, computed live from the database.
 * Used by /acceptance, GET /api/v2/acceptance and tools/compare-sheet-app.mjs.
 * Nothing here writes, except picking and ticking the checker's random samples (check 6).
 */
import { createSession } from "@/lib/auth";
import { db } from "@/lib/db";
import { loadTab, type SheetRecord } from "@/lib/records";
import { TABS } from "@/lib/tabs";
import { parseNumber } from "@/lib/values";
import { CHECKLIST } from "@/lib/v2/migrate/checklist";
import { MODULES, recordLabel } from "@/lib/v2/modules/defs";
import { can } from "@/lib/v2/roles";
import { financialYear, toIsoDate } from "@/lib/v2/feeds/common";

export interface CheckResult {
  no: number;
  title: string;
  /** true pass, false fail; null when it can only be confirmed by a person. */
  pass: boolean | null;
  summary: string;
  rows?: Record<string, unknown>[];
  manual?: string;
}

export interface LicenceTotal {
  licence: string;
  exportFobSheet: number;
  exportFobApp: number;
  importCifSheet: number;
  importCifApp: number;
  invQtySheet: number;
  invQtyApp: number;
  ok: boolean;
}

export interface YearTotal {
  year: string;
  metric: string;
  sheet: number;
  app: number;
  ok: boolean;
}

export const EXPECTED_ADVANCE_LICENCES = 44; // Power BI EXIM count (Section 8)
const MASTER_PORTAL = "http://192.168.1.190:7777/api/services";

const num = (v: string) => parseNumber(v) ?? 0;
const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;
const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;

// ---------- 1 + 2: tabs configured, row counts --------------------------------------------------------

async function tabChecks(): Promise<[CheckResult, CheckResult]> {
  const pool = await db();
  const [{ rows: mig }, { rows: sheet }, { rows: exc }] = await Promise.all([
    pool.query<{ tab_key: string; configured: boolean; source_rows: number | null; loaded_rows: number | null; exception_rows: number | null; last_run_id: string | null }>(
      "SELECT tab_key, configured, source_rows, loaded_rows, exception_rows, last_run_id FROM migration_tabs",
    ),
    pool.query<{ tab_key: string; row_count: number }>("SELECT tab_key, row_count FROM exim_tabs"),
    pool.query<{ tab_key: string; run_id: string; n: string }>("SELECT tab_key, run_id, count(*) AS n FROM migration_exceptions GROUP BY 1, 2"),
  ]);
  const rows1: Record<string, unknown>[] = [];
  const rows2: Record<string, unknown>[] = [];
  for (const t of CHECKLIST) {
    const m = mig.find((x) => x.tab_key === t.tabKey);
    const sheetRows = sheet.find((x) => x.tab_key === t.tabKey)?.row_count ?? null;
    const exceptions = m?.last_run_id ? Number(exc.find((x) => x.tab_key === t.tabKey && x.run_id === m.last_run_id)?.n ?? 0) : (m?.exception_rows ?? 0);
    const loaded = m?.loaded_rows ?? null;
    rows1.push({ no: t.no, tab: t.title, goesTo: t.goesTo, configured: !!m?.configured, sourceRows: m?.source_rows ?? null, loaded, exceptions });
    const ok = sheetRows !== null && loaded !== null && sheetRows === loaded + exceptions;
    rows2.push({ no: t.no, tab: t.title, sheetRows, appRecords: loaded, exceptions, difference: sheetRows === null || loaded === null ? null : sheetRows - loaded - exceptions, ok });
  }
  const configured = rows1.filter((r) => r.configured).length;
  const matching = rows2.filter((r) => r.ok).length;
  return [
    {
      no: 1,
      title: `All ${TABS.length} tabs ticked "Configured", with row counts`,
      pass: configured === CHECKLIST.length,
      summary: `${configured} of ${CHECKLIST.length} tabs configured.`,
      rows: rows1,
    },
    {
      no: 2,
      title: "Row counts per tab: sheet rows = app records + exceptions",
      pass: matching === CHECKLIST.length,
      summary: `${matching} of ${CHECKLIST.length} tabs match (sheet rows from the last sheet sync; app records and exceptions from the last migration run).`,
      rows: rows2,
    },
  ];
}

// ---------- 3: totals per licence --------------------------------------------------------------------

export async function licenceTotals(): Promise<LicenceTotal[]> {
  const pool = await db();
  const [exp, imp, inv] = await Promise.all([loadTab("export-details"), loadTab("import-details"), loadTab("inv-letter")]);
  const t = new Map<string, LicenceTotal>();
  const get = (l: string) => {
    let x = t.get(l);
    if (!x) t.set(l, (x = { licence: l, exportFobSheet: 0, exportFobApp: 0, importCifSheet: 0, importCifApp: 0, invQtySheet: 0, invQtyApp: 0, ok: true }));
    return x;
  };
  const sum = (recs: SheetRecord[], col: string, field: "exportFobSheet" | "importCifSheet" | "invQtySheet") => {
    for (const r of recs) if (r.licenceNo && /^\d{10}$/.test(r.licenceNo)) get(r.licenceNo)[field] += num(r.get(col));
  };
  sum(exp.records, "FOB INR", "exportFobSheet");
  sum(imp.records, "VALUE CIF INR", "importCifSheet");
  sum(inv.records, "QTY", "invQtySheet");
  const app = await pool.query<{ licence: string; fob: string | null; cif: string | null; qty: string | null }>(
    `WITH e AS (SELECT a.licence_no, sum(l.fob_inr) AS v FROM auth_export_lines l JOIN authorisations a ON a.id = l.authorisation_id GROUP BY 1),
          i AS (SELECT a.licence_no, sum(l.cif_value) AS v FROM auth_import_lines l JOIN authorisations a ON a.id = l.authorisation_id GROUP BY 1),
          q AS (SELECT t.licence_no, sum(coalesce(l.qty_doc, l.qty)) AS v FROM invalidation_lines l JOIN invalidation_letters t ON t.id = l.letter_id WHERE t.licence_no IS NOT NULL GROUP BY 1)
     SELECT k.licence_no AS licence, e.v AS fob, i.v AS cif, q.v AS qty
       FROM (SELECT licence_no FROM e UNION SELECT licence_no FROM i UNION SELECT licence_no FROM q) k
       LEFT JOIN e ON e.licence_no = k.licence_no LEFT JOIN i ON i.licence_no = k.licence_no LEFT JOIN q ON q.licence_no = k.licence_no`,
  );
  for (const r of app.rows) {
    const x = get(r.licence);
    x.exportFobApp = Number(r.fob ?? 0);
    x.importCifApp = Number(r.cif ?? 0);
    x.invQtyApp = Number(r.qty ?? 0);
  }
  return [...t.values()]
    .map((x) => {
      const out = {
        ...x,
        exportFobSheet: round(x.exportFobSheet),
        exportFobApp: round(x.exportFobApp),
        importCifSheet: round(x.importCifSheet),
        importCifApp: round(x.importCifApp),
        invQtySheet: round(x.invQtySheet, 3),
        invQtyApp: round(x.invQtyApp, 3),
      };
      out.ok = near(out.exportFobSheet, out.exportFobApp, 1) && near(out.importCifSheet, out.importCifApp, 1) && near(out.invQtySheet, out.invQtyApp, 0.001);
      return out;
    })
    .sort((a, b) => a.licence.localeCompare(b.licence));
}

// ---------- 4: totals per financial year -------------------------------------------------------------

/** Per document (BE/SB no) the largest value of a column, so line rows repeating the header value count once. */
function perDocument(recs: SheetRecord[], key: (r: SheetRecord) => string | null, dateCol: string, valueCol: string | null) {
  const docs = new Map<string, { date: string | null; value: number }>();
  for (const r of recs) {
    const k = key(r);
    if (!k) continue;
    const d = docs.get(k) ?? { date: null, value: 0 };
    d.date ??= toIsoDate(r.get(dateCol));
    if (valueCol) d.value = Math.max(d.value, num(r.get(valueCol)));
    docs.set(k, d);
  }
  return docs;
}

export async function yearTotals(): Promise<YearTotal[]> {
  const pool = await db();
  const [iBoe, iSb, sbTab, rodtep, ebrc] = await Promise.all([loadTab("icegate-boe"), loadTab("icegate-sb"), loadTab("shipping-bill"), loadTab("rodtep-vs-sb"), loadTab("e-brc")]);
  const sheet = new Map<string, number>(); // "metric|fy" -> value
  const add = (metric: string, iso: string | null, v: number) => {
    const fy = financialYear(iso) ?? "no date";
    sheet.set(`${metric}|${fy}`, (sheet.get(`${metric}|${fy}`) ?? 0) + v);
  };
  const digits = (v: string | null) => (v ? v.replace(/\D/g, "") || null : null);

  for (const [, d] of perDocument(iBoe.records, (r) => digits(r.beNo), "BE Date", "Duty Amount(INR)")) {
    add("BE count", d.date, 1);
    add("BE duty (INR)", d.date, d.value);
  }
  const sbs = perDocument(sbTab.records, (r) => digits(r.sbNo), "SHIPPING BILL DATE", "FOB VALUE INR");
  for (const [k, d] of perDocument(iSb.records, (r) => digits(r.sbNo), "SB Date", null)) if (!sbs.has(k)) sbs.set(k, d);
  for (const [, d] of sbs) {
    add("SB count", d.date, 1);
    add("SB FOB (INR)", d.date, d.value);
  }
  for (const [, d] of perDocument(sbTab.records, (r) => digits(r.sbNo), "SHIPPING BILL DATE", "TOTAL DBK-INR")) add("Drawback (INR)", d.date, d.value);
  for (const [, d] of perDocument(rodtep.records, (r) => digits(r.sbNo), "SHIPPING BILL DATE", "RODTEP AMOUNT")) add("RoDTEP (INR)", d.date, d.value);
  for (const r of ebrc.records) {
    const v = num(r.get("REALISED VALUE IN FOREIGN CURRENCY"));
    if (!v) continue;
    add("BRC realised (FC)", toIsoDate(r.get("DATE OF REALISATION OF MONEY BY BANK")) ?? toIsoDate(r.get("BRC Date")), v);
  }

  const FY = (col: string) =>
    `CASE WHEN ${col} IS NULL THEN 'no date' ELSE (extract(year FROM ${col})::int - CASE WHEN extract(month FROM ${col}) < 4 THEN 1 ELSE 0 END)::text || '-' || lpad(((extract(year FROM ${col})::int - CASE WHEN extract(month FROM ${col}) < 4 THEN 1 ELSE 0 END + 1) % 100)::text, 2, '0') END`;
  const { rows } = await pool.query<{ metric: string; fy: string; v: string }>(
    `SELECT 'BE count' AS metric, ${FY("be_date")} AS fy, count(*) AS v FROM bills_of_entry GROUP BY 2
     UNION ALL SELECT 'BE duty (INR)', ${FY("be_date")}, coalesce(sum(duty), 0) FROM bills_of_entry GROUP BY 2
     UNION ALL SELECT 'SB count', ${FY("sb_date")}, count(*) FROM shipping_bills GROUP BY 2
     UNION ALL SELECT 'SB FOB (INR)', ${FY("sb_date")}, coalesce(sum(fob_inr), 0) FROM shipping_bills GROUP BY 2
     UNION ALL SELECT CASE b.benefit WHEN 'DRAWBACK' THEN 'Drawback (INR)' ELSE 'RoDTEP (INR)' END, ${FY("coalesce(s.sb_date, b.claimed_on)")},
                      coalesce(sum(coalesce(b.claim_amount, b.sanctioned_amount, b.credited_amount)), 0)
                 FROM benefit_claims b LEFT JOIN shipping_bills s ON s.id = b.sb_id WHERE b.benefit IN ('DRAWBACK', 'RODTEP') GROUP BY 1, 2
     UNION ALL SELECT 'BRC realised (FC)', ${FY("realised_on")}, coalesce(sum(value_fc), 0) FROM ebrcs GROUP BY 2`,
  );
  const appMap = new Map(rows.map((r) => [`${r.metric}|${r.fy}`, Number(r.v)]));
  const keys = new Set([...sheet.keys(), ...appMap.keys()]);
  const metrics = ["BE count", "BE duty (INR)", "SB count", "SB FOB (INR)", "Drawback (INR)", "RoDTEP (INR)", "BRC realised (FC)"];
  return [...keys]
    .map((k) => {
      const [metric, year] = k.split("|");
      const s = round(sheet.get(k) ?? 0);
      const a = round(appMap.get(k) ?? 0);
      return { year, metric, sheet: s, app: a, ok: near(s, a, metric.includes("count") ? 0 : 1) };
    })
    .sort((x, y) => x.year.localeCompare(y.year) || metrics.indexOf(x.metric) - metrics.indexOf(y.metric));
}

// ---------- 6: random samples ------------------------------------------------------------------------

export const SAMPLE_MODULES = [
  ...MODULES.map((m) => ({ key: m.slug, title: m.title, table: m.table })),
  { key: "documents", title: "Documents", table: "documents" },
];
const SAMPLE_SIZE = 10;

export interface Sample {
  module: string;
  entity_table: string;
  entity_id: number;
  label: string;
  company: string;
  href: string;
  result: "match" | "mismatch" | null;
  note: string;
  checked_by: string | null;
  checked_at: Date | null;
}

export async function listSamples(): Promise<Sample[]> {
  const pool = await db();
  const { rows } = await pool.query<{ module: string; entity_table: string; entity_id: string; result: Sample["result"]; note: string; checked_by: string | null; checked_at: Date | null }>(
    "SELECT module, entity_table, entity_id, result, note, checked_by, checked_at FROM acceptance_samples ORDER BY module, picked_at, entity_id",
  );
  const out: Sample[] = [];
  for (const m of SAMPLE_MODULES) {
    const mine = rows.filter((r) => r.module === m.key);
    if (!mine.length) continue;
    const recs = await pool.query<{ r: Record<string, unknown> }>(`SELECT to_jsonb(t) AS r FROM ${m.table} t WHERE id = ANY($1)`, [mine.map((x) => x.entity_id)]);
    const byId = new Map(recs.rows.map((x) => [String(x.r.id), x.r]));
    const def = MODULES.find((d) => d.slug === m.key);
    for (const s of mine) {
      const r = byId.get(s.entity_id);
      const label = !r ? "(record deleted)" : def ? recordLabel(def, r) : `${r.doc_type ?? ""} ${r.title ?? r.file_name ?? ""}`.trim();
      out.push({
        ...s,
        entity_id: Number(s.entity_id),
        label,
        company: String(r?.company_code ?? ""),
        href: m.key === "documents" ? `/m/documents?id=${s.entity_id}` : `/m/${m.key}/${s.entity_id}`,
      });
    }
  }
  return out;
}

/** Picks random records of a module until it has 10 samples (or all its records). */
export async function pickSamples(module: string, email: string): Promise<number> {
  const m = SAMPLE_MODULES.find((x) => x.key === module);
  if (!m) throw new Error(`No module ${module}.`);
  const pool = await db();
  const { rows } = await pool.query<{ n: string }>("SELECT count(*) AS n FROM acceptance_samples WHERE module = $1", [module]);
  const need = SAMPLE_SIZE - Number(rows[0].n);
  if (need <= 0) return 0;
  const res = await pool.query(
    `INSERT INTO acceptance_samples (module, entity_table, entity_id, picked_by)
     SELECT $1, $2, t.id, $3 FROM ${m.table} t
      WHERE NOT EXISTS (SELECT 1 FROM acceptance_samples s WHERE s.entity_table = $2 AND s.entity_id = t.id)
      ORDER BY random() LIMIT $4
     ON CONFLICT DO NOTHING`,
    [module, m.table, email, need],
  );
  return res.rowCount ?? 0;
}

export async function tickSample(table: string, id: number, result: "match" | "mismatch" | null, note: string, email: string): Promise<void> {
  const pool = await db();
  const r = await pool.query(
    `UPDATE acceptance_samples SET result = $3, note = $4, checked_by = CASE WHEN $3::text IS NULL THEN NULL ELSE $5 END,
            checked_at = CASE WHEN $3::text IS NULL THEN NULL ELSE now() END
      WHERE entity_table = $1 AND entity_id = $2`,
    [table, id, result, note.slice(0, 500), email],
  );
  if (!r.rowCount) throw new Error("That record is not a sample.");
}

async function sampleCheck(): Promise<CheckResult> {
  const pool = await db();
  const samples = await listSamples();
  const rows: Record<string, unknown>[] = [];
  let pass = true;
  for (const m of SAMPLE_MODULES) {
    const { rows: c } = await pool.query<{ n: string }>(`SELECT count(*) AS n FROM ${m.table}`);
    const total = Number(c[0].n);
    const mine = samples.filter((s) => s.module === m.key);
    const want = Math.min(SAMPLE_SIZE, total);
    const matched = mine.filter((s) => s.result === "match").length;
    const mismatched = mine.filter((s) => s.result === "mismatch").length;
    const ok = total > 0 && mine.length >= want && matched === mine.length;
    if (!ok) pass = false;
    rows.push({ module: m.title, records: total, sampled: mine.length, matched, mismatched, open: mine.length - matched - mismatched, ok });
  }
  return {
    no: 6,
    title: "10 random records per module checked against the source document by the checker",
    pass,
    summary: `${rows.filter((r) => r.ok).length} of ${rows.length} modules have 10 samples all ticked "Matches".`,
    rows,
  };
}

// ---------- 7, 5: companies, advance licences --------------------------------------------------------

async function companyCheck(): Promise<CheckResult> {
  const pool = await db();
  const { rows } = await pool.query<{ code: string; name: string; iec: string }>("SELECT code, name, iec FROM companies ORDER BY sort, code");
  const need = ["LASER", "GMD", "DAILMER"];
  const missing = need.filter((c) => !rows.some((r) => r.code === c));
  const noIec = rows.filter((r) => need.includes(r.code) && !/^\d{10}$|^[A-Z0-9]{10}$/.test(r.iec.trim()));
  return {
    no: 7,
    title: "Company switch shows LASER, GMD, DAILMER; GMD and Dailmer IECs entered",
    pass: missing.length === 0 && noIec.length === 0,
    summary: missing.length ? `Missing companies: ${missing.join(", ")}.` : noIec.length ? `IEC not entered for: ${noIec.map((r) => r.code).join(", ")} (M1 Company and IEC).` : "All three companies with IECs.",
    rows: rows.map((r) => ({ company: r.code, name: r.name, iec: r.iec || "(not entered)" })),
  };
}

async function licenceCountCheck(): Promise<CheckResult> {
  const pool = await db();
  const { rows } = await pool.query<{ company_code: string; n: string }>("SELECT company_code, count(*) AS n FROM authorisations WHERE auth_type = 'AA' GROUP BY 1 ORDER BY 1");
  const total = rows.reduce((s, r) => s + Number(r.n), 0);
  return {
    no: 5,
    title: `${EXPECTED_ADVANCE_LICENCES} advance licences in the app (same count as Power BI EXIM)`,
    pass: total === EXPECTED_ADVANCE_LICENCES,
    summary: `${total} advance licences (AA) in the app; Power BI EXIM shows ${EXPECTED_ADVANCE_LICENCES}.`,
    rows: rows.map((r) => ({ company: r.company_code, advanceLicences: Number(r.n) })),
  };
}

// ---------- 8: fees hidden from a viewer ---------------------------------------------------------------

/** Labels that must never reach a Viewer: every restricted field and section of the module definitions. */
function restrictedLabels(): string[] {
  const out = new Set<string>();
  for (const m of MODULES) {
    for (const f of m.fields) if (f.restricted) out.add(f.label);
    for (const s of m.sections) {
      if (s.restricted) out.add(s.title);
      for (const f of s.fields) if (f.restricted) out.add(f.label);
    }
  }
  return [...out];
}

async function viewerFeeCheck(origin: string | null): Promise<CheckResult> {
  const viewer = { email: "acceptance-viewer@exim.local", roles: ["viewer" as const] };
  const staticOk = !can(viewer, "seeFees");
  const labels = restrictedLabels();
  const rows: Record<string, unknown>[] = [{ probe: "Role rule: Viewer has the seeFees permission?", result: staticOk ? "No (correct)" : "YES (wrong)", ok: staticOk }];
  if (!origin || !process.env.SESSION_SECRET) {
    return { no: 8, title: "Consultant fees hidden from a Viewer login", pass: null, summary: "Role rule checked; pages could not be probed (no server address or SESSION_SECRET).", rows, manual: "Sign in as a Viewer and open an application with consultant bills and a CE certificate: no fee column may show." };
  }
  // The pages a Viewer would open, read with a Viewer's session (a login with no role is a Viewer).
  const pool = await db();
  const pick = async (sql: string) => (await pool.query<{ id: string }>(sql)).rows[0]?.id;
  const appWithFee = await pick("SELECT application_id AS id FROM dgft_application_fees ORDER BY id LIMIT 1");
  const ceWithFee = await pick("SELECT id FROM compliance_items WHERE fee_amount IS NOT NULL ORDER BY id LIMIT 1");
  const wo = await pick("SELECT id FROM realisations WHERE writeoff_amount IS NOT NULL ORDER BY id LIMIT 1");
  const paths = ["/m/applications", "/m/compliance", "/m/realisation", appWithFee && `/m/applications/${appWithFee}`, ceWithFee && `/m/compliance/${ceWithFee}`, wo && `/m/realisation/${wo}`].filter(Boolean) as string[];
  const cookie = `exim_session=${createSession(viewer.email)}`;
  let answered = 0;
  let leaks = 0;
  for (const p of paths) {
    try {
      const res = await fetch(new URL(p, origin), { headers: { cookie }, cache: "no-store", signal: AbortSignal.timeout(20_000) });
      const html = res.ok ? await res.text() : "";
      const found = labels.filter((l) => html.includes(`>${l}<`) || html.includes(`"${l}"`));
      if (res.ok) answered++;
      if (found.length) leaks++;
      rows.push({ probe: `GET ${p} as Viewer`, result: res.ok ? (found.length ? `shows ${found.join(", ")}` : "no fee field shown") : `HTTP ${res.status}`, ok: res.ok && found.length === 0 });
    } catch (err) {
      rows.push({ probe: `GET ${p} as Viewer`, result: `not reachable: ${err instanceof Error ? err.message : err}`, ok: false });
    }
  }
  const pass = staticOk && answered > 0 && leaks === 0;
  return {
    no: 8,
    title: "Consultant fees hidden from a Viewer login",
    pass: answered === 0 ? null : pass,
    summary: answered === 0 ? "Role rule checked; no page answered the probe." : `${answered} page(s) read as a Viewer; ${leaks} showed a fee field.${appWithFee ? "" : " No consultant bill is entered yet, so add one to make the probe complete."}`,
    rows,
  };
}

// ---------- 9, 10: feeds ran -------------------------------------------------------------------------

/** IST days (YYYY-MM-DD) in the last `days` with at least `perDay` successful runs. */
async function goodDays(sql: string, args: unknown[], perDay: number): Promise<string[]> {
  const pool = await db();
  const { rows } = await pool.query<{ d: string; n: string }>(
    `SELECT to_char(at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS d, count(*) AS n FROM (${sql}) x WHERE at > now() - interval '14 days' GROUP BY 1 ORDER BY 1`,
    args,
  );
  return rows.filter((r) => Number(r.n) >= perDay).map((r) => r.d);
}

/** Longest run of consecutive days. */
function longestStreak(days: string[]): number {
  let best = 0;
  let cur = 0;
  let prev: number | null = null;
  for (const d of [...days].sort()) {
    const t = Date.parse(`${d}T00:00:00Z`);
    cur = prev !== null && t - prev === 86_400_000 ? cur + 1 : 1;
    best = Math.max(best, cur);
    prev = t;
  }
  return best;
}

async function silentOverwrites(): Promise<{ table: string; id: string; at: Date; by: string }[]> {
  const pool = await db();
  const tables = MODULES.map((m) => m.table);
  const out: { table: string; id: string; at: Date; by: string }[] = [];
  for (const t of tables) {
    // A feed UPDATE on a record that was already checked at the time = a silent overwrite.
    const { rows } = await pool.query<{ id: string; at: Date; by: string }>(
      `SELECT a.row_id AS id, a.at, a.user_email AS by FROM audit_log a JOIN ${t} r ON r.id::text = a.row_id
        WHERE a.table_name = $1 AND a.action = 'UPDATE' AND a.user_email LIKE 'feed:%'
          AND r.checked_at IS NOT NULL AND r.checked_at < a.at AND NOT (a.new_values ? 'record_status')
        LIMIT 50`,
      [t],
    );
    out.push(...rows.map((r) => ({ table: t, ...r })));
  }
  return out;
}

async function portalCheck(): Promise<CheckResult> {
  const rows: Record<string, unknown>[] = [];
  let pass = true;
  for (const portal of ["dgft", "icegate"]) {
    const fetched = await goodDays("SELECT finished_at AS at FROM fetch_runs WHERE ok AND portal = $1", [portal], 1);
    const mapped = await goodDays("SELECT finished_at AS at FROM feed_runs WHERE ok AND feed = $1", [portal], 1);
    const fs = longestStreak(fetched);
    const ms = longestStreak(mapped);
    const ok = fs >= 3 && ms >= 3;
    if (!ok) pass = false;
    rows.push({ portal: portal.toUpperCase(), fetchDays: fetched.join(", ") || "none", fetchStreak: fs, mapDays: mapped.join(", ") || "none", mapStreak: ms, ok });
  }
  const over = await silentOverwrites();
  if (over.length) pass = false;
  rows.push({ portal: "Silent overwrites of checked records by any feed", fetchDays: over.length ? over.slice(0, 5).map((o) => `${o.table} #${o.id} by ${o.by}`).join("; ") : "none", ok: over.length === 0 });
  return {
    no: 9,
    title: "DGFT and ICEGATE fetch ran for 3 days with logs and no silent overwrite",
    pass,
    summary: `Needs 3 days in a row with a good fetch (fetch_runs) and a good mapping run (feed_runs) per portal, and no feed update to a checked record. ${over.length} overwrite(s) found.`,
    rows,
  };
}

async function erpCheck(): Promise<CheckResult> {
  const days = await goodDays("SELECT finished_at AS at FROM feed_runs WHERE ok AND feed = 'erp'", [], 2);
  const streak = longestStreak(days);
  return {
    no: 10,
    title: "ERP feed refreshes on its own twice a day for 3 days",
    pass: streak >= 3,
    summary: `Days with 2+ good ERP runs in the last 14 days: ${days.join(", ") || "none"} (longest run ${streak} days in a row; 3 needed).`,
  };
}

// ---------- 11: master portal --------------------------------------------------------------------------

async function masterPortalCheck(): Promise<CheckResult> {
  // The only request this app makes to 192.168.1.190: one read-only GET of the service list.
  try {
    const res = await fetch(MASTER_PORTAL, { cache: "no-store", signal: AbortSignal.timeout(5000) });
    if (!res.ok) return { no: 11, title: "App listed on the master portal (7777)", pass: false, summary: `The master portal answered HTTP ${res.status}.` };
    const body: unknown = await res.json().catch(() => null);
    const list: Record<string, unknown>[] = Array.isArray(body) ? body : Array.isArray((body as { services?: unknown })?.services) ? (body as { services: Record<string, unknown>[] }).services : [];
    const hits = list.filter((s) => /EXIM/i.test(JSON.stringify(s)));
    return {
      no: 11,
      title: "App listed on the master portal (7777) with URL and logins shared with Puja",
      pass: hits.length > 0,
      summary: hits.length ? `Listed: ${hits.map((h) => `${h.name ?? h.title ?? "EXIM"} ${h.url ?? h.link ?? ""}`.trim()).join("; ")}.` : `Not listed: ${list.length} services on the portal, none named EXIM.`,
      rows: hits.map((h) => Object.fromEntries(Object.entries(h).filter(([k]) => !/pass|secret|token|key/i.test(k)))),
      manual: "Sharing the URL and logins with Puja is confirmed by a person.",
    };
  } catch (err) {
    return { no: 11, title: "App listed on the master portal (7777)", pass: false, summary: `The master portal could not be reached (${err instanceof Error ? err.message : err}).` };
  }
}

// ---------- all ----------------------------------------------------------------------------------------

export interface AcceptanceReport {
  generatedAt: string;
  passed: number;
  total: number;
  checks: CheckResult[];
  licenceTotals: LicenceTotal[];
  yearTotals: YearTotal[];
}

export async function runAcceptance(opts: { origin?: string | null } = {}): Promise<AcceptanceReport> {
  const [[c1, c2], lic, yr, c5, c6, c7, c8, c9, c10, c11] = await Promise.all([
    tabChecks(),
    licenceTotals(),
    yearTotals(),
    licenceCountCheck(),
    sampleCheck(),
    companyCheck(),
    viewerFeeCheck(opts.origin ?? null),
    portalCheck(),
    erpCheck(),
    masterPortalCheck(),
  ]);
  const licBad = lic.filter((l) => !l.ok);
  const yrBad = yr.filter((y) => !y.ok);
  const c3: CheckResult = {
    no: 3,
    title: "Totals match per licence: export FOB, import CIF, invalidation qty",
    pass: lic.length > 0 && licBad.length === 0,
    summary: `${lic.length - licBad.length} of ${lic.length} licences match (FOB/CIF within ₹1, qty within 0.001).`,
    rows: licBad.slice(0, 100) as unknown as Record<string, unknown>[],
  };
  const c4: CheckResult = {
    no: 4,
    title: "Totals match per year: BE count and duty, SB count and FOB, drawback, RoDTEP, BRC realised",
    pass: yr.length > 0 && yrBad.length === 0,
    summary: `${yr.length - yrBad.length} of ${yr.length} year × figure totals match (financial years, April–March).`,
    rows: yrBad as unknown as Record<string, unknown>[],
  };
  const checks = [c1, c2, c3, c4, c5, c6, c7, c8, c9, c10, c11];
  return {
    generatedAt: new Date().toISOString(),
    passed: checks.filter((c) => c.pass === true).length,
    total: checks.length,
    checks,
    licenceTotals: lic,
    yearTotals: yr,
  };
}

/** The address this server can reach itself on, for the Viewer probe (check 8). */
export function selfOrigin(requestUrl?: string | null): string | null {
  if (process.env.EXIM_INTERNAL_URL) return process.env.EXIM_INTERNAL_URL;
  if (process.env.PORT) return `http://127.0.0.1:${process.env.PORT}`;
  try {
    return requestUrl ? new URL(requestUrl).origin : null;
  } catch {
    return null;
  }
}
