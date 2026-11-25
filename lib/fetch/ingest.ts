import { parseCsv } from "@/lib/csv";
import { db } from "@/lib/db";
import {
  datasetByKey,
  FETCH_DATASETS,
  looseName,
  matchField,
  normalizeItemKey,
  PORTALS,
  type FetchDataset,
  type Portal,
} from "./datasets";

/** A request the caller got wrong: answered with 400 and this message. */
export class FetchInputError extends Error {}

/**
 * "api": rows from an official portal API (DGFT eBRC). "public-enquiry": rows from a portal's
 * no-login, one-document lookup (ICEGATE shipping bill status). Neither says anything about a
 * browser session.
 */
export type FetchSource = "collector" | "manual-upload" | "api" | "public-enquiry";
export type SessionState = "ok" | "login-needed" | "unknown";

const SOURCES: FetchSource[] = ["collector", "manual-upload", "api", "public-enquiry"];
const STATES: SessionState[] = ["ok", "login-needed", "unknown"];
const MAX_ROWS = 50_000;
const MAX_CELL = 2000;

/**
 * Credentials must never reach the database. A scraper or an uploaded report
 * that carries such a column has it dropped here, whatever it holds.
 */
const SECRET_FIELD = /\b(pass(word|wd|code)?|otp|pin|cookies?|tokens?|session( id)?|jsessionid|secret|captcha)\b/;

/** Row counters of a report ("S No.", "Sl no"): they change with the sort order, not with the document. */
const SERIAL_FIELD = /^(s|sl|sr|serial) (no|number)$/;

const clean = (v: string) => v.replace(/\s+/g, " ").trim().slice(0, MAX_CELL);

export function requireDataset(raw: unknown): FetchDataset {
  const d = typeof raw === "string" ? datasetByKey(raw.trim()) : undefined;
  if (!d) {
    throw new FetchInputError(
      `Unknown dataset "${String(raw ?? "")}". Known datasets: ${FETCH_DATASETS.map((x) => x.key).join(", ")}.`,
    );
  }
  return d;
}

export function requirePortal(raw: unknown): Portal {
  const p = PORTALS.find((x) => x.key === String(raw ?? "").trim().toLowerCase());
  if (!p) throw new FetchInputError(`Unknown portal "${String(raw ?? "")}". Use dgft or icegate.`);
  return p.key;
}

/** A company by its code (LASER) or by its IEC. */
export async function requireCompany(raw: unknown): Promise<string> {
  const wanted = String(raw ?? "").trim().toUpperCase();
  const pool = await db();
  const { rows } = await pool.query<{ code: string; iec: string }>("SELECT code, iec FROM companies");
  const hit = wanted && rows.find((c) => c.code.toUpperCase() === wanted || (c.iec && c.iec.toUpperCase() === wanted));
  if (!hit) {
    throw new FetchInputError(
      `Unknown company "${String(raw ?? "")}". Use a company code (${rows.map((c) => c.code).join(", ")}) or its IEC.`,
    );
  }
  return hit.code;
}

function requireSource(raw: unknown): FetchSource {
  const s = String(raw ?? "collector") as FetchSource;
  if (!SOURCES.includes(s)) {
    throw new FetchInputError(`Unknown source "${s}". Use ${SOURCES.join(", ")}.`);
  }
  return s;
}

function optionalDate(raw: unknown, name: string): Date | null {
  if (raw === undefined || raw === null || raw === "") return null;
  const d = new Date(String(raw));
  if (Number.isNaN(d.getTime())) throw new FetchInputError(`${name} is not a date: "${String(raw)}".`);
  return d;
}

/** A row as posted (any header spellings) -> dataset fields. Unknown columns are kept under their own name. */
function mapRow(dataset: FetchDataset, row: unknown): Record<string, string> | null {
  if (!row || typeof row !== "object" || Array.isArray(row)) return null;
  const out: Record<string, string> = {};
  for (const [header, raw] of Object.entries(row as Record<string, unknown>)) {
    if (raw !== null && typeof raw === "object") continue;
    const loose = looseName(header);
    if (SECRET_FIELD.test(loose) || SERIAL_FIELD.test(loose)) continue;
    const name = matchField(dataset, header) ?? clean(header).slice(0, 80);
    if (!name) continue;
    const value = raw === null || raw === undefined ? "" : clean(String(raw));
    if (out[name] === undefined || out[name] === "") out[name] = value;
  }
  return out;
}

export interface IngestResult {
  runId: string;
  dataset: string;
  company: string;
  rowsReceived: number;
  rowsNew: number;
  rowsChanged: number;
  rowsUnchanged: number;
  /** Rows without a usable key; they cannot be stored. */
  rowsSkipped: number;
}

export interface IngestInput {
  portal?: unknown;
  dataset: unknown;
  company: unknown;
  rows: unknown;
  source?: unknown;
  startedAt?: unknown;
}

/** Upserts the rows by key, records what changed field by field, and logs the run. */
export async function ingest(input: IngestInput): Promise<IngestResult> {
  const dataset = requireDataset(input.dataset);
  if (input.portal !== undefined && requirePortal(input.portal) !== dataset.portal) {
    throw new FetchInputError(`Dataset ${dataset.key} belongs to portal ${dataset.portal}, not ${String(input.portal)}.`);
  }
  const source = requireSource(input.source);
  const startedAt = optionalDate(input.startedAt, "startedAt");
  if (!Array.isArray(input.rows)) throw new FetchInputError("rows must be an array of objects.");
  if (input.rows.length > MAX_ROWS) {
    throw new FetchInputError(`Too many rows in one request (${input.rows.length}). Send at most ${MAX_ROWS}.`);
  }
  const company = await requireCompany(input.company);

  // Last row wins when a key repeats within one fetch.
  const incoming = new Map<string, Record<string, string>>();
  let skipped = 0;
  for (const raw of input.rows) {
    const row = mapRow(dataset, raw);
    const key = row ? normalizeItemKey(dataset.keyKind, row[dataset.keyField] ?? "") : null;
    if (!row || !key) {
      skipped++;
      continue;
    }
    incoming.set(key, row);
  }
  if (input.rows.length > 0 && incoming.size === 0) {
    throw new FetchInputError(
      `None of the ${input.rows.length} rows has a usable ${dataset.keyField}. Expected fields: ${dataset.fields.map((f) => f.name).join(", ")}.`,
    );
  }

  const pool = await db();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const run = await client.query<{ id: string }>(
      `INSERT INTO fetch_runs (portal, dataset, company_code, started_at, finished_at, ok, source)
       VALUES ($1, $2, $3, COALESCE($4, now()), now(), true, $5) RETURNING id`,
      [dataset.portal, dataset.key, company, startedAt, source],
    );
    const runId = run.rows[0].id;

    const keys = [...incoming.keys()];
    const existing = await client.query<{ id: string; key: string; data: Record<string, string> }>(
      `SELECT id, key, data FROM fetch_items
        WHERE dataset = $1 AND company_code = $2 AND key = ANY($3::text[]) FOR UPDATE`,
      [dataset.key, company, keys],
    );
    const known = new Map(existing.rows.map((r) => [r.key, r]));

    const newKeys: string[] = [];
    const newData: string[] = [];
    const updIds: string[] = [];
    const updData: string[] = [];
    const updChanged: boolean[] = [];
    const chItem: string[] = [];
    const chField: string[] = [];
    const chOld: (string | null)[] = [];
    const chNew: (string | null)[] = [];
    let changedItems = 0;

    for (const [key, row] of incoming) {
      const old = known.get(key);
      if (!old) {
        newKeys.push(key);
        newData.push(JSON.stringify(row));
        continue;
      }
      // A fetch that leaves a field out (a narrower report) does not erase it.
      const merged = { ...old.data, ...row };
      let changed = false;
      for (const [field, value] of Object.entries(row)) {
        const before = old.data[field] ?? "";
        if (before === value) continue;
        changed = true;
        chItem.push(old.id);
        chField.push(field);
        chOld.push(before);
        chNew.push(value);
      }
      if (changed) changedItems++;
      updIds.push(old.id);
      updData.push(JSON.stringify(merged));
      updChanged.push(changed);
    }

    if (newKeys.length > 0) {
      const inserted = await client.query<{ id: string; key: string }>(
        `INSERT INTO fetch_items (dataset, company_code, key, data)
         SELECT $1, $2, t.k, t.d::jsonb FROM unnest($3::text[], $4::text[]) AS t(k, d)
         ON CONFLICT (dataset, company_code, key) DO UPDATE SET data = EXCLUDED.data, last_seen = now()
         RETURNING id, key`,
        [dataset.key, company, newKeys, newData],
      );
      for (const r of inserted.rows) {
        chItem.push(r.id);
        chField.push("(new)");
        chOld.push(null);
        chNew.push(incoming.get(r.key)?.status ?? "");
      }
    }
    if (updIds.length > 0) {
      await client.query(
        `UPDATE fetch_items i
            SET data = t.d::jsonb, last_seen = now(),
                last_changed = CASE WHEN t.c THEN now() ELSE i.last_changed END
           FROM unnest($1::bigint[], $2::text[], $3::boolean[]) AS t(id, d, c)
          WHERE i.id = t.id`,
        [updIds, updData, updChanged],
      );
    }
    if (chItem.length > 0) {
      await client.query(
        `INSERT INTO fetch_item_changes (item_id, run_id, field, old, new)
         SELECT t.id, $1, t.f, t.o, t.n
           FROM unnest($2::bigint[], $3::text[], $4::text[], $5::text[]) AS t(id, f, o, n)`,
        [runId, chItem, chField, chOld, chNew],
      );
    }
    await client.query(
      `UPDATE fetch_runs SET rows_received = $2, rows_new = $3, rows_changed = $4, rows_skipped = $5
        WHERE id = $1`,
      [runId, input.rows.length, newKeys.length, changedItems, skipped],
    );
    // Rows arriving from the collector prove the browser session works.
    if (source === "collector") await writeSession(client, dataset.portal, company, "ok", "");
    await client.query("COMMIT");

    return {
      runId,
      dataset: dataset.key,
      company,
      rowsReceived: input.rows.length,
      rowsNew: newKeys.length,
      rowsChanged: changedItems,
      rowsUnchanged: updIds.length - changedItems,
      rowsSkipped: skipped,
    };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

type Queryable = { query: (text: string, values?: unknown[]) => Promise<unknown> };

async function writeSession(
  q: Queryable,
  portal: Portal,
  company: string,
  state: SessionState,
  note: string,
): Promise<void> {
  // state_since moves only when the state does: it answers "login needed since when".
  await q.query(
    `INSERT INTO fetch_sessions (portal, company_code, state, note) VALUES ($1, $2, $3, $4)
     ON CONFLICT (portal, company_code) DO UPDATE
        SET state_since = CASE WHEN fetch_sessions.state = EXCLUDED.state THEN fetch_sessions.state_since ELSE now() END,
            state = EXCLUDED.state, note = EXCLUDED.note`,
    [portal, company, state, note],
  );
}

/** The collector reporting whether the logged-in browser session still works. */
export async function reportSession(input: {
  portal: unknown;
  company: unknown;
  state: unknown;
  note?: unknown;
}): Promise<{ portal: Portal; company: string; state: SessionState }> {
  const portal = requirePortal(input.portal);
  const state = String(input.state ?? "") as SessionState;
  if (!STATES.includes(state)) {
    throw new FetchInputError(`Unknown state "${state}". Use ok, login-needed or unknown.`);
  }
  const note = clean(String(input.note ?? "")).slice(0, 500);
  if (SECRET_FIELD.test(looseName(note)) && /[:=]/.test(note)) {
    throw new FetchInputError("The note looks like it carries a credential. Send a plain description only.");
  }
  const company = await requireCompany(input.company);
  await writeSession(await db(), portal, company, state, note);
  return { portal, company, state };
}

/** A fetch that did not produce rows, with why. */
export async function recordFailedRun(input: {
  portal?: unknown;
  dataset: unknown;
  company: unknown;
  error: unknown;
  source?: unknown;
  startedAt?: unknown;
}): Promise<{ runId: string }> {
  const dataset = requireDataset(input.dataset);
  if (input.portal !== undefined && requirePortal(input.portal) !== dataset.portal) {
    throw new FetchInputError(`Dataset ${dataset.key} belongs to portal ${dataset.portal}, not ${String(input.portal)}.`);
  }
  const source = requireSource(input.source);
  const startedAt = optionalDate(input.startedAt, "startedAt");
  const error = clean(String(input.error ?? ""));
  if (!error) throw new FetchInputError("error is required: say why the fetch failed.");
  const company = await requireCompany(input.company);
  const pool = await db();
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO fetch_runs (portal, dataset, company_code, started_at, finished_at, ok, error, source)
     VALUES ($1, $2, $3, COALESCE($4, now()), now(), false, $5, $6) RETURNING id`,
    [dataset.portal, dataset.key, company, startedAt, error, source],
  );
  return { runId: rows[0].id };
}

/** Saves who to ask for a portal login. Contact is an email or a phone number, nothing else. */
export async function saveNominee(input: {
  portal: unknown;
  company: unknown;
  person: unknown;
  contact: unknown;
}): Promise<void> {
  const portal = requirePortal(input.portal);
  const person = clean(String(input.person ?? "")).slice(0, 120);
  const contact = clean(String(input.contact ?? "")).slice(0, 120);
  if (contact && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact) && !/^\+?[\d\s-]{8,16}$/.test(contact)) {
    throw new FetchInputError("Contact must be an email address or a phone number.");
  }
  const company = await requireCompany(input.company);
  const pool = await db();
  await pool.query(
    `INSERT INTO fetch_sessions (portal, company_code, nominated_person, nominated_contact)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (portal, company_code) DO UPDATE
        SET nominated_person = EXCLUDED.nominated_person, nominated_contact = EXCLUDED.nominated_contact`,
    [portal, company, person, contact],
  );
}

/**
 * A report downloaded from the portal by hand, as CSV. Reports often start
 * with title lines, so the header is the first row that names the key field.
 */
export function csvToRows(dataset: FetchDataset, text: string): Record<string, string>[] {
  const grid = parseCsv(text.replace(/^﻿/, "")).filter((r) => r.some((c) => c.trim() !== ""));
  if (grid.length === 0) throw new FetchInputError("The file is empty.");
  const headerAt = grid
    .slice(0, 30)
    .findIndex((r) => r.some((c) => matchField(dataset, c) === dataset.keyField));
  if (headerAt === -1) {
    const keyField = dataset.fields.find((f) => f.name === dataset.keyField);
    throw new FetchInputError(
      `No header row with a "${keyField?.label ?? dataset.keyField}" column in the first 30 lines. ` +
        `Columns this dataset understands: ${dataset.fields.map((f) => f.label).join(", ")}. ` +
        "If the file is an Excel workbook, save it as CSV first.",
    );
  }
  const header = grid[headerAt];
  return grid.slice(headerAt + 1).map((r) => {
    const row: Record<string, string> = {};
    header.forEach((h, i) => {
      if (h.trim() !== "") row[h] = r[i] ?? "";
    });
    return row;
  });
}
