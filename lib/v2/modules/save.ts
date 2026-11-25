import type { PoolClient } from "pg";
import { normalizeKey } from "@/lib/keys";
import { parseDate } from "@/lib/values";
import { checkStatusMove } from "@/lib/v2/status";
import { can, type CurrentUser } from "@/lib/v2/roles";
import {
  CURRENCIES,
  shown,
  statusListKey,
  type FieldDef,
  type KeyFormat,
  type MasterName,
  type ModuleDef,
  type SectionDef,
} from "./defs";

/**
 * Section 5 entry rules, enforced here on every save whatever the browser sent:
 * 1 company required · 2 keys normalised, duplicates refused with a link · 3 masters only ·
 * 4 dates as dates, amounts as numbers · 5 quantities converted to the item master UOM ·
 * 6 no balance fields (none are defined) · 7 status moves through checkStatusMove.
 */

export class UserError extends Error {
  constructor(
    message: string,
    public existing?: { href: string; label: string },
  ) {
    super(message);
  }
}

type Values = Record<string, unknown>;
type Raw = Record<string, unknown>;

// ---------------------------------------------------------------- single values

const KEY_NAME: Record<KeyFormat, string> = {
  licence: "Licence no",
  arn: "ARN",
  be: "BE no",
  sb: "SB no",
  scrip: "Scrip no",
  ebrc: "e-BRC no",
};

/** Entry rule 2. Returns null for blank; throws when the number has the wrong form. */
export function normaliseKey(format: KeyFormat, raw: unknown, label = KEY_NAME[format]): string | null {
  const v = String(raw ?? "").trim().toUpperCase().replace(/\s+/g, "");
  if (!v) return null;
  if (format === "licence") {
    const k = /^\d{8,10}$/.test(v) ? normalizeKey("licence", v) : v;
    if (!k || !/^\d{10}$/.test(k)) throw new UserError(`${label} must be 10 digits (keep the leading zero), not "${raw}".`);
    return k;
  }
  if (format === "be" || format === "sb") {
    const k = v.replace(/\.0+$/, "");
    if (!/^\d+$/.test(k)) throw new UserError(`${label} must be digits only, not "${raw}".`);
    return k;
  }
  if (format === "arn" && !/\d/.test(v)) throw new UserError(`${label} "${raw}" does not look like an ARN (it has no digits).`);
  return v;
}

function toDate(raw: unknown, label: string): string | null {
  const v = String(raw ?? "").trim();
  if (!v) return null;
  let iso: string | null = null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (m) iso = v;
  else {
    const t = parseDate(v);
    if (t !== null) iso = new Date(t).toISOString().slice(0, 10);
    // 31/02/2025 would roll over into March: the typed day must survive.
    const day = /^(\d{1,2})\D/.exec(v)?.[1];
    if (iso && day && Number(day) !== Number(iso.slice(8, 10))) iso = null;
  }
  if (!iso || Number.isNaN(Date.parse(iso)) || new Date(iso).toISOString().slice(0, 10) !== iso) {
    throw new UserError(`${label}: "${v}" is not a date. Use the date picker (shown as DD-MMM-YYYY).`);
  }
  return iso;
}

function toNumber(raw: unknown, label: string, integer = false): number | null {
  if (raw === null || raw === undefined) return null;
  const v = String(raw).trim().replace(/,/g, "");
  if (!v) return null;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new UserError(`${label}: "${raw}" is not a number.`);
  if (integer && !Number.isInteger(n)) throw new UserError(`${label} must be a whole number.`);
  return n;
}

const MASTER_SQL: Record<MasterName, string> = {
  parties: "SELECT name FROM m_parties WHERE id::text = $1 AND company_code = $2",
  items: "SELECT name, uom, factor, hsn FROM m_items WHERE id::text = $1 AND company_code = $2",
  countries: "SELECT name FROM m_countries WHERE code = $1",
  ports: "SELECT name FROM m_ports WHERE code = $1",
  agencies: "SELECT name FROM m_agencies WHERE id::text = $1",
  schemes: "SELECT name FROM m_schemes WHERE code = $1",
};
const COMPANY_MASTERS: MasterName[] = ["parties", "items"];

const MASTER_NAME: Record<MasterName, string> = {
  parties: "party",
  items: "item",
  countries: "country",
  ports: "port",
  agencies: "agency",
  schemes: "scheme",
};

/** Entry rule 3: the value must be a row of the master (of the record's company for parties/items). */
async function masterRow(c: PoolClient, master: MasterName, value: string, company: string, label: string) {
  const args = COMPANY_MASTERS.includes(master) ? [value, company] : [value];
  const { rows } = await c.query<{ name: string; uom?: string; factor?: string | null; hsn?: string }>(MASTER_SQL[master], args);
  if (!rows[0]) {
    throw new UserError(
      `${label}: pick the ${MASTER_NAME[master]} from the list${COMPANY_MASTERS.includes(master) ? ` (${company}'s M2/M3 master)` : ""}; "${value}" is not in the master.`,
    );
  }
  return rows[0];
}

/** Entry rule 5: document quantity -> item master UOM (UOM conversion table, else the item factor). */
async function convertQty(
  c: PoolClient,
  qtyDoc: number | null,
  uomDoc: string,
  item: { uom?: string; factor?: string | null } | null,
): Promise<{ qty: number | null; uom: string }> {
  if (qtyDoc === null) return { qty: null, uom: item?.uom || uomDoc };
  const target = (item?.uom ?? "").trim().toUpperCase();
  if (!item || !target || !uomDoc || uomDoc === target) return { qty: qtyDoc, uom: target || uomDoc };
  const conv = await c.query<{ factor: string }>("SELECT factor FROM m_uom_conversions WHERE from_uom = $1 AND to_uom = $2", [uomDoc, target]);
  if (conv.rows[0]) return { qty: qtyDoc * Number(conv.rows[0].factor), uom: target };
  if (item.factor !== null && item.factor !== undefined && item.factor !== "") return { qty: qtyDoc * Number(item.factor), uom: target };
  throw new UserError(
    `Quantity is in ${uomDoc} but the item master unit is ${target}, and there is no factor to convert. Enter it in ${target}, or ask for a factor on the item (M3) or a UOM conversion.`,
  );
}

// ---------------------------------------------------------------- a set of fields

export interface CleanContext {
  c: PoolClient;
  user: CurrentUser;
  company: string;
  /** Saved values (update) or {} (create): fields not sent keep these. */
  existing: Values;
  isNew: boolean;
}

/**
 * Reads the fields of a header or line from the request body. Only fields present in the body
 * are returned (a PATCH changes what it sends). Restricted fields are dropped for people without
 * the seeFees permission; read-only fields are never taken from the body.
 */
export async function cleanFields(fields: FieldDef[], raw: Raw, ctx: CleanContext): Promise<Values> {
  const out: Values = {};
  const seeFees = can(ctx.user, "seeFees");
  for (const f of fields) {
    if (f.readOnly || (f.restricted && !seeFees)) continue;
    if (f.kind === "qty") {
      if (!("qty_doc" in raw) && !("uom_doc" in raw)) continue;
      out.qty_doc = toNumber(raw.qty_doc, `${f.label}`);
      out.uom_doc = String(raw.uom_doc ?? "").trim().toUpperCase();
      continue;
    }
    if (!(f.name in raw)) continue;
    const v = raw[f.name];
    const s = typeof v === "string" ? v.trim() : v;
    switch (f.kind) {
      case "text":
      case "textarea":
        out[f.name] = String(s ?? "");
        break;
      case "select":
        if (s && !f.options!.includes(String(s))) throw new UserError(`${f.label}: choose one of ${f.options!.join(", ")}.`);
        out[f.name] = s ? String(s) : ""; // every select column is NOT NULL text; required ones are checked below
        break;
      case "flags": {
        const arr = Array.isArray(s) ? s.map(String) : s ? [String(s)] : [];
        for (const x of arr) if (!f.options!.includes(x)) throw new UserError(`${f.label}: "${x}" is not allowed.`);
        out[f.name] = arr;
        break;
      }
      case "currency":
        if (!s) break; // keeps the column default / saved value
        if (!CURRENCIES.includes(String(s))) throw new UserError(`${f.label}: choose a currency from the list.`);
        out[f.name] = String(s);
        break;
      case "key":
        out[f.name] = normaliseKey(f.keyFormat!, s, f.label);
        break;
      case "date":
        out[f.name] = toDate(s, f.label);
        break;
      case "amount":
      case "rate":
        out[f.name] = toNumber(s, f.label);
        if (f.kind === "rate" && out[f.name] !== null && Number(out[f.name]) <= 0) throw new UserError(`${f.label} must be more than zero.`);
        break;
      case "int":
      case "seq":
      case "lineRef":
      case "parentRef":
        out[f.name] = toNumber(s, f.label, true);
        break;
      case "master": {
        const val = s === null || s === undefined || s === "" ? null : String(s);
        out[f.name] = val;
        if (f.nameField) out[f.nameField] = "";
        if (val) {
          const row = await masterRow(ctx.c, f.master!, val, ctx.company, f.label);
          if (f.nameField) out[f.nameField] = row.name;
          if (f.master === "agencies" && f.masterType) {
            const t = await ctx.c.query("SELECT 1 FROM m_agencies WHERE id::text = $1 AND agency_type = $2", [val, f.masterType]);
            if (!t.rowCount) throw new UserError(`${f.label}: pick an agency of type ${f.masterType.replace(/_/g, " ")}.`);
          }
        }
        break;
      }
      case "masterMulti": {
        const arr = Array.isArray(s) ? s.map(String) : s ? [String(s)] : [];
        for (const x of arr) await masterRow(ctx.c, f.master!, x, ctx.company, f.label);
        out[f.name] = [...new Set(arr)];
        break;
      }
      case "status":
        out[f.name] = s ? String(s) : null;
        break;
    }
  }
  // Fill hsn from the item master when left blank, then convert the quantity.
  const qtyField = fields.find((f) => f.kind === "qty");
  const itemField = fields.find((f) => f.kind === "master" && f.master === "items");
  if (qtyField && ("qty_doc" in out || (itemField && itemField.name in out))) {
    const itemId = (itemField && itemField.name in out ? out[itemField.name] : ctx.existing[itemField?.name ?? ""]) as string | null;
    const item = itemId ? await masterRow(ctx.c, "items", String(itemId), ctx.company, itemField!.label) : null;
    const qtyDoc = ("qty_doc" in out ? out.qty_doc : ctx.existing.qty_doc) as number | null;
    const uomDoc = String(("uom_doc" in out ? out.uom_doc : ctx.existing.uom_doc) ?? "");
    const { qty, uom } = await convertQty(ctx.c, qtyDoc === null || qtyDoc === undefined ? null : Number(qtyDoc), uomDoc, item);
    out.qty_doc = qtyDoc ?? null;
    out.uom_doc = uomDoc || uom;
    out.qty = qty;
    out.uom = uom;
  }
  // HSN left blank on a line: the item master's HSN.
  if (itemField && out[itemField.name] && fields.some((f) => f.name === "hsn")) {
    const hsn = "hsn" in out ? out.hsn : ctx.existing.hsn;
    if (!hsn) {
      const item = await masterRow(ctx.c, "items", String(out[itemField.name]), ctx.company, itemField.label);
      if (item.hsn) out.hsn = item.hsn;
    }
  }
  return out;
}

/** Required fields (shown ones) must have a value after the merge. */
function checkRequired(fields: FieldDef[], merged: Values, header: Values) {
  for (const f of fields) {
    if (!f.required || f.readOnly || !shown(f.showIf, header)) continue;
    const v = f.kind === "qty" ? merged.qty_doc : merged[f.name];
    if (v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0)) {
      throw new UserError(`${f.label} is required.`);
    }
  }
}

// ---------------------------------------------------------------- links and worked-out defaults

/** Record links resolved from the typed document numbers (the user never types an internal id). */
const REFS: Record<string, { col: string; from: string; sql: string }[]> = {
  authorisations: [{ col: "application_id", from: "arn", sql: "SELECT id FROM dgft_applications WHERE arn = $1 ORDER BY (company_code = $2) DESC LIMIT 1" }],
  invalidation_letters: [{ col: "authorisation_id", from: "licence_no", sql: "SELECT id FROM authorisations WHERE licence_no = $1 ORDER BY (company_code = $2) DESC LIMIT 1" }],
  be_lines: [{ col: "authorisation_id", from: "licence_no", sql: "SELECT id FROM authorisations WHERE licence_no = $1 ORDER BY (company_code = $2) DESC LIMIT 1" }],
  sb_lines: [{ col: "authorisation_id", from: "licence_no", sql: "SELECT id FROM authorisations WHERE licence_no = $1 ORDER BY (company_code = $2) DESC LIMIT 1" }],
  benefit_claims: [{ col: "sb_id", from: "sb_no", sql: "SELECT id FROM shipping_bills WHERE sb_no = $1 ORDER BY (company_code = $2) DESC, sb_date DESC NULLS LAST LIMIT 1" }],
  realisations: [{ col: "sb_id", from: "sb_no", sql: "SELECT id FROM shipping_bills WHERE sb_no = $1 ORDER BY (company_code = $2) DESC, sb_date DESC NULLS LAST LIMIT 1" }],
  scrip_utilisations: [{ col: "be_id", from: "be_no", sql: "SELECT id FROM bills_of_entry WHERE be_no = $1 ORDER BY (company_code = $2) DESC, be_date DESC NULLS LAST LIMIT 1" }],
  compliance_items: [
    { col: "application_id", from: "arn", sql: "SELECT id FROM dgft_applications WHERE arn = $1 ORDER BY (company_code = $2) DESC LIMIT 1" },
    { col: "authorisation_id", from: "licence_no", sql: "SELECT id FROM authorisations WHERE licence_no = $1 ORDER BY (company_code = $2) DESC LIMIT 1" },
  ],
};

async function rule(c: PoolClient, key: string): Promise<number | null> {
  const { rows } = await c.query<{ value: string }>("SELECT value FROM m_rules WHERE key = $1", [key]);
  return rows[0] ? Number(rows[0].value) : null;
}

const blank = (v: unknown) => v === null || v === undefined || v === "";

async function addInterval(c: PoolClient, date: unknown, n: number | null, unit: "days" | "months" | "years") {
  if (blank(date) || n === null) return null;
  const { rows } = await c.query<{ d: string }>(`SELECT to_char($1::date + ($2 || ' ${unit}')::interval, 'YYYY-MM-DD') AS d`, [date, String(n)]);
  return rows[0].d;
}

/** Fills links and the deadlines the spec says are worked out unless set (Section 6). */
async function linksAndDefaults(c: PoolClient, table: string, out: Values, merged: Values, parent?: Values) {
  const company = String(merged.company_code ?? parent?.company_code ?? "");
  for (const r of REFS[table] ?? []) {
    if (!(r.from in out)) continue;
    const v = out[r.from];
    out[r.col] = v ? ((await c.query<{ id: string }>(r.sql, [v, company])).rows[0]?.id ?? null) : null;
  }
  const m = { ...merged, ...out };
  const fill = async (col: string, value: Promise<unknown> | unknown) => {
    if (blank(m[col])) {
      const v = await value;
      if (!blank(v)) out[col] = v;
    }
  };
  if (table === "authorisations" && !blank(m.issued_on)) {
    if (m.auth_type === "AA") {
      await fill("import_valid_until", addInterval(c, m.issued_on, await rule(c, "aa_import_validity_months"), "months"));
      await fill("eo_due_on", addInterval(c, m.issued_on, await rule(c, "aa_eo_months"), "months"));
    } else if (m.auth_type === "EPCG") {
      await fill("eo_due_on", addInterval(c, m.issued_on, await rule(c, "epcg_eo_years"), "years"));
    }
  }
  if (table === "authorisations" && m.auth_type === "EPCG" && !blank(m.duty_saved)) {
    const times = await rule(c, "epcg_eo_times");
    if (times !== null) await fill("eo_value", Number(m.duty_saved) * times);
  }
  if (table === "epcg_goods" && !blank(m.be_date)) {
    await fill("installation_due_on", addInterval(c, m.be_date, await rule(c, "epcg_install_days"), "days"));
  }
  if (table === "shipping_bills" && !blank(m.fob_fc) && !blank(m.exchange_rate)) {
    await fill("fob_inr", Math.round(Number(m.fob_fc) * Number(m.exchange_rate) * 100) / 100);
  }
  if (table === "realisations" && !blank(m.sb_no)) {
    const { rows } = await c.query<{ sb_date: string | null }>(
      "SELECT to_char(sb_date, 'YYYY-MM-DD') AS sb_date FROM shipping_bills WHERE sb_no = $1 ORDER BY (company_code = $2) DESC, sb_date DESC NULLS LAST LIMIT 1",
      [m.sb_no, company],
    );
    if (rows[0]?.sb_date) await fill("due_on", addInterval(c, rows[0].sb_date, await rule(c, "brc_realisation_months"), "months"));
  }
  if (table === "compliance_items" && m.kind === "DEFICIENCY" && !blank(m.received_on)) {
    await fill("reply_due_on", addInterval(c, m.received_on, await rule(c, "deficiency_reply_days"), "days"));
  }
  if (table === "ebrcs" && blank(m.sb_no) && parent?.sb_no) out.sb_no = parent.sb_no;
}

// ---------------------------------------------------------------- status (entry rule 7)

async function applyStatus(
  c: PoolClient,
  user: CurrentUser,
  opts: {
    listKey: string | null;
    from: string | null;
    to: unknown;
    approveStatuses?: string[];
    proofTable: string;
    proofId: number;
    isNew: boolean;
  },
) {
  const to = opts.to as string | null;
  if (!to || to === opts.from || !opts.listKey) return;
  if (opts.approveStatuses?.includes(to) && !can(user, "approve")) {
    throw new UserError(`Only the approver can set the status "${to}".`);
  }
  const why = await checkStatusMove(c, opts.listKey, opts.proofTable, opts.proofId, opts.from, to);
  if (why) {
    throw new UserError(
      opts.isNew && why.includes("document attached")
        ? `${why} Attach it in "Proof document" below, or save with an earlier status first.`
        : why,
    );
  }
}

// ---------------------------------------------------------------- duplicates (entry rule 2)

async function refuseDuplicate(c: PoolClient, def: ModuleDef, merged: Values, selfId: number | null) {
  const keys = def.key.fields;
  if (!keys.length || keys.some((k) => blank(merged[k]))) return;
  const where = keys.map((k, i) => `${k} = $${i + 1}`).join(" AND ");
  const { rows } = await c.query<{ id: string; company_code: string }>(
    `SELECT id, company_code FROM ${def.table} WHERE ${where} ${selfId ? `AND id <> ${Number(selfId)}` : ""} LIMIT 1`,
    keys.map((k) => merged[k]),
  );
  if (rows[0]) {
    const label = keys.map((k) => String(merged[k])).join(" / ");
    throw new UserError(`This ${def.singular} already exists (${def.key.label} ${label}, ${rows[0].company_code}).`, {
      href: `/m/${def.slug}/${rows[0].id}`,
      label: `Open the existing ${def.singular}`,
    });
  }
}

// ---------------------------------------------------------------- SQL helpers

function insertSql(table: string, values: Values, returning = "id") {
  const cols = Object.keys(values);
  return {
    text: `INSERT INTO ${table} (${cols.join(", ")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING ${returning}`,
    args: cols.map((k) => values[k]),
  };
}

function changedOnly(values: Values, existing: Values): Values {
  const out: Values = {};
  for (const [k, v] of Object.entries(values)) {
    const a = JSON.stringify(v ?? null);
    const old = existing[k];
    const b = JSON.stringify(old === undefined ? null : typeof v === "number" && old !== null ? Number(old) : typeof v === "string" && typeof old === "number" ? String(old) : old);
    if (a !== b) out[k] = v;
  }
  return out;
}

async function loadRow(c: PoolClient, table: string, id: number, lock = true): Promise<Values | null> {
  const { rows } = await c.query<{ r: Values }>(
    `SELECT to_jsonb(t) - 'content' AS r FROM ${table} t WHERE id = $1 ${lock ? "FOR UPDATE" : ""}`,
    [id],
  );
  return rows[0]?.r ?? null;
}

/** A pick from master ids arrives as text; the saved row has numbers. Compare as text. */
function normaliseExisting(existing: Values): Values {
  const out: Values = {};
  for (const [k, v] of Object.entries(existing)) out[k] = typeof v === "number" && /_id$/.test(k) ? String(v) : v;
  return out;
}

// ---------------------------------------------------------------- header

export interface ProofDoc {
  doc_type: string;
  title: string;
  url: string | null;
  file: { name: string; type: string; bytes: Buffer } | null;
}

export async function saveHeader(
  c: PoolClient,
  user: CurrentUser,
  def: ModuleDef,
  raw: Raw,
  id: number | null,
  proof?: ProofDoc | null,
): Promise<number> {
  const isNew = id === null;
  const existingRaw = isNew ? {} : await loadRow(c, def.table, id!);
  if (!existingRaw) throw new UserError(`This ${def.singular} does not exist any more.`);
  const existing = normaliseExisting(existingRaw);

  let company = String(existing.company_code ?? "");
  if (isNew) {
    company = String(raw.company_code ?? "").trim();
    if (!company) throw new UserError("Company is required: pick LASER, GMD or DAILMER.");
    const ok = await c.query("SELECT 1 FROM companies WHERE code = $1", [company]);
    if (!ok.rowCount) throw new UserError(`Company "${company}" is not in M1.`);
  } else if (raw.company_code && raw.company_code !== company) {
    throw new UserError("The company of a saved record cannot be changed. Ask the admin if it was entered under the wrong company.");
  }

  const ctx: CleanContext = { c, user, company, existing, isNew };
  const values = await cleanFields(def.fields, raw, ctx);

  if (def.slug === "benefits" && isNew && values.benefit === "MEIS") {
    throw new UserError("MEIS is closed: it is kept as history only and takes no new claims.");
  }
  if (def.slug === "scrips" && "claim_id" in values && values.claim_id !== null) {
    const claim = await c.query<{ company_code: string }>("SELECT company_code FROM benefit_claims WHERE id = $1", [values.claim_id]);
    if (!claim.rows[0]) throw new UserError("The claim this scrip comes from does not exist.");
    if (claim.rows[0].company_code !== company) throw new UserError("The claim belongs to another company.");
  }

  const statusField = def.fields.find((f) => f.kind === "status");
  if (isNew && statusField && blank(values[statusField.name])) {
    throw new UserError(`${statusField.label} is required.`);
  }

  let merged = { ...existing, ...values };
  await linksAndDefaults(c, def.table, values, merged);
  merged = { ...existing, ...values };
  checkRequired(def.fields, merged, merged);
  await refuseDuplicate(c, def, merged, id);

  const listKey = statusField ? statusListKey(statusField.statusList, merged) : null;
  const statusFrom = isNew ? null : ((existing.status as string) ?? null);
  const statusTo = statusField ? values[statusField.name] : undefined;
  if (statusTo && statusTo !== statusFrom && def.fields.some((f) => f.name === "status_on") && blank(values.status_on)) {
    values.status_on = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
  }

  let recordId: number;
  if (isNew) {
    const ins = insertSql(def.table, { company_code: company, ...values, source: "app" });
    recordId = Number((await c.query<{ id: string }>(ins.text, ins.args)).rows[0].id);
    if (proof) await addDocument(c, { company, entityTable: def.table, entityId: recordId, ...docKeyOf(def, merged), ...proof });
  } else {
    recordId = id!;
    const changes = changedOnly(values, existing);
    if (Object.keys(changes).length === 0) return recordId;
    // Any change sends the record back to "entered": the checker checks it again.
    const all: Values = { ...changes, record_status: "entered", checked_by: null, checked_at: null };
    const cols = Object.keys(all);
    await c.query(
      `UPDATE ${def.table} SET ${cols.map((k, i) => `${k} = $${i + 2}`).join(", ")} WHERE id = $1`,
      [recordId, ...cols.map((k) => all[k])],
    );
    if (def.docKey && def.docKey.field in changes && !blank(changes[def.docKey.field])) {
      await c.query("UPDATE documents SET key_value = $3 WHERE entity_table = $1 AND entity_id = $2 AND key_kind = $4", [
        def.table,
        recordId,
        changes[def.docKey.field],
        def.docKey.kind,
      ]);
    }
  }
  await applyStatus(c, user, {
    listKey,
    from: statusFrom,
    to: statusTo,
    approveStatuses: def.approveStatuses,
    proofTable: def.table,
    proofId: recordId,
    isNew,
  });
  return recordId;
}

export function docKeyOf(def: ModuleDef, r: Values): { keyKind: string | null; keyValue: string | null } {
  if (!def.docKey || blank(r[def.docKey.field])) return { keyKind: null, keyValue: null };
  return { keyKind: def.docKey.kind, keyValue: String(r[def.docKey.field]) };
}

export async function markChecked(c: PoolClient, email: string, def: ModuleDef, id: number) {
  const r = await c.query(
    `UPDATE ${def.table} SET record_status = 'checked', checked_by = $2, checked_at = now() WHERE id = $1 AND record_status <> 'checked'`,
    [id, email],
  );
  if (!r.rowCount) {
    const exists = await c.query(`SELECT 1 FROM ${def.table} WHERE id = $1`, [id]);
    if (!exists.rowCount) throw new UserError(`This ${def.singular} does not exist any more.`);
    throw new UserError("It is already checked.");
  }
}

/** Approver-only actions (write-off, reply approval). */
export async function runAction(c: PoolClient, user: CurrentUser & { email: string }, def: ModuleDef, id: number, action: string) {
  const r = await loadRow(c, def.table, id);
  if (!r) throw new UserError(`This ${def.singular} does not exist any more.`);
  if (action === "approve_writeoff" && def.slug === "realisation") {
    if (!can(user, "seeFees")) throw new UserError("Only Finance and the approver can see write-offs.");
    if (!(Number(r.writeoff_amount) > 0)) throw new UserError("Enter the write-off amount and reason first, then approve.");
    if (r.writeoff_approved_by) throw new UserError(`Already approved by ${r.writeoff_approved_by}.`);
    await c.query(
      "UPDATE realisations SET writeoff_approved_by = $2, writeoff_approved_on = current_date, record_status = 'entered', checked_by = NULL, checked_at = NULL WHERE id = $1",
      [id, user.email],
    );
    return "Write-off approved.";
  }
  if (action === "approve_reply" && def.slug === "compliance") {
    if (r.approved_by) throw new UserError(`Already approved by ${r.approved_by}.`);
    await c.query("UPDATE compliance_items SET approved_by = $2, approved_on = current_date WHERE id = $1", [id, user.email]);
    if (r.kind === "DEFICIENCY") {
      const steps = await c.query<{ value: string; sort: number }>("SELECT value, sort FROM m_status_lists WHERE list_key = 'deficiency'");
      const sortOf = new Map(steps.rows.map((s) => [s.value, s.sort]));
      if ((sortOf.get(String(r.status)) ?? 0) < (sortOf.get("Approved") ?? 0)) {
        const why = await checkStatusMove(c, "deficiency", def.table, id, String(r.status), "Approved");
        if (why) throw new UserError(why);
        await c.query("UPDATE compliance_items SET status = 'Approved', status_on = current_date WHERE id = $1", [id]);
      }
    }
    return "Reply approved.";
  }
  throw new UserError(`Unknown action "${action}".`);
}

export async function deleteHeader(c: PoolClient, def: ModuleDef, id: number) {
  try {
    await c.query("SAVEPOINT del");
    const r = await c.query(`DELETE FROM ${def.table} WHERE id = $1`, [id]);
    if (!r.rowCount) throw new UserError(`This ${def.singular} does not exist any more.`);
  } catch (err) {
    if ((err as { code?: string }).code === "23503") {
      await c.query("ROLLBACK TO SAVEPOINT del");
      throw new UserError(`Other records point to this ${def.singular} (lines of another module, scrips, e-BRCs...). Remove those links first.`);
    }
    throw err;
  }
  // Its documents stay in the store (under the same number), no longer tied to the record.
  await c.query("UPDATE documents SET entity_id = NULL WHERE entity_table = $1 AND entity_id = $2", [def.table, id]);
}

// ---------------------------------------------------------------- lines

async function nextSeq(c: PoolClient, section: SectionDef, field: string, parentId: number) {
  const { rows } = await c.query<{ n: number }>(
    `SELECT coalesce(max(${field}), 0) + 1 AS n FROM ${section.table} WHERE ${section.fk} = $1`,
    [parentId],
  );
  return Number(rows[0].n);
}

export async function saveLine(
  c: PoolClient,
  user: CurrentUser,
  def: ModuleDef,
  section: SectionDef,
  parentId: number,
  raw: Raw,
  lineId: string | null,
): Promise<void> {
  if (section.restricted && !can(user, "seeFees")) throw new UserError("Only Finance and the approver can see these.");
  const parent = await loadRow(c, def.table, parentId);
  if (!parent) throw new UserError(`This ${def.singular} does not exist any more.`);
  if (!shown(section.showIf, parent)) throw new UserError(`${section.title} are only for ${section.showIf!.in.join(", ")}.`);
  const company = String(parent.company_code);
  const isNew = lineId === null;

  let existing: Values = {};
  if (!isNew) {
    const where = section.pk ? section.pk.map((k, i) => `${k} = $${i + 2}`).join(" AND ") : "id::text = $2";
    const { rows } = await c.query<{ r: Values }>(
      `SELECT to_jsonb(t) AS r FROM ${section.table} t WHERE ${section.fk} = $1 AND ${where} FOR UPDATE`,
      [parentId, lineId],
    );
    if (!rows[0]) throw new UserError(`This ${section.noun} does not exist any more.`);
    existing = normaliseExisting(rows[0].r);
  }
  const values = await cleanFields(section.fields, raw, { c, user, company, existing, isNew });

  for (const f of section.fields) {
    if (f.kind === "seq" && isNew && blank(values[f.name])) values[f.name] = await nextSeq(c, section, f.name, parentId);
    if (f.kind === "lineRef" && !blank(values[f.name])) {
      const ref = def.sections.find((s) => s.key === f.lineSection)!;
      const ok = await c.query(`SELECT 1 FROM ${ref.table} WHERE id = $1 AND ${ref.fk} = $2`, [values[f.name], parentId]);
      if (!ok.rowCount) throw new UserError(`${f.label}: pick a line of this ${def.singular}.`);
    }
  }
  let merged = { ...existing, ...values };
  await linksAndDefaults(c, section.table, values, merged, parent);
  merged = { ...existing, ...values };
  checkRequired(section.fields, merged, parent);

  if (section.uniqueKey && !blank(merged[section.uniqueKey.field])) {
    const k = section.uniqueKey.field;
    const { rows } = await c.query<{ parent: string | null }>(
      `SELECT ${section.fk}::text AS parent FROM ${section.table} WHERE ${k} = $1 ${isNew ? "" : "AND id::text <> $2"} LIMIT 1`,
      isNew ? [merged[k]] : [merged[k], lineId],
    );
    if (rows[0]) {
      throw new UserError(
        `${section.uniqueKey.label} ${merged[k]} already exists${rows[0].parent ? "" : " (not tied to a record)"}.`,
        rows[0].parent ? { href: `/m/${def.slug}/${rows[0].parent}`, label: `Open the ${def.singular} that has it` } : undefined,
      );
    }
  }
  if (section.pk && isNew) {
    const where = section.pk.map((k, i) => `${k} = $${i + 2}`).join(" AND ");
    const dup = await c.query(`SELECT 1 FROM ${section.table} WHERE ${section.fk} = $1 AND ${where}`, [parentId, ...section.pk.map((k) => merged[k])]);
    if (dup.rowCount) throw new UserError(`This ${section.noun} is already on the list.`);
  }

  const statusField = section.fields.find((f) => f.kind === "status");
  if (isNew) {
    const vals: Values = { ...(section.noCompany ? {} : { company_code: company }), [section.fk]: parentId, ...values };
    if (!section.noCompany && (await hasColumn(c, section.table, "source"))) vals.source = "app";
    const q = insertSql(section.table, vals, section.pk ? section.fk : "id");
    await c.query(q.text, q.args).catch((err: { code?: string }) => {
      if (err.code === "23505") throw new UserError(`This ${section.noun} is already on the ${def.singular}.`);
      throw err;
    });
  } else {
    const changes = changedOnly(values, existing);
    if (Object.keys(changes).length === 0) return;
    const cols = Object.keys(changes);
    const where = section.pk ? section.pk.map((k, i) => `${k} = $${cols.length + 2 + i}`).join(" AND ") : `id::text = $${cols.length + 2}`;
    await c.query(
      `UPDATE ${section.table} SET ${cols.map((k, i) => `${k} = $${i + 2}`).join(", ")} WHERE ${section.fk} = $1 AND ${where}`,
      [parentId, ...cols.map((k) => changes[k]), lineId],
    );
  }
  if (statusField && values[statusField.name] && values[statusField.name] !== existing[statusField.name]) {
    // Line statuses (EPCG goods): the proof is attached to the parent record.
    await applyStatus(c, user, {
      listKey: statusListKey(statusField.statusList, merged),
      from: isNew ? null : ((existing[statusField.name] as string) ?? null),
      to: values[statusField.name],
      proofTable: def.table,
      proofId: parentId,
      isNew: false,
    });
  }
  await touchParent(c, def, parentId);
}

export async function deleteLine(c: PoolClient, user: CurrentUser, def: ModuleDef, section: SectionDef, parentId: number, lineId: string) {
  if (section.restricted && !can(user, "seeFees")) throw new UserError("Only Finance and the approver can see these.");
  const where = section.pk ? section.pk.map((k, i) => `${k} = $${i + 2}`).join(" AND ") : "id::text = $2";
  const r = await c.query(`DELETE FROM ${section.table} WHERE ${section.fk} = $1 AND ${where}`, [parentId, lineId]);
  if (!r.rowCount) throw new UserError(`This ${section.noun} does not exist any more.`);
  await touchParent(c, def, parentId);
}

/** A line change is a change of the record: it goes back to "entered" for the checker. */
async function touchParent(c: PoolClient, def: ModuleDef, parentId: number) {
  await c.query(
    `UPDATE ${def.table} SET record_status = 'entered', checked_by = NULL, checked_at = NULL WHERE id = $1 AND record_status = 'checked'`,
    [parentId],
  );
}

const columnCache = new Map<string, boolean>();
async function hasColumn(c: PoolClient, table: string, column: string) {
  const k = `${table}.${column}`;
  if (!columnCache.has(k)) {
    const r = await c.query("SELECT 1 FROM information_schema.columns WHERE table_name = $1 AND column_name = $2", [table, column]);
    columnCache.set(k, !!r.rowCount);
  }
  return columnCache.get(k)!;
}

// ---------------------------------------------------------------- documents

// proxy.ts buffers request bodies up to 10 MB (Next's proxyClientMaxBodySize default); the file
// plus the form around it must fit, so files stop a little short of 10 MB.
export const MAX_UPLOAD_BYTES = 9.5 * 1024 * 1024;

export async function addDocument(
  c: PoolClient,
  d: {
    company: string;
    entityTable: string;
    entityId: number | null;
    keyKind: string | null;
    keyValue: string | null;
    doc_type: string;
    title: string;
    url: string | null;
    file: { name: string; type: string; bytes: Buffer } | null;
  },
): Promise<number> {
  if (!d.doc_type) throw new UserError("Choose the document type.");
  const types = await documentTypes(c);
  if (!types.includes(d.doc_type)) throw new UserError(`Document type "${d.doc_type}" is not in the list.`);
  if (!d.file && !d.url) throw new UserError("Choose a file or paste a link.");
  if (d.url && !/^https?:\/\/\S+$/i.test(d.url)) throw new UserError("The link must start with http:// or https://.");
  if (d.file && d.file.bytes.length > MAX_UPLOAD_BYTES) {
    throw new UserError(`The file is ${(d.file.bytes.length / 1024 / 1024).toFixed(1)} MB; the limit is 9.5 MB. Put it on Drive and paste the link instead.`);
  }
  const { rows } = await c.query<{ id: string }>(
    `INSERT INTO documents (company_code, entity_table, entity_id, key_kind, key_value, doc_type, title, url, file_name, mime_type, size_bytes, content)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
    [
      d.company,
      d.entityTable,
      d.entityId,
      d.keyKind,
      d.keyValue,
      d.doc_type,
      d.title || d.file?.name || "",
      d.url,
      d.file?.name ?? null,
      d.file ? d.file.type || "application/octet-stream" : null,
      d.file ? d.file.bytes.length : null,
      d.file ? d.file.bytes : null,
    ],
  );
  return Number(rows[0].id);
}

/** The proof document types of the status lists, plus "other". */
export async function documentTypes(c: { query: PoolClient["query"] }): Promise<string[]> {
  const { rows } = await c.query<{ t: string }>(
    "SELECT DISTINCT proof_doc_type AS t FROM m_status_lists WHERE proof_doc_type IS NOT NULL ORDER BY 1",
  );
  // Plus the closure-file papers the closure checklist reads (Section 6).
  const extra = ["ca_certificate", "ce_certificate", "redemption_letter", "shipping_bill_copy", "be_copy"];
  return [...new Set([...rows.map((r) => r.t), ...extra])].sort().concat("other");
}
