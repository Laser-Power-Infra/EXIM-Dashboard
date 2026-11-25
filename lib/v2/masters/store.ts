import type { PoolClient } from "pg";
import { db } from "@/lib/db";
import { parseCsv } from "@/lib/csv";
import { parseDate } from "@/lib/values";
import { friendlyDbError as dbError, withUser } from "@/lib/v2/tx";

const friendlyDbError = (err: unknown) => dbError(err).replace(/\.\.$/, ".");
import {
  AGENCY_TYPES,
  MASTERS,
  headerToField,
  type FieldDef,
  type MasterDef,
  type Option,
  type OptionMaster,
} from "./defs";

export type Row = Record<string, unknown>;
type Value = string | number | boolean | string[] | null;

const PG_TYPE: Record<FieldDef["type"], string> = {
  text: "text",
  textarea: "text",
  select: "text",
  number: "numeric",
  int: "int",
  bool: "boolean",
  date: "date",
  list: "text[]",
};

const q = (name: string) => `"${name.replace(/"/g, '""')}"`;

/** Select list: dates as YYYY-MM-DD text (no time zone shifts), numerics as numbers. */
function selectList(def: MasterDef): string {
  const cols = def.fields.map((f) =>
    f.type === "date"
      ? `to_char(${q(f.name)}, 'YYYY-MM-DD') AS ${q(f.name)}`
      : f.type === "number"
        ? `${q(f.name)}::float8 AS ${q(f.name)}`
        : q(f.name),
  );
  if (def.idColumn) cols.unshift(`${q(def.idColumn)}::text AS id`);
  if (def.perCompany) cols.unshift("company_code");
  if (def.stamp || def.perCompany) cols.push("updated_by", "updated_at");
  return cols.join(", ");
}

const ORDER: Partial<Record<string, string>> = {
  companies: "sort, code",
  m_parties: "company_code, name, party_type",
  m_items: "company_code, item_code",
  m_uom_conversions: "from_uom, to_uom",
  m_countries: "name",
  m_ports: "code",
  m_agencies: "agency_type, name",
  m_schemes: "code",
  m_rates: "scheme_code, tariff_item, country_group, valid_from",
  m_rules: "key",
  m_status_lists: "list_key, sort, value",
};

/** Every row of a master; per-company masters only for `company` unless it is "ALL". */
export async function listRows(def: MasterDef, company: string): Promise<Row[]> {
  const pool = await db();
  const scoped = def.perCompany && company !== "ALL";
  const { rows } = await pool.query(
    `SELECT ${selectList(def)} FROM ${q(def.table)} ${scoped ? "WHERE company_code = $1" : ""} ORDER BY ${ORDER[def.table] ?? "1"}`,
    scoped ? [company] : [],
  );
  return rows;
}

/** Row identity (from rowKeyOf) -> WHERE clause. */
function keyWhere(def: MasterDef, key: string, from = 1): { sql: string; args: unknown[] } | null {
  if (def.idColumn) {
    if (!/^\d+$/.test(key)) return null;
    return { sql: `${q(def.idColumn)} = $${from}`, args: [key] };
  }
  let parts: unknown;
  try {
    parts = JSON.parse(key);
  } catch {
    return null;
  }
  if (!Array.isArray(parts) || parts.length !== def.naturalKey.length) return null;
  return {
    sql: def.naturalKey.map((k, i) => `${q(k)}::text = $${from + i}`).join(" AND "),
    args: parts.map(String),
  };
}

export async function getRow(def: MasterDef, key: string): Promise<Row | null> {
  const w = keyWhere(def, key);
  if (!w) return null;
  const pool = await db();
  const { rows } = await pool.query(`SELECT ${selectList(def)} FROM ${q(def.table)} WHERE ${w.sql}`, w.args);
  return rows[0] ?? null;
}

// ---------- reading values (form JSON or CSV text) --------------------------------------------------

const BLANKS = new Set(["", "-", "na", "n/a", "n.a", "n.a.", "null", "#n/a"]);

function toIsoDate(raw: string): string | null {
  const v = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const t = parseDate(v);
  return t === null ? null : new Date(t).toISOString().slice(0, 10);
}

/** One field's value from what the user sent: [value] or an error sentence. */
function readField(f: FieldDef, raw: unknown): { value: Value } | { error: string } {
  const blank = raw === null || raw === undefined || (typeof raw === "string" && BLANKS.has(raw.trim().toLowerCase()));
  if (blank) {
    if (f.type === "list") return { value: [] };
    if (f.type === "bool") return { value: false };
    if (f.type === "number" || f.type === "int" || f.type === "date") return { value: null };
    return { value: f.nullable ? null : "" };
  }
  switch (f.type) {
    case "bool": {
      if (typeof raw === "boolean") return { value: raw };
      const s = String(raw).trim().toLowerCase();
      if (["yes", "y", "true", "1", "active", "confirmed"].includes(s)) return { value: true };
      if (["no", "n", "false", "0", "inactive"].includes(s)) return { value: false };
      return { error: `${f.label}: "${raw}" is not yes or no.` };
    }
    case "number":
    case "int": {
      const n = typeof raw === "number" ? raw : Number(String(raw).trim().replace(/,/g, "").replace(/%$/, ""));
      if (!Number.isFinite(n)) return { error: `${f.label}: "${raw}" is not a number.` };
      if (f.type === "int" && !Number.isInteger(n)) return { error: `${f.label}: "${raw}" must be a whole number.` };
      return { value: n };
    }
    case "date": {
      const iso = toIsoDate(String(raw));
      return iso ? { value: iso } : { error: `${f.label}: "${raw}" is not a date (use DD-MMM-YYYY or YYYY-MM-DD).` };
    }
    case "list": {
      const items = Array.isArray(raw) ? raw.map(String) : String(raw).split(/[,;|]/);
      return { value: [...new Set(items.map((s) => s.trim()).filter(Boolean))] };
    }
    default: {
      let s = String(raw).trim();
      if (f.upper) s = s.toUpperCase();
      if (f.type === "select" && f.options) {
        const low = s.toLowerCase();
        const hit = f.options.find((o) => o.value.toLowerCase() === low || o.label.toLowerCase() === low);
        if (!hit) return { error: `${f.label}: "${raw}" is not one of ${f.options.map((o) => o.label).join(", ")}.` };
        s = hit.value;
      }
      if (f.maxLength && s.length > f.maxLength) return { error: `${f.label} is longer than ${f.maxLength} characters.` };
      if (f.pattern && !new RegExp(f.pattern).test(s)) return { error: f.patternHelp ?? `${f.label} has the wrong format.` };
      return { value: s };
    }
  }
}

/** Codes picked from another master must exist there (entry rule 3: no free text). */
async function checkLinks(c: PoolClient, def: MasterDef, values: Record<string, Value>): Promise<string | null> {
  for (const f of def.fields) {
    const v = values[f.name];
    if (!f.optionsFrom || v === null || v === undefined || v === "") continue;
    const target = MASTERS[f.optionsFrom];
    const { rowCount } = await c.query(`SELECT 1 FROM ${q(target.table)} WHERE code = $1`, [v]);
    if (!rowCount) return `${f.label}: "${v}" is not in the ${target.title} master. Add it there first.`;
  }
  return null;
}

async function checkCompany(c: PoolClient, code: unknown): Promise<string | null> {
  if (!code || code === "ALL") return "Company is required: pick one in the form, the CSV, or the header switch.";
  const { rowCount } = await c.query("SELECT 1 FROM companies WHERE code = $1", [code]);
  return rowCount ? null : `Company "${code}" does not exist.`;
}

export type SaveResult = { ok: true; key: string; action: "added" | "updated" | "unchanged" } | { ok: false; error: string };

/**
 * Writes one row. `existing` = WHERE of the row to change (null: insert). Only fields in `values`
 * are written on update. Returns whether anything changed.
 */
async function writeRow(
  c: PoolClient,
  def: MasterDef,
  values: Record<string, Value>,
  existing: { sql: string; args: unknown[] } | null,
): Promise<{ key: string; changed: boolean }> {
  const fieldType = (name: string) =>
    name === "company_code" ? "text" : PG_TYPE[def.fields.find((f) => f.name === name)!.type];
  const names = Object.keys(values);
  const keyExpr = def.idColumn ? "id::text" : `json_build_array(${def.naturalKey.map(q).join(", ")})::text`;
  if (!existing) {
    const cols = [...names];
    const exprs = names.map((n, i) => `$${i + 1}::${fieldType(n)}`);
    if (def.stamp) {
      cols.push("updated_by", "updated_at");
      exprs.push("exim_current_user()", "now()");
    }
    const { rows } = await c.query(
      `INSERT INTO ${q(def.table)} (${cols.map(q).join(", ")}) VALUES (${exprs.join(", ")}) RETURNING ${keyExpr} AS k`,
      names.map((n) => values[n]),
    );
    return { key: rows[0].k, changed: true };
  }
  const n0 = existing.args.length;
  const sets = names.map((n, i) => `${q(n)} = $${n0 + i + 1}::${fieldType(n)}`);
  const diff = names.map((n, i) => `${q(n)} IS DISTINCT FROM $${n0 + i + 1}::${fieldType(n)}`);
  if (def.stamp) sets.push("updated_by = exim_current_user()", "updated_at = now()");
  const res = await c.query(
    `UPDATE ${q(def.table)} SET ${sets.join(", ")} WHERE ${existing.sql} AND (${diff.join(" OR ") || "false"}) RETURNING ${keyExpr} AS k`,
    [...existing.args, ...names.map((n) => values[n])],
  );
  if (res.rowCount) return { key: res.rows[0].k, changed: true };
  const same = await c.query(`SELECT ${keyExpr} AS k FROM ${q(def.table)} WHERE ${existing.sql}`, existing.args);
  return { key: same.rows[0]?.k ?? "", changed: false };
}

/** Reads the sent fields into column values; `partial` keeps only the fields present. */
function readValues(
  def: MasterDef,
  raw: Record<string, unknown>,
  mode: "insert" | "update" | "partial",
): { values: Record<string, Value> } | { error: string } {
  const values: Record<string, Value> = {};
  const errors: string[] = [];
  for (const f of def.fields) {
    if (mode === "update" && f.fixedOnEdit) continue;
    const present = Object.prototype.hasOwnProperty.call(raw, f.name);
    if (!present && mode !== "insert") continue;
    const r = readField(f, raw[f.name]);
    if ("error" in r) {
      errors.push(r.error);
      continue;
    }
    let v = r.value;
    if ((v === null || v === "") && mode === "insert" && f.blankDefault !== undefined) v = f.blankDefault;
    if (!present && mode === "insert" && f.blankDefault !== undefined) v = f.blankDefault;
    if (f.required && (v === null || v === "")) errors.push(`${f.label} is required.`);
    values[f.name] = v;
  }
  return errors.length ? { error: errors.join(" ") } : { values };
}

/** Adds one row from the form. */
export async function createRow(email: string, def: MasterDef, raw: Row, company: string): Promise<SaveResult> {
  const read = readValues(def, raw, "insert");
  if ("error" in read) return { ok: false, error: read.error };
  try {
    return await withUser(email, async (c) => {
      if (def.perCompany) {
        const code = String(raw.company_code ?? "") || company;
        const bad = await checkCompany(c, code);
        if (bad) return { ok: false, error: bad };
        read.values.company_code = code;
      }
      const link = await checkLinks(c, def, read.values);
      if (link) return { ok: false, error: link };
      const w = await writeRow(c, def, read.values, null);
      return { ok: true, key: w.key, action: "added" };
    });
  } catch (err) {
    return { ok: false, error: friendlyDbError(err) };
  }
}

/** Changes one row from the form (fields fixed on edit are left as they are). */
export async function updateRow(email: string, def: MasterDef, key: string, raw: Row): Promise<SaveResult> {
  const where = keyWhere(def, key);
  if (!where) return { ok: false, error: `"${key}" does not identify a ${def.noun}.` };
  const read = readValues(def, raw, "update");
  if ("error" in read) return { ok: false, error: read.error };
  try {
    return await withUser(email, async (c) => {
      const { rowCount } = await c.query(`SELECT 1 FROM ${q(def.table)} WHERE ${where.sql}`, where.args);
      if (!rowCount) return { ok: false, error: `This ${def.noun} does not exist any more.` };
      if (def.perCompany && raw.company_code !== undefined) {
        const bad = await checkCompany(c, raw.company_code);
        if (bad) return { ok: false, error: bad };
        read.values.company_code = String(raw.company_code);
      }
      const link = await checkLinks(c, def, read.values);
      if (link) return { ok: false, error: link };
      const w = await writeRow(c, def, read.values, where);
      return { ok: true, key: w.key, action: w.changed ? "updated" : "unchanged" };
    });
  } catch (err) {
    return { ok: false, error: friendlyDbError(err) };
  }
}

// ---------- CSV import ----------------------------------------------------------------------------

export const IMPORT_MAX_ROWS = 20000;

export interface ImportReport {
  added: number;
  updated: number;
  unchanged: number;
  rejected: { row: number; reason: string }[];
  /** Header name -> field it was read into. */
  mapped: Record<string, string>;
  /** Headers that match no field (their values are not read). */
  ignored: string[];
}

/**
 * Upsert from CSV text: headers are matched to fields by name or label, rows are matched to
 * existing ones on the natural key (+ company), one savepoint per row so a bad row is only rejected.
 */
export async function importCsv(email: string, def: MasterDef, text: string, headerCompany: string): Promise<ImportReport | { error: string }> {
  const table = parseCsv(text.replace(/^﻿/, "")).filter((r) => r.some((c) => c.trim() !== ""));
  if (table.length < 2) return { error: "The file has no data rows under a header row." };
  if (table.length - 1 > IMPORT_MAX_ROWS) return { error: `The file has ${table.length - 1} rows; load at most ${IMPORT_MAX_ROWS} at a time.` };
  const headers = table[0];
  const mapped: Record<string, string> = {};
  const ignored: string[] = [];
  const colOf: { col: number; field: string }[] = [];
  headers.forEach((h, col) => {
    const field = headerToField(def, h);
    if (field && !colOf.some((x) => x.field === field)) {
      mapped[h] = field;
      colOf.push({ col, field });
    } else if (h.trim()) ignored.push(h);
  });
  const missingKeys = def.naturalKey.filter((k) => !colOf.some((x) => x.field === k));
  if (missingKeys.length && !(def.key === "rates" && missingKeys.every((k) => k === "country_group" || k === "valid_from"))) {
    const labels = missingKeys.map((k) => def.fields.find((f) => f.name === k)?.label ?? k);
    return { error: `The header row needs these columns to match rows: ${labels.join(", ")}.` };
  }

  const report: ImportReport = { added: 0, updated: 0, unchanged: 0, rejected: [], mapped, ignored };
  await withUser(email, async (c) => {
    for (let i = 1; i < table.length; i++) {
      const rowNo = i + 1; // spreadsheet row number (header is row 1)
      const raw: Row = {};
      for (const { col, field } of colOf) raw[field] = table[i][col] ?? "";
      const reject = (reason: string) => report.rejected.push({ row: rowNo, reason });
      await c.query("SAVEPOINT r");
      try {
        // Natural key of this row.
        const keyRead = readValues(
          def,
          Object.fromEntries(def.naturalKey.map((k) => [k, raw[k] ?? ""])),
          "partial",
        );
        if ("error" in keyRead) {
          reject(keyRead.error);
          await c.query("ROLLBACK TO SAVEPOINT r");
          continue;
        }
        const keyVals = keyRead.values;
        for (const k of def.naturalKey) {
          if (!(k in keyVals)) keyVals[k] = def.fields.find((f) => f.name === k)?.type === "date" ? null : "";
        }
        const where: string[] = [];
        const args: unknown[] = [];
        if (def.perCompany) {
          const code = String(raw.company_code ?? "").trim().toUpperCase() || headerCompany;
          const bad = await checkCompany(c, code);
          if (bad) {
            reject(bad);
            await c.query("ROLLBACK TO SAVEPOINT r");
            continue;
          }
          raw.company_code = code;
          args.push(code);
          where.push(`company_code = $${args.length}`);
        }
        for (const k of def.naturalKey) {
          const f = def.fields.find((x) => x.name === k)!;
          args.push(keyVals[k]);
          where.push(`${q(k)} IS NOT DISTINCT FROM $${args.length}::${PG_TYPE[f.type]}`);
        }
        const found = await c.query(`SELECT 1 FROM ${q(def.table)} WHERE ${where.join(" AND ")}`, args);
        const exists = !!found.rowCount;
        const body: Row = {};
        for (const { field } of colOf) if (field !== "company_code") body[field] = raw[field];
        const read = readValues(def, body, exists ? "partial" : "insert");
        if ("error" in read) {
          reject(read.error);
          await c.query("ROLLBACK TO SAVEPOINT r");
          continue;
        }
        if (def.perCompany) read.values.company_code = String(raw.company_code);
        const link = await checkLinks(c, def, read.values);
        if (link) {
          reject(link);
          await c.query("ROLLBACK TO SAVEPOINT r");
          continue;
        }
        const w = await writeRow(c, def, read.values, exists ? { sql: where.join(" AND "), args } : null);
        if (!exists) report.added++;
        else if (w.changed) report.updated++;
        else report.unchanged++;
        await c.query("RELEASE SAVEPOINT r");
      } catch (err) {
        await c.query("ROLLBACK TO SAVEPOINT r");
        reject(friendlyDbError(err));
      }
    }
  });
  return report;
}

// ---------- pick-lists ----------------------------------------------------------------------------

export interface OptionQuery {
  company?: string | null;
  q?: string | null;
  list?: string | null;
  type?: string | null;
  limit?: number;
}

const AGENCY_LABEL = Object.fromEntries(AGENCY_TYPES.map((a) => [a.value, a.label]));

/** [{ value, label }] for a dropdown. Company-specific masters follow `company` (ALL/blank: every company). */
export async function options(master: OptionMaster, o: OptionQuery): Promise<Option[] | { error: string }> {
  const pool = await db();
  const args: unknown[] = [];
  const where: string[] = [];
  const arg = (v: unknown) => {
    args.push(v);
    return `$${args.length}`;
  };
  const like = o.q?.trim() ? `%${o.q.trim().replace(/[\\%_]/g, (m) => "\\" + m)}%` : null;
  const company = o.company && o.company !== "ALL" ? o.company.toUpperCase() : null;
  const limit = Math.min(Math.max(o.limit ?? 500, 1), 2000);
  let sql: string;
  let label: (r: Row) => string;
  switch (master) {
    case "parties":
      where.push("active");
      if (company) where.push(`company_code = ${arg(company)}`);
      if (o.type) where.push(`party_type = ${arg(o.type.toLowerCase())}`);
      if (like) where.push(`(name ILIKE ${arg(like)} OR coalesce(erp_code, '') ILIKE $${args.length})`);
      sql = `SELECT id::text AS value, name, party_type, country_code, company_code FROM m_parties WHERE ${where.join(" AND ")} ORDER BY name, party_type`;
      label = (r) => `${r.name} (${r.party_type}${r.country_code ? `, ${r.country_code}` : ""}${company ? "" : `, ${r.company_code}`})`;
      break;
    case "items":
      where.push("active");
      if (company) where.push(`company_code = ${arg(company)}`);
      if (o.type) where.push(`item_type = ${arg(o.type.toUpperCase())}`);
      if (like) where.push(`(item_code ILIKE ${arg(like)} OR name ILIKE $${args.length} OR import_name ILIKE $${args.length} OR hsn ILIKE $${args.length})`);
      sql = `SELECT id::text AS value, item_code, name, uom, company_code FROM m_items WHERE ${where.join(" AND ")} ORDER BY item_code`;
      label = (r) => `${r.item_code} · ${r.name}${r.uom ? ` (${r.uom})` : ""}${company ? "" : ` · ${r.company_code}`}`;
      break;
    case "countries":
      if (like) where.push(`(code ILIKE ${arg(like)} OR name ILIKE $${args.length})`);
      sql = `SELECT code AS value, name FROM m_countries ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY name`;
      label = (r) => `${r.name} (${r.value})`;
      break;
    case "ports":
      if (like) where.push(`(code ILIKE ${arg(like)} OR name ILIKE $${args.length})`);
      sql = `SELECT code AS value, name FROM m_ports ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY code`;
      label = (r) => (r.name ? `${r.value} · ${r.name}` : String(r.value));
      break;
    case "agencies":
      if (o.type) where.push(`agency_type = ${arg(o.type.toUpperCase())}`);
      if (like) where.push(`(name ILIKE ${arg(like)} OR contact ILIKE $${args.length})`);
      sql = `SELECT id::text AS value, name, agency_type FROM m_agencies ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY name`;
      label = (r) => `${r.name} (${AGENCY_LABEL[String(r.agency_type)] ?? r.agency_type})`;
      break;
    case "schemes":
      where.push("active");
      if (like) where.push(`(code ILIKE ${arg(like)} OR name ILIKE $${args.length})`);
      sql = `SELECT code AS value, name FROM m_schemes WHERE ${where.join(" AND ")} ORDER BY code`;
      label = (r) => `${r.value} · ${r.name}`;
      break;
    case "statuses":
      if (!o.list) return { error: "Statuses need ?list= (e.g. aa, epcg, be, sb, brc, deficiency)." };
      where.push(`list_key = ${arg(o.list.toLowerCase())}`);
      if (like) where.push(`value ILIKE ${arg(like)}`);
      sql = `SELECT value FROM m_status_lists WHERE ${where.join(" AND ")} ORDER BY sort, value`;
      label = (r) => String(r.value);
      break;
  }
  const { rows } = await pool.query(`${sql} LIMIT ${limit}`, args);
  return rows.map((r) => ({ value: String(r.value), label: label(r) }));
}

/** Distinct status list keys with their statuses in order (for the M8 page). */
export async function statusLists(): Promise<{ list_key: string; steps: { value: string; is_final: boolean; proof_doc_type: string | null }[] }[]> {
  const pool = await db();
  const { rows } = await pool.query<{ list_key: string; value: string; is_final: boolean; proof_doc_type: string | null }>(
    "SELECT list_key, value, is_final, proof_doc_type FROM m_status_lists ORDER BY list_key, sort, value",
  );
  const out = new Map<string, { value: string; is_final: boolean; proof_doc_type: string | null }[]>();
  for (const r of rows) {
    if (!out.has(r.list_key)) out.set(r.list_key, []);
    out.get(r.list_key)!.push({ value: r.value, is_final: r.is_final, proof_doc_type: r.proof_doc_type });
  }
  return [...out].map(([list_key, steps]) => ({ list_key, steps }));
}
