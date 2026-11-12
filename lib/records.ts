import { db } from "./db";
import { ALL_COMPANIES } from "./queries";

export interface SheetRecord {
  id: string;
  rowNo: number;
  company: string | null;
  licenceNo: string | null;
  arn: string | null;
  beNo: string | null;
  sbNo: string | null;
  /** Cells in the tab's column order. */
  cells: string[];
  /** A cell by column name (case-insensitive); "" when the tab has no such column. */
  get(column: string): string;
}

export interface SheetTab {
  columns: string[];
  records: SheetRecord[];
}

/**
 * One synced sheet tab as records, for feature pages that compute over it.
 * `company` is a company code or ALL_COMPANIES; shared master rows always come back.
 */
export async function loadTab(tabKey: string, company: string = ALL_COMPANIES): Promise<SheetTab> {
  const pool = await db();
  const state = await pool.query<{ columns: string[] }>(
    "SELECT columns FROM exim_tabs WHERE tab_key = $1",
    [tabKey],
  );
  const columns = state.rows[0]?.columns ?? [];
  const index = new Map(columns.map((c, i) => [c.toUpperCase(), i]));
  const all = company === ALL_COMPANIES;
  const { rows } = await pool.query<{
    id: string;
    row_no: number;
    company_code: string | null;
    licence_no: string | null;
    arn: string | null;
    be_no: string | null;
    sb_no: string | null;
    data: string[];
  }>(
    `SELECT id, row_no, company_code, licence_no, arn, be_no, sb_no, data FROM exim_records
      WHERE tab_key = $1 AND ${all ? "TRUE" : "(company_code = $2 OR company_code IS NULL)"}
      ORDER BY row_no`,
    all ? [tabKey] : [tabKey, company],
  );
  return {
    columns,
    records: rows.map((r) => ({
      id: r.id,
      rowNo: r.row_no,
      company: r.company_code,
      licenceNo: r.licence_no,
      arn: r.arn,
      beNo: r.be_no,
      sbNo: r.sb_no,
      cells: r.data,
      get: (column: string) => {
        const i = index.get(column.toUpperCase());
        return i === undefined ? "" : (r.data[i] ?? "");
      },
    })),
  };
}
