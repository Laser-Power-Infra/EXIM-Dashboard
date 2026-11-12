import { cookies } from "next/headers";
import { COMPANY_COOKIE, SESSION_COOKIE, readSession } from "./auth";
import { db } from "./db";
import { KEY_COLUMN, type KeyKind } from "./tabs";

export interface Company {
  code: string;
  name: string;
  iec: string;
}

export const ALL_COMPANIES = "ALL";

export async function getCompanies(): Promise<Company[]> {
  const pool = await db();
  return (await pool.query<Company>("SELECT code, name, iec FROM companies ORDER BY sort, code")).rows;
}

/** The company picked in the header switch, or ALL. */
export async function getCurrentCompany(companies: Company[]): Promise<string> {
  const picked = (await cookies()).get(COMPANY_COOKIE)?.value;
  return companies.some((c) => c.code === picked) ? picked! : ALL_COMPANIES;
}

export async function getSessionEmail(): Promise<string | null> {
  return readSession((await cookies()).get(SESSION_COOKIE)?.value);
}

/** Shared master data (no company) shows under every company. */
const companyWhere = (company: string, param: number) =>
  company === ALL_COMPANIES ? "TRUE" : `(company_code = $${param} OR company_code IS NULL)`;
const companyArgs = (company: string) => (company === ALL_COMPANIES ? [] : [company]);

export interface TabState {
  tab_key: string;
  columns: string[];
  row_count: number;
  last_sync: Date | null;
  ok: boolean;
  error: string | null;
}

export async function getTabStates(): Promise<Map<string, TabState>> {
  const pool = await db();
  const { rows } = await pool.query<TabState>(
    "SELECT tab_key, columns, row_count, last_sync, ok, error FROM exim_tabs",
  );
  return new Map(rows.map((r) => [r.tab_key, r]));
}

export async function getTabCounts(company: string): Promise<Map<string, number>> {
  const pool = await db();
  const { rows } = await pool.query<{ tab_key: string; n: string }>(
    `SELECT tab_key, count(*) AS n FROM exim_records WHERE ${companyWhere(company, 1)} GROUP BY tab_key`,
    companyArgs(company),
  );
  return new Map(rows.map((r) => [r.tab_key, Number(r.n)]));
}

export async function getKeyCounts(company: string): Promise<Record<KeyKind, number>> {
  const pool = await db();
  const { rows } = await pool.query<Record<KeyKind, string>>(
    `SELECT count(DISTINCT licence_no) AS licence, count(DISTINCT arn) AS arn,
            count(DISTINCT be_no) AS be, count(DISTINCT sb_no) AS sb
       FROM exim_records WHERE ${companyWhere(company, 1)}`,
    companyArgs(company),
  );
  const r = rows[0];
  return { licence: Number(r.licence), arn: Number(r.arn), be: Number(r.be), sb: Number(r.sb) };
}

export async function getLastSync(): Promise<{ finished_at: Date; ok: boolean } | null> {
  const pool = await db();
  const { rows } = await pool.query<{ finished_at: Date; ok: boolean }>(
    "SELECT finished_at, ok FROM sync_log WHERE finished_at IS NOT NULL ORDER BY id DESC LIMIT 1",
  );
  return rows[0] ?? null;
}

export interface RecordRow {
  id: string;
  row_no: number;
  company_code: string | null;
  data: string[];
}

export async function getTabRows(tabKey: string, company: string): Promise<RecordRow[]> {
  const pool = await db();
  const { rows } = await pool.query<RecordRow>(
    `SELECT id, row_no, company_code, data FROM exim_records
      WHERE tab_key = $1 AND ${companyWhere(company, 2)} ORDER BY row_no`,
    [tabKey, ...companyArgs(company)],
  );
  return rows;
}

export interface LinkedRow extends RecordRow {
  tab_key: string;
}

/** Every record, in any tab, carrying this document number. */
export async function getLinkedRows(kind: KeyKind, value: string): Promise<LinkedRow[]> {
  const pool = await db();
  const { rows } = await pool.query<LinkedRow>(
    `SELECT id, tab_key, row_no, company_code, data FROM exim_records
      WHERE ${KEY_COLUMN[kind]} = $1 ORDER BY tab_key, row_no`,
    [value],
  );
  return rows;
}
