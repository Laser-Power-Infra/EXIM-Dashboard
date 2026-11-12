/**
 * Every tab of the IMPORT/EXPORT sheet, and how its rows are keyed.
 *
 * Adding a tab to the sheet means adding one entry here; the sync, the menu
 * and the connected checklist all read this list.
 */
export type KeyKind = "licence" | "arn" | "be" | "sb";

export const KEY_KINDS: KeyKind[] = ["licence", "arn", "be", "sb"];

export const TAB_GROUPS = [
  "Licences and applications",
  "Imports",
  "Exports",
  "Realisation and incentives",
  "Masters",
  "Other",
] as const;
export type TabGroup = (typeof TAB_GROUPS)[number];

export interface TabDef {
  key: string;
  /** Sheet tab name, exactly as in Google Sheets. */
  title: string;
  /** Name shown in the dashboard when the sheet name says little. */
  label?: string;
  gid: number;
  group: TabGroup;
  /** 0-based row holding the column names. */
  headerRow?: number;
  /** Column names (matched case-insensitively) carrying each link key. */
  keys?: Partial<Record<KeyKind, string>>;
  /** Column whose text names the company the row belongs to. */
  companyColumn?: string;
  /** Free-text status columns, offered as dropdowns. */
  statusColumns?: string[];
  /** Master data used by every company: rows carry no company. */
  shared?: boolean;
}

export const TABS: TabDef[] = [
  {
    key: "all-application",
    title: "ALL APPLICATION",
    gid: 0,
    group: "Licences and applications",
    keys: { arn: "APPLICATION NUMBER", licence: "ADVANCE LICENSE NO" },
    companyColumn: "ENTITY NAME",
    statusColumns: [
      "FILE STATUS",
      "CURRENT STATUS",
      "EXPORT PENDING/ COMPLETED",
      "IMPORT PENDING/ COMPLETED",
      "REPLY STATUS",
    ],
  },
  {
    key: "licence-validity",
    title: "Sheet25",
    label: "Licence validity (Sheet25)",
    gid: 940689373,
    group: "Licences and applications",
    keys: { licence: "ADV LIC NO." },
  },
  {
    key: "authorisations",
    title: "OTHERS",
    label: "Authorisations (OTHERS)",
    gid: 161075999,
    group: "Licences and applications",
    keys: { licence: "Authorisation Number" },
  },
  {
    key: "export-details",
    title: "EXPORT DETAILS AS PER ADVANCE LICENCE",
    gid: 569975118,
    group: "Licences and applications",
    keys: { licence: "ADVANCE LICENSE NO" },
  },
  {
    key: "import-details",
    title: "IMPORT DETAILS AS PER ADVANCE LICENCE",
    gid: 755473011,
    group: "Licences and applications",
    keys: { licence: "ADVANCE LICENSE NO" },
  },
  {
    key: "inv-letter",
    title: "INV LETTER",
    label: "Invalidation letters (INV LETTER)",
    gid: 687419902,
    group: "Licences and applications",
    keys: { arn: "APPLICATION NUMBER", licence: "ADVANCE LICENSE NO" },
  },
  {
    key: "epcg",
    title: "epcg",
    label: "EPCG",
    gid: 1108747094,
    group: "Licences and applications",
    keys: { licence: "EPCG license no", arn: "application no" },
  },
  {
    key: "notification",
    title: "NOTIFICATION",
    label: "DGFT notifications and deficiencies",
    gid: 2076538214,
    group: "Licences and applications",
    keys: { arn: "APPLICATION NUMBER", licence: "REF NO-LICENSE NO" },
    statusColumns: ["CURRENT STATUS", "RESPONDED/NOT", "APPROVAL OF MD SIR"],
  },
  {
    key: "form-responses",
    title: "Form Responses 1",
    label: "Document uploads (Form Responses 1)",
    gid: 1598241794,
    group: "Licences and applications",
    keys: { licence: "Adv.Lic No" },
    statusColumns: ["Type of document"],
  },

  {
    key: "icegate-boe",
    title: "MASTER-ICEGATE-BOE",
    label: "ICEGATE bills of entry",
    gid: 144806762,
    group: "Imports",
    keys: { be: "BE No." },
  },
  {
    key: "boe",
    title: "Bill of Entry (BOE)",
    label: "Bill of entry register",
    gid: 844766547,
    group: "Imports",
    keys: { be: "BE No.", licence: "AL NO" },
  },
  {
    key: "po-master",
    title: "PO MASTER-PU",
    label: "Import PO master (PO MASTER-PU)",
    gid: 1236125235,
    group: "Imports",
  },

  {
    key: "icegate-sb",
    title: "MASTER-ICEGATE-SB",
    label: "ICEGATE shipping bills",
    gid: 1897802915,
    group: "Exports",
    keys: { sb: "SB No." },
    statusColumns: ["Current Status", "Query Raised", "Query Replied"],
  },
  {
    key: "shipping-bill",
    title: "SHIPPING BILL",
    label: "Shipping bill register",
    gid: 524034619,
    group: "Exports",
    headerRow: 1,
    keys: { sb: "SHIPPING BILL NO." },
    companyColumn: "EXPORTER NAME",
  },
  {
    key: "sb-vs-contract",
    title: "SHIPPING BILL VS CONTRACT",
    label: "Shipping bill vs contract",
    gid: 835717375,
    group: "Exports",
    keys: { sb: "SHIPPING BILL NO." },
  },

  {
    key: "e-brc",
    title: "E-BRC",
    gid: 49657243,
    group: "Realisation and incentives",
    headerRow: 1,
    keys: { sb: "SHB No" },
    companyColumn: "FIRMS NAME",
    statusColumns: ["BRC Status", "BRC Utilisation Status", "BRC GENERATED YES/NO"],
  },
  {
    key: "brc-status",
    title: "BRC STATUS",
    label: "BRC status",
    gid: 1037505524,
    group: "Realisation and incentives",
    keys: { sb: "SHB No" },
  },
  {
    key: "rodtep-vs-sb",
    title: "RODTEP VS SHIPPING BILL",
    label: "RoDTEP vs shipping bill",
    gid: 1711767666,
    group: "Realisation and incentives",
    keys: { sb: "SHIPPING BILL NO.", be: "USED AGAINST BOE NO" },
  },
  {
    key: "meis-recvd",
    title: "MEIS RECVD STATUS",
    label: "MEIS received status",
    gid: 1424506136,
    group: "Realisation and incentives",
    keys: { sb: "SHIPPING BILL NO" },
    statusColumns: ["MEIS APPLICABLE", "PAYMENT STATUS", "CURRENT STATUS"],
  },
  {
    key: "meis-rates",
    title: "MEIS %",
    label: "MEIS rates (MEIS %)",
    gid: 764025626,
    group: "Realisation and incentives",
    shared: true,
  },
  {
    key: "meis-country",
    title: "MEIS COUNTRY CODE MASTER",
    label: "MEIS country codes",
    gid: 362222482,
    group: "Realisation and incentives",
    shared: true,
  },

  {
    key: "rm-item-master",
    title: "RM ITEM MASTER",
    label: "RM item master",
    gid: 342058148,
    group: "Masters",
    shared: true,
  },
  {
    key: "master-sheet",
    title: "MASTER SHEET",
    label: "Sheet update tracker (MASTER SHEET)",
    gid: 1852154761,
    group: "Masters",
    shared: true,
  },

  { key: "aeo", title: "AEO", gid: 1962578639, group: "Other" },
  { key: "ce-certificate", title: "CE CERTIFICATE", label: "CE certificate", gid: 55366446, group: "Other" },
  { key: "sheet37", title: "Sheet37", gid: 1164342418, group: "Other" },
];

export const tabByKey = (key: string): TabDef | undefined => TABS.find((t) => t.key === key);
export const tabLabel = (t: TabDef): string => t.label ?? t.title;

export const KEY_LABEL: Record<KeyKind, string> = {
  licence: "Licence",
  arn: "ARN",
  be: "Bill of entry",
  sb: "Shipping bill",
};

/** exim_records column holding each key. Fixed strings: safe to inline in SQL. */
export const KEY_COLUMN: Record<KeyKind, string> = {
  licence: "licence_no",
  arn: "arn",
  be: "be_no",
  sb: "sb_no",
};

/**
 * Consultant bills and rates are never stored, so no view can show them.
 * Dropped at import, by column name.
 */
export const HIDDEN_COLUMN = /shanti|sethia|sohail|mandholia|consultant/i;
