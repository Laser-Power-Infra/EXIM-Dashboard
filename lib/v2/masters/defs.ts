/**
 * The masters (M1–M8) as data: table, fields, natural key. Pure (no database), so the browser
 * forms and the server store both read it.
 */

export type FieldType = "text" | "textarea" | "number" | "int" | "bool" | "select" | "date" | "list";

export interface FieldDef {
  name: string;
  label: string;
  type: FieldType;
  required?: boolean;
  /** For select: fixed choices. */
  options?: readonly { value: string; label: string }[];
  /** For select: choices from another master's pick-list (GET /api/v2/masters/[master]/options). */
  optionsFrom?: MasterKey;
  /** Turned to upper case on save (codes). */
  upper?: boolean;
  /** Cannot be changed once saved (primary keys other records point at). */
  fixedOnEdit?: boolean;
  /** Format check: regex source and the message when it fails. */
  pattern?: string;
  patternHelp?: string;
  maxLength?: number;
  help?: string;
  /** A blank value is saved as NULL (else '' for text, NULL for numbers and dates). */
  nullable?: boolean;
  /** Value used when left blank on a new row. */
  blankDefault?: string | number | boolean;
}

export type MasterKey =
  | "companies"
  | "parties"
  | "items"
  | "uom"
  | "countries"
  | "ports"
  | "agencies"
  | "schemes"
  | "rates"
  | "rules"
  | "statuses";

export interface MasterDef {
  key: MasterKey;
  table: string;
  title: string;
  /** Singular noun for buttons ("Add a party"). */
  noun: string;
  /** Plural noun for the table. */
  nouns: string;
  /** True: the row carries company_code and follows the company switch. */
  perCompany: boolean;
  /** Surrogate id column, if any (else the natural key is the row's identity). */
  idColumn?: "id";
  /** Columns that identify a row for CSV upsert (company_code is added for per-company masters). */
  naturalKey: string[];
  fields: FieldDef[];
  /** Page the master lives on. */
  page: string;
  /** The table has updated_by / updated_at without the defaults trigger: the store stamps them. */
  stamp?: boolean;
}

const opts = (...values: string[]) => values.map((v) => ({ value: v, label: v }));

export const PARTY_TYPES = opts("customer", "consignee", "buyer", "supplier", "other");
export const ITEM_TYPES = [
  { value: "RM", label: "RM (raw material)" },
  { value: "FG", label: "FG (finished goods)" },
  { value: "CG", label: "CG (capital goods)" },
  { value: "OTHER", label: "Other" },
] as const;
export const AGENCY_TYPES = [
  { value: "CHA", label: "CHA" },
  { value: "FORWARDER", label: "Forwarder" },
  { value: "DGFT_CONSULTANT", label: "DGFT consultant" },
  { value: "CHARTERED_ENGINEER", label: "Chartered Engineer" },
  { value: "BANK", label: "Bank" },
  { value: "OTHER", label: "Other" },
] as const;
export const RULE_UNITS = opts("days", "months", "years", "times", "percent");
export const MEIS_GROUPS = opts("A", "B", "C");

export const MASTERS: Record<MasterKey, MasterDef> = {
  companies: {
    key: "companies",
    table: "companies",
    title: "M1 Company and IEC",
    noun: "company",
    nouns: "companies",
    perCompany: false,
    naturalKey: ["code"],
    page: "/masters/companies",
    fields: [
      { name: "code", label: "Code", type: "text", required: true, upper: true, fixedOnEdit: true, pattern: "^[A-Z0-9_]{2,20}$", patternHelp: "Code is 2–20 capital letters, digits or _ (e.g. LASER)." },
      { name: "name", label: "Company name", type: "text", required: true, maxLength: 200 },
      { name: "iec", label: "IEC", type: "text", upper: true, pattern: "^[A-Z0-9]{10}$", patternHelp: "IEC is 10 letters or digits." },
      { name: "gstin", label: "GSTIN", type: "text", upper: true, pattern: "^[0-9]{2}[A-Z0-9]{13}$", patternHelp: "GSTIN is 15 characters starting with the 2-digit state code." },
      { name: "ad_code", label: "AD code", type: "text", maxLength: 40 },
      { name: "bank_account", label: "Bank account for drawback", type: "text", maxLength: 200 },
      { name: "address", label: "Address", type: "textarea", maxLength: 1000 },
      { name: "portal_person", label: "Nominated portal person", type: "text", maxLength: 200, help: "Name only. Portal passwords and OTPs are never stored." },
      { name: "portal_email", label: "Portal person email", type: "text", pattern: "^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$", patternHelp: "Portal person email is not a valid email address." },
      { name: "sort", label: "Order in lists", type: "int", blankDefault: 0 },
    ],
  },
  parties: {
    key: "parties",
    table: "m_parties",
    title: "M2 Party",
    noun: "party",
    nouns: "parties",
    perCompany: true,
    idColumn: "id",
    naturalKey: ["name", "party_type"],
    page: "/masters/parties",
    fields: [
      { name: "name", label: "Name", type: "text", required: true, maxLength: 300 },
      { name: "party_type", label: "Type", type: "select", required: true, options: PARTY_TYPES },
      { name: "country_code", label: "Country", type: "select", optionsFrom: "countries", nullable: true },
      { name: "address", label: "Address", type: "textarea", maxLength: 1000 },
      { name: "erp_code", label: "ERP party code", type: "text", maxLength: 60, nullable: true },
      { name: "active", label: "Active", type: "bool", blankDefault: true },
    ],
  },
  items: {
    key: "items",
    table: "m_items",
    title: "M3 Item",
    noun: "item",
    nouns: "items",
    perCompany: true,
    idColumn: "id",
    naturalKey: ["item_code"],
    page: "/masters/items",
    fields: [
      { name: "item_code", label: "ERP item code", type: "text", required: true, maxLength: 60 },
      { name: "name", label: "Name", type: "text", required: true, maxLength: 300 },
      { name: "item_type", label: "Type", type: "select", required: true, options: ITEM_TYPES, upper: true },
      { name: "uom", label: "UOM (master unit)", type: "text", upper: true, maxLength: 20 },
      { name: "hsn", label: "HSN", type: "text", pattern: "^[0-9]{4,10}$", patternHelp: "HSN is 4 to 10 digits." },
      { name: "import_name", label: "Matching import name", type: "text", maxLength: 300, help: "The name used on licences and bills of entry." },
      { name: "factor", label: "Multiplying factor", type: "number", help: "Document UOM × factor = master UOM." },
      { name: "active", label: "Active", type: "bool", blankDefault: true },
    ],
  },
  uom: {
    key: "uom",
    table: "m_uom_conversions",
    title: "UOM conversions",
    noun: "conversion",
    nouns: "conversions",
    perCompany: false,
    naturalKey: ["from_uom", "to_uom"],
    page: "/masters/items",
    fields: [
      { name: "from_uom", label: "From UOM", type: "text", required: true, upper: true, fixedOnEdit: true, maxLength: 20 },
      { name: "to_uom", label: "To UOM", type: "text", required: true, upper: true, fixedOnEdit: true, maxLength: 20 },
      { name: "factor", label: "Factor (1 from = factor × to)", type: "number", required: true },
    ],
  },
  countries: {
    key: "countries",
    table: "m_countries",
    stamp: true,
    title: "M4 Country",
    noun: "country",
    nouns: "countries",
    perCompany: false,
    naturalKey: ["code"],
    page: "/masters/countries",
    fields: [
      { name: "code", label: "Code", type: "text", required: true, upper: true, fixedOnEdit: true, pattern: "^[A-Z0-9]{2,6}$", patternHelp: "Country code is 2–6 letters (ISO 2-letter where known)." },
      { name: "name", label: "Country", type: "text", required: true, maxLength: 120 },
      { name: "iso3", label: "ISO 3-letter", type: "text", upper: true, pattern: "^[A-Z]{3}$", patternHelp: "ISO 3-letter code is 3 letters." },
      { name: "meis_group", label: "MEIS group", type: "select", options: MEIS_GROUPS, nullable: true },
    ],
  },
  ports: {
    key: "ports",
    table: "m_ports",
    stamp: true,
    title: "M5 Port",
    noun: "port",
    nouns: "ports",
    perCompany: false,
    naturalKey: ["code"],
    page: "/masters/ports",
    fields: [
      { name: "code", label: "Port code", type: "text", required: true, upper: true, fixedOnEdit: true, pattern: "^[A-Z0-9]{3,8}$", patternHelp: "Port code is 3–8 letters or digits (e.g. INCCU1)." },
      { name: "name", label: "Name", type: "text", maxLength: 200 },
    ],
  },
  agencies: {
    key: "agencies",
    table: "m_agencies",
    stamp: true,
    title: "M6 Agency",
    noun: "agency",
    nouns: "agencies",
    perCompany: false,
    idColumn: "id",
    naturalKey: ["name", "agency_type"],
    page: "/masters/agencies",
    fields: [
      { name: "name", label: "Name", type: "text", required: true, maxLength: 300 },
      { name: "agency_type", label: "Type", type: "select", required: true, options: AGENCY_TYPES },
      { name: "contact", label: "Contact", type: "text", maxLength: 300 },
    ],
  },
  schemes: {
    key: "schemes",
    table: "m_schemes",
    stamp: true,
    title: "Schemes",
    noun: "scheme",
    nouns: "schemes",
    perCompany: false,
    naturalKey: ["code"],
    page: "/masters/schemes",
    fields: [
      { name: "code", label: "Code", type: "text", required: true, upper: true, fixedOnEdit: true, pattern: "^[A-Z0-9_]{2,20}$", patternHelp: "Scheme code is 2–20 capital letters, digits or _." },
      { name: "name", label: "Name", type: "text", required: true, maxLength: 200 },
      { name: "sub_schemes", label: "Sub-schemes", type: "list", help: "Separate with commas." },
      { name: "active", label: "Active", type: "bool", blankDefault: true },
    ],
  },
  rates: {
    key: "rates",
    table: "m_rates",
    stamp: true,
    title: "Rate tables (drawback, RoDTEP, MEIS)",
    noun: "rate",
    nouns: "rates",
    perCompany: false,
    idColumn: "id",
    naturalKey: ["scheme_code", "tariff_item", "country_group", "valid_from"],
    page: "/masters/schemes",
    fields: [
      { name: "scheme_code", label: "Scheme", type: "select", required: true, optionsFrom: "schemes", upper: true },
      { name: "tariff_item", label: "Tariff item / HS code", type: "text", required: true, maxLength: 20 },
      { name: "country_group", label: "Country group (MEIS)", type: "select", options: MEIS_GROUPS },
      { name: "rate_pct", label: "Rate %", type: "number" },
      { name: "cap_per_unit", label: "Cap per unit", type: "number" },
      { name: "cap_unit", label: "Cap unit", type: "text", upper: true, maxLength: 20 },
      { name: "valid_from", label: "Valid from", type: "date" },
      { name: "valid_to", label: "Valid to", type: "date" },
      { name: "description", label: "Description", type: "text", maxLength: 500 },
    ],
  },
  rules: {
    key: "rules",
    table: "m_rules",
    stamp: true,
    title: "Time limits (Section 6 rules)",
    noun: "time limit",
    nouns: "time limits",
    perCompany: false,
    naturalKey: ["key"],
    page: "/masters/schemes",
    fields: [
      { name: "key", label: "Rule key", type: "text", required: true, fixedOnEdit: true, pattern: "^[a-z0-9_]{3,60}$", patternHelp: "Rule key is small letters, digits and _ only." },
      { name: "value", label: "Value", type: "number", required: true },
      { name: "unit", label: "Unit", type: "select", required: true, options: RULE_UNITS },
      { name: "description", label: "Description", type: "text", required: true, maxLength: 300 },
      { name: "confirmed", label: "Confirmed by the DGFT consultant", type: "bool" },
    ],
  },
  statuses: {
    key: "statuses",
    table: "m_status_lists",
    title: "M8 Status lists",
    noun: "status",
    nouns: "statuses",
    perCompany: false,
    naturalKey: ["list_key", "value"],
    page: "/masters/statuses",
    fields: [
      { name: "list_key", label: "List", type: "text", required: true, fixedOnEdit: true, pattern: "^[a-z0-9_]{2,40}$", patternHelp: "List key is small letters, digits and _ (e.g. aa, be, sb)." },
      { name: "value", label: "Status", type: "text", required: true, fixedOnEdit: true, maxLength: 80 },
      { name: "sort", label: "Order", type: "int", required: true },
      { name: "proof_doc_type", label: "Proof document type", type: "text", pattern: "^[a-z0-9_]{2,40}$", patternHelp: "Proof document type is small letters, digits and _ (e.g. eodc_letter).", help: "A record moves to this status only with this document attached.", nullable: true },
      { name: "is_final", label: "Final (cannot be left)", type: "bool" },
    ],
  },
};

export const isMasterKey = (k: string): k is MasterKey => Object.prototype.hasOwnProperty.call(MASTERS, k);

/** Masters with a pick-list (GET /api/v2/masters/[master]/options). */
export const OPTION_MASTERS = ["parties", "items", "countries", "ports", "agencies", "schemes", "statuses"] as const;
export type OptionMaster = (typeof OPTION_MASTERS)[number];

export interface Option {
  value: string;
  label: string;
}

/** One CSV header -> field name: the field name itself or its label, any case/spacing. */
export function headerToField(def: MasterDef, header: string): string | null {
  const h = header.trim().toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (def.perCompany && (h === "company" || h === "company code")) return "company_code";
  for (const f of def.fields) {
    const name = f.name.replace(/_/g, " ");
    const label = f.label.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (h === name || h === label) return f.name;
  }
  return null;
}

/** Row identity in URLs: the id, or the natural key values as JSON. */
export const rowKeyOf = (def: MasterDef, row: Record<string, unknown>): string =>
  def.idColumn ? String(row[def.idColumn]) : JSON.stringify(def.naturalKey.map((k) => String(row[k] ?? "")));

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-11-25" (or a Date) -> "25-Nov-2026". */
export function ddMmmYyyy(v: string | Date | null | undefined): string {
  if (!v) return "";
  const iso = v instanceof Date ? v.toISOString() : v;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}-${MON[Number(m[2]) - 1]}-${m[1]}` : String(v);
}

/** Number with en-IN grouping, up to 4 decimals. */
export const numIn = (v: unknown): string =>
  v === null || v === undefined || v === "" ? "" : Number(v).toLocaleString("en-IN", { maximumFractionDigits: 4 });
