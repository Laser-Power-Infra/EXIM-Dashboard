/**
 * Shared by every v2 feed (ERP, DGFT, ICEGATE, Smartsheet): who may start a run, the run log
 * (feed_runs), the review list (feed_review) and the one rule of every feed: a fetched value
 * never silently overwrites a checked value.
 */
import type { PoolClient } from "pg";
import { db } from "@/lib/db";
import { can, currentUser } from "@/lib/v2/roles";

export type FeedKey = "erp" | "dgft" | "icegate" | "smartsheet";

/** The user written in the audit log for changes a feed makes. */
export const feedUser = (feed: FeedKey) => `feed:${feed}`;

export class NotAllowedError extends Error {}

/**
 * A run may be started by the scheduler (header x-api-key = SYNC_API_KEY) or by an admin.
 * Returns the name to log the run under.
 */
export async function requireSchedulerOrAdmin(request: Request): Promise<string> {
  const key = process.env.SYNC_API_KEY;
  if (key && request.headers.get("x-api-key") === key) return "scheduler";
  const user = await currentUser();
  if (user.email && user.roles.includes("admin")) return user.email;
  throw new NotAllowedError("Only the scheduler (x-api-key) or an admin can start a feed run.");
}

/** Standard JSON answer for the run routes. */
export function runError(err: unknown): Response {
  if (err instanceof NotAllowedError) return Response.json({ ok: false, error: err.message }, { status: 403 });
  return Response.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, { status: 500 });
}

export { can, currentUser };

// ---------- run log ------------------------------------------------------------------------------------

export async function startRun(feed: FeedKey, company: string | null): Promise<number> {
  const pool = await db();
  const { rows } = await pool.query<{ id: string }>(
    "INSERT INTO feed_runs (feed, company_code) VALUES ($1, $2) RETURNING id",
    [feed, company],
  );
  return Number(rows[0].id);
}

export async function finishRun(id: number, ok: boolean, counts: unknown, error: string | null): Promise<void> {
  const pool = await db();
  await pool.query("UPDATE feed_runs SET finished_at = now(), ok = $2, counts = $3, error = $4 WHERE id = $1", [
    id,
    ok,
    JSON.stringify(counts ?? {}),
    error,
  ]);
}

// ---------- values -------------------------------------------------------------------------------------

export type FieldType = "text" | "number" | "date";
export type Value = string | number | null;

/** "2026-03-19", "19/03/2026", "05 OCT 2026", "05-Nov-2026" -> "2026-03-19"; null when not a date. */
export function toIsoDate(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : localDay(raw);
  const v = String(raw).trim();
  if (!v) return null;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(v);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[-\s/.]([A-Za-z]{3,9})[-\s/.,]+(\d{2}|\d{4})$/.exec(v);
  if (m) {
    const mon = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase());
    if (mon >= 0) return iso(year(m[3]), mon + 1, +m[1]);
  }
  m = /^(\d{1,2})[./-](\d{1,2})[./-](\d{2}|\d{4})(\s.*)?$/.exec(v);
  if (m) return iso(year(m[3]), +m[2], +m[1]);
  m = /^(\d{2})(\d{2})(\d{4})$/.exec(v); // ddMMyyyy (DGFT API)
  if (m) return iso(+m[3], +m[2], +m[1]);
  return null;
}
/** pg reads a date column as local midnight: take the local day, not the UTC one. */
const localDay = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const year = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y));
function iso(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1950 || y > 2100) return null;
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null;
}

/** "1,53,465.50", "₹ 1200", "(250)" -> number; null when blank or not a number. */
export function toNumber(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  let v = String(raw).trim().replace(/[,\s₹$€£]/g, "");
  const neg = /^\(.*\)$/.test(v);
  if (neg) v = v.slice(1, -1);
  if (!/^-?\d*\.?\d+$/.test(v)) return null;
  const n = Number(v);
  return Number.isFinite(n) ? (neg ? -n : n) : null;
}

export function toText(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  const v = String(raw).replace(/\s+/g, " ").trim();
  return v === "" || /^(-|--|NA|N\.A\.?|N\/A|NIL|NULL|#N\/A)$/i.test(v) ? null : v;
}

export function coerce(type: FieldType, raw: unknown): Value {
  if (type === "number") return toNumber(raw);
  if (type === "date") return toIsoDate(raw);
  return toText(raw);
}

/** How a stored value is shown in the review list. */
export function show(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return localDay(v);
  return String(v);
}

/** Equal for the feed's purpose: numbers within half a paisa, dates by day, text ignoring case and spaces. */
export function same(type: FieldType, a: unknown, b: unknown): boolean {
  if (type === "number") {
    const x = toNumber(a);
    const y = toNumber(b);
    if (x === null || y === null) return x === y;
    return Math.abs(x - y) < 0.005;
  }
  if (type === "date") return toIsoDate(a) === toIsoDate(b);
  const x = toText(a);
  const y = toText(b);
  return (x ?? "").toUpperCase().replace(/\s+/g, " ") === (y ?? "").toUpperCase().replace(/\s+/g, " ");
}

// ---------- review list -------------------------------------------------------------------------------

export interface ReviewInput {
  feed: FeedKey;
  company: string | null;
  table: string;
  id: number;
  key: string;
  field: string;
  appValue: unknown;
  fetchedValue: unknown;
}

/**
 * Puts a difference on the review list. One open row per record + field: a newer fetched value
 * replaces the open one; a value already rejected is not raised again.
 * Returns true when a row was added or changed.
 */
export async function raiseReview(c: PoolClient, r: ReviewInput): Promise<boolean> {
  const fetched = show(r.fetchedValue);
  const app = show(r.appValue);
  const { rows } = await c.query<{ id: string; decision: string | null; fetched_value: string | null }>(
    `SELECT id, decision, fetched_value FROM feed_review
      WHERE entity_table = $1 AND entity_id = $2 AND field = $3 AND (decision IS NULL OR (decision = 'rejected' AND fetched_value IS NOT DISTINCT FROM $4))
      ORDER BY decision NULLS FIRST, id DESC LIMIT 1`,
    [r.table, r.id, r.field, fetched],
  );
  const open = rows[0];
  if (open?.decision === "rejected") return false;
  if (open) {
    if (open.fetched_value === fetched) return false;
    await c.query("UPDATE feed_review SET fetched_value = $2, app_value = $3, found_at = now() WHERE id = $1", [
      open.id,
      fetched,
      app,
    ]);
    return true;
  }
  await c.query(
    `INSERT INTO feed_review (feed, company_code, entity_table, entity_id, key_value, field, app_value, fetched_value)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [r.feed, r.company, r.table, r.id, r.key, r.field, app, fetched],
  );
  return true;
}

/** Closes open reviews of a field once the record already holds the fetched value (fixed by hand). */
export async function closeSettledReview(c: PoolClient, table: string, id: number, field: string): Promise<void> {
  await c.query(
    `UPDATE feed_review SET decision = 'accepted', decided_by = 'system (values now agree)', decided_at = now()
      WHERE entity_table = $1 AND entity_id = $2 AND field = $3 AND decision IS NULL`,
    [table, id, field],
  );
}

// ---------- upsert with the review rule ---------------------------------------------------------------

export interface Counts {
  inserted: number;
  updated: number;
  unchanged: number;
  review: number;
  skipped: number;
  [k: string]: number;
}
export const zeroCounts = (): Counts => ({ inserted: 0, updated: 0, unchanged: 0, review: 0, skipped: 0 });

export interface FieldSpec {
  type: FieldType;
  /** Only fill when the app value is blank; never compare (links such as PO no on a BE line). */
  fillOnly?: boolean;
}

export interface UpsertInput {
  feed: FeedKey;
  table: string;
  company: string;
  /** Key column(s) and value(s) that find the existing record (within the company). */
  match: Record<string, Value>;
  /** Shown in the review list. */
  keyLabel: string;
  /** Fetched values by column; null/undefined values are ignored (a blank never erases). */
  values: Record<string, Value | undefined>;
  fields: Record<string, FieldSpec>;
  /** Extra columns set only on insert (source, record_status…). */
  insertOnly?: Record<string, Value | string[]>;
  /** May a new record be created? */
  canInsert: boolean;
  /**
   * Is this existing record protected? Default: record_status = 'checked' for module tables.
   * Protected records never change: every difference goes to the review list.
   */
  isProtected?: (row: Record<string, unknown>) => boolean | Promise<boolean>;
  /** Protected records still get blank fields filled (masters: a blank is not an app value). */
  fillBlanks?: boolean;
}

// Table and column names come only from code in lib/v2/feeds, never from a request.
const ident = (s: string) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw new Error(`Bad identifier ${s}`);
  return `"${s}"`;
};

/**
 * Finds the record by its key. New -> insert (when allowed). Existing and not protected -> update
 * the fields that differ. Existing and protected -> each difference goes to the review list.
 */
export async function upsertFetched(c: PoolClient, u: UpsertInput, counts: Counts): Promise<number | null> {
  const keyCols = Object.keys(u.match);
  const where = keyCols.map((k, i) => `${ident(k)} = $${i + 2}`).join(" AND ");
  const { rows } = await c.query<Record<string, unknown>>(
    `SELECT * FROM ${ident(u.table)} WHERE company_code = $1 AND ${where} ORDER BY id LIMIT 2`,
    [u.company, ...keyCols.map((k) => u.match[k])],
  );
  const present = Object.entries(u.values).filter(([, v]) => v !== null && v !== undefined) as [string, Value][];

  if (rows.length === 0) {
    if (!u.canInsert) {
      counts.skipped++;
      return null;
    }
    const cols: Record<string, unknown> = { company_code: u.company, ...u.match, ...Object.fromEntries(present), ...u.insertOnly };
    const names = Object.keys(cols);
    const ins = await c.query<{ id: string }>(
      `INSERT INTO ${ident(u.table)} (${names.map(ident).join(", ")}) VALUES (${names.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id`,
      names.map((n) => cols[n]),
    );
    counts.inserted++;
    return Number(ins.rows[0].id);
  }
  if (rows.length > 1) {
    // Two records answer to the same key (e.g. the same BE no on two dates): do not guess.
    counts.skipped++;
    counts.ambiguous = (counts.ambiguous ?? 0) + 1;
    return null;
  }

  const row = rows[0];
  const id = Number(row.id);
  const isProtected = u.isProtected ?? ((r) => r.record_status === "checked");
  const protectedRow = await isProtected(row);
  const changes: Record<string, Value> = {};
  let reviews = 0;
  for (const [col, value] of present) {
    const spec = u.fields[col];
    if (!spec) continue;
    const current = row[col];
    const blank = current === null || current === undefined || (typeof current === "string" && current.trim() === "");
    if (spec.fillOnly) {
      if (blank) changes[col] = value;
      else if (!same(spec.type, current, value) && protectedRow) {
        if (await raiseReview(c, { feed: u.feed, company: u.company, table: u.table, id, key: u.keyLabel, field: col, appValue: current, fetchedValue: value })) reviews++;
      }
      continue;
    }
    if (same(spec.type, current, value)) {
      if (protectedRow) await closeSettledReview(c, u.table, id, col);
      continue;
    }
    if (protectedRow && !(blank && u.fillBlanks)) {
      if (await raiseReview(c, { feed: u.feed, company: u.company, table: u.table, id, key: u.keyLabel, field: col, appValue: current, fetchedValue: value })) reviews++;
    } else {
      changes[col] = value;
    }
  }
  const names = Object.keys(changes);
  if (names.length > 0) {
    await c.query(
      `UPDATE ${ident(u.table)} SET ${names.map((n, i) => `${ident(n)} = $${i + 2}`).join(", ")} WHERE id = $1`,
      [id, ...names.map((n) => changes[n])],
    );
    counts.updated++;
  } else if (reviews === 0) {
    counts.unchanged++;
  }
  counts.review += reviews;
  return id;
}

/**
 * Has anyone other than this feed changed the record since it was created? Masters fed from ERP
 * (items, parties) keep app edits: once a person edited the row, ERP differences go to review.
 */
export async function editedInApp(c: PoolClient, table: string, id: number, feed: FeedKey): Promise<boolean> {
  const { rowCount } = await c.query(
    `SELECT 1 FROM audit_log WHERE table_name = $1 AND row_id = $2 AND user_email <> $3 AND action IN ('INSERT','UPDATE') LIMIT 1`,
    [table, String(id), feedUser(feed)],
  );
  return (rowCount ?? 0) > 0;
}

/** Indian financial year of an ISO date: "2025-26". */
export function financialYear(isoDate: string | null): string | null {
  if (!isoDate) return null;
  const y = Number(isoDate.slice(0, 4));
  const m = Number(isoDate.slice(5, 7));
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}
