import { createHash } from "node:crypto";
import { parseCsv } from "./csv";
import { db } from "./db";
import { normalizeKey } from "./keys";
import { HIDDEN_COLUMN, KEY_KINDS, TABS, type KeyKind, type TabDef } from "./tabs";

const SHEET_ID = process.env.EXIM_SHEET_ID || "1eDJnYE2j4L-uDWdazdgLreonqigJXtPAIUmBIKI7-1c";

export interface TabSyncResult {
  key: string;
  ok: boolean;
  rows: number;
  error?: string;
}

const FILLER = new Set(["", "FALSE", "TRUE", "0", "0.00", "#N/A", "#REF!", "NA"]);

const clean = (s: string) => s.replace(/\s+/g, " ").trim();

/** Column names: trimmed, blanks named by position, repeats numbered. */
export function buildColumns(header: string[], width: number): string[] {
  const seen = new Map<string, number>();
  const out: string[] = [];
  for (let i = 0; i < width; i++) {
    let name = clean(header[i] ?? "");
    // ALL APPLICATION's licence column has a stray licence number typed into its header.
    if (/^ADVANCE LICENSE NO\S/i.test(name)) name = "ADVANCE LICENSE NO";
    if (!name) name = `Column ${i + 1}`;
    const n = (seen.get(name.toUpperCase()) ?? 0) + 1;
    seen.set(name.toUpperCase(), n);
    out.push(n > 1 ? `${name} (${n})` : name);
  }
  return out;
}

/** Which company a row belongs to, from the text of its company column. */
export function detectCompany(text: string): string {
  const t = text.toUpperCase();
  if (/DAILMER|DAIMLER/.test(t)) return "DAILMER";
  if (/DALUI|\bG\.?\s?M\.?\s?D\b/.test(t)) return "GMD";
  return "LASER";
}

async function fetchTab(tab: TabDef): Promise<string[][]> {
  const url = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=csv&gid=${tab.gid}`;
  const res = await fetch(url, { redirect: "follow", cache: "no-store" });
  if (!res.ok) throw new Error(`Sheet returned ${res.status}`);
  const text = await res.text();
  if (/^\s*<(!doctype|html)/i.test(text)) {
    throw new Error("Sheet is not shared as anyone-with-the-link can view");
  }
  return parseCsv(text);
}

const find = (columns: string[], name?: string) =>
  name ? columns.findIndex((c) => c.toUpperCase() === name.toUpperCase()) : -1;

async function syncTab(tab: TabDef): Promise<TabSyncResult> {
  const pool = await db();
  try {
    const grid = await fetchTab(tab);
    const headerRow = tab.headerRow ?? 0;
    const width = grid.reduce((w, r) => Math.max(w, r.length), 0);
    const allColumns = buildColumns(grid[headerRow] ?? [], width);

    // Columns with no name and no data are sheet padding.
    const keep = allColumns
      .map((name, i) => ({ name, i }))
      .filter(
        (c) =>
          !HIDDEN_COLUMN.test(c.name) &&
          (!/^Column \d+$/.test(c.name) ||
            grid.some((r, ri) => ri > headerRow && (r[c.i] ?? "").trim() !== "")),
      );
    const columns = keep.map((c) => c.name);

    const keyIndex = {} as Record<KeyKind, number>;
    for (const kind of KEY_KINDS) {
      const name = tab.keys?.[kind];
      keyIndex[kind] = find(columns, name);
      // An empty tab has no header to check against.
      if (name && keyIndex[kind] < 0 && grid.length > headerRow) {
        throw new Error(`Column "${name}" not found (sheet header changed?)`);
      }
    }
    const companyIndex = find(columns, tab.companyColumn);

    const overrides = new Map<string, string>(
      (
        await pool.query<{ row_hash: string; company_code: string }>(
          "SELECT row_hash, company_code FROM company_overrides WHERE tab_key = $1",
          [tab.key],
        )
      ).rows.map((r) => [r.row_hash, r.company_code]),
    );

    const records: unknown[][] = [];
    for (let ri = headerRow + 1; ri < grid.length; ri++) {
      const cells = keep.map((c) => (grid[ri][c.i] ?? "").trim());
      // Rows holding only a dragged-down formula or checkbox are not records.
      if (cells.every((c) => FILLER.has(c))) continue;
      const hash = createHash("sha1").update(JSON.stringify(cells)).digest("hex");
      const company = tab.shared
        ? null
        : (overrides.get(hash) ?? detectCompany(companyIndex >= 0 ? cells[companyIndex] : ""));
      const key = (k: KeyKind) => (keyIndex[k] >= 0 ? normalizeKey(k, cells[keyIndex[k]]) : null);
      records.push([
        tab.key,
        ri + 1, // the row number as the sheet shows it
        hash,
        company,
        key("licence"),
        key("arn"),
        key("be"),
        key("sb"),
        JSON.stringify(cells),
      ]);
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("DELETE FROM exim_records WHERE tab_key = $1", [tab.key]);
      const CHUNK = 400;
      for (let i = 0; i < records.length; i += CHUNK) {
        const part = records.slice(i, i + CHUNK);
        const values = part
          .map((_, r) => `(${Array.from({ length: 9 }, (_, c) => `$${r * 9 + c + 1}`).join(",")})`)
          .join(",");
        await client.query(
          `INSERT INTO exim_records (tab_key,row_no,row_hash,company_code,licence_no,arn,be_no,sb_no,data) VALUES ${values}`,
          part.flat(),
        );
      }
      await client.query(
        `INSERT INTO exim_tabs (tab_key, columns, row_count, last_sync, ok, error)
         VALUES ($1, $2, $3, now(), true, NULL)
         ON CONFLICT (tab_key) DO UPDATE SET columns = $2, row_count = $3, last_sync = now(), ok = true, error = NULL`,
        [tab.key, JSON.stringify(columns), records.length],
      );
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
    return { key: tab.key, ok: true, rows: records.length };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    // Keep the rows of the last good sync; only record that this one failed.
    await pool.query(
      `INSERT INTO exim_tabs (tab_key, ok, error) VALUES ($1, false, $2)
       ON CONFLICT (tab_key) DO UPDATE SET ok = false, error = $2`,
      [tab.key, error],
    );
    return { key: tab.key, ok: false, rows: 0, error };
  }
}

/** Re-reads every tab. A tab that fails keeps its previous rows. */
export async function syncAll(triggeredBy: string): Promise<TabSyncResult[]> {
  const pool = await db();
  const log = await pool.query<{ id: string }>(
    "INSERT INTO sync_log (triggered_by) VALUES ($1) RETURNING id",
    [triggeredBy],
  );
  const results: TabSyncResult[] = [];
  // A few at a time: Google throttles a burst of exports.
  const queue = [...TABS];
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let tab = queue.shift(); tab; tab = queue.shift()) results.push(await syncTab(tab));
    }),
  );
  await pool.query("UPDATE sync_log SET finished_at = now(), ok = $2, detail = $3 WHERE id = $1", [
    log.rows[0].id,
    results.every((r) => r.ok),
    JSON.stringify(results),
  ]);
  return results;
}
