/** Loading a feed into erp_feed_rows and reading it back. */
import { db } from "../db";
import { ALL_COMPANIES } from "../queries";
import { FEEDS, JOIN_KEYS, type FeedDef, type JoinKey } from "./feeds";
import { FeedError, parseFeed } from "./parse";
import { assertCsvText, csvGrid, fetchFeedGrid } from "./source";

export interface FeedState {
  feed: string;
  source_url: string | null;
  last_sync: Date | null;
  ok: boolean;
  error: string | null;
  warning: string | null;
  row_count: number;
}

export interface FeedLoadResult {
  feed: string;
  ok: boolean;
  rows: number;
  error?: string;
  warning?: string;
}

export async function getFeedStates(): Promise<Map<string, FeedState>> {
  const pool = await db();
  const { rows } = await pool.query<FeedState>(
    "SELECT feed, source_url, last_sync, ok, error, warning, row_count FROM erp_feed_sources",
  );
  return new Map(rows.map((r) => [r.feed, r]));
}

/** Saves or clears (null) a feed's link. Rows already loaded stay. */
export async function setFeedSource(feed: FeedDef, sourceUrl: string | null): Promise<void> {
  const pool = await db();
  await pool.query(
    `INSERT INTO erp_feed_sources (feed, source_url) VALUES ($1, $2)
     ON CONFLICT (feed) DO UPDATE SET source_url = $2, error = NULL, ok = erp_feed_sources.last_sync IS NOT NULL`,
    [feed.key, sourceUrl],
  );
}

const COLUMNS = 4 + JOIN_KEYS.length;

/** Replaces the feed's rows with this grid. A grid that cannot be loaded leaves the old rows. */
async function loadGrid(feed: FeedDef, grid: () => Promise<string[][]>): Promise<FeedLoadResult> {
  const pool = await db();
  try {
    const { rows, warnings } = parseFeed(feed, await grid());
    const warning = warnings.length > 0 ? warnings.join(" ") : null;
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("DELETE FROM erp_feed_rows WHERE feed = $1", [feed.key]);
      const CHUNK = 400;
      for (let i = 0; i < rows.length; i += CHUNK) {
        const part = rows.slice(i, i + CHUNK);
        const values = part
          .map((_, r) => `(${Array.from({ length: COLUMNS }, (_, c) => `$${r * COLUMNS + c + 1}`).join(",")})`)
          .join(",");
        await client.query(
          `INSERT INTO erp_feed_rows (feed,row_no,company_code,${JOIN_KEYS.join(",")},data) VALUES ${values}`,
          part.flatMap((r) => [
            feed.key,
            r.rowNo,
            r.company,
            ...JOIN_KEYS.map((k) => r.keys[k]),
            JSON.stringify(r.data),
          ]),
        );
      }
      await client.query(
        `INSERT INTO erp_feed_sources (feed, last_sync, ok, error, warning, row_count)
         VALUES ($1, now(), true, NULL, $2, $3)
         ON CONFLICT (feed) DO UPDATE SET last_sync = now(), ok = true, error = NULL, warning = $2, row_count = $3`,
        [feed.key, warning, rows.length],
      );
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
    return { feed: feed.key, ok: true, rows: rows.length, ...(warning ? { warning } : {}) };
  } catch (err) {
    // Only FeedError text is written for people; anything else is a fault of ours.
    const error = err instanceof FeedError ? err.message : `Load failed: ${err instanceof Error ? err.message : err}`;
    await pool.query(
      `INSERT INTO erp_feed_sources (feed, ok, error) VALUES ($1, false, $2)
       ON CONFLICT (feed) DO UPDATE SET ok = false, error = $2`,
      [feed.key, error],
    );
    return { feed: feed.key, ok: false, rows: 0, error };
  }
}

/** Reads the feed's saved link and loads it. */
export async function syncFeed(feed: FeedDef): Promise<FeedLoadResult> {
  const source = (await getFeedStates()).get(feed.key)?.source_url;
  if (!source) {
    return { feed: feed.key, ok: false, rows: 0, error: "No link is saved for this feed yet." };
  }
  return loadGrid(feed, () => fetchFeedGrid(source));
}

/** Loads CSV text handed over directly (a manual upload). */
export function uploadFeed(feed: FeedDef, text: string): Promise<FeedLoadResult> {
  return loadGrid(feed, async () => {
    assertCsvText(text);
    return csvGrid(text);
  });
}

/** Every feed that has a link. Feeds without one are left out of the result. */
export async function syncAllFeeds(): Promise<FeedLoadResult[]> {
  const states = await getFeedStates();
  const results: FeedLoadResult[] = [];
  for (const feed of FEEDS) {
    if (states.get(feed.key)?.source_url) results.push(await syncFeed(feed));
  }
  return results;
}

export interface FeedRow {
  rowNo: number;
  company: string | null;
  keys: Record<JoinKey, string | null>;
  data: Record<string, string>;
  /** A cell by the feed's column name; "" when blank. */
  get(column: string): string;
}

/**
 * A feed's rows for the header company. Rows whose company was not recognised
 * belong to no company, so they come back only for ALL_COMPANIES.
 */
export async function loadFeed(feedKey: string, company: string = ALL_COMPANIES): Promise<FeedRow[]> {
  const pool = await db();
  const all = company === ALL_COMPANIES;
  const { rows } = await pool.query<
    { row_no: number; company_code: string | null; data: Record<string, string> } & Record<JoinKey, string | null>
  >(
    `SELECT row_no, company_code, ${JOIN_KEYS.join(", ")}, data FROM erp_feed_rows
      WHERE feed = $1 AND ${all ? "TRUE" : "company_code = $2"} ORDER BY row_no`,
    all ? [feedKey] : [feedKey, company],
  );
  return rows.map((r) => ({
    rowNo: r.row_no,
    company: r.company_code,
    keys: Object.fromEntries(JOIN_KEYS.map((k) => [k, r[k]])) as Record<JoinKey, string | null>,
    data: r.data,
    get: (column: string) => r.data[column] ?? "",
  }));
}
