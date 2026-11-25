import { ALL, pool, type Queryable } from "./common";

/** Data health (Section 6 dashboard): records awaiting check and last sync time per source. */

export interface SyncSource {
  source: string;
  detail: string;
  company_code: string | null;
  last_run: string | null; // ISO timestamp
  ok: boolean | null;
  error: string | null;
}

export interface AwaitingCheck {
  module: string;
  label: string;
  count: number;
}

const MODULE_TABLES: { table: string; module: string; label: string }[] = [
  { table: "dgft_applications", module: "applications", label: "1 DGFT applications" },
  { table: "authorisations", module: "authorisations", label: "2 Authorisations" },
  { table: "invalidation_letters", module: "invalidation", label: "3 Invalidation letters" },
  { table: "bills_of_entry", module: "bills-of-entry", label: "4 Bills of entry" },
  { table: "shipping_bills", module: "shipping-bills", label: "5 Shipping bills" },
  { table: "benefit_claims", module: "benefits", label: "6 Benefit claims" },
  { table: "scrips", module: "scrips", label: "6 Scrips" },
  { table: "realisations", module: "realisation", label: "7 Realisation" },
  { table: "compliance_items", module: "compliance", label: "8 Compliance register" },
];

export async function getAwaitingCheck(company = ALL, q?: Queryable): Promise<AwaitingCheck[]> {
  const c = await pool(q);
  const args = company === ALL ? [] : [company];
  const where = company === ALL ? "TRUE" : "company_code = $1";
  const sql = MODULE_TABLES.map(
    (t, i) => `SELECT ${i} AS i, count(*) AS n FROM ${t.table} WHERE record_status = 'entered' AND ${where}`,
  ).join(" UNION ALL ");
  const { rows } = await c.query<{ i: number; n: string }>(sql, args);
  return rows
    .sort((a, b) => a.i - b.i)
    .map((r) => ({ module: MODULE_TABLES[r.i].module, label: MODULE_TABLES[r.i].label, count: Number(r.n) }));
}

/**
 * Last run of every source: the sheet sync (sync_log), each v2 feed (feed_runs: erp, dgft,
 * icegate, smartsheet…) and each portal fetch (fetch_runs, per dataset and company).
 */
export async function getSyncSources(company = ALL, q?: Queryable): Promise<SyncSource[]> {
  const c = await pool(q);
  const args = company === ALL ? [] : [company];
  const co = (col: string) => (company === ALL ? "TRUE" : `(${col} = $1 OR ${col} IS NULL)`);
  const { rows } = await c.query(
    `(SELECT 'Google Sheet sync' AS source, coalesce(triggered_by, '') AS detail, NULL::text AS company_code,
             coalesce(finished_at, started_at) AS last_run, ok, NULL::text AS error, 0 AS sort
        FROM sync_log ORDER BY id DESC LIMIT 1)
     UNION ALL
     (SELECT DISTINCT ON (feed, company_code) 'Feed: ' || feed, coalesce(counts::text, ''), company_code,
             coalesce(finished_at, started_at), ok, error, 1
        FROM feed_runs WHERE ${co("company_code")} ORDER BY feed, company_code, started_at DESC)
     UNION ALL
     (SELECT DISTINCT ON (portal, dataset, company_code) 'Fetch: ' || upper(portal) || ' ' || dataset,
             rows_received || ' received, ' || rows_new || ' new, ' || rows_changed || ' changed (' || source || ')',
             company_code, coalesce(finished_at, started_at), ok, error, 2
        FROM fetch_runs WHERE ${co("company_code")} ORDER BY portal, dataset, company_code, started_at DESC)`,
    args,
  );
  return rows
    .sort((a, b) => a.sort - b.sort || String(a.source).localeCompare(String(b.source)))
    .map((r) => ({
      source: r.source,
      detail: r.detail,
      company_code: r.company_code,
      last_run: r.last_run ? new Date(r.last_run).toISOString() : null,
      ok: r.ok,
      error: r.error,
    }));
}

/** M7 settings the rules need; a missing one leaves its deadlines blank. */
export const NEEDED_RULES = [
  "alert_far_days", "alert_near_days", "aa_import_validity_months", "aa_eo_months", "epcg_install_days",
  "epcg_eo_times", "epcg_eo_years", "drawback_credit_days", "rodtep_claim_days", "brc_realisation_months",
  "deficiency_reply_days", "deficiency_reminder_1_days", "deficiency_reminder_2_days", "aeo_renewal_days",
  "scrip_validity_months", "ce_fee_due_days",
];

export interface RuleState {
  missing: string[];
  unconfirmed: string[];
}

export async function getRuleState(q?: Queryable): Promise<RuleState> {
  const c = await pool(q);
  const { rows } = await c.query<{ key: string; confirmed: boolean }>("SELECT key, confirmed FROM m_rules");
  const have = new Map(rows.map((r) => [r.key, r.confirmed]));
  return {
    missing: NEEDED_RULES.filter((k) => !have.has(k)),
    unconfirmed: NEEDED_RULES.filter((k) => have.get(k) === false),
  };
}
