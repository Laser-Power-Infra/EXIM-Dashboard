import type { PoolClient } from "pg";

/** One synced sheet row (exim_records), read by column name. */
export interface SrcRow {
  tab: string;
  rowNo: number;
  /** The record's company; LASER when the sheet row carries none (shared tabs). */
  company: string;
  licenceNo: string | null;
  arn: string | null;
  beNo: string | null;
  sbNo: string | null;
  /** Cell by column name (case-insensitive); "" when absent. Raw: clean with ./clean. */
  get(column: string): string;
  /** The row keyed by column header (for the exceptions list). */
  data: Record<string, string>;
  /** 'tab#row', stored as source_ref on every record built from it. */
  ref: string;
}

export interface TabStat {
  source: number;
  loaded: number;
  merged: number;
  exceptions: number;
  warnings: number;
  note: string;
}

interface Issue {
  tab: string;
  rowNo: number | null;
  reason: string;
  data: Record<string, string> | null;
  kind: "not_loaded" | "warning";
}

export const DEFAULT_COMPANY = "LASER";

/**
 * State of one migration run. Each source row ends in exactly one outcome: loaded (a record was
 * created from it, or it was merged into one built from another row/tab) or not loaded (an
 * exception with the reason). Warnings are extra notes on loaded rows.
 */
export class MigrationRun {
  private loadedRows = new Map<string, Map<number, "loaded" | "merged">>();
  private issues: Issue[] = [];
  private notes = new Map<string, string[]>();
  readonly rows = new Map<string, SrcRow[]>();

  constructor(
    readonly c: PoolClient,
    readonly runId: number,
  ) {}

  /** All rows of a tab, in sheet order (cached). */
  async tab(tabKey: string): Promise<SrcRow[]> {
    const cached = this.rows.get(tabKey);
    if (cached) return cached;
    const cols = await this.c.query<{ columns: string[] }>("SELECT columns FROM exim_tabs WHERE tab_key = $1", [tabKey]);
    const columns: string[] = cols.rows[0]?.columns ?? [];
    const index = new Map(columns.map((name, i) => [name.toUpperCase(), i]));
    const { rows } = await this.c.query<{
      row_no: number;
      company_code: string | null;
      licence_no: string | null;
      arn: string | null;
      be_no: string | null;
      sb_no: string | null;
      data: string[];
    }>(
      "SELECT row_no, company_code, licence_no, arn, be_no, sb_no, data FROM exim_records WHERE tab_key = $1 ORDER BY row_no",
      [tabKey],
    );
    const out = rows.map((r): SrcRow => {
      const data: Record<string, string> = {};
      columns.forEach((name, i) => {
        const v = r.data[i];
        if (v !== undefined && v !== "") data[name] = v;
      });
      return {
        tab: tabKey,
        rowNo: r.row_no,
        company: r.company_code ?? DEFAULT_COMPANY,
        licenceNo: r.licence_no,
        arn: r.arn,
        beNo: r.be_no,
        sbNo: r.sb_no,
        data,
        ref: `${tabKey}#${r.row_no}`,
        get: (column: string) => {
          const i = index.get(column.toUpperCase());
          return i === undefined ? "" : (r.data[i] ?? "");
        },
      };
    });
    this.rows.set(tabKey, out);
    return out;
  }

  private outcome(tab: string) {
    let m = this.loadedRows.get(tab);
    if (!m) this.loadedRows.set(tab, (m = new Map()));
    return m;
  }

  /** A record was created from this row. */
  loaded(r: SrcRow) {
    this.outcome(r.tab).set(r.rowNo, "loaded");
  }

  /** This row's data went into a record created from another row or tab. */
  merged(r: SrcRow) {
    const m = this.outcome(r.tab);
    if (m.get(r.rowNo) !== "loaded") m.set(r.rowNo, "merged");
  }

  isLoaded(r: SrcRow) {
    return this.outcome(r.tab).has(r.rowNo);
  }

  /** Row not loaded, with the reason. */
  fail(r: SrcRow, reason: string) {
    this.issues.push({ tab: r.tab, rowNo: r.rowNo, reason, data: r.data, kind: "not_loaded" });
  }

  /** Row loaded, but a value was blanked, flagged or repaired. */
  warn(r: SrcRow, reason: string) {
    this.issues.push({ tab: r.tab, rowNo: r.rowNo, reason, data: r.data, kind: "warning" });
  }

  note(tab: string, text: string) {
    const list = this.notes.get(tab) ?? [];
    list.push(text);
    this.notes.set(tab, list);
  }

  /**
   * Final tally. A row that has a "not loaded" reason but was in the end loaded (for example the
   * second of two side-by-side tables loaded) keeps the reason as a warning. A row with no
   * outcome at all is reported, never dropped.
   */
  async finish(tabKeys: string[]): Promise<Map<string, TabStat>> {
    const stats = new Map<string, TabStat>();
    for (const tab of tabKeys) {
      const rows = this.rows.get(tab) ?? (await this.tab(tab));
      const outcome = this.outcome(tab);
      const failed = new Set(this.issues.filter((i) => i.tab === tab && i.kind === "not_loaded").map((i) => i.rowNo));
      for (const r of rows) {
        if (!outcome.has(r.rowNo) && !failed.has(r.rowNo)) {
          this.fail(r, "Not loaded: no rule matched this row");
        }
      }
    }
    for (const i of this.issues) {
      if (i.kind === "not_loaded" && i.rowNo !== null && this.outcome(i.tab).has(i.rowNo)) i.kind = "warning";
    }
    for (const tab of tabKeys) {
      const rows = this.rows.get(tab) ?? [];
      const outcome = this.outcome(tab);
      const mine = this.issues.filter((i) => i.tab === tab);
      stats.set(tab, {
        source: rows.length,
        loaded: outcome.size,
        merged: [...outcome.values()].filter((v) => v === "merged").length,
        exceptions: new Set(mine.filter((i) => i.kind === "not_loaded").map((i) => i.rowNo)).size,
        warnings: new Set(mine.filter((i) => i.kind === "warning").map((i) => i.rowNo)).size,
        note: (this.notes.get(tab) ?? []).join(" "),
      });
    }
    // Write the exceptions list in chunks.
    for (let i = 0; i < this.issues.length; i += 2000) {
      const chunk = this.issues.slice(i, i + 2000);
      await this.c.query(
        `INSERT INTO migration_exceptions (run_id, tab_key, row_no, reason, data, kind)
         SELECT $1, x.tab, x.row_no, x.reason, x.data, x.kind
           FROM jsonb_to_recordset($2::jsonb) AS x(tab text, row_no int, reason text, data jsonb, kind text)`,
        [this.runId, JSON.stringify(chunk.map((c) => ({ tab: c.tab, row_no: c.rowNo, reason: c.reason, data: c.data, kind: c.kind })))],
      );
    }
    return stats;
  }

  /** Top reasons (for the run summary). */
  topReasons(limit = 15) {
    const m = new Map<string, { tab: string; reason: string; kind: string; rows: number }>();
    for (const i of this.issues) {
      const k = `${i.kind}|${i.tab}|${i.reason}`;
      const e = m.get(k) ?? { tab: i.tab, reason: i.reason, kind: i.kind, rows: 0 };
      e.rows++;
      m.set(k, e);
    }
    return [...m.values()].sort((a, b) => b.rows - a.rows).slice(0, limit);
  }
}

type Value = string | number | boolean | null | string[] | undefined;

/**
 * Multi-row INSERT in chunks; returns the new ids in the same order as `rows`.
 * Columns are the union of the rows' keys (fixed names from this module, never user input);
 * a key a row lacks is inserted as NULL, so give NOT NULL columns on every row.
 */
export async function insertMany(
  c: PoolClient,
  table: string,
  rows: Record<string, Value>[],
  returning: string | null = "id",
): Promise<number[]> {
  if (!rows.length) return [];
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const per = Math.max(1, Math.floor(30000 / cols.length));
  const ids: number[] = [];
  for (let i = 0; i < rows.length; i += per) {
    const chunk = rows.slice(i, i + per);
    const params: Value[] = [];
    const values = chunk.map((r) => `(${cols.map((col) => {
      params.push(r[col] === undefined ? null : r[col]);
      return `$${params.length}`;
    }).join(", ")})`);
    const sql = `INSERT INTO ${table} (${cols.join(", ")}) VALUES ${values.join(", ")}${returning ? ` RETURNING ${returning}` : ""}`;
    const res = await c.query(sql, params);
    if (returning) for (const row of res.rows) ids.push(Number(row[returning]));
  }
  return ids;
}
