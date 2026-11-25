/**
 * Smartsheet "LC & BG Requirement" (Laser and GMD): read-only daily sync
 * (POST /api/v2/feeds/smartsheet/run). Needs SMARTSHEET_TOKEN and SMARTSHEET_LC_BG_SHEET_ID.
 *
 * Every row is kept in smartsheet_rows (the raw copy). Rows are split into LC and BG by a
 * type column (or which number column is filled); when their columns fit the v1 LC / BG lists
 * (lib/erp/feeds.ts, shown on /erp), they are loaded there too. A failed read keeps the last rows.
 */
import { db } from "@/lib/db";
import { JOIN_KEYS, feedByKey } from "@/lib/erp/feeds";
import { FeedError, detectFeedCompany, normalizeHeader, parseFeed } from "@/lib/erp/parse";
import { finishRun, startRun } from "./common";

const API = "https://api.smartsheet.com/2.0";

interface SsColumn {
  id: number;
  title: string;
}
interface SsCell {
  columnId: number;
  value?: unknown;
  displayValue?: string;
}
interface SsRow {
  id: number;
  rowNumber: number;
  modifiedAt?: string;
  cells: SsCell[];
}
interface SsSheet {
  name: string;
  columns: SsColumn[];
  rows: SsRow[];
}

export interface SmartsheetResult {
  ok: boolean;
  configured: boolean;
  runId?: number;
  error: string | null;
  counts?: Record<string, unknown>;
}

export const smartsheetConfigured = () => !!(process.env.SMARTSHEET_TOKEN && process.env.SMARTSHEET_LC_BG_SHEET_ID);

async function readSheet(token: string, sheetId: string): Promise<SsSheet> {
  if (!/^\d+$|^[\w-]{10,}$/.test(sheetId)) throw new Error("SMARTSHEET_LC_BG_SHEET_ID is not a sheet id.");
  const res = await fetch(`${API}/sheets/${encodeURIComponent(sheetId)}?include=objectValue`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(60_000),
  });
  if (res.status === 401 || res.status === 403) throw new Error(`Smartsheet refused the token (HTTP ${res.status}). Check SMARTSHEET_TOKEN and that its owner can see the sheet.`);
  if (res.status === 404) throw new Error("Smartsheet has no sheet with that id (HTTP 404). Check SMARTSHEET_LC_BG_SHEET_ID.");
  if (!res.ok) throw new Error(`Smartsheet answered HTTP ${res.status}.`);
  const sheet = (await res.json()) as SsSheet;
  if (!Array.isArray(sheet.columns) || !Array.isArray(sheet.rows)) throw new Error("Smartsheet answer has no columns/rows.");
  return sheet;
}

const cellText = (c: SsCell | undefined) => (c?.displayValue ?? (c?.value === undefined || c?.value === null ? "" : String(c.value))).trim();

/** LC or BG for one row: a type column first, else which number column is filled. */
function kindOf(row: Record<string, string>): "LC" | "BG" | null {
  for (const [h, v] of Object.entries(row)) {
    const n = normalizeHeader(h);
    if (["type", "lcbg", "lcorbg", "requirement", "requirementtype", "instrument", "facility"].includes(n)) {
      const t = v.toUpperCase();
      if (/\bBG\b|GUARANTEE/.test(t)) return "BG";
      if (/\bL\/?C\b|CREDIT/.test(t)) return "LC";
    }
  }
  const filled = (re: RegExp) => Object.entries(row).some(([h, v]) => re.test(normalizeHeader(h)) && v !== "");
  if (filled(/^(bg|bankguarantee|guarantee)(no|ref|refno)?$/)) return "BG";
  if (filled(/^(lc|letterofcredit)(no|ref|refno)?$/)) return "LC";
  return null;
}

export async function runSmartsheetFeed(): Promise<SmartsheetResult> {
  const token = process.env.SMARTSHEET_TOKEN;
  const sheetId = process.env.SMARTSHEET_LC_BG_SHEET_ID;
  if (!token || !sheetId) {
    return {
      ok: false,
      configured: false,
      error: "Smartsheet is not configured: set SMARTSHEET_TOKEN and SMARTSHEET_LC_BG_SHEET_ID on the server. Nothing was read.",
    };
  }
  const runId = await startRun("smartsheet", null);
  try {
    const sheet = await readSheet(token, sheetId);
    const titles = sheet.columns.map((c) => c.title);
    const records = sheet.rows.map((r) => {
      const byCol = new Map(r.cells.map((c) => [c.columnId, c]));
      const data = Object.fromEntries(sheet.columns.map((c) => [c.title, cellText(byCol.get(c.id))]));
      const companyCell = Object.entries(data).find(([h]) => /^(company|companyname|entity|firm|unit)$/.test(normalizeHeader(h)))?.[1] ?? "";
      return {
        id: String(r.id),
        rowNo: r.rowNumber,
        modifiedAt: r.modifiedAt ?? null,
        data,
        company: detectFeedCompany(companyCell) ?? detectFeedCompany(Object.values(data).join(" ")),
        kind: kindOf(data),
      };
    }).filter((r) => Object.values(r.data).some((v) => v !== ""));

    const pool = await db();
    const client = await pool.connect();
    const counts: Record<string, unknown> = {
      sheet: sheet.name,
      rows: records.length,
      lc: records.filter((r) => r.kind === "LC").length,
      bg: records.filter((r) => r.kind === "BG").length,
      unknownKind: records.filter((r) => !r.kind).length,
      noCompany: records.filter((r) => !r.company).length,
    };
    try {
      await client.query("BEGIN");
      await client.query("DELETE FROM smartsheet_rows WHERE sheet_id = $1", [sheetId]);
      for (const r of records) {
        await client.query(
          `INSERT INTO smartsheet_rows (sheet_id, row_id, row_no, company_code, kind, data, modified_at) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [sheetId, r.id, r.rowNo, r.company, r.kind, JSON.stringify(r.data), r.modifiedAt],
        );
      }
      // Into the v1 LC / BG lists when the columns fit; otherwise only the raw copy is kept.
      for (const [kind, feedKey] of [["LC", "lc"], ["BG", "bg"]] as const) {
        const def = feedByKey(feedKey)!;
        const grid = [titles, ...records.filter((r) => r.kind === kind).map((r) => titles.map((t) => r.data[t] ?? ""))];
        if (grid.length < 2) continue;
        try {
          const parsed = parseFeed(def, grid);
          await client.query("SAVEPOINT ss_list");
          await client.query("DELETE FROM erp_feed_rows WHERE feed = $1", [feedKey]);
          for (const row of parsed.rows) {
            await client.query(
              `INSERT INTO erp_feed_rows (feed,row_no,company_code,${JOIN_KEYS.join(",")},data) VALUES ($1,$2,$3,${JOIN_KEYS.map((_, i) => `$${i + 4}`).join(",")},$${JOIN_KEYS.length + 4})`,
              [feedKey, row.rowNo, row.company, ...JOIN_KEYS.map((k) => row.keys[k]), JSON.stringify(row.data)],
            );
          }
          await client.query(
            `INSERT INTO erp_feed_sources (feed, last_sync, ok, error, warning, row_count) VALUES ($1, now(), true, NULL, $2, $3)
             ON CONFLICT (feed) DO UPDATE SET last_sync = now(), ok = true, error = NULL, warning = $2, row_count = $3`,
            [feedKey, `From Smartsheet “${sheet.name}”. ${parsed.warnings.join(" ")}`.trim(), parsed.rows.length],
          );
          await client.query("RELEASE SAVEPOINT ss_list");
          counts[`${feedKey}List`] = parsed.rows.length;
        } catch (err) {
          if (!(err instanceof FeedError)) {
            await client.query("ROLLBACK TO SAVEPOINT ss_list").catch(() => undefined);
            throw err;
          }
          counts[`${feedKey}List`] = `kept in smartsheet_rows only: ${err.message}`;
        }
      }
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
    await finishRun(runId, true, counts, null);
    return { ok: true, configured: true, runId, error: null, counts };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    await finishRun(runId, false, {}, error);
    return { ok: false, configured: true, runId, error };
  }
}
