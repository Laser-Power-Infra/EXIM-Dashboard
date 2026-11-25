import { companyFilter, num, pool, type Queryable } from "./common";

/**
 * Calculated balances (entry rule 6: never typed). The figures come from the views in
 * db/features/v2_rules.sql; only checked BEs / SBs / letters count towards them.
 */

export interface LicenceBalance {
  id: number;
  company_code: string;
  licence_no: string;
  auth_type: string;
  status: string;
  checked: boolean;
  is_final: boolean;
  issued_on: string | null;
  import_valid_until: string | null;
  eo_due_on: string | null;
  epcg_eo_value: number | null;
  import_lines: number;
  import_lines_done: number;
  import_lines_over: number;
  import_allowed_value: number | null;
  import_used_value: number;
  import_balance_value: number | null;
  be_lines: number;
  be_lines_unmatched: number;
  export_lines: number;
  export_lines_met: number;
  eo_required_inr: number | null;
  eo_required_usd: number | null;
  eo_met_inr: number;
  eo_met_usd: number;
  eo_pct: number | null;
  eo_complete: boolean;
  import_complete: boolean;
  sbs: number;
  epcg_goods: number;
}

const LICENCE_COLUMNS = `id, company_code, licence_no, auth_type, status, checked, is_final,
  to_char(issued_on, 'YYYY-MM-DD') AS issued_on, to_char(import_valid_until, 'YYYY-MM-DD') AS import_valid_until,
  to_char(eo_due_on, 'YYYY-MM-DD') AS eo_due_on, epcg_eo_value, import_lines, import_lines_done, import_lines_over,
  import_allowed_value, import_used_value, import_balance_value, be_lines, be_lines_unmatched, export_lines,
  export_lines_met, eo_required_inr, eo_required_usd, eo_met_inr, eo_met_usd, eo_pct, eo_complete, import_complete,
  sbs, epcg_goods`;

const NUMERIC_LICENCE = [
  "epcg_eo_value", "import_lines", "import_lines_done", "import_lines_over", "import_allowed_value", "import_used_value",
  "import_balance_value", "be_lines", "be_lines_unmatched", "export_lines", "export_lines_met", "eo_required_inr",
  "eo_required_usd", "eo_met_inr", "eo_met_usd", "eo_pct", "sbs", "epcg_goods",
] as const;

function toLicence(r: Record<string, unknown>): LicenceBalance {
  const out = { ...r, id: Number(r.id) } as Record<string, unknown>;
  for (const k of NUMERIC_LICENCE) out[k] = num(r[k]);
  return out as unknown as LicenceBalance;
}

export async function getLicenceBalances(
  opts: { company?: string; checked?: boolean; licenceNo?: string } = {},
  q?: Queryable,
): Promise<LicenceBalance[]> {
  const c = await pool(q);
  const args: unknown[] = [];
  const where = [companyFilter(opts.company ?? "ALL", args)];
  if (opts.checked !== undefined) where.push(opts.checked ? "checked" : "NOT checked");
  if (opts.licenceNo) {
    args.push(opts.licenceNo);
    where.push(`licence_no = $${args.length}`);
  }
  const { rows } = await c.query(
    `SELECT ${LICENCE_COLUMNS} FROM v2_licence_balances WHERE ${where.join(" AND ")}
      ORDER BY is_final, eo_due_on NULLS LAST, licence_no`,
    args,
  );
  return rows.map(toLicence);
}

export interface ImportLineBalance {
  id: number; sl_no: number; item_name: string; rm_name: string; hsn: string; uom: string;
  allowed_qty: number | null; allowed_value: number | null; be_qty: number; be_value: number; be_lines: number;
  invalidation_qty: number; used_qty: number; balance_qty: number | null; balance_value: number | null; unit_problem: boolean;
}

export interface ExportLineBalance {
  id: number; sl_no: number; item_name: string; hsn: string; uom: string;
  required_qty: number | null; required_usd: number | null; required_inr: number | null;
  met_qty: number; met_usd: number; met_inr: number; sb_lines: number; sbs: number; unit_problem: boolean; met: boolean;
}

function numbers<T>(r: Record<string, unknown>, keep: string[]): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(r)) out[k] = keep.includes(k) || typeof v !== "string" ? v : num(v);
  return out as T;
}

export async function getImportLines(authorisationId: number, q?: Queryable): Promise<ImportLineBalance[]> {
  const c = await pool(q);
  const { rows } = await c.query(
    `SELECT id, sl_no, item_name, rm_name, hsn, uom, allowed_qty, allowed_value, be_qty, be_value, be_lines,
            invalidation_qty, used_qty, balance_qty, balance_value, unit_problem
       FROM v2_import_line_balances WHERE authorisation_id = $1 ORDER BY sl_no`,
    [authorisationId],
  );
  return rows.map((r) => numbers<ImportLineBalance>(r, ["item_name", "rm_name", "hsn", "uom"]));
}

export async function getExportLines(authorisationId: number, q?: Queryable): Promise<ExportLineBalance[]> {
  const c = await pool(q);
  const { rows } = await c.query(
    `SELECT id, sl_no, item_name, hsn, uom, required_qty, required_usd, required_inr, met_qty, met_usd, met_inr,
            sb_lines, sbs, unit_problem, met
       FROM v2_export_line_balances WHERE authorisation_id = $1 ORDER BY sl_no`,
    [authorisationId],
  );
  return rows.map((r) => numbers<ExportLineBalance>(r, ["item_name", "hsn", "uom"]));
}

export interface EpcgBlock {
  id: number; company_code: string; authorisation_id: number; licence_no: string; block_no: number;
  from_date: string | null; to_date: string | null; eo_required: number | null; eo_met: number; shortfall: number | null; checked: boolean;
}

export async function getEpcgBlocks(opts: { company?: string; authorisationId?: number } = {}, q?: Queryable): Promise<EpcgBlock[]> {
  const c = await pool(q);
  const args: unknown[] = [];
  const where = [companyFilter(opts.company ?? "ALL", args)];
  if (opts.authorisationId) {
    args.push(opts.authorisationId);
    where.push(`authorisation_id = $${args.length}`);
  }
  const { rows } = await c.query(
    `SELECT id, company_code, authorisation_id, licence_no, block_no, to_char(from_date, 'YYYY-MM-DD') AS from_date,
            to_char(to_date, 'YYYY-MM-DD') AS to_date, eo_required, eo_met, shortfall, checked
       FROM v2_epcg_block_balances WHERE ${where.join(" AND ")} ORDER BY licence_no, block_no`,
    args,
  );
  return rows.map((r) => numbers<EpcgBlock>(r, ["company_code", "licence_no", "from_date", "to_date"]));
}

export interface ScripBalance {
  id: number; company_code: string; scrip_no: string; benefit: string; claim_id: number | null;
  issued_on: string | null; expires_on: string | null; duty_credit: number | null; used: number; balance: number;
  status: string; is_final: boolean; checked: boolean;
}

export async function getScrips(opts: { company?: string; checked?: boolean } = {}, q?: Queryable): Promise<ScripBalance[]> {
  const c = await pool(q);
  const args: unknown[] = [];
  const where = [companyFilter(opts.company ?? "ALL", args)];
  if (opts.checked !== undefined) where.push(opts.checked ? "checked" : "NOT checked");
  const { rows } = await c.query(
    `SELECT id, company_code, scrip_no, benefit, claim_id, to_char(issued_on, 'YYYY-MM-DD') AS issued_on,
            to_char(expires_on, 'YYYY-MM-DD') AS expires_on, duty_credit, used, balance, status, is_final, checked
       FROM v2_scrip_balances WHERE ${where.join(" AND ")} ORDER BY is_final, balance <= 0, expires_on NULLS LAST`,
    args,
  );
  return rows.map((r) => numbers<ScripBalance>(r, ["company_code", "scrip_no", "benefit", "issued_on", "expires_on", "status"]));
}

/** Drawback / RoDTEP position: pending to claim, claimed, sanctioned, credited (checked SBs + claims). */
export interface BenefitSummary {
  benefit: "DRAWBACK" | "RODTEP";
  pending_to_claim: number;
  claimed: number;
  claimed_amount: number;
  sanctioned: number;
  sanctioned_amount: number;
  credited: number;
  credited_amount: number;
  /** SBs whose claim exists but is still awaiting check. */
  claims_awaiting_check: number;
}

export async function getBenefitSummary(company = "ALL", q?: Queryable): Promise<BenefitSummary[]> {
  const c = await pool(q);
  const args: unknown[] = [];
  const where = companyFilter(company, args);
  // A claim that is not checked yet does not count: its SB stays "pending to claim".
  const { rows } = await c.query(
    `WITH s AS (
       SELECT benefit, CASE WHEN claim_checked THEN status ELSE 'SB filed' END AS st,
              claim_checked, claim_id, claim_amount, sanctioned_amount, credited_amount
         FROM v2_benefit_status WHERE sb_checked AND ${where})
     SELECT b.benefit,
            count(s.*) FILTER (WHERE s.st = 'SB filed') AS pending_to_claim,
            count(s.*) FILTER (WHERE s.st = 'Claimed') AS claimed,
            coalesce(sum(s.claim_amount) FILTER (WHERE s.st = 'Claimed'), 0) AS claimed_amount,
            count(s.*) FILTER (WHERE s.st = 'Sanctioned') AS sanctioned,
            coalesce(sum(s.sanctioned_amount) FILTER (WHERE s.st = 'Sanctioned'), 0) AS sanctioned_amount,
            count(s.*) FILTER (WHERE s.st IN ('Credited', 'Scrip generated', 'Used against BE', 'Fully used')) AS credited,
            coalesce(sum(s.credited_amount) FILTER (WHERE s.st IN ('Credited', 'Scrip generated', 'Used against BE', 'Fully used')), 0) AS credited_amount,
            count(s.*) FILTER (WHERE s.claim_id IS NOT NULL AND NOT s.claim_checked) AS claims_awaiting_check
       FROM (VALUES ('DRAWBACK'), ('RODTEP')) b(benefit)
       LEFT JOIN s ON s.benefit = b.benefit
      GROUP BY b.benefit ORDER BY b.benefit`,
    args,
  );
  return rows.map((r) => numbers<BenefitSummary>(r, ["benefit"]));
}

export interface BrcSummary {
  open: number;
  due_amount_by_currency: { currency: string; amount: number }[];
  due_in_60: number;
  overdue: number;
}

export async function getBrcSummary(company = "ALL", q?: Queryable): Promise<BrcSummary> {
  const c = await pool(q);
  const args: unknown[] = [];
  const where = companyFilter(company, args);
  const { rows } = await c.query(
    `SELECT currency, count(*) AS n, sum(due_amount) AS amount,
            count(*) FILTER (WHERE due_on < v2_today()) AS overdue,
            count(*) FILTER (WHERE due_on >= v2_today() AND due_on <= v2_today() + coalesce(v2_rule('alert_far_days'), 0)::int) AS soon
       FROM v2_brc_balances WHERE checked AND NOT is_final AND due_amount > 0 AND ${where}
      GROUP BY currency ORDER BY currency`,
    args,
  );
  return {
    open: rows.reduce((s, r) => s + Number(r.n), 0),
    due_amount_by_currency: rows.map((r) => ({ currency: r.currency, amount: Number(r.amount) })),
    due_in_60: rows.reduce((s, r) => s + Number(r.soon), 0),
    overdue: rows.reduce((s, r) => s + Number(r.overdue), 0),
  };
}
