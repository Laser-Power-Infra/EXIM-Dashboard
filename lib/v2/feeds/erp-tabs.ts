/**
 * The 10 ERP tabs of Section 9 (Vikas's automated Google Sheet), as feed definitions.
 * Six already exist in v1 (lib/erp/feeds.ts); here they gain the extra optional columns
 * Section 9 asks for. The other four (domestic POs, expenses, item master, party master) are new.
 * Rows of all ten are kept in erp_feed_rows, exactly like the v1 lists.
 */
import { feedByKey, type FeedColumn, type FeedDef } from "@/lib/erp/feeds";

const col = (name: string, type: FeedColumn["type"], required: boolean, meaning: string, extra: Pick<FeedColumn, "synonyms" | "key"> = {}): FeedColumn => ({
  name,
  type,
  required,
  meaning,
  ...extra,
});

const company = col("Company", "text", true, "Laser, GMD or Dailmer", {
  synonyms: ["Company name", "Company code", "Entity", "Entity name", "Firm", "Firm name", "Firms name", "Organisation", "Organization", "Unit"],
});
const itemCode = (required: boolean) =>
  col("Item code", "text", required, "ERP item code", { synonyms: ["Item", "Item no", "Product code", "Material code", "Part no", "Part code"] });
const licenceNo = col("Licence no", "text", false, "Advance licence / EPCG number when the ERP marks it (10 digits)", {
  synonyms: ["Licence", "License no", "License", "Advance licence no", "Advance license no", "Adv lic no", "Authorisation no", "AL no"],
});

/** A v1 feed plus extra optional columns. */
function extend(key: string, extra: FeedColumn[]): FeedDef {
  const base = feedByKey(key);
  if (!base) throw new Error(`v1 ERP feed ${key} is missing`);
  const have = new Set(base.columns.map((c) => c.name));
  return { ...base, columns: [...base.columns, ...extra.filter((c) => !have.has(c.name))] };
}

export interface ErpTab {
  /** Section 9 number. */
  no: number;
  /** Tab name in Vikas's sheet (used when the whole workbook link is set). */
  sheetTab: string;
  def: FeedDef;
  usedFor: string;
}

export const ERP_TABS: ErpTab[] = [
  {
    no: 1,
    sheetTab: "Export sales contracts",
    usedFor: "SB → contract link; licence export obligation",
    def: extend("export-contracts", []),
  },
  {
    no: 2,
    sheetTab: "Export invoices & dispatches",
    usedFor: "SB → contract and invoice; FOB check",
    def: extend("export-invoices", [
      col("Commercial invoice no", "text", false, "Commercial invoice number when it differs from the ERP invoice no", { synonyms: ["Commercial inv no", "CI no"] }),
      col("FOB", "number", false, "FOB value of the row, in the currency of the row", { synonyms: ["FOB value", "FOB FC"] }),
      col("Exchange rate", "number", false, "Rate used to convert to INR", { synonyms: ["Ex rate", "Exch rate", "Conversion rate"] }),
      col("DI/MC no", "text", false, "Dispatch instruction / material challan number", { synonyms: ["DI no", "MC no", "DI MC no"] }),
      col("Container no", "text", false, "Container number(s)", { synonyms: ["Container", "Container nos"] }),
    ]),
  },
  {
    no: 3,
    sheetTab: "Import purchase orders",
    usedFor: "BE → PO link; LC no on BE lines; licence import use",
    def: extend("import-pos", [licenceNo]),
  },
  {
    no: 4,
    sheetTab: "GRN history",
    usedFor: "BE → GRN link; import reconciliation",
    def: extend("grn", []),
  },
  {
    no: 5,
    sheetTab: "Domestic POs against invalidation",
    usedFor: "Invalidation letter lines: quantity supplied",
    def: {
      key: "domestic-pos",
      label: "Domestic POs against invalidation",
      about: "Every domestic purchase order placed against an invalidation letter, with the quantity received.",
      origin: "ERP",
      columns: [
        company,
        col("PO no", "text", true, "Domestic purchase order number", { key: "po_no", synonyms: ["PO", "Purchase order no", "PO ref"] }),
        col("PO date", "date", false, "Date of the purchase order", { synonyms: ["Date", "Order date"] }),
        col("Supplier", "text", true, "Supplier name", { synonyms: ["Supplier name", "Vendor", "Vendor name", "Party", "Party name"] }),
        itemCode(true),
        col("Item name", "text", false, "Item description", { synonyms: ["Item description", "Description", "Material name"] }),
        col("Qty", "number", true, "Ordered quantity", { synonyms: ["PO qty", "Order qty"] }),
        col("UOM", "text", false, "Unit of the quantity", { synonyms: ["Unit", "Unit of measure"] }),
        col("Qty received", "number", false, "Quantity received so far (GRN); the PO qty is used when blank", { synonyms: ["Received qty", "GRN qty", "Supplied qty"] }),
        col("Invalidation letter no", "text", false, "ARN or letter number of the invalidation letter. Give this or the licence no", {
          synonyms: ["Invalidation letter", "Invalidation ARN", "ARN", "Application number", "Letter no"],
        }),
        licenceNo,
      ],
    },
  },
  {
    no: 6,
    sheetTab: "Export receipts",
    usedFor: "BRC realisation: payments received per SB",
    def: extend("receipts", []),
  },
  {
    no: 7,
    sheetTab: "Import payments",
    usedFor: "Payment status per BE",
    def: extend("payments", []),
  },
  {
    no: 8,
    sheetTab: "Freight, CHA & clearing expenses",
    usedFor: "Landed cost; export cost (kept as a list)",
    def: {
      key: "expenses",
      label: "Freight, CHA and clearing expenses",
      about: "Every freight, CHA and clearing bill with the BE/SB or PO/invoice it belongs to.",
      origin: "ERP",
      columns: [
        company,
        col("Vendor", "text", true, "CHA, forwarder or transporter", { synonyms: ["Vendor name", "Party", "Party name", "Supplier", "CHA"] }),
        col("Bill no", "text", true, "Vendor bill number", { synonyms: ["Bill", "Invoice no", "Vendor bill no"] }),
        col("Bill date", "date", true, "Date of the bill", { synonyms: ["Date", "Invoice date"] }),
        col("BE no", "text", false, "Bill of entry the bill is for", { key: "be_no", synonyms: ["BOE no", "Bill of entry no"] }),
        col("SB no", "text", false, "Shipping bill the bill is for", { key: "sb_no", synonyms: ["Shipping bill no", "SHB no"] }),
        col("PO no", "text", false, "Import PO the bill is for", { key: "po_no", synonyms: ["PO", "Purchase order no"] }),
        col("Invoice no", "text", false, "Export invoice the bill is for", { key: "invoice_no", synonyms: ["Export invoice no", "Inv no"] }),
        col("Expense head", "text", true, "Freight, CHA charges, port charges, demurrage and so on", { synonyms: ["Head", "Expense", "Ledger", "Account head"] }),
        col("Amount", "number", true, "Bill amount in INR", { synonyms: ["Bill amount", "Value", "Amount INR"] }),
        col("Paid status", "text", false, "Paid, Part paid or Unpaid", { synonyms: ["Status", "Payment status", "Paid"] }),
      ],
    },
  },
  {
    no: 9,
    sheetTab: "Item master",
    usedFor: "M3 Item",
    def: {
      key: "item-master",
      label: "Item master",
      about: "Every ERP item with its unit, HSN and type.",
      origin: "ERP",
      columns: [
        company,
        itemCode(true),
        col("Item name", "text", true, "Item name in the ERP", { synonyms: ["Name", "Item description", "Description", "Material name"] }),
        col("UOM", "text", false, "Stock unit", { synonyms: ["Unit", "Unit of measure", "Stock UOM"] }),
        col("HSN", "text", false, "HSN code", { synonyms: ["HSN code", "HS code", "Tariff code"] }),
        col("Type", "text", false, "RM, FG or capital goods", { synonyms: ["Item type", "Category", "Item category"] }),
      ],
    },
  },
  {
    no: 10,
    sheetTab: "Party master",
    usedFor: "M2 Party",
    def: {
      key: "party-master",
      label: "Party master",
      about: "Every ERP customer and supplier with country and address.",
      origin: "ERP",
      columns: [
        company,
        col("Party code", "text", true, "ERP party / ledger code", { synonyms: ["Code", "Ledger code", "Customer code", "Supplier code", "Account code"] }),
        col("Party name", "text", true, "Party name", { synonyms: ["Name", "Ledger name", "Customer name", "Supplier name"] }),
        col("Type", "text", false, "Customer, consignee, buyer or supplier", { synonyms: ["Party type", "Category", "Ledger type"] }),
        col("Country", "text", false, "Country name or ISO code", { synonyms: ["Country name", "Country code"] }),
        col("Address", "text", false, "Address", { synonyms: ["Party address", "Full address"] }),
      ],
    },
  },
];

export const erpTabByKey = (key: string) => ERP_TABS.find((t) => t.def.key === key);
