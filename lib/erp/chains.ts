/**
 * The chains across ERP feeds and sheet tabs:
 *   imports  PO -> LC -> bills of entry -> GRN -> payments
 *   exports  contract -> invoices -> shipping bills -> receipts
 * and the LCs and BGs running out. Each works on whatever has arrived so far.
 */
import { loadTab } from "../records";
import { parseDate } from "../values";
import { normalizeRef } from "./parse";
import { loadFeed, type FeedRow } from "./store";

export interface ChainTable {
  columns: { name: string; keyKind?: "be" | "sb"; status?: boolean }[];
  rows: string[][];
}

const money = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 2 });
const number = (raw: string) => (raw === "" ? 0 : Number(raw) || 0);
const count = (n: number) => (n === 0 ? "" : String(n));

/** Adds up amounts that may be in different currencies without pretending they are one. */
class Sum {
  private byCurrency = new Map<string, number>();
  add(amount: string, currency: string) {
    if (amount === "" || Number.isNaN(Number(amount))) return;
    const c = currency.toUpperCase();
    this.byCurrency.set(c, (this.byCurrency.get(c) ?? 0) + Number(amount));
  }
  get empty() {
    return this.byCurrency.size === 0;
  }
  get currencies() {
    return [...this.byCurrency.keys()];
  }
  /** The total, when every amount is in `currency`; a blank currency on either side is taken to agree. */
  in(currency: string): number | null {
    const named = new Set([currency.toUpperCase(), ...this.byCurrency.keys()].filter(Boolean));
    if (named.size > 1) return null;
    return [...this.byCurrency.values()].reduce((a, b) => a + b, 0);
  }
  /** "1,200" for one currency, "USD 1,200 + EUR 300" for several. */
  text(): string {
    if (this.byCurrency.size <= 1) return this.empty ? "" : money([...this.byCurrency.values()][0]);
    return [...this.byCurrency].map(([c, n]) => `${c || "?"} ${money(n)}`).join(" + ");
  }
}

const found = (erp: boolean, sheet: boolean) => (erp && sheet ? "ERP and sheet" : erp ? "ERP only" : "Sheet only");

/** What is owed: the value less what was settled, or why that cannot be worked out. */
function outstanding(value: Sum, settled: Sum, currency: string): string {
  if (value.empty) return "";
  const total = value.in(currency);
  const paid = settled.in(currency);
  if (total === null || paid === null) return "Mixed currencies";
  return money(total - paid);
}

// ---------------------------------------------------------------- imports

interface PoChain {
  company: string | null;
  poNo: string;
  poDate: string;
  supplier: string;
  currency: string;
  value: Sum;
  lcNos: Set<string>;
  beNos: string[];
  grnNos: Set<string>;
  qtyReceived: number;
  paid: Sum;
  paidInr: number;
  inErp: boolean;
  inSheet: boolean;
}

export interface ImportChain extends ChainTable {
  /** Sheet bills of entry that carry a PO number, and how many POs they name. */
  sheetBills: number;
  sheetPos: number;
}

export async function importChain(company: string): Promise<ImportChain> {
  const [pos, lcs, grns, payments, boe] = await Promise.all([
    loadFeed("import-pos", company),
    loadFeed("lc", company),
    loadFeed("grn", company),
    loadFeed("payments", company),
    loadTab("boe", company),
  ]);

  const chains = new Map<string, PoChain>();
  const chain = (key: string, shown: string, company: string | null): PoChain => {
    let c = chains.get(key);
    if (!c) {
      c = {
        company,
        poNo: shown,
        poDate: "",
        supplier: "",
        currency: "",
        value: new Sum(),
        lcNos: new Set(),
        beNos: [],
        grnNos: new Set(),
        qtyReceived: 0,
        paid: new Sum(),
        paidInr: 0,
        inErp: false,
        inSheet: false,
      };
      chains.set(key, c);
    }
    c.company ??= company;
    return c;
  };
  const erp = (r: FeedRow): PoChain | null => {
    if (!r.keys.po_no) return null;
    const c = chain(r.keys.po_no, r.get("PO no"), r.company);
    c.inErp = true;
    return c;
  };
  const addBe = (c: PoChain, be: string) => {
    if (be && !c.beNos.includes(be)) c.beNos.push(be);
  };

  for (const r of pos) {
    const c = erp(r);
    if (!c) continue;
    c.poDate ||= r.get("PO date");
    c.supplier ||= r.get("Supplier");
    c.currency ||= r.get("Currency").toUpperCase();
    c.value.add(r.get("Value"), r.get("Currency"));
    if (r.keys.lc_no) c.lcNos.add(r.get("LC no"));
  }
  for (const r of lcs) {
    const c = erp(r);
    if (c && r.keys.lc_no) c.lcNos.add(r.get("LC no"));
  }
  for (const r of grns) {
    const c = erp(r);
    if (!c) continue;
    c.grnNos.add(r.get("GRN no"));
    c.qtyReceived += number(r.get("Qty received"));
    if (r.keys.be_no) addBe(c, r.get("BOE no"));
  }
  for (const r of payments) {
    const c = erp(r);
    if (!c) continue;
    c.paid.add(r.get("Amount"), r.get("Currency"));
    c.paidInr += number(r.get("INR amount"));
  }

  let sheetBills = 0;
  const sheetPos = new Set<string>();
  for (const r of boe.records) {
    // The register holds "Not in ERP" and "Copy Not Available" where there is no PO.
    const key = normalizeRef(r.get("PO NUMBER"));
    if (!key) continue;
    sheetBills++;
    sheetPos.add(key);
    const c = chain(key, r.get("PO NUMBER"), r.company);
    c.inSheet = true;
    addBe(c, r.get("BE No."));
    const lc = r.get("LC Number");
    if (normalizeRef(lc)) {
      // The same LC is typed with and without spaces; show each once.
      if (![...c.lcNos].some((have) => normalizeRef(have) === normalizeRef(lc))) c.lcNos.add(lc);
    }
  }

  return {
    sheetBills,
    sheetPos: sheetPos.size,
    columns: [
      { name: "Company", status: true },
      { name: "PO no" },
      { name: "PO date" },
      { name: "Supplier" },
      { name: "Currency", status: true },
      { name: "PO value" },
      { name: "LC no" },
      { name: "Bills of entry" },
      { name: "Last BE no", keyKind: "be" },
      { name: "GRNs" },
      { name: "Qty received" },
      { name: "Paid" },
      { name: "Paid in INR" },
      { name: "Outstanding" },
      { name: "Found in", status: true },
    ],
    rows: [...chains.values()].map((c) => [
      c.company ?? "Not recognised",
      c.poNo,
      c.poDate,
      c.supplier,
      c.currency,
      c.value.text(),
      [...c.lcNos].join(", "),
      count(c.beNos.length),
      c.beNos.at(-1) ?? "",
      count(c.grnNos.size),
      c.qtyReceived ? money(c.qtyReceived) : "",
      c.paid.text(),
      c.paidInr ? money(c.paidInr) : "",
      outstanding(c.value, c.paid, c.currency),
      found(c.inErp, c.inSheet),
    ]),
  };
}

// ---------------------------------------------------------------- exports

interface ContractChain {
  company: string | null;
  contractNo: string;
  contractDate: string;
  party: string;
  country: string;
  currency: string;
  value: Sum;
  invoiceNos: Set<string>;
  invoiced: Sum;
  sbNos: string[];
  received: Sum;
  realisedInr: number;
  inErp: boolean;
  inSheet: boolean;
}

export interface ExportChain extends ChainTable {
  /** Sheet shipping bills that name a contract, and how many contracts they name. */
  sheetBills: number;
  sheetContracts: number;
}

export async function exportChain(company: string): Promise<ExportChain> {
  const [contracts, invoices, receipts, sbVsContract] = await Promise.all([
    loadFeed("export-contracts", company),
    loadFeed("export-invoices", company),
    loadFeed("receipts", company),
    loadTab("sb-vs-contract", company),
  ]);

  const chains = new Map<string, ContractChain>();
  const chain = (key: string, shown: string, company: string | null): ContractChain => {
    let c = chains.get(key);
    if (!c) {
      c = {
        company,
        contractNo: shown,
        contractDate: "",
        party: "",
        country: "",
        currency: "",
        value: new Sum(),
        invoiceNos: new Set(),
        invoiced: new Sum(),
        sbNos: [],
        received: new Sum(),
        realisedInr: 0,
        inErp: false,
        inSheet: false,
      };
      chains.set(key, c);
    }
    c.company ??= company;
    return c;
  };
  const addSb = (c: ContractChain, key: string | null, shown: string) => {
    if (key && !c.sbNos.includes(shown)) c.sbNos.push(shown);
  };

  for (const r of contracts) {
    if (!r.keys.contract_no) continue;
    const c = chain(r.keys.contract_no, r.get("Contract no"), r.company);
    c.inErp = true;
    c.contractDate ||= r.get("Contract date");
    c.party ||= r.get("Party");
    c.country ||= r.get("Country");
    c.currency ||= r.get("Currency").toUpperCase();
    c.value.add(r.get("Value"), r.get("Currency"));
  }
  // A receipt booked against an invoice only still belongs to that invoice's contract.
  const contractOfInvoice = new Map<string, string>();
  for (const r of invoices) {
    if (!r.keys.contract_no) continue;
    const c = chain(r.keys.contract_no, r.get("Contract no"), r.company);
    c.inErp = true;
    c.party ||= r.get("Party");
    c.currency ||= r.get("Currency").toUpperCase();
    if (r.keys.invoice_no) {
      c.invoiceNos.add(r.keys.invoice_no);
      contractOfInvoice.set(r.keys.invoice_no, r.keys.contract_no);
    }
    c.invoiced.add(r.get("Value"), r.get("Currency"));
    addSb(c, r.keys.sb_no, r.get("Shipping bill no"));
  }
  for (const r of receipts) {
    const key = r.keys.contract_no ?? (r.keys.invoice_no ? contractOfInvoice.get(r.keys.invoice_no) : undefined);
    if (!key) continue;
    const c = chain(key, r.get("Contract no") || key, r.company);
    c.inErp = true;
    c.party ||= r.get("Customer ledger");
    c.received.add(r.get("Amount"), r.get("Currency"));
    c.realisedInr += number(r.get("Realised INR"));
  }

  let sheetBills = 0;
  const sheetContracts = new Set<string>();
  for (const r of sbVsContract.records) {
    // "S223Y-00002@BUYER NAME"; rows without the @ ("OPEN ADV LIC") name no contract.
    const cell = r.get("CONTRACT NO@PARTY NAME");
    const at = cell.indexOf("@");
    const key = at > 0 ? normalizeRef(cell.slice(0, at)) : null;
    if (!key) continue;
    sheetBills++;
    sheetContracts.add(key);
    const c = chain(key, cell.slice(0, at).trim(), r.company);
    c.inSheet = true;
    c.party ||= cell.slice(at + 1).trim();
    const sb = r.get("SHIPPING BILL NO.");
    // The invoice feed may already have brought this shipping bill in under another spelling.
    if (r.sbNo && !c.sbNos.some((have) => have.replace(/\s+/g, "").toUpperCase() === r.sbNo)) c.sbNos.push(sb);
  }

  return {
    sheetBills,
    sheetContracts: sheetContracts.size,
    columns: [
      { name: "Company", status: true },
      { name: "Contract no" },
      { name: "Contract date" },
      { name: "Party" },
      { name: "Country" },
      { name: "Currency", status: true },
      { name: "Contract value" },
      { name: "Invoices" },
      { name: "Invoiced value" },
      { name: "Shipping bills" },
      { name: "Last SB no", keyKind: "sb" },
      { name: "Received" },
      { name: "Realised INR" },
      { name: "Outstanding" },
      { name: "Found in", status: true },
    ],
    rows: [...chains.values()].map((c) => [
      c.company ?? "Not recognised",
      c.contractNo,
      c.contractDate,
      c.party,
      c.country,
      c.currency,
      c.value.text(),
      count(c.invoiceNos.size),
      c.invoiced.text(),
      count(c.sbNos.length),
      c.sbNos.at(-1) ?? "",
      c.received.text(),
      c.realisedInr ? money(c.realisedInr) : "",
      outstanding(c.value, c.received, c.currency),
      found(c.inErp, c.inSheet),
    ]),
  };
}

// ---------------------------------------------------------------- LC and BG

/** Statuses that mean the LC or BG no longer needs watching. */
const CLOSED = /retired|closed|cancel|released|returned|settled|discharged|lapsed/i;
const NOT_CLOSED = /\bnot\b|\bun|part|pending/i;
export const EXPIRY_WINDOW_DAYS = 60;

export interface ExpiryWatch extends ChainTable {
  /** Sheet bills of entry that carry an LC number, and how many LCs they name. */
  sheetBills: number;
  sheetLcs: number;
}

export async function expiryWatch(company: string, now: Date = new Date()): Promise<ExpiryWatch> {
  const [lcs, bgs, boe] = await Promise.all([loadFeed("lc", company), loadFeed("bg", company), loadTab("boe", company)]);

  // Days are counted on the Indian calendar, whatever clock the server keeps.
  const ist = new Date(now.getTime() + 5.5 * 3600_000);
  const today = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate());

  const rows: { days: number | null; cells: string[] }[] = [];
  const watch = (kind: string, r: FeedRow, no: string, status: string, ref: string, currency: string) => {
    if (CLOSED.test(status) && !NOT_CLOSED.test(status)) return;
    const expiry = parseDate(r.get("Expiry date"));
    const days = expiry === null ? null : Math.round((expiry - today) / 86_400_000);
    if (days !== null && days > EXPIRY_WINDOW_DAYS) return;
    rows.push({
      days,
      cells: [
        r.company ?? "Not recognised",
        kind,
        no,
        r.get("Issuing bank"),
        r.get("Beneficiary"),
        r.get("Amount") === "" ? "" : money(number(r.get("Amount"))),
        currency,
        r.get("Expiry date"),
        days === null ? "" : String(days),
        days === null
          ? "Expiry date missing or unreadable"
          : days < 0
            ? `Expired ${-days} ${days === -1 ? "day" : "days"} ago`
            : days === 0
              ? "Expires today"
              : `Expires in ${days} ${days === 1 ? "day" : "days"}`,
        status,
        ref,
      ],
    });
  };
  for (const r of lcs) {
    watch("LC", r, r.get("LC no"), r.get("Retirement status"), r.get("PO no") || r.get("Contract no"), r.get("Currency"));
  }
  for (const r of bgs) {
    watch(`BG${r.get("Type") ? ` · ${r.get("Type")}` : ""}`, r, r.get("BG no"), r.get("Status"), r.get("Contract no"), "");
  }
  // Longest expired first, then the ones closest to expiry; unreadable dates at the end.
  rows.sort((a, b) => (a.days ?? Infinity) - (b.days ?? Infinity));

  let sheetBills = 0;
  const sheetLcs = new Set<string>();
  for (const r of boe.records) {
    const key = normalizeRef(r.get("LC Number"));
    if (!key) continue;
    sheetBills++;
    sheetLcs.add(key);
  }

  return {
    sheetBills,
    sheetLcs: sheetLcs.size,
    columns: [
      { name: "Company", status: true },
      { name: "Kind", status: true },
      { name: "LC or BG no" },
      { name: "Issuing bank" },
      { name: "Beneficiary" },
      { name: "Amount" },
      { name: "Currency", status: true },
      { name: "Expiry date" },
      { name: "Days left" },
      { name: "Due" },
      { name: "Status", status: true },
      { name: "PO or contract no" },
    ],
    rows: rows.map((r) => r.cells),
  };
}
