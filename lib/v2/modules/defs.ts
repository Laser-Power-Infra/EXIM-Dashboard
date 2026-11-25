/**
 * The 9 modules (spec Section 3) as data: header fields, line sections, keys, status lists and
 * who may do what. One definition per module drives the list page, the entry forms and the
 * server-side save rules (lib/v2/modules/save.ts). Pure: also loaded in the browser.
 */

/** Masters served by GET /api/v2/masters/<master>/options (pick-lists only, no free text). */
export type MasterName = "parties" | "items" | "countries" | "ports" | "agencies" | "schemes";

/** Document-number formats (entry rule 2). */
export type KeyFormat = "licence" | "arn" | "be" | "sb" | "scrip" | "ebrc";

export type FieldKind =
  | "text"
  | "textarea"
  | "int"
  | "seq" // line number: filled with the next free number when left blank
  | "amount"
  | "rate" // exchange rate
  | "date"
  | "currency"
  | "select" // fixed options
  | "flags" // several fixed options (text[])
  | "key" // a document number, normalised (keyFormat)
  | "master" // id/code from a master
  | "masterMulti" // several codes from a master (text[])
  | "status" // value from the M8 status list
  | "qty" // qty_doc + uom_doc as on the document -> qty + uom in the item master UOM
  | "lineRef" // a line of another section of the same record
  | "parentRef"; // the record this one hangs under (scrip -> claim), set from ?<name>= on new

/** A status list that depends on another field (authorisation type, benefit, compliance kind). */
export type StatusListRef = string | { by: string; map: Record<string, string>; fallback?: string };

export interface FieldDef {
  name: string;
  label: string;
  kind: FieldKind;
  required?: boolean;
  /** Shown as a column on the list page. */
  list?: boolean;
  /** Finance + Approver only (consultant / CE fees, write-offs). */
  restricted?: boolean;
  /** Shown, never typed (filled by ERP, a calculation or an approval). */
  readOnly?: boolean;
  options?: string[];
  keyFormat?: KeyFormat;
  master?: MasterName;
  /** Narrows the pick-list (agency type CHA / BANK / DGFT_CONSULTANT...); also checked on save. */
  masterType?: string;
  /** Text column that keeps the master's name next to the id (party_name, item_name...). */
  nameField?: string;
  statusList?: StatusListRef;
  /** lineRef: section key and the field shown as its label. */
  lineSection?: string;
  lineLabel?: string;
  /** parentRef: module slug of the parent record. */
  parentModule?: string;
  help?: string;
  /** Show only when another header field has one of these values (EPCG-only fields). */
  showIf?: { field: string; in: string[] };
  wide?: boolean;
}

export interface SectionDef {
  key: string; // url segment
  title: string;
  noun: string;
  table: string;
  fk: string;
  fields: FieldDef[];
  orderBy: string;
  restricted?: boolean;
  /** The table has no company_code/iec columns (scrip_sbs). */
  noCompany?: boolean;
  /** No id column; the row is identified by fk + these columns. */
  pk?: string[];
  /** A unique document number on the line: a duplicate is refused with a link to its record. */
  uniqueKey?: { field: string; label: string };
  showIf?: { field: string; in: string[] };
  /** Line count shown on the list page. */
  countInList?: string;
}

/** Records of another module that hang under this one (scrips under a claim). */
export interface ChildModuleDef {
  module: string;
  fk: string;
  title: string;
}

export interface ModuleDef {
  slug: string;
  title: string;
  singular: string;
  noun: string;
  table: string;
  /** Unique key of the header (entry rule 2); the first field is the main document number. */
  key: { fields: string[]; label: string };
  /** For documents (key_kind) and Linked records. */
  docKey?: { field: string; kind: "licence" | "arn" | "be" | "sb" | "scrip" | "letter" | "file" };
  /** Header fields carrying a number that links across modules. */
  linkKeys?: { field: string; kind: "licence" | "arn" | "be" | "sb" }[];
  fields: FieldDef[];
  sections: SectionDef[];
  childModules?: ChildModuleDef[];
  /** Moving the status to one of these needs the approver (closures, write-offs, reply approval). */
  approveStatuses?: string[];
  /** Approver-only actions on the record. */
  actions?: { key: string; label: string; help: string }[];
  /** Show the closure checklist link (authorisations). */
  closureLink?: boolean;
  /** Has record_status / checked_by (every module header does). */
  menuNote?: string;
  /** Not a menu entry; reached from another module. */
  hiddenFromMenu?: boolean;
}

export const CURRENCIES = ["INR", "USD", "EUR", "GBP", "JPY", "CNY", "AED", "SGD", "CHF", "AUD"];

const remarks: FieldDef = { name: "remarks", label: "Remarks", kind: "textarea", wide: true };
const currency = (name = "currency"): FieldDef => ({ name, label: "Currency", kind: "currency" });
const item = (nameField = "item_name"): FieldDef => ({ name: "item_id", label: "Item", kind: "master", master: "items", nameField, list: true });
const qty: FieldDef = { name: "qty", label: "Quantity", kind: "qty", help: "As on the document; converted to the item master unit." };

export const MODULES: ModuleDef[] = [
  // ---------------------------------------------------------------- 1 DGFT applications
  {
    slug: "applications",
    title: "DGFT applications",
    singular: "application",
    noun: "applications",
    table: "dgft_applications",
    key: { fields: ["arn"], label: "ARN" },
    docKey: { field: "arn", kind: "arn" },
    linkKeys: [{ field: "arn", kind: "arn" }, { field: "licence_no", kind: "licence" }],
    fields: [
      { name: "arn", label: "ARN", kind: "key", keyFormat: "arn", required: true, list: true },
      { name: "file_no", label: "File no", kind: "text", list: true },
      { name: "scheme_code", label: "Scheme", kind: "master", master: "schemes", list: true },
      { name: "sub_scheme", label: "Sub-scheme", kind: "text", list: true },
      { name: "applied_on", label: "Applied on", kind: "date", list: true },
      { name: "status", label: "Status", kind: "status", statusList: "application", required: true, list: true },
      { name: "status_on", label: "Status date", kind: "date", list: true },
      { name: "ra_office", label: "RA office", kind: "text", list: true },
      { name: "consultant_id", label: "Consultant", kind: "master", master: "agencies", masterType: "DGFT_CONSULTANT", list: true },
      { name: "licence_no", label: "Licence no (when issued)", kind: "key", keyFormat: "licence", list: true },
      { name: "fob_value", label: "FOB value", kind: "amount", list: true },
      { name: "cif_value", label: "CIF value", kind: "amount", list: true },
      currency(),
      remarks,
    ],
    sections: [
      {
        key: "fees",
        title: "Consultant bills (Finance and Approver only)",
        noun: "bill",
        table: "dgft_application_fees",
        fk: "application_id",
        restricted: true,
        orderBy: "bill_date NULLS LAST, id",
        fields: [
          { name: "agency_id", label: "Consultant", kind: "master", master: "agencies", masterType: "DGFT_CONSULTANT" },
          { name: "bill_no", label: "Bill no", kind: "text" },
          { name: "bill_date", label: "Bill date", kind: "date" },
          { name: "amount", label: "Amount (INR)", kind: "amount", restricted: true },
          { name: "paid_on", label: "Paid on", kind: "date" },
        ],
      },
    ],
  },

  // ---------------------------------------------------------------- 2 Authorisations
  {
    slug: "authorisations",
    title: "Authorisations",
    singular: "authorisation",
    noun: "authorisations",
    table: "authorisations",
    key: { fields: ["licence_no"], label: "Licence no" },
    docKey: { field: "licence_no", kind: "licence" },
    linkKeys: [{ field: "licence_no", kind: "licence" }, { field: "arn", kind: "arn" }],
    closureLink: true,
    approveStatuses: ["Applied for closure", "Closed (EODC)", "Surrendered"],
    fields: [
      { name: "licence_no", label: "Licence no", kind: "key", keyFormat: "licence", required: true, list: true },
      { name: "auth_type", label: "Type", kind: "select", options: ["AA", "EPCG", "OTHER"], required: true, list: true },
      { name: "arn", label: "ARN", kind: "key", keyFormat: "arn", list: true },
      { name: "file_no", label: "File no", kind: "text", list: true },
      { name: "issued_on", label: "Issued on", kind: "date", list: true },
      { name: "import_valid_until", label: "Import valid until", kind: "date", list: true, help: "Left blank: issue date + the import validity setting (M7)." },
      { name: "eo_due_on", label: "Export obligation due", kind: "date", list: true, help: "Left blank: worked out from the issue date and the M7 setting." },
      { name: "cif_value", label: "CIF value", kind: "amount", list: true },
      { name: "fob_value", label: "FOB value", kind: "amount", list: true },
      { name: "duty_saved", label: "Duty saved", kind: "amount", list: true, showIf: { field: "auth_type", in: ["EPCG"] } },
      { name: "eo_value", label: "EO value", kind: "amount", list: true, showIf: { field: "auth_type", in: ["EPCG"] }, help: "Left blank: M7 times × duty saved." },
      currency(),
      { name: "port_code", label: "Port of registration", kind: "master", master: "ports", list: true },
      { name: "status", label: "Status", kind: "status", statusList: { by: "auth_type", map: { AA: "aa", EPCG: "epcg", OTHER: "aa" }, fallback: "aa" }, required: true, list: true },
      { name: "status_on", label: "Status date", kind: "date", list: true },
      { name: "closed_on", label: "Closed on", kind: "date", list: true },
      remarks,
    ],
    sections: [
      {
        key: "export-lines",
        title: "Export obligation lines",
        noun: "export line",
        table: "auth_export_lines",
        fk: "authorisation_id",
        orderBy: "sl_no",
        countInList: "Export lines",
        fields: [
          { name: "sl_no", label: "Sl no", kind: "seq" },
          item(),
          { name: "hsn", label: "HSN", kind: "text" },
          qty,
          { name: "fob_inr", label: "FOB (INR)", kind: "amount" },
          { name: "fob_usd", label: "FOB (USD)", kind: "amount" },
          { name: "contract_no", label: "Contract no", kind: "text" },
          { name: "party_id", label: "Party", kind: "master", master: "parties", nameField: "party_name" },
          { name: "erp_item_code", label: "ERP item code", kind: "text" },
        ],
      },
      {
        key: "import-lines",
        title: "Import entitlement lines",
        noun: "import line",
        table: "auth_import_lines",
        fk: "authorisation_id",
        orderBy: "sl_no",
        countInList: "Import lines",
        fields: [
          { name: "sl_no", label: "Sl no", kind: "seq" },
          { name: "export_sl_no", label: "For export sl no", kind: "int" },
          item(),
          { name: "hsn", label: "HSN", kind: "text" },
          qty,
          { name: "cif_value", label: "CIF value", kind: "amount" },
          { name: "rm_name", label: "Description on licence", kind: "text" },
          { name: "nature", label: "Nature", kind: "select", options: ["direct", "invalidation"], required: true },
        ],
      },
      {
        key: "epcg-goods",
        title: "EPCG capital goods and installation",
        noun: "capital-goods line",
        table: "epcg_goods",
        fk: "authorisation_id",
        orderBy: "be_date NULLS LAST, id",
        showIf: { field: "auth_type", in: ["EPCG"] },
        fields: [
          item(),
          { name: "hsn", label: "HSN", kind: "text" },
          qty,
          { name: "be_no", label: "BE no", kind: "key", keyFormat: "be" },
          { name: "be_date", label: "BE date", kind: "date" },
          { name: "installation_due_on", label: "Installation due", kind: "date", help: "Left blank: BE date + the M7 setting." },
          { name: "installed_on", label: "Installed on", kind: "date" },
          { name: "certificate_filed_on", label: "Certificate filed on", kind: "date" },
          { name: "status", label: "Status", kind: "status", statusList: "epcg", required: true },
        ],
      },
      {
        key: "eo-blocks",
        title: "EPCG export obligation blocks",
        noun: "EO block",
        table: "epcg_eo_blocks",
        fk: "authorisation_id",
        orderBy: "block_no",
        showIf: { field: "auth_type", in: ["EPCG"] },
        fields: [
          { name: "block_no", label: "Block no", kind: "seq" },
          { name: "from_date", label: "From", kind: "date" },
          { name: "to_date", label: "To", kind: "date" },
          { name: "eo_required", label: "EO required", kind: "amount" },
        ],
      },
    ],
  },

  // ---------------------------------------------------------------- 3 Invalidation letters
  {
    slug: "invalidation",
    title: "Invalidation letters",
    singular: "invalidation letter",
    noun: "letters",
    table: "invalidation_letters",
    key: { fields: ["arn"], label: "ARN" },
    docKey: { field: "arn", kind: "letter" },
    linkKeys: [{ field: "arn", kind: "arn" }, { field: "licence_no", kind: "licence" }],
    fields: [
      { name: "arn", label: "ARN", kind: "key", keyFormat: "arn", required: true, list: true },
      { name: "file_no", label: "File no", kind: "text", list: true },
      { name: "licence_no", label: "Licence no", kind: "key", keyFormat: "licence", list: true },
      { name: "issued_on", label: "Issued on", kind: "date", list: true },
      { name: "status", label: "Status", kind: "status", statusList: "invalidation", required: true, list: true },
      { name: "status_on", label: "Status date", kind: "date", list: true },
      remarks,
    ],
    sections: [
      {
        key: "lines",
        title: "Supplier lines",
        noun: "supplier line",
        table: "invalidation_lines",
        fk: "letter_id",
        orderBy: "id",
        countInList: "Supplier lines",
        fields: [
          { name: "supplier_id", label: "Supplier", kind: "master", master: "parties", nameField: "supplier_name", required: true },
          { name: "item_id", label: "Raw material", kind: "master", master: "items", nameField: "rm_name", required: true },
          qty,
          { name: "erp_po_no", label: "ERP PO no", kind: "text" },
          { name: "qty_supplied", label: "Qty supplied (ERP)", kind: "amount", readOnly: true },
        ],
      },
    ],
  },

  // ---------------------------------------------------------------- 4 Bills of entry
  {
    slug: "bills-of-entry",
    title: "Bills of entry",
    singular: "bill of entry",
    noun: "bills of entry",
    table: "bills_of_entry",
    key: { fields: ["be_no", "be_date"], label: "BE no and date" },
    docKey: { field: "be_no", kind: "be" },
    linkKeys: [{ field: "be_no", kind: "be" }],
    fields: [
      { name: "be_no", label: "BE no", kind: "key", keyFormat: "be", required: true, list: true },
      { name: "be_date", label: "BE date", kind: "date", required: true, list: true },
      { name: "port_code", label: "Port", kind: "master", master: "ports", list: true },
      { name: "be_type", label: "BE type", kind: "select", options: ["Home consumption", "Warehouse", "Ex-bond", "Other"], list: true },
      { name: "supplier_id", label: "Supplier", kind: "master", master: "parties", nameField: "supplier_name", list: true },
      { name: "assessable_value", label: "Assessable value (INR)", kind: "amount", list: true },
      { name: "duty", label: "Duty (INR)", kind: "amount", list: true },
      currency(),
      { name: "payment_status", label: "Payment", kind: "select", options: ["Unpaid", "Paid"], list: true },
      { name: "payment_date", label: "Payment date", kind: "date", list: true },
      { name: "queue", label: "Queue", kind: "text", list: true },
      { name: "status", label: "Status", kind: "status", statusList: "be", required: true, list: true },
      { name: "status_on", label: "Status date", kind: "date", list: true },
      remarks,
    ],
    sections: [
      {
        key: "lines",
        title: "Lines",
        noun: "line",
        table: "be_lines",
        fk: "be_id",
        orderBy: "line_no",
        countInList: "Lines",
        fields: [
          { name: "line_no", label: "Line no", kind: "seq" },
          item(),
          { name: "hsn", label: "HSN", kind: "text" },
          qty,
          { name: "assessable_value", label: "Assessable value", kind: "amount" },
          { name: "duty", label: "Duty", kind: "amount" },
          { name: "po_no", label: "PO no", kind: "text" },
          { name: "licence_no", label: "Licence debited", kind: "key", keyFormat: "licence" },
          { name: "lc_no", label: "LC no", kind: "text" },
          { name: "scrip_no", label: "Scrip used", kind: "key", keyFormat: "scrip" },
          { name: "voucher_no", label: "Voucher no", kind: "text" },
          { name: "grn_no", label: "GRN no", kind: "text" },
          { name: "flags", label: "Flags", kind: "flags", options: ["not_in_erp", "no_licence"] },
        ],
      },
    ],
  },

  // ---------------------------------------------------------------- 5 Shipping bills
  {
    slug: "shipping-bills",
    title: "Shipping bills",
    singular: "shipping bill",
    noun: "shipping bills",
    table: "shipping_bills",
    key: { fields: ["sb_no", "sb_date"], label: "SB no and date" },
    docKey: { field: "sb_no", kind: "sb" },
    linkKeys: [{ field: "sb_no", kind: "sb" }],
    fields: [
      { name: "sb_no", label: "SB no", kind: "key", keyFormat: "sb", required: true, list: true },
      { name: "sb_date", label: "SB date", kind: "date", required: true, list: true },
      { name: "leo_date", label: "LEO date", kind: "date", list: true },
      { name: "port_code", label: "Port", kind: "master", master: "ports", list: true },
      { name: "cha_id", label: "CHA", kind: "master", master: "agencies", masterType: "CHA", list: true },
      { name: "buyer_id", label: "Buyer", kind: "master", master: "parties", nameField: "buyer_name", list: true },
      { name: "consignee_id", label: "Consignee", kind: "master", master: "parties", nameField: "consignee_name", list: true },
      { name: "country_code", label: "Country", kind: "master", master: "countries", list: true },
      { name: "fob_fc", label: "FOB (foreign currency)", kind: "amount", list: true },
      currency(),
      { name: "exchange_rate", label: "Exchange rate", kind: "rate", list: true },
      { name: "fob_inr", label: "FOB (INR)", kind: "amount", list: true, help: "Left blank: FOB × exchange rate." },
      { name: "igst_amount", label: "IGST", kind: "amount", list: true },
      { name: "scheme_codes", label: "Schemes on the SB", kind: "masterMulti", master: "schemes", list: true },
      { name: "contract_no", label: "Contract no", kind: "text", list: true },
      { name: "invoice_no", label: "Invoice no", kind: "text", list: true },
      { name: "egm_no", label: "EGM no", kind: "text", list: true },
      { name: "egm_date", label: "EGM date", kind: "date", list: true },
      { name: "status", label: "Status", kind: "status", statusList: "sb", required: true, list: true },
      { name: "status_on", label: "Status date", kind: "date", list: true },
      { name: "query_text", label: "Customs query", kind: "textarea", wide: true },
      remarks,
    ],
    sections: [
      {
        key: "lines",
        title: "Item lines",
        noun: "line",
        table: "sb_lines",
        fk: "sb_id",
        orderBy: "line_no",
        countInList: "Lines",
        fields: [
          { name: "line_no", label: "Line no", kind: "seq" },
          item(),
          { name: "hsn", label: "HSN", kind: "text" },
          qty,
          { name: "fob_fc", label: "FOB (FC)", kind: "amount" },
          { name: "fob_inr", label: "FOB (INR)", kind: "amount" },
          { name: "licence_no", label: "Licence debited", kind: "key", keyFormat: "licence" },
          { name: "drawback_sr_no", label: "Drawback sr no", kind: "text" },
        ],
      },
      {
        key: "rm-consumed",
        title: "Raw material consumed",
        noun: "RM line",
        table: "sb_rm_consumed",
        fk: "sb_id",
        orderBy: "id",
        fields: [
          { name: "sb_line_id", label: "For SB line", kind: "lineRef", lineSection: "lines", lineLabel: "line_no" },
          { name: "item_id", label: "Raw material", kind: "master", master: "items", nameField: "rm_name", required: true },
          qty,
        ],
      },
      {
        key: "containers",
        title: "Containers",
        noun: "container",
        table: "sb_containers",
        fk: "sb_id",
        orderBy: "container_no",
        fields: [
          { name: "container_no", label: "Container no", kind: "text", required: true },
          { name: "seal_no", label: "Seal no", kind: "text" },
          { name: "size", label: "Size", kind: "select", options: ["20'", "40'", "40' HC", "LCL", "Other"] },
        ],
      },
    ],
  },

  // ---------------------------------------------------------------- 6 Benefits (claims) and scrips
  {
    slug: "benefits",
    title: "Benefit claims",
    singular: "benefit claim",
    noun: "claims",
    table: "benefit_claims",
    key: { fields: ["sb_no", "benefit"], label: "SB no and benefit" },
    docKey: { field: "sb_no", kind: "sb" },
    linkKeys: [{ field: "sb_no", kind: "sb" }],
    menuNote: "Claims per shipping bill. Scrips and their use against bills of entry are on the Scrips page.",
    fields: [
      { name: "sb_no", label: "SB no", kind: "key", keyFormat: "sb", required: true, list: true },
      { name: "benefit", label: "Benefit", kind: "select", options: ["DRAWBACK", "RODTEP", "MEIS"], required: true, list: true, help: "MEIS is closed: history only, no new claims." },
      { name: "claimed_on", label: "Claimed on", kind: "date", list: true },
      { name: "claim_amount", label: "Claim amount (INR)", kind: "amount", list: true },
      { name: "sanctioned_on", label: "Sanctioned on", kind: "date", list: true },
      { name: "sanctioned_amount", label: "Sanctioned amount", kind: "amount", list: true },
      { name: "credited_on", label: "Credited on", kind: "date", list: true },
      { name: "credited_amount", label: "Credited amount", kind: "amount", list: true },
      { name: "status", label: "Status", kind: "status", statusList: { by: "benefit", map: { DRAWBACK: "drawback", RODTEP: "rodtep", MEIS: "meis" }, fallback: "drawback" }, required: true, list: true },
      { name: "status_on", label: "Status date", kind: "date", list: true },
      remarks,
    ],
    sections: [],
    childModules: [{ module: "scrips", fk: "claim_id", title: "Scrips from this claim" }],
  },
  {
    slug: "scrips",
    title: "Scrips",
    singular: "scrip",
    noun: "scrips",
    table: "scrips",
    key: { fields: ["scrip_no"], label: "Scrip no" },
    docKey: { field: "scrip_no", kind: "scrip" },
    hiddenFromMenu: true,
    menuNote: "RoDTEP and MEIS scrips: the shipping bills each covers and its use against bills of entry.",
    fields: [
      { name: "scrip_no", label: "Scrip no", kind: "key", keyFormat: "scrip", required: true, list: true },
      { name: "benefit", label: "Benefit", kind: "select", options: ["RODTEP", "MEIS"], required: true, list: true },
      { name: "claim_id", label: "From claim", kind: "parentRef", parentModule: "benefits", list: true },
      { name: "file_no", label: "File no", kind: "text", list: true },
      { name: "issued_on", label: "Issued on", kind: "date", list: true },
      { name: "expires_on", label: "Expires on", kind: "date", list: true },
      { name: "fob_value", label: "FOB value", kind: "amount", list: true },
      { name: "duty_credit", label: "Duty credit (face value)", kind: "amount", list: true },
      { name: "status", label: "Status", kind: "status", statusList: { by: "benefit", map: { RODTEP: "rodtep", MEIS: "meis" }, fallback: "rodtep" }, required: true, list: true },
    ],
    sections: [
      {
        key: "sbs",
        title: "Shipping bills covered",
        noun: "shipping bill",
        table: "scrip_sbs",
        fk: "scrip_id",
        noCompany: true,
        pk: ["sb_no"],
        orderBy: "sb_no",
        countInList: "SBs",
        fields: [
          { name: "sb_no", label: "SB no", kind: "key", keyFormat: "sb", required: true },
          { name: "amount", label: "Amount", kind: "amount" },
        ],
      },
      {
        key: "utilisations",
        title: "Used against bills of entry",
        noun: "use",
        table: "scrip_utilisations",
        fk: "scrip_id",
        orderBy: "used_on NULLS LAST, id",
        countInList: "Uses",
        fields: [
          { name: "be_no", label: "BE no", kind: "key", keyFormat: "be" },
          { name: "used_on", label: "Used on", kind: "date" },
          { name: "amount", label: "Amount used", kind: "amount", required: true },
        ],
      },
    ],
  },

  // ---------------------------------------------------------------- 7 Realisation
  {
    slug: "realisation",
    title: "Realisation",
    singular: "realisation",
    noun: "realisations",
    table: "realisations",
    key: { fields: ["sb_no", "invoice_no"], label: "SB no and invoice no" },
    docKey: { field: "sb_no", kind: "sb" },
    linkKeys: [{ field: "sb_no", kind: "sb" }],
    approveStatuses: ["Write-off approved"],
    actions: [{ key: "approve_writeoff", label: "Approve write-off", help: "Approver only. Records you as the approver of the write-off amount." }],
    fields: [
      { name: "sb_no", label: "SB no", kind: "key", keyFormat: "sb", required: true, list: true },
      { name: "invoice_no", label: "Invoice no", kind: "text", required: true, list: true },
      { name: "invoice_value", label: "Invoice value", kind: "amount", list: true },
      currency(),
      { name: "due_on", label: "Realisation due", kind: "date", list: true, help: "Left blank: SB date + the BRC realisation setting (M7)." },
      { name: "writeoff_amount", label: "Write-off amount", kind: "amount", restricted: true, list: true },
      { name: "writeoff_reason", label: "Write-off reason", kind: "text", restricted: true },
      { name: "writeoff_approved_by", label: "Write-off approved by", kind: "text", restricted: true, readOnly: true, list: true },
      { name: "writeoff_approved_on", label: "Write-off approved on", kind: "date", restricted: true, readOnly: true },
      { name: "status", label: "Status", kind: "status", statusList: "brc", required: true, list: true },
      { name: "status_on", label: "Status date", kind: "date", list: true },
      remarks,
    ],
    sections: [
      {
        key: "receipts",
        title: "Payments received",
        noun: "receipt",
        table: "realisation_receipts",
        fk: "realisation_id",
        orderBy: "received_on NULLS LAST, id",
        countInList: "Receipts",
        fields: [
          { name: "received_on", label: "Received on", kind: "date" },
          { name: "amount_fc", label: "Amount (FC)", kind: "amount" },
          currency(),
          { name: "amount_inr", label: "Amount (INR)", kind: "amount" },
          { name: "bank_id", label: "Bank", kind: "master", master: "agencies", masterType: "BANK" },
          { name: "reference", label: "Reference", kind: "text" },
        ],
      },
      {
        key: "ebrcs",
        title: "e-BRCs",
        noun: "e-BRC",
        table: "ebrcs",
        fk: "realisation_id",
        orderBy: "realised_on NULLS LAST, id",
        countInList: "e-BRCs",
        uniqueKey: { field: "ebrc_no", label: "e-BRC no" },
        fields: [
          { name: "ebrc_no", label: "e-BRC no", kind: "key", keyFormat: "ebrc", required: true },
          { name: "bank_id", label: "Bank", kind: "master", master: "agencies", masterType: "BANK", nameField: "bank_name" },
          { name: "realised_on", label: "Realised on", kind: "date" },
          { name: "value_fc", label: "Value (FC)", kind: "amount" },
          currency(),
          { name: "value_inr", label: "Value (INR)", kind: "amount" },
        ],
      },
    ],
  },

  // ---------------------------------------------------------------- 8 Compliance register
  {
    slug: "compliance",
    title: "Compliance register",
    singular: "compliance item",
    noun: "items",
    table: "compliance_items",
    key: { fields: [], label: "" },
    docKey: { field: "licence_no", kind: "licence" },
    linkKeys: [{ field: "licence_no", kind: "licence" }, { field: "arn", kind: "arn" }],
    approveStatuses: ["Approved", "Closed (EODC)"],
    actions: [{ key: "approve_reply", label: "Approve reply", help: "Approver only. Records you as the approver of the reply to DGFT / Customs." }],
    fields: [
      { name: "kind", label: "Kind", kind: "select", options: ["DEFICIENCY", "AEO", "CE_CERTIFICATE", "CLOSURE"], required: true, list: true },
      { name: "title", label: "Title", kind: "text", required: true, list: true, wide: true },
      { name: "arn", label: "ARN", kind: "key", keyFormat: "arn", list: true },
      { name: "file_no", label: "File no", kind: "text", list: true },
      { name: "licence_no", label: "Licence no", kind: "key", keyFormat: "licence", list: true },
      { name: "agency_id", label: "Agency (consultant / CE)", kind: "master", master: "agencies", list: true },
      { name: "received_on", label: "Received on", kind: "date", list: true },
      { name: "reply_due_on", label: "Reply due", kind: "date", list: true, help: "Deficiency left blank: received date + the M7 setting." },
      { name: "replied_on", label: "Replied on", kind: "date", list: true },
      { name: "approved_by", label: "Reply approved by", kind: "text", readOnly: true, list: true },
      { name: "approved_on", label: "Reply approved on", kind: "date", readOnly: true },
      { name: "valid_until", label: "Certificate valid until", kind: "date", list: true, showIf: { field: "kind", in: ["AEO"] } },
      { name: "invoice_no", label: "CE fee invoice no", kind: "text", showIf: { field: "kind", in: ["CE_CERTIFICATE"] } },
      { name: "fee_amount", label: "Fee amount", kind: "amount", restricted: true, list: true },
      { name: "fee_paid_on", label: "Fee paid on", kind: "date", restricted: true },
      { name: "status", label: "Status", kind: "status", statusList: { by: "kind", map: { DEFICIENCY: "deficiency", AEO: "aeo", CE_CERTIFICATE: "ce_certificate", CLOSURE: "closure" }, fallback: "deficiency" }, required: true, list: true },
      { name: "status_on", label: "Status date", kind: "date", list: true },
      { name: "details", label: "Details", kind: "textarea", wide: true },
    ],
    sections: [
      {
        key: "points",
        title: "Points (one row per deficiency point)",
        noun: "point",
        table: "compliance_points",
        fk: "item_id",
        orderBy: "point_no",
        countInList: "Points",
        fields: [
          { name: "point_no", label: "Point no", kind: "seq" },
          { name: "point", label: "Point", kind: "textarea", required: true, wide: true },
          { name: "reply", label: "Reply", kind: "textarea", wide: true },
          { name: "status", label: "Status", kind: "select", options: ["Open", "Replied", "Closed"], required: true },
        ],
      },
    ],
  },
];

export const MODULE_BY_SLUG = new Map(MODULES.map((m) => [m.slug, m]));
export const MODULE_BY_TABLE = new Map(MODULES.map((m) => [m.table, m]));

export function moduleDef(slug: string): ModuleDef | undefined {
  return MODULE_BY_SLUG.get(slug);
}

/** The status list key of a record (it can depend on the type / benefit / kind field). */
export function statusListKey(ref: StatusListRef | undefined, values: Record<string, unknown>): string | null {
  if (!ref) return null;
  if (typeof ref === "string") return ref;
  const v = values[ref.by];
  return (typeof v === "string" && ref.map[v]) || ref.fallback || null;
}

export function shown(cond: { field: string; in: string[] } | undefined, values: Record<string, unknown>): boolean {
  return !cond || cond.in.includes(String(values[cond.field] ?? ""));
}

/** The number a record is known by (header list link, page title). */
export function recordLabel(def: ModuleDef, r: Record<string, unknown>): string {
  if (def.slug === "compliance") return `${r.kind ?? ""} ${r.title ?? ""}`.trim() || `Item ${r.id}`;
  const main = def.key.fields[0];
  const v = r[main];
  return v ? String(v) : `#${r.id}`;
}
