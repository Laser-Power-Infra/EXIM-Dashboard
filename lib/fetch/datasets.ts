import { normalizeKey } from "@/lib/keys";
import type { KeyKind } from "@/lib/tabs";

/**
 * What the portal fetch collects. A fixed list: the collector, the manual
 * upload and the /fetch page all read it. Adding a dataset means adding an
 * entry here (and a scraper in tools/portal-collector).
 */
export type Portal = "dgft" | "icegate";

export const PORTALS: { key: Portal; label: string }[] = [
  { key: "dgft", label: "DGFT" },
  { key: "icegate", label: "ICEGATE" },
];

export interface FetchField {
  name: string;
  label: string;
  /** Other spellings of the column in portal reports and in the sheet. */
  aliases?: string[];
  status?: boolean;
}

export interface SheetCompare {
  field: string;
  /** Sheet column, by name. */
  column: string;
  as: "text" | "date" | "number";
}

/** A sheet tab holding the same documents, and how to find them in it. */
export interface SheetRef {
  tab: string;
  /** The tab's link key (exim_records column), or a column read by name. */
  match: KeyKind | { column: string };
  /** Sheet column dating the record, to limit "missing from the portal" to the fetched period. */
  dateColumn?: string;
  compare?: SheetCompare[];
}

export interface FetchDataset {
  key: string;
  portal: Portal;
  label: string;
  /** Field that identifies an item within a company. */
  keyField: string;
  /** How the key is normalised and linked; absent for keys the sheet does not link on. */
  keyKind?: KeyKind;
  /** Field matched against the sheet when it is not the key (an e-BRC is matched by its shipping bill). */
  sheetField?: string;
  sheetKind?: KeyKind;
  dateField?: string;
  fields: FetchField[];
  sheet: SheetRef[];
}

export const FETCH_DATASETS: FetchDataset[] = [
  {
    key: "dgft-applications",
    portal: "dgft",
    label: "DGFT applications",
    keyField: "arn",
    keyKind: "arn",
    fields: [
      { name: "arn", label: "ARN", aliases: ["application number", "application no", "application reference number", "reference number"] },
      { name: "file_no", label: "File no", aliases: ["file number"] },
      { name: "file_date", label: "File date" },
      { name: "application_date", label: "Application date", aliases: ["submitted on", "date of submission", "submission date"] },
      { name: "scheme", label: "Scheme", aliases: ["type of scheme", "scheme name"] },
      { name: "sub_scheme", label: "Sub scheme", aliases: ["type of sub scheme", "application type", "application for"] },
      { name: "ra_office", label: "RA office", aliases: ["ra", "regional authority", "office"] },
      { name: "status", label: "Status", aliases: ["file status", "application status", "current status"], status: true },
      { name: "deficiency", label: "Deficiency letter", aliases: ["deficiency letters", "deficiency", "notification", "deficiency remarks"] },
      { name: "deficiency_date", label: "Deficiency date", aliases: ["deficiency letter date", "received date"] },
      { name: "licence_no", label: "Licence no", aliases: ["authorisation number", "authorisation no", "advance license no", "licence number", "license no"] },
    ],
    sheet: [
      {
        tab: "all-application",
        match: "arn",
        compare: [
          { field: "status", column: "FILE STATUS", as: "text" },
          { field: "file_no", column: "FILE NUMBER", as: "text" },
        ],
      },
    ],
  },
  {
    key: "dgft-authorisations",
    portal: "dgft",
    label: "Advance Authorisation and EPCG licences",
    keyField: "licence_no",
    keyKind: "licence",
    fields: [
      { name: "licence_no", label: "Licence no", aliases: ["authorisation number", "authorisation no", "advance license no", "adv lic no", "epcg license no", "licence number", "license no", "license number"] },
      { name: "scheme", label: "Scheme", aliases: ["type of authorisation", "authorisation type", "scheme name"] },
      { name: "issue_date", label: "Issue date", aliases: ["authorisation date", "licence date", "license date", "date of issue"] },
      { name: "file_no", label: "File no", aliases: ["file number", "file number from which authorisation is issued"] },
      { name: "export_validity", label: "Export obligation period ends", aliases: ["eo period end", "eop", "export obligation period", "eo validity"] },
      { name: "import_validity", label: "Import validity", aliases: ["import validity date", "valid upto", "validity"] },
      { name: "eo_value", label: "Export obligation (value)", aliases: ["export obligation", "eo value", "export value fob inr", "fob value"] },
      { name: "eo_fulfilled", label: "Export obligation fulfilled", aliases: ["eo fulfilled", "export fulfilled", "exports made"] },
      { name: "import_value", label: "Import value allowed (CIF)", aliases: ["cif value", "import value cif inr", "import value"] },
      { name: "import_utilised", label: "Import utilised", aliases: ["import utilized", "utilised value", "utilized value", "cif utilised"] },
      { name: "eo_extension", label: "EO extension", aliases: ["eo extension status", "eop extension", "extension"] },
      { name: "invalidation", label: "Invalidation letters", aliases: ["invalidation letter", "invalidation"] },
      { name: "closure_status", label: "Closure / EODC status", aliases: ["eodc status", "eodc", "closure", "redemption status", "status"], status: true },
    ],
    sheet: [
      { tab: "all-application", match: "licence", compare: [{ field: "export_validity", column: "EXPORT VALIDITY", as: "date" }, { field: "import_validity", column: "IMPORT VALIDITY", as: "date" }] },
      { tab: "licence-validity", match: "licence", compare: [{ field: "export_validity", column: "EXPORT VALIDITY", as: "date" }, { field: "import_validity", column: "IMPORT VALIDITY", as: "date" }] },
      { tab: "authorisations", match: "licence", compare: [{ field: "issue_date", column: "Authorisation Date", as: "date" }] },
      { tab: "epcg", match: "licence", compare: [{ field: "issue_date", column: "license date", as: "date" }] },
    ],
  },
  {
    key: "dgft-ebrc",
    portal: "dgft",
    label: "e-BRC",
    keyField: "brc_no",
    sheetField: "sb_no",
    sheetKind: "sb",
    dateField: "brc_date",
    fields: [
      { name: "brc_no", label: "BRC no", aliases: ["bank realisation certificate no", "ebrc number", "e brc number", "brc number", "ebrc no"] },
      { name: "brc_date", label: "BRC date", aliases: ["date of issue of brc", "ebrc date"] },
      { name: "status", label: "BRC status", aliases: ["brc status", "ebrc status"], status: true },
      { name: "sb_no", label: "Shipping bill no", aliases: ["shb no", "shipping bill number", "sb number", "shipping bill no"] },
      { name: "sb_date", label: "Shipping bill date", aliases: ["shb date", "shipping bill date"] },
      { name: "port", label: "Port", aliases: ["shb port", "port code", "shipping bill port"] },
      { name: "bill_id", label: "Bill ID", aliases: ["bill id no"] },
      { name: "bank", label: "Bank", aliases: ["banks name", "bank name"] },
      { name: "realised_value", label: "Realised value", aliases: ["realised value in foreign currency", "realized value", "total realised value"] },
      { name: "currency", label: "Currency", aliases: ["currency of realisation", "currency code"] },
      { name: "realisation_date", label: "Realisation date", aliases: ["date of realisation of money by bank", "date of realisation"] },
      { name: "utilisation_status", label: "Utilisation status", aliases: ["brc utilisation status"], status: true },
    ],
    sheet: [
      {
        tab: "e-brc",
        match: "sb",
        dateColumn: "BRC Date",
        compare: [
          { field: "status", column: "BRC Status", as: "text" },
          { field: "brc_no", column: "BANK REALISATION CERTIFICATE NO", as: "text" },
        ],
      },
    ],
  },
  {
    key: "icegate-boe",
    portal: "icegate",
    label: "Bills of entry",
    keyField: "be_no",
    keyKind: "be",
    dateField: "be_date",
    fields: [
      { name: "be_no", label: "BE no", aliases: ["be number", "bill of entry no", "bill of entry number", "boe no"] },
      { name: "be_date", label: "BE date", aliases: ["bill of entry date", "boe date"] },
      { name: "port", label: "Port", aliases: ["location", "port code", "custom house", "location code"] },
      { name: "status", label: "Status", aliases: ["be status", "current status", "current queue", "queue"], status: true },
      { name: "assessable_value", label: "Assessable value", aliases: ["total assessment value", "total assessable value", "assess value"] },
      { name: "duty", label: "Duty (INR)", aliases: ["duty amount inr", "duty amount", "total duty"] },
      { name: "payment_status", label: "Duty payment", aliases: ["payment status", "duty paid", "payment date"] },
      { name: "ooc_date", label: "Out of charge", aliases: ["ooc", "out of charge date", "ooc date"] },
      { name: "pdf_link", label: "BE copy", aliases: ["link of be", "pdf", "pdf link", "be pdf", "document link"] },
    ],
    sheet: [
      { tab: "icegate-boe", match: "be", dateColumn: "BE Date", compare: [{ field: "duty", column: "Duty Amount(INR)", as: "number" }, { field: "be_date", column: "BE Date", as: "date" }] },
      { tab: "boe", match: "be", dateColumn: "BE Date", compare: [{ field: "duty", column: "Duty Amount(INR)", as: "number" }] },
    ],
  },
  {
    key: "icegate-sb",
    portal: "icegate",
    label: "Shipping bills",
    keyField: "sb_no",
    keyKind: "sb",
    dateField: "sb_date",
    fields: [
      { name: "sb_no", label: "SB no", aliases: ["sb number", "shipping bill no", "shipping bill number", "shb no"] },
      { name: "sb_date", label: "SB date", aliases: ["shipping bill date", "shb date"] },
      { name: "port", label: "Port", aliases: ["location", "port code", "custom house", "location code"] },
      { name: "status", label: "Status", aliases: ["current status", "sb status", "shipping bill status", "current queue"], status: true },
      { name: "leo_date", label: "LEO date", aliases: ["leo", "let export date", "let export order date"] },
      { name: "egm_no", label: "EGM no", aliases: ["egm number", "egm"] },
      { name: "egm_date", label: "EGM date" },
      { name: "query_raised", label: "Query raised", aliases: ["query", "query status"], status: true },
      { name: "query_replied", label: "Query replied", aliases: ["query reply", "reply status"], status: true },
      { name: "pdf_link", label: "SB copy", aliases: ["link of sb", "pdf", "pdf link", "sb pdf", "document link"] },
    ],
    sheet: [
      {
        tab: "icegate-sb",
        match: "sb",
        dateColumn: "SB Date",
        compare: [
          { field: "status", column: "Current Status", as: "text" },
          { field: "query_raised", column: "Query Raised", as: "text" },
          { field: "sb_date", column: "SB Date", as: "date" },
        ],
      },
      { tab: "shipping-bill", match: "sb", dateColumn: "SHIPPING BILL DATE", compare: [{ field: "leo_date", column: "LEO DATE", as: "date" }] },
    ],
  },
  {
    key: "icegate-rodtep",
    portal: "icegate",
    label: "RoDTEP scrips",
    keyField: "scrip_no",
    dateField: "issue_date",
    fields: [
      { name: "scrip_no", label: "Scrip no", aliases: ["rodtep scrip no", "scrip number", "e scrip no", "escrip number"] },
      { name: "issue_date", label: "Issue date", aliases: ["scrip issue date", "scrip date"] },
      { name: "expiry_date", label: "Expiry date", aliases: ["scrip expiry date", "valid upto", "validity"] },
      { name: "amount", label: "Scrip amount", aliases: ["scrip value", "total amount", "sanction amount", "sanction amount as per icegate"] },
      { name: "balance", label: "Balance", aliases: ["total balance", "balance amount", "available balance"] },
      { name: "status", label: "Status", aliases: ["scrip status"], status: true },
      { name: "port", label: "Port", aliases: ["location", "port code", "shipping location"] },
      { name: "sb_nos", label: "Shipping bills", aliases: ["shipping bill no", "sb no", "shipping bills"] },
    ],
    sheet: [
      {
        tab: "rodtep-vs-sb",
        match: { column: "RODTEP SCRIP NO" },
        dateColumn: "SCRIP ISSUE DATE",
        compare: [
          { field: "expiry_date", column: "SCRIP EXPIRY DATE", as: "date" },
          { field: "issue_date", column: "SCRIP ISSUE DATE", as: "date" },
        ],
      },
    ],
  },
];

export const datasetByKey = (key: string): FetchDataset | undefined =>
  FETCH_DATASETS.find((d) => d.key === key);

export const fieldLabel = (dataset: FetchDataset, name: string): string =>
  dataset.fields.find((f) => f.name === name)?.label ?? name;

/** "BE No." / "be_no" / "Be  No" all become "be no". */
export const looseName = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Header text -> the dataset field it means, or null when it is not a known field. */
export function matchField(dataset: FetchDataset, header: string): string | null {
  const h = looseName(header);
  if (!h) return null;
  for (const f of dataset.fields) {
    if (looseName(f.name) === h || looseName(f.label) === h) return f.name;
  }
  for (const f of dataset.fields) {
    if (f.aliases?.some((a) => looseName(a) === h)) return f.name;
  }
  return null;
}

/** One spelling per key, the same one the sheet sync uses where the sheet links on it. */
export function normalizeItemKey(kind: KeyKind | undefined, raw: string): string | null {
  if (kind) return normalizeKey(kind, raw);
  const v = raw.trim().toUpperCase().replace(/\s+/g, "");
  return /[A-Z0-9]{4,}/.test(v) ? v : null;
}
