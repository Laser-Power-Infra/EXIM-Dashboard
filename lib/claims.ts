/**
 * Rules of the Claims pending page. Pure functions over synced sheet records:
 * nothing here reads the database, so every rule can be checked by hand.
 */
import { normalizeKey } from "./keys";
import { parseDate, parseNumber } from "./values";

/** The part of a sheet record these rules need (see `SheetRecord` in records.ts). */
export interface Rec {
  rowNo: number;
  company: string | null;
  sbNo: string | null;
  get(column: string): string;
}

// ---------------------------------------------------------------- cells

/** A spreadsheet error such as #REF! or #N/A: the formula's source is gone, there is no value. */
export const isSheetError = (raw: string): boolean =>
  /^#(REF|N\/A|VALUE|DIV\/0|NAME|NUM|NULL|ERROR)/i.test(raw.trim());

const BLANKS = new Set(["", "-", "NA", "N.A", "N.A.", "N/A", "NIL"]);

export const isBlank = (raw: string): boolean =>
  BLANKS.has(raw.trim().toUpperCase()) || isSheetError(raw);

/** The cell as a number; blanks and sheet errors are null, never 0. */
export const amountOf = (raw: string): number | null =>
  isBlank(raw) ? null : parseNumber(raw.trim());

const text = (raw: string): string => (isBlank(raw) ? "" : raw.trim().replace(/\s+/g, " "));
const isYes = (raw: string): boolean => /^(YES|Y)$/i.test(raw.trim());

// ---------------------------------------------------------------- financial years

export const ALL_YEARS = "all";
export const UNKNOWN_FY = "unknown";

/** Indian financial year (April to March) of a date: 20-Mar-2019 -> "2018-19". */
export function fyOf(ms: number | null): string {
  if (ms === null) return UNKNOWN_FY;
  const d = new Date(ms);
  const start = d.getUTCMonth() >= 3 ? d.getUTCFullYear() : d.getUTCFullYear() - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

export const fyLabel = (fy: string): string =>
  fy === ALL_YEARS ? "All years" : fy === UNKNOWN_FY ? "Date missing" : `FY ${fy}`;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** One spelling for every date shown, so date columns sort: 20-Mar-2019. */
export function formatDate(ms: number | null, fallback = ""): string {
  if (ms === null) return text(fallback);
  const d = new Date(ms);
  return `${d.getUTCDate()}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()}`;
}

// ---------------------------------------------------------------- shipping bills

/** One shipping bill: the sheet holds one row per invoice item, so a bill spans several rows. */
export interface ShippingBill {
  key: string;
  sbNo: string;
  company: string | null;
  date: number | null;
  dateText: string;
  fy: string;
  consignee: string;
  rows: Rec[];
}

export function buildShippingBills(records: Rec[]): Map<string, ShippingBill> {
  const bills = new Map<string, ShippingBill>();
  for (const r of records) {
    const dateText = r.get("SHIPPING BILL DATE");
    // A row with a date but no number is still a shipment; a row with neither is filler.
    if (!r.sbNo && parseDate(dateText) === null) continue;
    const key = r.sbNo ?? `row-${r.rowNo}`;
    let bill = bills.get(key);
    if (!bill) {
      bill = {
        key,
        sbNo: text(r.get("SHIPPING BILL NO.")),
        company: r.company,
        date: null,
        dateText: "",
        fy: UNKNOWN_FY,
        consignee: "",
        rows: [],
      };
      bills.set(key, bill);
    }
    bill.rows.push(r);
    if (bill.date === null) {
      const date = parseDate(dateText);
      if (date !== null) {
        bill.date = date;
        bill.fy = fyOf(date);
      }
      if (date !== null || !bill.dateText) bill.dateText = text(dateText);
    }
    if (!bill.consignee) bill.consignee = text(r.get("CONSIGNEE")).replace(/,\s*$/, "");
  }
  return bills;
}

const maxAmount = (bill: ShippingBill, column: string): number | null => {
  let max: number | null = null;
  for (const r of bill.rows) {
    const n = amountOf(r.get(column));
    if (n !== null && (max === null || n > max)) max = n;
  }
  return max;
};

const isCancelled = (bill: ShippingBill): boolean =>
  bill.rows.some((r) => /^cancel/i.test(r.get("Shipping Bill Status").trim()));

/** What every claim row carries, taken from the shipping bill when the claim's own tab lacks it. */
export interface ClaimBase {
  key: string;
  sbNo: string;
  company: string | null;
  date: number | null;
  dateText: string;
  fy: string;
  consignee: string;
}

function baseOf(
  key: string,
  bill: ShippingBill | undefined,
  own: { sbNo: string; company: string | null; dateText: string; consignee?: string },
): ClaimBase {
  if (bill && bill.date !== null) {
    return {
      key,
      sbNo: bill.sbNo || own.sbNo,
      company: bill.company ?? own.company,
      date: bill.date,
      dateText: bill.dateText,
      fy: bill.fy,
      consignee: bill.consignee || own.consignee || "",
    };
  }
  const date = parseDate(own.dateText);
  return {
    key,
    sbNo: bill?.sbNo || own.sbNo,
    company: bill?.company ?? own.company,
    date,
    dateText: text(own.dateText) || bill?.dateText || "",
    fy: fyOf(date),
    consignee: bill?.consignee || own.consignee || "",
  };
}

const baseOfBill = (bill: ShippingBill): ClaimBase => ({
  key: bill.key,
  sbNo: bill.sbNo,
  company: bill.company,
  date: bill.date,
  dateText: bill.dateText,
  fy: bill.fy,
  consignee: bill.consignee,
});

// ---------------------------------------------------------------- 1. duty drawback

/** The drawback columns of the SHIPPING BILL tab (summary amounts and the "drawback details" block). */
export const DRAWBACK_COLUMNS = [
  "DBK+STR (INR)",
  "TOTAL DBK-INR",
  "F STR- INR",
  "INV NO",
  "INV ITEM MAIN DBK SR NO",
  "TOTAL DBK AMOUNT FOR ITEM -INR",
  "DBK SR NO",
  "CUSTOM RATE ADV",
  "DBK ADV",
  "DBK QTY",
];

export interface DrawbackClaim extends ClaimBase {
  /**
   * "pending": drawback claimed on the bill. The sheet has no receipt (scroll) column,
   * so a claimed drawback stays pending.
   * "source-missing": a drawback cell is a sheet error; to be rebuilt from ICEGATE.
   */
  group: "pending" | "source-missing";
  /** Claimed drawback read from the cells that still hold a value; null when none does. */
  amount: number | null;
  amountFrom: string;
  fobInr: number | null;
  brokenColumns: string[];
  sheetRows: number[];
}

export function drawbackClaims(bills: Map<string, ShippingBill>): DrawbackClaim[] {
  const out: DrawbackClaim[] = [];
  for (const bill of bills.values()) {
    if (isCancelled(bill)) continue;
    const brokenColumns = DRAWBACK_COLUMNS.filter((c) =>
      bill.rows.some((r) => isSheetError(r.get(c))),
    );
    const brokenRows = bill.rows
      .filter((r) => DRAWBACK_COLUMNS.some((c) => isSheetError(r.get(c))))
      .map((r) => r.rowNo);

    // The bill total is repeated on each item row; item amounts are the fallback.
    let amount: number | null = null;
    let amountFrom = "";
    for (const column of ["TOTAL DBK-INR", "DBK+STR (INR)"]) {
      const n = maxAmount(bill, column);
      if (n !== null && n > 0) {
        amount = n;
        amountFrom = column;
        break;
      }
    }
    if (amount === null) {
      let sum = 0;
      for (const r of bill.rows) sum += amountOf(r.get("TOTAL DBK AMOUNT FOR ITEM -INR")) ?? 0;
      // Some item cells repeat the FOB value instead of a drawback amount; drawback is never that large.
      const fob = maxAmount(bill, "FOB VALUE INR");
      if (sum > 0 && !(fob !== null && fob > 0 && sum >= fob)) {
        amount = sum;
        amountFrom = "Sum of item drawback";
      }
    }

    if (brokenColumns.length === 0 && amount === null) continue;
    out.push({
      ...baseOfBill(bill),
      group: brokenColumns.length > 0 ? "source-missing" : "pending",
      amount,
      amountFrom,
      fobInr: maxAmount(bill, "FOB VALUE INR"),
      brokenColumns,
      sheetRows: brokenColumns.length > 0 ? brokenRows : bill.rows.map((r) => r.rowNo),
    });
  }
  return out;
}

// ---------------------------------------------------------------- 2. RoDTEP

export interface RodtepPending extends ClaimBase {
  /** RoDTEP amount where the sheet gives one; null when the bill is only marked YES. */
  amount: number | null;
  source: string;
}

export type ScripState = "expired" | "expiring" | "valid" | "no-expiry";

export interface RodtepScrip {
  scripNo: string;
  company: string | null;
  issueText: string;
  expiry: number | null;
  expiryText: string;
  total: number;
  utilized: number;
  /** Total minus utilised amounts. */
  balance: number;
  /** The sheet's own TOTAL BALANCE cell, shown for comparison. */
  sheetBalance: number | null;
  state: ScripState;
  /** Days until expiry; negative once expired. */
  daysLeft: number | null;
  sbNos: string[];
  /** Financial years of the scrip's shipping bills (of its issue date when it lists none). */
  fys: string[];
}

export const EXPIRY_WARNING_DAYS = 90;
const DAY = 86_400_000;

export function scripState(expiry: number | null, now: number): { state: ScripState; daysLeft: number | null } {
  if (expiry === null) return { state: "no-expiry", daysLeft: null };
  // Valid through the expiry day itself.
  const daysLeft = Math.floor((expiry + DAY - now) / DAY);
  if (daysLeft < 0) return { state: "expired", daysLeft };
  return { state: daysLeft <= EXPIRY_WARNING_DAYS ? "expiring" : "valid", daysLeft };
}

export function rodtepClaims(
  rodtep: Rec[],
  bills: Map<string, ShippingBill>,
  now: number,
): { pending: RodtepPending[]; scrips: RodtepScrip[] } {
  // Per shipping bill: what the RODTEP VS SB tab says.
  const inTab = new Map<string, { rec: Rec; amount: number | null; hasScrip: boolean }>();
  const byScrip = new Map<string, Rec[]>();
  for (const r of rodtep) {
    const scrip = text(r.get("RODTEP SCRIP NO"));
    if (scrip) byScrip.set(scrip, [...(byScrip.get(scrip) ?? []), r]);
    if (!r.sbNo) continue;
    const amount = amountOf(r.get("RODTEP AMOUNT")) ?? amountOf(r.get("SANCTION AMOUNT AS PER ICEGATE"));
    const seen = inTab.get(r.sbNo);
    inTab.set(r.sbNo, {
      rec: seen?.rec ?? r,
      amount: Math.max(seen?.amount ?? 0, amount ?? 0) || null,
      hasScrip: (seen?.hasScrip ?? false) || scrip !== "",
    });
  }

  const pending: RodtepPending[] = [];
  for (const [key, t] of inTab) {
    if (t.hasScrip || t.amount === null) continue;
    pending.push({
      ...baseOf(key, bills.get(key), {
        sbNo: text(t.rec.get("SHIPPING BILL NO.")),
        company: t.rec.company,
        dateText: t.rec.get("SHIPPING BILL DATE"),
      }),
      amount: t.amount,
      source: "RODTEP VS SB tab",
    });
  }
  // Bills the SHIPPING BILL tab marks for RoDTEP (YES or an amount) that never reached the RoDTEP tab.
  for (const bill of bills.values()) {
    if (inTab.has(bill.key) || isCancelled(bill)) continue;
    const amount = maxAmount(bill, "RODTEPN");
    const marked = bill.rows.some((r) => isYes(r.get("RODTEPN")));
    if (!marked && !(amount !== null && amount > 0)) continue;
    pending.push({
      ...baseOfBill(bill),
      amount: amount !== null && amount > 0 ? amount : null,
      source: "SHIPPING BILL tab, column RODTEPN",
    });
  }

  const scrips: RodtepScrip[] = [];
  for (const [scripNo, rows] of byScrip) {
    const first = (column: string) => rows.map((r) => r.get(column)).find((v) => !isBlank(v)) ?? "";
    const sum = (column: string) => rows.reduce((s, r) => s + (amountOf(r.get(column)) ?? 0), 0);
    // TOTAL AMOUNT is filled once per scrip (a merged cell); without it, add up the bills.
    const total = amountOf(first("TOTAL AMOUNT")) ?? sum("RODTEP AMOUNT");
    const utilized = sum("UTILIZED AMOUNT");
    const expiryText = first("SCRIP EXPIRY DATE");
    const expiry = parseDate(expiryText);
    const fys = new Set<string>();
    const sbNos: string[] = [];
    for (const r of rows) {
      if (!r.sbNo) continue;
      sbNos.push(text(r.get("SHIPPING BILL NO.")));
      const bill = bills.get(r.sbNo);
      fys.add(bill && bill.date !== null ? bill.fy : fyOf(parseDate(r.get("SHIPPING BILL DATE"))));
    }
    if (fys.size === 0) fys.add(fyOf(parseDate(first("SCRIP ISSUE DATE"))));
    scrips.push({
      scripNo,
      company: rows[0].company,
      issueText: formatDate(parseDate(first("SCRIP ISSUE DATE")), first("SCRIP ISSUE DATE")),
      expiry,
      expiryText: formatDate(expiry, expiryText),
      total,
      utilized,
      balance: Math.round((total - utilized) * 100) / 100,
      sheetBalance: amountOf(first("TOTAL BALANCE")),
      ...scripState(expiry, now),
      sbNos,
      fys: [...fys],
    });
  }
  return { pending, scrips };
}

/** Scrips that still hold credit. */
export const unusedScrips = (scrips: RodtepScrip[]): RodtepScrip[] => scrips.filter((s) => s.balance > 0);

// ---------------------------------------------------------------- 3. MEIS

export interface MeisPending extends ClaimBase {
  paymentStatus: string;
  currentStatus: string;
  fileNo: string;
  fobValue: number | null;
  dutyCredit: number | null;
  source: string;
}

const RECEIVED = /RECEIV|RECVD|PAID|CREDITED|UTILI[SZ]ED|SOLD/i;

export function meisClaims(meis: Rec[], bills: Map<string, ShippingBill>): MeisPending[] {
  const out: MeisPending[] = [];
  const inTab = new Set<string>();
  for (const r of meis) {
    if (r.sbNo) inTab.add(r.sbNo);
    if (!isYes(r.get("MEIS APPLICABLE"))) continue;
    if (!isBlank(r.get("MEIS SCRIP NO"))) continue;
    if (RECEIVED.test(r.get("PAYMENT STATUS"))) continue;
    const key = r.sbNo ?? `meis-row-${r.rowNo}`;
    out.push({
      ...baseOf(key, bills.get(key), {
        sbNo: text(r.get("SHIPPING BILL NO")),
        company: r.company,
        dateText: "",
      }),
      paymentStatus: text(r.get("PAYMENT STATUS")),
      currentStatus: text(r.get("CURRENT STATUS")),
      fileNo: text(r.get("FILE NUMBER")),
      fobValue: amountOf(r.get("FOB VALUE")),
      dutyCredit: amountOf(r.get("DUTY CREDIT")),
      source: "MEIS RECVD tab",
    });
  }
  // Bills marked MEIS = YES in the SHIPPING BILL tab that the MEIS tab never lists.
  for (const bill of bills.values()) {
    if (inTab.has(bill.key) || isCancelled(bill)) continue;
    if (!bill.rows.some((r) => isYes(r.get("MEIS")))) continue;
    out.push({
      ...baseOfBill(bill),
      paymentStatus: "",
      currentStatus: "",
      fileNo: "",
      fobValue: maxAmount(bill, "FOB VALUE INR"),
      dutyCredit: null,
      source: "SHIPPING BILL tab, column MEIS",
    });
  }
  return out;
}

// ---------------------------------------------------------------- 4. BRC

export const BRC_NO_RECORD = "No BRC on record";
export const BRC_MARKED_PENDING = "Marked BRC pending in sheet";
export const BRC_DUE_AMOUNT = "Due amount";

export interface BrcPending extends ClaimBase {
  reasons: string[];
  /** As the sheet writes it: negative when less was realised than the FOB value. */
  dueAmount: number | null;
  currency: string;
  brcDateText: string;
  /** The SHIPPING BILL tab's realisation deadline ("BRC REALISATION DATE"). */
  dueBy: number | null;
  /** No BRC and the realisation deadline has passed. */
  overdue: boolean;
  remarks: string;
}

interface BrcAcc {
  own: { sbNo: string; company: string | null; dateText: string; consignee?: string };
  hasBrc: boolean;
  markedPending: boolean;
  due: number | null;
  currency: string;
  brcDateText: string;
  remarks: string[];
}

export function brcClaims(
  brcStatus: Rec[],
  eBrc: Rec[],
  bills: Map<string, ShippingBill>,
  now: number,
): BrcPending[] {
  const acc = new Map<string, BrcAcc>();
  const at = (key: string, own: BrcAcc["own"]): BrcAcc => {
    let a = acc.get(key);
    if (!a) {
      a = { own, hasBrc: false, markedPending: false, due: null, currency: "", brcDateText: "", remarks: [] };
      acc.set(key, a);
    }
    return a;
  };
  const remark = (a: BrcAcc, raw: string) => {
    const v = text(raw);
    if (v && !a.remarks.includes(v)) a.remarks.push(v);
  };

  for (const bill of bills.values()) {
    if (isCancelled(bill)) continue;
    at(bill.key, { sbNo: bill.sbNo, company: bill.company, dateText: bill.dateText });
  }

  for (const r of eBrc) {
    if (!r.sbNo) continue;
    const a = at(r.sbNo, { sbNo: text(r.get("SHB No")), company: r.company, dateText: r.get("SHB Date") });
    const generated = !/^NO?$/i.test(r.get("BRC GENERATED YES/NO").trim());
    const issued = r.get("DATE OF ISSUE OF BRC");
    const evidence =
      !isBlank(r.get("BANK REALISATION CERTIFICATE NO")) || !isBlank(issued) || !isBlank(r.get("BRC Date"));
    if (generated && evidence) {
      a.hasBrc = true;
      a.brcDateText ||= text(issued) || text(r.get("BRC Date"));
    } else if (!generated) a.markedPending = true;
    a.currency ||= text(r.get("CURRENCY OF REALISATION"));
    remark(a, r.get("FOLLOW-UP REMARKS"));
  }

  for (const r of brcStatus) {
    // Left block of the tab: bills whose BRC is issued, with what is still due.
    if (r.sbNo) {
      const party = text(r.get("CONTRACT NO@PARTY NAME"));
      const a = at(r.sbNo, {
        sbNo: text(r.get("SHB No")),
        company: r.company,
        dateText: r.get("SHB Date"),
        consignee: party.includes("@") ? party.slice(party.indexOf("@") + 1) : party,
      });
      const issued = r.get("DATE OF ISSUE OF BRC");
      if (!isBlank(issued)) {
        a.hasBrc = true;
        a.brcDateText ||= text(issued);
      }
      const due = amountOf(r.get("DUE AMOUNT"));
      if (due) {
        a.due = (a.due ?? 0) + due;
        a.currency = text(r.get("CURRENCY OF REALISATION")) || a.currency;
      }
      if (due || !a.hasBrc) remark(a, r.get("REMARKS"));
    }
    // Right block of the same rows: a separate list of bills, each with its own remark.
    const key2 = normalizeKey("sb", r.get("SB NO."));
    if (key2) {
      const a = at(key2, {
        sbNo: text(r.get("SB NO.")),
        company: r.company,
        dateText: r.get("SB DATE"),
        consignee: text(r.get("CONSIGNEE NAME")).replace(/,\s*$/, ""),
      });
      if (/BRC\s*PEND/i.test(r.get("REMARKS (2)"))) a.markedPending = true;
      const due = amountOf(r.get("DUE AMOUNT (2)"));
      if (due) {
        a.due = (a.due ?? 0) + due;
        a.currency = text(r.get("CURRENCY OF REALISATION (2)")) || a.currency;
      }
      remark(a, r.get("AS PER REMARKS OF SAJAL SAHA"));
    }
  }

  const out: BrcPending[] = [];
  for (const [key, a] of acc) {
    const reasons: string[] = [];
    // A "BRC PENDING" remark is ignored once a BRC exists: the remark was not cleared.
    if (!a.hasBrc) reasons.push(a.markedPending ? BRC_MARKED_PENDING : BRC_NO_RECORD);
    if (a.due) reasons.push(BRC_DUE_AMOUNT);
    if (reasons.length === 0) continue;
    const bill = bills.get(key);
    const dueByText = bill?.rows.map((r) => r.get("BRC REALISATION DATE")).find((v) => !isBlank(v)) ?? "";
    const dueBy = parseDate(dueByText);
    out.push({
      ...baseOf(key, bill, a.own),
      reasons,
      dueAmount: a.due,
      currency: a.currency,
      brcDateText: formatDate(parseDate(a.brcDateText), a.brcDateText),
      dueBy,
      overdue: !a.hasBrc && dueBy !== null && dueBy + DAY < now,
      remarks: a.remarks.join("; "),
    });
  }
  return out;
}

// ---------------------------------------------------------------- years and totals

export interface Claims {
  bills: ShippingBill[];
  drawback: DrawbackClaim[];
  rodtepPending: RodtepPending[];
  scrips: RodtepScrip[];
  meis: MeisPending[];
  brc: BrcPending[];
}

export function computeClaims(
  tabs: { shippingBill: Rec[]; rodtep: Rec[]; meis: Rec[]; brcStatus: Rec[]; eBrc: Rec[] },
  now: number,
): Claims {
  const bills = buildShippingBills(tabs.shippingBill);
  const { pending, scrips } = rodtepClaims(tabs.rodtep, bills, now);
  return {
    bills: [...bills.values()],
    drawback: drawbackClaims(bills),
    rodtepPending: pending,
    scrips: unusedScrips(scrips),
    meis: meisClaims(tabs.meis, bills),
    brc: brcClaims(tabs.brcStatus, tabs.eBrc, bills, now),
  };
}

const inYear = (fy: string) => (item: { fy: string }) => fy === ALL_YEARS || item.fy === fy;

/** The claims of one financial year. A scrip shows in every year it has a shipping bill in. */
export function filterByYear(c: Claims, fy: string): Claims {
  const keep = inYear(fy);
  return {
    bills: c.bills.filter(keep),
    drawback: c.drawback.filter(keep),
    rodtepPending: c.rodtepPending.filter(keep),
    scrips: c.scrips.filter((s) => fy === ALL_YEARS || s.fys.includes(fy)),
    meis: c.meis.filter(keep),
    brc: c.brc.filter(keep),
  };
}

export interface YearRow {
  fy: string;
  bills: number;
  drawback: number;
  sourceMissing: number;
  rodtep: number;
  meis: number;
  brc: number;
}

/** One line per financial year present anywhere in the data, oldest first, undated last. */
export function yearSummary(c: Claims): YearRow[] {
  const rows = new Map<string, YearRow>();
  const row = (fy: string): YearRow => {
    let r = rows.get(fy);
    if (!r) {
      r = { fy, bills: 0, drawback: 0, sourceMissing: 0, rodtep: 0, meis: 0, brc: 0 };
      rows.set(fy, r);
    }
    return r;
  };
  for (const b of c.bills) row(b.fy).bills++;
  for (const d of c.drawback) row(d.fy)[d.group === "pending" ? "drawback" : "sourceMissing"]++;
  for (const p of c.rodtepPending) row(p.fy).rodtep++;
  for (const m of c.meis) row(m.fy).meis++;
  for (const b of c.brc) row(b.fy).brc++;
  return [...rows.values()].sort((a, b) =>
    a.fy === UNKNOWN_FY ? 1 : b.fy === UNKNOWN_FY ? -1 : a.fy.localeCompare(b.fy),
  );
}

export interface Totals {
  bills: number;
  drawback: { count: number; amount: number };
  sourceMissing: { count: number; readableAmount: number };
  rodtepPending: { count: number; amount: number; withoutAmount: number };
  scrips: { count: number; balance: number; expired: number; expiring: number; atRiskBalance: number };
  meis: { count: number; dutyCredit: number; withoutAmount: number };
  brc: { count: number; noBrc: number; overdue: number; dueCount: number; dueByCurrency: [string, number][] };
}

export function totalsOf(c: Claims): Totals {
  const pending = c.drawback.filter((d) => d.group === "pending");
  const missing = c.drawback.filter((d) => d.group === "source-missing");
  const sum = <T,>(items: T[], pick: (item: T) => number | null) =>
    items.reduce((s, item) => s + (pick(item) ?? 0), 0);
  const atRisk = c.scrips.filter((s) => s.state === "expired" || s.state === "expiring");
  const due = new Map<string, number>();
  for (const b of c.brc) {
    if (b.dueAmount) due.set(b.currency || "Currency not given", (due.get(b.currency || "Currency not given") ?? 0) + b.dueAmount);
  }
  return {
    bills: c.bills.length,
    drawback: { count: pending.length, amount: sum(pending, (d) => d.amount) },
    sourceMissing: { count: missing.length, readableAmount: sum(missing, (d) => d.amount) },
    rodtepPending: {
      count: c.rodtepPending.length,
      amount: sum(c.rodtepPending, (p) => p.amount),
      withoutAmount: c.rodtepPending.filter((p) => p.amount === null).length,
    },
    scrips: {
      count: c.scrips.length,
      balance: sum(c.scrips, (s) => s.balance),
      expired: c.scrips.filter((s) => s.state === "expired").length,
      expiring: c.scrips.filter((s) => s.state === "expiring").length,
      atRiskBalance: sum(atRisk, (s) => s.balance),
    },
    meis: {
      count: c.meis.length,
      dutyCredit: sum(c.meis, (m) => m.dutyCredit),
      withoutAmount: c.meis.filter((m) => m.dutyCredit === null).length,
    },
    brc: {
      count: c.brc.length,
      noBrc: c.brc.filter((b) => b.reasons[0] !== BRC_DUE_AMOUNT).length,
      overdue: c.brc.filter((b) => b.overdue).length,
      dueCount: c.brc.filter((b) => b.dueAmount).length,
      dueByCurrency: [...due.entries()].sort((a, b) => a[0].localeCompare(b[0])),
    },
  };
}
