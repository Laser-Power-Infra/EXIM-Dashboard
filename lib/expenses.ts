import { db } from "./db";
import { normalizeKey } from "./keys";
import type { SheetTab } from "./records";
import { parseDate, parseNumber } from "./values";

export const EXPENSE_TYPES = [
  "Freight – sea",
  "Freight – air",
  "CHA charges",
  "Port / terminal / CFS",
  "Detention / demurrage",
  "Insurance",
  "Customs duty",
  "Bank / LC charges",
  "Other",
] as const;
export type ExpenseType = (typeof EXPENSE_TYPES)[number];

export type DocKind = "BE" | "SB";
export const DOC_KIND_LABEL: Record<DocKind, string> = {
  BE: "Bill of entry",
  SB: "Shipping bill",
};

export const DEFAULT_COMPANY = "LASER";
export const NOT_LINKED = "Not linked";
export const IMPORT_MAX_ROWS = 5000;

/** The fields a person or a feed supplies. Dates are YYYY-MM-DD. */
export interface ExpenseFields {
  /** null: take the company of the bill, else the header company, else LASER. */
  company_code: string | null;
  doc_kind: DocKind;
  doc_no: string;
  expense_type: ExpenseType;
  vendor: string;
  invoice_no: string;
  invoice_date: string | null;
  amount: number;
  paid: boolean;
  paid_date: string | null;
  remarks: string;
}

export interface Expense extends ExpenseFields {
  id: string;
  company_code: string;
  created_by: string;
  created_at: Date;
  updated_at: Date;
  /** Some synced sheet row carries this BE / SB number. */
  in_register: boolean;
}

export type Parsed = { ok: true; value: ExpenseFields } | { ok: false; error: string };

const has = (o: Record<string, unknown>, k: string) => o[k] !== undefined;
const text = (v: unknown) => (v === null || v === undefined ? "" : String(v).trim());

/** Feeds type "Freight - sea" with a plain hyphen; match on letters only. */
const loose = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");
const TYPE_BY_LOOSE = new Map<string, ExpenseType>(EXPENSE_TYPES.map((t) => [loose(t), t]));

function docKind(raw: string): DocKind | null {
  const v = loose(raw);
  if (["be", "boe", "billofentry", "import"].includes(v)) return "BE";
  if (["sb", "shb", "shippingbill", "export"].includes(v)) return "SB";
  return null;
}

/** YYYY-MM-DD, or one of the sheet's day-first spellings, to YYYY-MM-DD. */
function isoDate(raw: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(T.*)?$/.exec(raw);
  const ms = m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : parseDate(raw);
  if (ms === null || Number.isNaN(ms)) return null;
  const iso = new Date(ms).toISOString().slice(0, 10);
  // Date.UTC rolls 31 February into March: a date that does not round-trip is not a date.
  if (m && iso !== raw.slice(0, 10)) return null;
  const year = Number(iso.slice(0, 4));
  return year >= 2000 && year <= 2100 ? iso : null;
}

function bool(raw: unknown): boolean | null {
  if (typeof raw === "boolean") return raw;
  const v = text(raw).toLowerCase();
  if (["true", "yes", "y", "1", "paid", "on"].includes(v)) return true;
  if (["", "false", "no", "n", "0", "unpaid", "off"].includes(v)) return false;
  return null;
}

/**
 * Checks one expense as sent by the form or a feed. With `base` (an edit),
 * fields left out keep their saved value.
 */
export function parseExpense(raw: unknown, base?: ExpenseFields): Parsed {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Send one expense as a JSON object." };
  }
  const o = raw as Record<string, unknown>;
  const fail = (error: string): Parsed => ({ ok: false, error });

  let doc_kind = base?.doc_kind;
  if (has(o, "doc_kind")) {
    const k = docKind(text(o.doc_kind));
    if (!k) return fail('doc_kind must be "BE" (bill of entry) or "SB" (shipping bill).');
    doc_kind = k;
  }
  if (!doc_kind) return fail('doc_kind is required: "BE" (bill of entry) or "SB" (shipping bill).');
  const label = DOC_KIND_LABEL[doc_kind].toLowerCase();

  let doc_no = base?.doc_no;
  if (has(o, "doc_no") || (base && doc_kind !== base.doc_kind)) {
    const typed = has(o, "doc_no") ? text(o.doc_no) : base!.doc_no;
    if (!typed) return fail(`Enter the ${label} number.`);
    const key = normalizeKey(doc_kind === "BE" ? "be" : "sb", typed);
    if (!key) {
      return fail(
        `"${typed}" is not a ${label} number: it needs at least four digits in a row, as printed on the bill.`,
      );
    }
    doc_no = key;
  }
  if (!doc_no) return fail(`Enter the ${label} number (doc_no).`);

  let expense_type = base?.expense_type;
  if (has(o, "expense_type")) {
    expense_type = TYPE_BY_LOOSE.get(loose(text(o.expense_type)));
    if (!expense_type) {
      return fail(`expense_type must be one of: ${EXPENSE_TYPES.join("; ")}.`);
    }
  }
  if (!expense_type) return fail(`Choose an expense type: ${EXPENSE_TYPES.join("; ")}.`);

  let amount = base?.amount;
  if (has(o, "amount")) {
    const n = typeof o.amount === "number" ? o.amount : parseNumber(text(o.amount));
    if (n === null || !Number.isFinite(n)) {
      return fail("Amount must be a number in rupees, for example 12500 or 12,500.50.");
    }
    amount = Math.round(n * 100) / 100;
  }
  if (amount === undefined) return fail("Enter the amount in rupees.");
  if (amount <= 0) return fail("Amount must be more than zero.");
  if (amount >= 1e13) return fail("Amount is too large. Enter it in rupees, not paise.");

  const short = (key: "vendor" | "invoice_no" | "remarks", max: number, name: string) => {
    const v = has(o, key) ? text(o[key]) : (base?.[key] ?? "");
    return v.length > max ? fail(`${name} is too long (${max} characters at most).`) : v;
  };
  const vendor = short("vendor", 200, "Vendor");
  if (typeof vendor !== "string") return vendor;
  const invoice_no = short("invoice_no", 100, "Invoice number");
  if (typeof invoice_no !== "string") return invoice_no;
  const remarks = short("remarks", 1000, "Remarks");
  if (typeof remarks !== "string") return remarks;

  const date = (key: "invoice_date" | "paid_date", name: string) => {
    if (!has(o, key)) return { value: base?.[key] ?? null };
    const v = text(o[key]);
    if (!v) return { value: null };
    const iso = isoDate(v);
    return iso
      ? { value: iso }
      : { error: `${name} "${v}" is not a date. Use YYYY-MM-DD, for example 2026-03-31.` };
  };
  const invoice = date("invoice_date", "Invoice date");
  if (invoice.error) return fail(invoice.error);
  const paidOn = date("paid_date", "Paid date");
  if (paidOn.error) return fail(paidOn.error);

  let paid = base?.paid ?? false;
  if (has(o, "paid")) {
    const b = bool(o.paid);
    if (b === null) return fail("paid must be true or false.");
    paid = b;
  }
  if (!paid && paidOn.value) {
    return fail("A paid date is set but the expense is not marked paid. Mark it paid or clear the date.");
  }

  let company_code = base?.company_code ?? null;
  const sent = has(o, "company_code") ? o.company_code : o.company;
  if (sent !== undefined) company_code = text(sent).toUpperCase() || null;

  return {
    ok: true,
    value: {
      company_code,
      doc_kind,
      doc_no,
      expense_type,
      vendor,
      invoice_no,
      invoice_date: invoice.value ?? null,
      amount,
      paid,
      paid_date: paidOn.value ?? null,
      remarks,
    },
  };
}

const KEY_COLUMN = { BE: "be_no", SB: "sb_no" } as const;
/** The tab that is the register of each kind: its company wins over other tabs'. */
const REGISTER_TAB = { BE: "boe", SB: "shipping-bill" } as const;

export interface DocLookup {
  doc_no: string;
  in_register: boolean;
  company_code: string | null;
}

/** Whether any synced sheet row carries this number, and that row's company. */
export async function lookupDoc(kind: DocKind, docNo: string): Promise<DocLookup> {
  const pool = await db();
  const { rows } = await pool.query<{ company_code: string | null }>(
    `SELECT company_code FROM exim_records WHERE ${KEY_COLUMN[kind]} = $1
      ORDER BY (tab_key = $2) DESC, (company_code IS NULL), row_no LIMIT 1`,
    [docNo, REGISTER_TAB[kind]],
  );
  return { doc_no: docNo, in_register: rows.length > 0, company_code: rows[0]?.company_code ?? null };
}

export const notInRegisterMessage = (kind: DocKind, docNo: string) =>
  `${DOC_KIND_LABEL[kind]} ${docNo} is not in the synced sheet. The expense is saved and shows under "${NOT_LINKED}" until the sheet has this bill and is synced again. Check the number for a typing mistake.`;

const SELECT = `
  SELECT e.id::text AS id, e.company_code, e.doc_kind, e.doc_no, e.expense_type, e.vendor,
         e.invoice_no, to_char(e.invoice_date, 'YYYY-MM-DD') AS invoice_date,
         e.amount::float8 AS amount, e.paid, to_char(e.paid_date, 'YYYY-MM-DD') AS paid_date,
         e.remarks, e.created_by, e.created_at, e.updated_at,
         CASE WHEN e.doc_kind = 'BE'
              THEN EXISTS (SELECT 1 FROM exim_records r WHERE r.be_no = e.doc_no)
              ELSE EXISTS (SELECT 1 FROM exim_records r WHERE r.sb_no = e.doc_no)
         END AS in_register
    FROM exim_expenses e`;

/** `company` is a company code; anything else (ALL) lists every company. */
export async function listExpenses(company: string, companyCodes: string[]): Promise<Expense[]> {
  const pool = await db();
  const one = companyCodes.includes(company);
  const { rows } = await pool.query<Expense>(
    `${SELECT} ${one ? "WHERE e.company_code = $1" : ""} ORDER BY e.id DESC`,
    one ? [company] : [],
  );
  return rows;
}

export const isExpenseId = (id: string) => /^\d{1,18}$/.test(id);

export async function getExpense(id: string): Promise<Expense | null> {
  if (!isExpenseId(id)) return null;
  const pool = await db();
  return (await pool.query<Expense>(`${SELECT} WHERE e.id = $1`, [id])).rows[0] ?? null;
}

async function companyCodes(): Promise<string[]> {
  const pool = await db();
  return (await pool.query<{ code: string }>("SELECT code FROM companies")).rows.map((r) => r.code);
}

export type Saved =
  | { ok: true; expense: Expense; warning: string | null }
  | { ok: false; status: 400 | 404; error: string };

const unknownCompany = (code: string, known: string[]) =>
  `Unknown company "${code}". Use one of: ${known.join(", ")}.`;

/** `headerCompany` is the header switch's value; ignored unless it is a company code. */
export async function createExpense(
  fields: ExpenseFields,
  createdBy: string,
  headerCompany: string | null,
): Promise<Saved> {
  const pool = await db();
  const known = await companyCodes();
  if (fields.company_code && !known.includes(fields.company_code)) {
    return { ok: false, status: 400, error: unknownCompany(fields.company_code, known) };
  }
  const doc = await lookupDoc(fields.doc_kind, fields.doc_no);
  const company =
    fields.company_code ??
    doc.company_code ??
    (headerCompany && known.includes(headerCompany) ? headerCompany : DEFAULT_COMPANY);
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO exim_expenses
       (company_code, doc_kind, doc_no, expense_type, vendor, invoice_no, invoice_date,
        amount, paid, paid_date, remarks, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     RETURNING id::text AS id`,
    [
      company,
      fields.doc_kind,
      fields.doc_no,
      fields.expense_type,
      fields.vendor,
      fields.invoice_no,
      fields.invoice_date,
      fields.amount,
      fields.paid,
      fields.paid_date,
      fields.remarks,
      createdBy,
    ],
  );
  const expense = (await getExpense(rows[0].id))!;
  return {
    ok: true,
    expense,
    warning: doc.in_register ? null : notInRegisterMessage(fields.doc_kind, fields.doc_no),
  };
}

export async function updateExpense(id: string, patch: unknown): Promise<Saved> {
  const missing: Saved = {
    ok: false,
    status: 404,
    error: `Expense ${id} does not exist. It may have been deleted; reload the page.`,
  };
  const current = await getExpense(id);
  if (!current) return missing;
  const parsed = parseExpense(patch, current);
  if (!parsed.ok) return { ok: false, status: 400, error: parsed.error };
  const f = parsed.value;
  const known = await companyCodes();
  if (f.company_code && !known.includes(f.company_code)) {
    return { ok: false, status: 400, error: unknownCompany(f.company_code, known) };
  }
  const pool = await db();
  const done = await pool.query(
    `UPDATE exim_expenses
        SET company_code = $2, doc_kind = $3, doc_no = $4, expense_type = $5, vendor = $6,
            invoice_no = $7, invoice_date = $8, amount = $9, paid = $10, paid_date = $11,
            remarks = $12, updated_at = now()
      WHERE id = $1`,
    [
      id,
      f.company_code ?? current.company_code,
      f.doc_kind,
      f.doc_no,
      f.expense_type,
      f.vendor,
      f.invoice_no,
      f.invoice_date,
      f.amount,
      f.paid,
      f.paid_date,
      f.remarks,
    ],
  );
  if (done.rowCount === 0) return missing;
  const expense = (await getExpense(id))!;
  return {
    ok: true,
    expense,
    warning: expense.in_register ? null : notInRegisterMessage(f.doc_kind, f.doc_no),
  };
}

export async function deleteExpense(id: string): Promise<boolean> {
  if (!isExpenseId(id)) return false;
  const pool = await db();
  return ((await pool.query("DELETE FROM exim_expenses WHERE id = $1", [id])).rowCount ?? 0) > 0;
}

export interface ImportResult {
  received: number;
  added: number;
  /** Already saved, or repeated in this batch: same bill, type, invoice no and amount. */
  skipped: number;
  /** Rows not loaded, with the 0-based position in the array sent. */
  invalid: { index: number; error: string }[];
  /** Loaded, but the bill is not in the synced sheet yet. */
  not_in_register: string[];
}

/** Loads a feed (mailbox bills, an ERP ledger). Safe to send the same batch twice. */
export async function importExpenses(
  items: unknown[],
  createdBy: string,
  headerCompany: string | null,
): Promise<ImportResult> {
  const pool = await db();
  const result: ImportResult = {
    received: items.length,
    added: 0,
    skipped: 0,
    invalid: [],
    not_in_register: [],
  };
  for (let index = 0; index < items.length; index++) {
    const parsed = parseExpense(items[index]);
    if (!parsed.ok) {
      result.invalid.push({ index, error: parsed.error });
      continue;
    }
    const f = parsed.value;
    const duplicate = await pool.query(
      `SELECT 1 FROM exim_expenses
        WHERE doc_kind = $1 AND doc_no = $2 AND expense_type = $3 AND invoice_no = $4 AND amount = $5
        LIMIT 1`,
      [f.doc_kind, f.doc_no, f.expense_type, f.invoice_no, f.amount],
    );
    if (duplicate.rowCount) {
      result.skipped++;
      continue;
    }
    const saved = await createExpense(f, createdBy, headerCompany);
    if (!saved.ok) {
      result.invalid.push({ index, error: saved.error });
      continue;
    }
    result.added++;
    const name = `${f.doc_kind} ${f.doc_no}`;
    if (saved.warning && !result.not_in_register.includes(name)) result.not_in_register.push(name);
  }
  return result;
}

/* ---------- Summaries ---------- */

const NO_LINK = /^(|-|na|n\.a\.?|n\/a|nil|#n\/a|not in erp|copy not available)$/i;
const linkText = (v: string) => (NO_LINK.test(v.trim()) ? "" : v.trim());

interface Bucket {
  companies: Set<string>;
  docs: Set<string>;
  total: number;
  unpaid: number;
  byType: Map<string, number>;
}

function bucket<K>(map: Map<K, Bucket>, key: K): Bucket {
  let b = map.get(key);
  if (!b) {
    b = { companies: new Set(), docs: new Set(), total: 0, unpaid: 0, byType: new Map() };
    map.set(key, b);
  }
  return b;
}

function add(b: Bucket, e: Expense) {
  b.companies.add(e.company_code);
  b.docs.add(e.doc_no);
  b.total += e.amount;
  if (!e.paid) b.unpaid += e.amount;
  b.byType.set(e.expense_type, (b.byType.get(e.expense_type) ?? 0) + e.amount);
}

/** "Not linked" after every real group. */
const groupOrder = (a: string, b: string) =>
  a === NOT_LINKED ? 1 : b === NOT_LINKED ? -1 : a.localeCompare(b);

export interface RegisterIndex {
  /** BE no -> PO number, assessable value and duty of the bill. */
  be: Map<string, { po: string; assessable: number; duty: number }>;
  /** SB no -> contract ("CONTRACT NO@PARTY NAME") and FOB value. */
  sb: Map<string, { contract: string; fob: number }>;
}

/**
 * A bill spans several sheet rows (one per item). Its value and duty are
 * written on one row or repeated on each, never split, so the largest cell
 * is the bill's figure; the PO or contract is the first one written.
 */
export function registerIndex(boe: SheetTab, shippingBill: SheetTab, sbContract: SheetTab): RegisterIndex {
  const be: RegisterIndex["be"] = new Map();
  for (const r of boe.records) {
    if (!r.beNo) continue;
    const row = be.get(r.beNo) ?? { po: "", assessable: 0, duty: 0 };
    row.po ||= linkText(r.get("PO NUMBER"));
    row.assessable = Math.max(row.assessable, parseNumber(r.get("Total Assessment Value")) ?? 0);
    row.duty = Math.max(row.duty, parseNumber(r.get("Duty Amount(INR)")) ?? 0);
    be.set(r.beNo, row);
  }
  const sb: RegisterIndex["sb"] = new Map();
  const sbRow = (no: string) => {
    let row = sb.get(no);
    if (!row) sb.set(no, (row = { contract: "", fob: 0 }));
    return row;
  };
  for (const r of shippingBill.records) {
    if (!r.sbNo) continue;
    const row = sbRow(r.sbNo);
    row.fob = Math.max(row.fob, parseNumber(r.get("FOB VALUE INR")) ?? 0);
  }
  for (const r of sbContract.records) {
    if (!r.sbNo) continue;
    const row = sbRow(r.sbNo);
    row.contract ||= linkText(r.get("CONTRACT NO@PARTY NAME"));
  }
  return { be, sb };
}

/** What an expense hangs on: the PO of its bill of entry, or the contract of its shipping bill. */
export function linkedTo(e: Expense, index: RegisterIndex): string {
  const found = e.doc_kind === "BE" ? index.be.get(e.doc_no)?.po : index.sb.get(e.doc_no)?.contract;
  return found || NOT_LINKED;
}

export interface LandedCostRow {
  po: string;
  companies: string[];
  bills: string[];
  assessable: number;
  duty: number;
  /** Captured expenses, every type. */
  expenses: number;
  unpaid: number;
  byType: [string, number][];
  /** Assessable value + duty + expenses, with duty counted once per bill. */
  landed: number;
}

export function landedCostByPo(expenses: Expense[], index: RegisterIndex): LandedCostRow[] {
  const groups = new Map<string, Bucket>();
  const capturedDuty = new Map<string, number>();
  for (const e of expenses) {
    if (e.doc_kind !== "BE") continue;
    add(bucket(groups, linkedTo(e, index)), e);
    if (e.expense_type === "Customs duty") {
      capturedDuty.set(e.doc_no, (capturedDuty.get(e.doc_no) ?? 0) + e.amount);
    }
  }
  return [...groups.entries()]
    .sort(([a], [b]) => groupOrder(a, b))
    .map(([po, b]) => {
      let assessable = 0;
      let duty = 0;
      let doubled = 0;
      for (const no of b.docs) {
        const reg = index.be.get(no);
        assessable += reg?.assessable ?? 0;
        duty += reg?.duty ?? 0;
        // Duty already in the register must not be added again from a captured duty challan.
        if (reg && reg.duty > 0) doubled += capturedDuty.get(no) ?? 0;
      }
      return {
        po,
        companies: [...b.companies].sort(),
        bills: [...b.docs].sort(),
        assessable,
        duty,
        expenses: b.total,
        unpaid: b.unpaid,
        byType: [...b.byType.entries()],
        landed: assessable + duty + b.total - doubled,
      };
    });
}

export interface ExportCostRow {
  contract: string;
  party: string;
  companies: string[];
  bills: string[];
  fob: number;
  expenses: number;
  unpaid: number;
  byType: [string, number][];
}

export function exportCostByContract(expenses: Expense[], index: RegisterIndex): ExportCostRow[] {
  const groups = new Map<string, Bucket>();
  for (const e of expenses) {
    if (e.doc_kind === "SB") add(bucket(groups, linkedTo(e, index)), e);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => groupOrder(a, b))
    .map(([key, b]) => {
      const at = key.indexOf("@");
      let fob = 0;
      for (const no of b.docs) fob += index.sb.get(no)?.fob ?? 0;
      return {
        contract: at < 0 ? key : key.slice(0, at).trim(),
        party: at < 0 ? "" : key.slice(at + 1).trim(),
        companies: [...b.companies].sort(),
        bills: [...b.docs].sort(),
        fob,
        expenses: b.total,
        unpaid: b.unpaid,
        byType: [...b.byType.entries()],
      };
    });
}
