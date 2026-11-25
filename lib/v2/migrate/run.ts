/**
 * Step 3: the sheet migration. Reads the synced copy of the sheet (exim_records), never the
 * Google Sheet, and never writes to the sheet or ERP data. One transaction: a failed run changes
 * nothing. Re-runnable: only rows with source='migration' are replaced; rows entered in the app
 * or from feeds are kept (and a run that would orphan them stops instead).
 */
import type { PoolClient } from "pg";
import { db } from "@/lib/db";
import { withUser } from "@/lib/v2/tx";
import { CHECKLIST } from "./checklist";
import { MigrationRun, type TabStat } from "./context";
import { Lookups, loadCountries, loadItems, loadMasterSheet, loadMeisRates } from "./masters";
import {
  LicenceBook, draftsFromDetails, knownLicences, loadApplications, loadEpcg, loadExportLines,
  loadImportLines, loadInvalidation, loadOthers, loadValidity, saveAuthorisations,
} from "./licences";
import { loadBillsOfEntry, loadShippingBills, type TradeBook } from "./trade";
import { collectScripNos, loadBenefits, loadRealisation } from "./benefits";
import { loadAeo, loadCeCertificates, loadNotifications } from "./compliance";
import { Docs, loadFormResponses } from "./documents";

export interface TabResult extends TabStat {
  tabKey: string;
  no: number;
  title: string;
  goesTo: string;
  /** Acceptance check: sheet rows = app records + exceptions. */
  balanced: boolean;
}

export interface MigrationResult {
  runId: number;
  ok: boolean;
  startedAt: string;
  finishedAt: string;
  seconds: number;
  tabs: TabResult[];
  totals: { source: number; loaded: number; exceptions: number; warnings: number };
  records: Record<string, number>;
  licences: { aa: number; epcg: number; other: number; powerBi: number; explanation: string };
  topReasons: { tab: string; reason: string; kind: string; rows: number }[];
  error?: string;
}

/** Tables the migration writes, children before parents (the delete order). */
const MIGRATED = [
  "documents", "compliance_points*", "compliance_items",
  "ebrcs", "realisation_receipts", "realisations",
  "scrip_utilisations", "scrip_sbs*", "scrips", "benefit_claims",
  "sb_containers*", "sb_rm_consumed", "sb_lines", "shipping_bills",
  "be_lines", "bills_of_entry",
  "invalidation_lines", "invalidation_letters",
  "epcg_goods", "auth_import_lines", "auth_export_lines", "authorisations",
  "dgft_application_fees", "dgft_applications",
  "m_rates",
];

/** Child rows without a source column: removed with their migrated parent. */
const NO_SOURCE: Record<string, string> = {
  "compliance_points*": "DELETE FROM compliance_points WHERE item_id IN (SELECT id FROM compliance_items WHERE source = 'migration')",
  "scrip_sbs*": "DELETE FROM scrip_sbs WHERE scrip_id IN (SELECT id FROM scrips WHERE source = 'migration')",
  "sb_containers*": "DELETE FROM sb_containers WHERE sb_id IN (SELECT id FROM shipping_bills WHERE source = 'migration')",
};

/** [child, fk column, parent]: an app/feed row under a migrated record would be lost by a re-run. */
const LINKS: [string, string, string][] = [
  ["dgft_application_fees", "application_id", "dgft_applications"],
  ["authorisations", "application_id", "dgft_applications"],
  ["compliance_items", "application_id", "dgft_applications"],
  ["auth_export_lines", "authorisation_id", "authorisations"],
  ["auth_import_lines", "authorisation_id", "authorisations"],
  ["epcg_goods", "authorisation_id", "authorisations"],
  ["invalidation_letters", "authorisation_id", "authorisations"],
  ["be_lines", "authorisation_id", "authorisations"],
  ["sb_lines", "authorisation_id", "authorisations"],
  ["compliance_items", "authorisation_id", "authorisations"],
  ["invalidation_lines", "letter_id", "invalidation_letters"],
  ["be_lines", "be_id", "bills_of_entry"],
  ["scrip_utilisations", "be_id", "bills_of_entry"],
  ["sb_lines", "sb_id", "shipping_bills"],
  ["sb_rm_consumed", "sb_id", "shipping_bills"],
  ["benefit_claims", "sb_id", "shipping_bills"],
  ["realisations", "sb_id", "shipping_bills"],
  ["scrips", "claim_id", "benefit_claims"],
  ["scrip_utilisations", "scrip_id", "scrips"],
  ["realisation_receipts", "realisation_id", "realisations"],
  ["ebrcs", "realisation_id", "realisations"],
];

async function guard(c: PoolClient) {
  const problems: string[] = [];
  for (const [child, fk, parent] of LINKS) {
    const { rows } = await c.query<{ n: string }>(
      `SELECT count(*) AS n FROM ${child} x JOIN ${parent} p ON p.id = x.${fk} WHERE p.source = 'migration' AND x.source <> 'migration'`,
    );
    if (Number(rows[0].n) > 0) problems.push(`${rows[0].n} ${child} row(s) entered in the app under migrated ${parent}`);
  }
  const tables = [...new Set(LINKS.map((l) => l[2]))];
  for (const t of tables) {
    const { rows } = await c.query<{ n: string }>(
      `SELECT count(*) AS n FROM documents d JOIN ${t} p ON p.id = d.entity_id AND d.entity_table = $1 WHERE p.source = 'migration' AND d.source <> 'migration'`,
      [t],
    );
    if (Number(rows[0].n) > 0) problems.push(`${rows[0].n} document(s) attached in the app to migrated ${t}`);
  }
  if (problems.length) {
    throw new Error(
      `Migration not run: re-running would remove data entered in the app. ${problems.join("; ")}. ` +
        "Move those rows to records entered in the app (or accept the migrated records as final) first.",
    );
  }
}

async function clearPrevious(c: PoolClient) {
  for (const t of MIGRATED) {
    await c.query(NO_SOURCE[t] ?? `DELETE FROM ${t} WHERE source = 'migration'`);
  }
}

async function countRecords(c: PoolClient): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  const tables = [...MIGRATED.map((t) => t.replace("*", "")), "m_items", "m_parties"].filter((t, i, a) => a.indexOf(t) === i);
  for (const t of tables) {
    const hasSource = !["compliance_points", "scrip_sbs", "sb_containers"].includes(t);
    const { rows } = await c.query<{ n: string }>(`SELECT count(*) AS n FROM ${t}${hasSource ? " WHERE source = 'migration'" : ""}`);
    out[t] = Number(rows[0].n);
  }
  for (const t of ["m_countries", "m_ports", "m_agencies"]) {
    const { rows } = await c.query<{ n: string }>(`SELECT count(*) AS n FROM ${t}`);
    out[t] = Number(rows[0].n);
  }
  return out;
}

/** The whole migration inside one open transaction (the caller commits or rolls back). */
export async function migrate(c: PoolClient, startedBy: string): Promise<MigrationResult> {
  const started = new Date();
  const runRow = await c.query<{ id: string }>("INSERT INTO migration_runs (started_by) VALUES ($1) RETURNING id", [startedBy]);
  const runId = Number(runRow.rows[0].id);
  const run = new MigrationRun(c, runId);

  await guard(c);
  await clearPrevious(c);

  // Masters first (M1 companies exist; M2/M5/M6 fill as the modules load).
  const lk = new Lookups(c);
  await lk.init();
  await loadMasterSheet(run);
  await loadItems(run, lk);
  await loadCountries(run, lk);
  await loadMeisRates(run);

  // Modules 1 -> 9.
  const docs = new Docs(run);
  const book = new LicenceBook(await knownLicences(run));
  await loadApplications(run, book, docs); // 1 (+ licence rows to 2)
  await loadOthers(run, book); // 1 (de-dup) / 2
  const goods = await loadEpcg(run, book); // 2
  await loadValidity(run, book); // 2
  await draftsFromDetails(run, book);
  await saveAuthorisations(run, book, goods);
  await loadExportLines(run, book, lk); // 2
  await loadImportLines(run, book, lk); // 2
  await loadInvalidation(run, book, lk, docs); // 3
  const trade: TradeBook = { beIdByNo: new Map(), sbIdByNo: new Map(), sbCompany: new Map(), sbDate: new Map(), scripNos: await collectScripNos(run) };
  await loadBillsOfEntry(run, lk, book, trade, docs); // 4
  await loadShippingBills(run, lk, book, trade, docs); // 5 (+ drawback to 6)
  await loadBenefits(run, lk, trade); // 6
  const ebrcByCert = await loadRealisation(run, lk, trade); // 7
  await loadNotifications(run, book); // 8
  await loadAeo(run);
  await loadCeCertificates(run, lk, book);
  await loadFormResponses(run, docs, {
    sb: trade.sbIdByNo, be: trade.beIdByNo, ebrcByCert, appByFile: book.appIdByFile, authByLicence: book.authIdByLicence,
  }); // 9
  await docs.save();

  const stats = await run.finish(CHECKLIST.map((t) => t.tabKey));
  // Exceptions Puja already marked resolved stay resolved when the same row fails the same way again.
  await c.query(
    `UPDATE migration_exceptions n SET resolved = true, resolved_by = o.resolved_by, resolved_at = o.resolved_at
       FROM migration_exceptions o
      WHERE n.run_id = $1 AND o.run_id = (SELECT max(id) FROM migration_runs WHERE ok AND id < $1)
        AND o.resolved AND o.tab_key = n.tab_key AND o.row_no IS NOT DISTINCT FROM n.row_no AND o.reason = n.reason`,
    [runId],
  );
  const tabs: TabResult[] = CHECKLIST.map((t) => {
    const s = stats.get(t.tabKey)!;
    if (s.source === 0) s.note = [s.note, "Empty tab: nothing to move."].filter(Boolean).join(" ");
    return { ...s, tabKey: t.tabKey, no: t.no, title: t.title, goesTo: t.goesTo, balanced: s.loaded + s.exceptions === s.source };
  });

  for (const t of tabs) {
    await c.query(
      `INSERT INTO migration_tabs (tab_key, goes_to, last_run_id, source_rows, loaded_rows, exception_rows, merged_rows, warning_rows, note)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (tab_key) DO UPDATE SET
         goes_to = EXCLUDED.goes_to, last_run_id = EXCLUDED.last_run_id, source_rows = EXCLUDED.source_rows,
         loaded_rows = EXCLUDED.loaded_rows, exception_rows = EXCLUDED.exception_rows, merged_rows = EXCLUDED.merged_rows,
         warning_rows = EXCLUDED.warning_rows, note = EXCLUDED.note,
         -- a tick stays only while the numbers still add up
         configured = migration_tabs.configured AND EXCLUDED.source_rows = EXCLUDED.loaded_rows + EXCLUDED.exception_rows`,
      [t.tabKey, t.goesTo, runId, t.source, t.loaded, t.exceptions, t.merged, t.warnings, t.note],
    );
  }

  const lic = await c.query<{ auth_type: string; n: string }>("SELECT auth_type, count(*) AS n FROM authorisations GROUP BY auth_type");
  const licN = (t: string) => Number(lic.rows.find((r) => r.auth_type === t)?.n ?? 0);
  const aa = licN("AA");
  const epcg = licN("EPCG");
  const explanation =
    aa === 44
      ? "Matches the Power BI count."
      : `The app has ${aa} advance licences (AA, numbers 0210…/0211…) and ${epcg} EPCG licences (023…): every distinct licence number in the sheet, ` +
        "after restoring leading zeros and repairing mistyped digits. Power BI's 44 (data of 08/02/25) cannot be rebuilt from today's sheet: " +
        "the ALL APPLICATION licence column has 46 different non-blank entries = 41 real licences (AA + EPCG) + one 9-digit spelling (231003986) + " +
        "4 words (Old License, Withdrawn, NA, Not showing in DGFT), and no filter of that column gives 44. Most likely Power BI counted raw text " +
        "(AA + EPCG + some of those extra spellings) at that date. Puja to confirm with the Power BI file; the app count is per real licence.";
  const finished = new Date();
  const result: MigrationResult = {
    runId, ok: true, startedAt: started.toISOString(), finishedAt: finished.toISOString(),
    seconds: Math.round((finished.getTime() - started.getTime()) / 100) / 10,
    tabs,
    totals: {
      source: tabs.reduce((a, t) => a + t.source, 0), loaded: tabs.reduce((a, t) => a + t.loaded, 0),
      exceptions: tabs.reduce((a, t) => a + t.exceptions, 0), warnings: tabs.reduce((a, t) => a + t.warnings, 0),
    },
    records: await countRecords(c),
    licences: { aa, epcg, other: licN("OTHER"), powerBi: 44, explanation },
    topReasons: run.topReasons(20),
  };
  await c.query("UPDATE migration_runs SET finished_at = now(), ok = true, summary = $2 WHERE id = $1", [runId, JSON.stringify(result)]);
  return result;
}

/** Runs the migration as `email` in one transaction. A failed run is logged (ok = false) and changes nothing else. */
export async function runMigration(email: string): Promise<MigrationResult> {
  try {
    return await withUser(email, (c) => migrate(c, email));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const pool = await db();
    await pool
      .query("INSERT INTO migration_runs (started_by, finished_at, ok, summary) VALUES ($1, now(), false, $2)", [email, JSON.stringify({ error: msg })])
      .catch(() => {});
    throw err;
  }
}
