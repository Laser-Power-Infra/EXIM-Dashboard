/**
 * The datasets the ERP side is asked to share, and the columns each must carry.
 *
 * A feed is a Google Sheet tab or CSV whose link is pasted on /erp. Adding a
 * column or a spelling of a header here is all it takes; nothing else names columns.
 */
export type FeedColumnType = "text" | "number" | "date";

/** erp_feed_rows columns that link a row to other feeds and to the sheet tabs. */
export type JoinKey = "contract_no" | "po_no" | "lc_no" | "be_no" | "sb_no" | "invoice_no";
export const JOIN_KEYS: JoinKey[] = ["contract_no", "po_no", "lc_no", "be_no", "sb_no", "invoice_no"];

export interface FeedColumn {
  /** Name in the template, in the table and as the key in the stored row. */
  name: string;
  type: FeedColumnType;
  required: boolean;
  meaning: string;
  /** Other headers accepted for this column. Case, spaces and punctuation never matter. */
  synonyms?: string[];
  key?: JoinKey;
}

export interface FeedDef {
  key: string;
  label: string;
  /** One sentence for the card. */
  about: string;
  /** Where the data lives today. */
  origin: string;
  columns: FeedColumn[];
}

const col = (
  name: string,
  type: FeedColumnType,
  required: boolean,
  meaning: string,
  extra: Pick<FeedColumn, "synonyms" | "key"> = {},
): FeedColumn => ({ name, type, required, meaning, ...extra });

const company = col("Company", "text", true, "Laser, GMD or Dailmer", {
  synonyms: ["Company name", "Company code", "Entity", "Entity name", "Firm", "Firm name", "Firms name", "Organisation", "Organization", "Unit"],
});
const currency = (required = true) =>
  col("Currency", "text", required, "Currency code, for example USD, EUR or INR", {
    synonyms: ["Curr", "Cur", "Currency code", "CCY", "FC"],
  });
const itemCode = col("Item code", "text", true, "ERP item code", {
  synonyms: ["Item", "Item no", "Product code", "Material code", "Part no", "Part code"],
});
const itemName = col("Item name", "text", false, "Item description", {
  synonyms: ["Item description", "Description", "Product name", "Material name", "Product", "Material"],
});
const uom = col("UOM", "text", false, "Unit of the quantity, for example KG or KM", {
  synonyms: ["Unit of measure", "Unit of measurement", "Units", "Qty unit"],
});
const rate = col("Rate", "number", false, "Price per unit, in the currency of the row", {
  synonyms: ["Unit rate", "Unit price", "Price"],
});
const country = (meaning: string) =>
  col("Country", "text", false, meaning, { synonyms: ["Country name", "Destination country", "Origin country", "Country of origin", "Destination"] });

const contractNo = (required: boolean, meaning: string) =>
  col("Contract no", "text", required, meaning, {
    key: "contract_no",
    synonyms: ["Contract", "Contract ref", "Contract ref no", "Export contract no", "Sales contract no", "Sale contract no", "SC no", "Sales order no", "SO no", "Order no"],
  });
const poNo = (required: boolean, meaning: string) =>
  col("PO no", "text", required, meaning, {
    key: "po_no",
    synonyms: ["PO", "P O no", "Purchase order", "Purchase order no", "Import PO no", "PO ref", "PO ref no"],
  });
const lcNo = (required: boolean, meaning: string) =>
  col("LC no", "text", required, meaning, {
    key: "lc_no",
    synonyms: ["LC", "L C no", "Letter of credit", "Letter of credit no", "LC ref", "LC ref no"],
  });
const invoiceNo = (required: boolean, meaning: string) =>
  col("Invoice no", "text", required, meaning, {
    key: "invoice_no",
    synonyms: ["Invoice", "Inv no", "Export invoice no", "Bill no", "Invoice ref"],
  });

export const FEEDS: FeedDef[] = [
  {
    key: "export-contracts",
    label: "Export contracts",
    about: "Every export contract with its buyer, item, quantity and value. One row per contract item.",
    origin: "ERP",
    columns: [
      company,
      contractNo(true, "Contract number as in the ERP, for example S223Y-00002"),
      col("Contract date", "date", true, "Date of the contract", { synonyms: ["Date", "Order date", "SO date", "SC date"] }),
      col("Party", "text", true, "Buyer name", { synonyms: ["Party name", "Customer", "Customer name", "Buyer", "Buyer name", "Consignee"] }),
      country("Country of the buyer"),
      itemCode,
      itemName,
      col("Qty", "number", true, "Contracted quantity", { synonyms: ["Contract qty", "Order qty"] }),
      uom,
      rate,
      currency(),
      col("Value", "number", true, "Contract value of the row, in the currency of the row", {
        synonyms: ["Amount", "Contract value", "Order value", "Total value", "Total amount", "Value FC"],
      }),
    ],
  },
  {
    key: "export-invoices",
    label: "Export invoices",
    about: "Every export invoice, the contract it belongs to and the shipping bill it went out on.",
    origin: "ERP",
    columns: [
      company,
      invoiceNo(true, "Export invoice number"),
      col("Invoice date", "date", true, "Date of the invoice", { synonyms: ["Date", "Inv date", "Bill date"] }),
      contractNo(true, "Contract the invoice is raised against"),
      col("Party", "text", false, "Buyer name", { synonyms: ["Party name", "Customer", "Customer name", "Buyer", "Buyer name", "Consignee"] }),
      itemCode,
      col("Qty", "number", true, "Invoiced quantity", { synonyms: ["Invoice qty", "Inv qty", "Dispatch qty"] }),
      col("Value", "number", true, "Invoice value of the row, in the currency of the row", {
        synonyms: ["Amount", "Invoice value", "Invoice amount", "Total value", "Total amount", "Value FC"],
      }),
      currency(),
      col("Shipping bill no", "text", false, "Shipping bill number, once filed", {
        key: "sb_no",
        synonyms: ["SB no", "S B no", "Shipping bill", "SHB no", "Ship bill no"],
      }),
      col("Dispatch date", "date", false, "Date the goods left the factory", { synonyms: ["Despatch date", "Date of dispatch", "Shipment date"] }),
    ],
  },
  {
    key: "import-pos",
    label: "Import purchase orders",
    about: "Every import purchase order with its supplier, item, value and the LC opened for it. One row per PO item.",
    origin: "ERP",
    columns: [
      company,
      poNo(true, "Purchase order number as in the ERP, for example PU22Y-00059"),
      col("PO date", "date", true, "Date of the purchase order", { synonyms: ["Date", "Order date", "Purchase order date"] }),
      col("Supplier", "text", true, "Supplier name", { synonyms: ["Supplier name", "Vendor", "Vendor name", "Party", "Party name", "Seller"] }),
      country("Country of the supplier"),
      itemCode,
      itemName,
      col("Qty", "number", true, "Ordered quantity", { synonyms: ["PO qty", "Order qty"] }),
      uom,
      rate,
      currency(),
      col("Value", "number", true, "PO value of the row, in the currency of the row", {
        synonyms: ["Amount", "PO value", "PO amount", "Order value", "Total value", "Total amount", "Value FC"],
      }),
      lcNo(false, "LC opened for this PO, blank when there is none"),
    ],
  },
  {
    key: "grn",
    label: "Goods receipt notes (GRN)",
    about: "Every receipt of imported goods, the PO it was received against and the bill of entry it came in on.",
    origin: "ERP",
    columns: [
      company,
      col("GRN no", "text", true, "Goods receipt note number", { synonyms: ["GRN", "GRN ref", "Goods receipt no", "Goods receipt note no", "MRN no", "Receipt no", "VR no"] }),
      col("GRN date", "date", true, "Date the goods were received", { synonyms: ["Date", "Receipt date", "MRN date"] }),
      poNo(true, "Purchase order the goods were received against"),
      itemCode,
      col("Qty received", "number", true, "Quantity received", { synonyms: ["Received qty", "Qty", "GRN qty", "Receipt qty", "Accepted qty"] }),
      col("BOE no", "text", false, "Bill of entry number the goods were cleared on", {
        key: "be_no",
        synonyms: ["BE no", "B E no", "Bill of entry", "Bill of entry no", "BOE"],
      }),
    ],
  },
  {
    key: "receipts",
    label: "Export payments received",
    about: "Every payment received from an export customer, with the contract or invoice it settles.",
    origin: "ERP ledgers",
    columns: [
      company,
      col("Date", "date", true, "Date the money was credited", { synonyms: ["Receipt date", "Value date", "Voucher date", "Credit date"] }),
      col("Customer ledger", "text", true, "Customer ledger name in the ERP", { synonyms: ["Customer", "Customer name", "Ledger", "Ledger name", "Party", "Party name", "Account name"] }),
      contractNo(false, "Contract the payment is against. Give this or the invoice number"),
      invoiceNo(false, "Invoice the payment is against. Give this or the contract number"),
      col("Amount", "number", true, "Amount received, in the currency of the row", { synonyms: ["Amount received", "Receipt amount", "Amount FC", "FC amount", "Value"] }),
      currency(),
      col("Bank", "text", false, "Bank account the money came into", { synonyms: ["Bank name", "Bank account", "Bank ledger"] }),
      col("Realised INR", "number", false, "Rupees credited by the bank", { synonyms: ["Realized INR", "INR amount", "Amount INR", "Realised amount INR", "INR value", "Rupee amount"] }),
    ],
  },
  {
    key: "payments",
    label: "Import payments made",
    about: "Every payment made to an import supplier: advance, against documents or LC retirement.",
    origin: "ERP ledgers",
    columns: [
      company,
      col("Date", "date", true, "Date the money was paid", { synonyms: ["Payment date", "Value date", "Voucher date", "Debit date"] }),
      col("Supplier ledger", "text", true, "Supplier ledger name in the ERP", { synonyms: ["Supplier", "Supplier name", "Vendor", "Vendor name", "Ledger", "Ledger name", "Party", "Party name", "Account name"] }),
      poNo(true, "Purchase order the payment is against"),
      col("Kind", "text", true, "Advance, Against documents or LC retirement", { synonyms: ["Payment kind", "Payment type", "Type", "Nature", "Nature of payment", "Payment mode"] }),
      col("Amount", "number", true, "Amount paid, in the currency of the row", { synonyms: ["Amount paid", "Payment amount", "Amount FC", "FC amount", "Value"] }),
      currency(),
      col("Bank", "text", false, "Bank account the money was paid from", { synonyms: ["Bank name", "Bank account", "Bank ledger"] }),
      col("INR amount", "number", false, "Rupees debited by the bank", { synonyms: ["Amount INR", "INR value", "Rupee amount", "INR", "Debit INR"] }),
    ],
  },
  {
    key: "lc",
    label: "Letters of credit (LC)",
    about: "Every LC opened or received, with its expiry date and whether it has been retired.",
    origin: "Smartsheet list “LC & BG Requirement”",
    columns: [
      company,
      lcNo(true, "LC number given by the bank"),
      col("Issuing bank", "text", true, "Bank that issued the LC", { synonyms: ["Bank", "Bank name", "Issuing bank name", "LC bank", "Opening bank"] }),
      col("Beneficiary", "text", true, "Party the LC is in favour of", { synonyms: ["Beneficiary name", "In favour of", "Supplier", "Party", "Party name"] }),
      col("Amount", "number", true, "LC amount, in the currency of the row", { synonyms: ["LC amount", "LC value", "Value"] }),
      currency(),
      col("Issue date", "date", true, "Date the LC was issued", { synonyms: ["Date of issue", "LC date", "Opening date", "Issued on"] }),
      col("Expiry date", "date", true, "Date the LC expires", { synonyms: ["Date of expiry", "Expiry", "Valid till", "Valid upto", "Validity", "Validity date", "Expires on"] }),
      poNo(false, "Import PO the LC was opened for, blank for an export LC"),
      contractNo(false, "Export contract the LC was received for, blank for an import LC"),
      col("Retirement status", "text", true, "Open, Partly retired or Retired", { synonyms: ["Status", "LC status", "Retired", "Retirement"] }),
    ],
  },
  {
    key: "bg",
    label: "Bank guarantees (BG)",
    about: "Every bank guarantee given, with its expiry date and whether it is still live.",
    origin: "Smartsheet list “LC & BG Requirement”",
    columns: [
      company,
      col("BG no", "text", true, "Bank guarantee number given by the bank", { synonyms: ["BG", "B G no", "Bank guarantee", "Bank guarantee no", "Guarantee no", "BG ref", "BG ref no"] }),
      col("Type", "text", true, "Performance, Advance payment, Bid bond, EMD and so on", { synonyms: ["BG type", "Kind", "Guarantee type", "Nature"] }),
      col("Issuing bank", "text", true, "Bank that issued the guarantee", { synonyms: ["Bank", "Bank name", "Issuing bank name", "BG bank"] }),
      col("Beneficiary", "text", true, "Party the guarantee is in favour of", { synonyms: ["Beneficiary name", "In favour of", "Customer", "Party", "Party name"] }),
      col("Amount", "number", true, "Guarantee amount", { synonyms: ["BG amount", "BG value", "Value"] }),
      col("Issue date", "date", true, "Date the guarantee was issued", { synonyms: ["Date of issue", "BG date", "Issued on"] }),
      col("Expiry date", "date", true, "Date the guarantee expires", { synonyms: ["Date of expiry", "Expiry", "Valid till", "Valid upto", "Validity", "Validity date", "Expires on"] }),
      contractNo(false, "Export contract the guarantee was given for, when there is one"),
      col("Status", "text", true, "Live, Extended, Closed or Returned", { synonyms: ["BG status", "Current status"] }),
    ],
  },
];

export const feedByKey = (key: string): FeedDef | undefined => FEEDS.find((f) => f.key === key);

/** The header row of a feed's template. */
export const feedHeader = (feed: FeedDef): string[] => feed.columns.map((c) => c.name);
