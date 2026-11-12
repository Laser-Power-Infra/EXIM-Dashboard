import type { TableColumn } from "@/components/data-table";
import { normalizeKey } from "./keys";
import {
  buildItemMatcher,
  filled,
  isBlank,
  matchingKey,
  matchingNameFor,
  onlyOne,
  suggestLicence,
  type LicenceWindow,
} from "./matching";
import { ALL_COMPANIES } from "./queries";
import { loadTab, type SheetRecord, type SheetTab } from "./records";
import { parseDate, parseNumber } from "./values";

/** Alert bands for licence validity, in days from today. */
export const VALIDITY_NEAR_DAYS = 30;
export const VALIDITY_WARN_DAYS = 60;

const DAY = 86_400_000;

export interface AlertSection {
  /** Anchor on the page. */
  id: string;
  group: "Linking gaps" | "Alerts";
  title: string;
  /** The headline count of the section. */
  count: number;
  /** What the count counts, e.g. "bills of entry". */
  noun: string;
  /** Extra figures shown next to the count. */
  detail?: string;
  /** The rule behind the count, in one or two sentences. */
  rule: string;
  /** Shown instead of the table when there is nothing to list. */
  empty: string;
  columns: TableColumn[];
  /** Most urgent first. */
  rows: string[][];
  /** Column indexes carried into the weekly mail. */
  mailColumns: number[];
}

export interface AlertCounts {
  boeLinesMissingLink: number;
  boeMissingLink: number;
  boeLinesMissingPo: number;
  boeLinesMissingLc: number;
  boeLinesMissingLicence: number;
  boeLinesWithSuggestion: number;
  shippingBillsWithoutContract: number;
  invalidationLettersWithoutPo: number;
  icegateBoeMissingFromRegister: number;
  registerBoeMissingFromIcegate: number;
  licenceValidityExpired: number;
  licenceValidityWithin30Days: number;
  licenceValidityWithin60Days: number;
  notificationsNotResponded: number;
  brcNotRealised: number;
}

export interface AlertReport {
  generatedAt: string;
  company: string;
  counts: AlertCounts;
  sections: AlertSection[];
}

export interface AlertTabs {
  boe: SheetTab;
  icegateBoe: SheetTab;
  importDetails: SheetTab;
  allApplication: SheetTab;
  licenceValidity: SheetTab;
  shippingBill: SheetTab;
  sbVsContract: SheetTab;
  invLetter: SheetTab;
  notification: SheetTab;
  brcStatus: SheetTab;
  eBrc: SheetTab;
  itemMaster: SheetTab;
}

/** Midnight of today's date in India, as UTC epoch ms (sheet dates parse to UTC midnights). */
export function todayIst(now: number = Date.now()): number {
  const d = new Date(now + 5.5 * 3_600_000);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

const upper = (v: string) => v.trim().toUpperCase();
const nonZero = (raw: string): number | null => {
  const n = parseNumber(raw);
  return n !== null && Math.abs(n) >= 0.005 ? n : null;
};

/* ---------- Licences: one summary per licence across its application rows ---------- */

interface LicenceSummary {
  licence: string;
  company: string | null;
  scheme: string;
  exportValidity: number | null;
  exportValidityText: string;
  importValidity: number | null;
  importValidityText: string;
  fileFrom: number | null;
  statuses: Set<string>;
  exportDone: boolean;
  importDone: boolean;
  closed: boolean;
  inAllApplication: boolean;
}

/**
 * A licence has several rows in ALL APPLICATION (issuance, revalidation,
 * closure). The latest validity wins, and one row saying COMPLETED or CLOSED
 * settles it for the licence.
 */
export function summariseLicences(allApplication: SheetTab, licenceValidity: SheetTab): Map<string, LicenceSummary> {
  const out = new Map<string, LicenceSummary>();
  const entry = (licence: string, company: string | null): LicenceSummary => {
    let s = out.get(licence);
    if (!s) {
      s = {
        licence,
        company,
        scheme: "",
        exportValidity: null,
        exportValidityText: "",
        importValidity: null,
        importValidityText: "",
        fileFrom: null,
        statuses: new Set(),
        exportDone: false,
        importDone: false,
        closed: false,
        inAllApplication: false,
      };
      out.set(licence, s);
    }
    return s;
  };
  const later = (s: LicenceSummary, side: "export" | "import", raw: string) => {
    const t = parseDate(raw);
    if (t === null) return;
    if (side === "export" && (s.exportValidity === null || t > s.exportValidity)) {
      s.exportValidity = t;
      s.exportValidityText = raw.trim();
    }
    if (side === "import" && (s.importValidity === null || t > s.importValidity)) {
      s.importValidity = t;
      s.importValidityText = raw.trim();
    }
  };

  for (const r of allApplication.records) {
    if (!r.licenceNo) continue;
    const s = entry(r.licenceNo, r.company);
    s.inAllApplication = true;
    if (!s.scheme) s.scheme = filled(r.get("TYPE OF SCHEME"));
    later(s, "export", r.get("EXPORT VALIDITY"));
    later(s, "import", r.get("IMPORT VALIDITY"));
    const from = parseDate(r.get("FILE DATE")) ?? parseDate(r.get("APPLICATION DATE"));
    if (from !== null && (s.fileFrom === null || from < s.fileFrom)) s.fileFrom = from;
    const status = filled(r.get("CURRENT STATUS"));
    if (status) s.statuses.add(upper(status));
    if (upper(status).startsWith("CLOSED")) s.closed = true;
    if (upper(r.get("EXPORT PENDING/ COMPLETED")) === "COMPLETED") s.exportDone = true;
    if (upper(r.get("IMPORT PENDING/ COMPLETED")) === "COMPLETED") s.importDone = true;
  }
  for (const r of licenceValidity.records) {
    if (!r.licenceNo) continue;
    const s = entry(r.licenceNo, r.company);
    later(s, "export", r.get("EXPORT VALIDITY"));
    later(s, "import", r.get("IMPORT VALIDITY"));
  }
  return out;
}

export type ValidityBand = "Expired" | "Within 30 days" | "31 to 60 days";

export function validityBand(daysLeft: number): ValidityBand | null {
  if (daysLeft < 0) return "Expired";
  if (daysLeft <= VALIDITY_NEAR_DAYS) return "Within 30 days";
  if (daysLeft <= VALIDITY_WARN_DAYS) return "31 to 60 days";
  return null;
}

/* ---------- The report ---------- */

export function buildAlertReport(tabs: AlertTabs, company: string, now: number = Date.now()): AlertReport {
  const today = todayIst(now);
  const mine = (r: SheetRecord) => company === ALL_COMPANIES || r.company === company || r.company === null;
  const licences = summariseLicences(tabs.allApplication, tabs.licenceValidity);

  /* --- Bills of entry without PO, LC or licence --- */
  const matcher = buildItemMatcher(
    tabs.itemMaster.records.map((r) => [r.get("Item Name"), r.get("MATCHING NAME FOR IMPORT")] as [string, string]),
    [
      ...tabs.importDetails.records.map((r) => r.get("MATCHING NAME FOR IMPORT")),
      ...tabs.invLetter.records.map((r) => r.get("MATCHING NAME FOR IMPORT")),
    ],
  );
  const licencesByName = new Map<string, Set<string>>();
  for (const r of tabs.importDetails.records) {
    const name = matchingKey(r.get("MATCHING NAME FOR IMPORT"));
    if (!name || !r.licenceNo) continue;
    if (!licencesByName.has(name)) licencesByName.set(name, new Set());
    licencesByName.get(name)!.add(r.licenceNo);
  }
  const windows = new Map<string, LicenceWindow>(
    [...licences].map(([k, s]) => [k, { from: s.fileFrom, to: s.importValidity }]),
  );
  const boeByBe = new Map<string, SheetRecord[]>();
  for (const r of tabs.boe.records) {
    if (!r.beNo) continue;
    if (!boeByBe.has(r.beNo)) boeByBe.set(r.beNo, []);
    boeByBe.get(r.beNo)!.push(r);
  }

  const boeRows: string[][] = [];
  const boeGapBes = new Set<string>();
  let missPo = 0;
  let missLc = 0;
  let missLicence = 0;
  let withSuggestion = 0;
  for (const r of tabs.boe.records) {
    if (!r.beNo || !mine(r)) continue;
    const po = filled(r.get("PO NUMBER"));
    const lc = filled(r.get("LC Number"));
    const hasLicence = r.licenceNo !== null;
    if (po && lc && hasLicence) continue;
    const missing: string[] = [];
    if (!po) missing.push("PO");
    if (!lc) missing.push("LC");
    if (!hasLicence) missing.push("Licence");
    if (!po) missPo++;
    if (!lc) missLc++;
    if (!hasLicence) missLicence++;
    boeGapBes.add(r.beNo);

    const siblings = boeByBe.get(r.beNo)!.filter((o) => o !== r);
    const basis: string[] = [];
    let sPo = "";
    let sLc = "";
    let sLicence = "";
    if (!po) {
      sPo = onlyOne(siblings.map((o) => o.get("PO NUMBER"))) ?? "";
      if (sPo) basis.push("PO from another line of this bill of entry");
    }
    if (!lc) {
      sLc = onlyOne(siblings.map((o) => o.get("LC Number"))) ?? "";
      if (sLc) basis.push("LC from another line of this bill of entry");
    }
    if (!hasLicence) {
      const fromLines = new Set(siblings.map((o) => o.licenceNo).filter((v): v is string => !!v));
      if (fromLines.size === 1) {
        sLicence = [...fromLines][0];
        basis.push("Licence from another line of this bill of entry");
      } else if (fromLines.size === 0) {
        const name = matchingNameFor(r.get("Item"), matcher);
        const hit = suggestLicence(name, parseDate(r.get("BE Date")), licencesByName, windows);
        if (hit) {
          sLicence = hit;
          basis.push(`Only licence listing ${name} whose file date to import validity covers the BE date`);
        }
      }
    }
    if (basis.length) withSuggestion++;
    boeRows.push([
      r.get("BE No."),
      r.get("BE Date"),
      r.get("Item"),
      r.get("Qyt/Unit"),
      r.get("UOM"),
      missing.join(", "),
      r.get("PO NUMBER"),
      r.get("LC Number"),
      r.get("AL NO"),
      sPo,
      sLc,
      sLicence,
      basis.join("; "),
    ]);
  }
  // Newest first; rows with fewer things missing are the nearer fixes but date is what people scan by.
  boeRows.sort((a, b) => (parseDate(b[1]) ?? 0) - (parseDate(a[1]) ?? 0));

  /* --- Shipping bills without a contract --- */
  const mappedSb = new Set<string>();
  for (const r of tabs.sbVsContract.records) {
    if (r.sbNo && !isBlank(r.get("CONTRACT NO@PARTY NAME"))) mappedSb.add(r.sbNo);
  }
  const brcContract = new Map<string, string>();
  for (const r of tabs.brcStatus.records) {
    const c = filled(r.get("CONTRACT NO@PARTY NAME"));
    if (r.sbNo && c && !brcContract.has(r.sbNo)) brcContract.set(r.sbNo, c);
  }
  const sbLines = new Map<string, SheetRecord[]>();
  for (const r of tabs.shippingBill.records) {
    if (!r.sbNo || !mine(r)) continue;
    if (!sbLines.has(r.sbNo)) sbLines.set(r.sbNo, []);
    sbLines.get(r.sbNo)!.push(r);
  }
  const sbRows: string[][] = [];
  for (const [sb, lines] of sbLines) {
    if (mappedSb.has(sb)) continue;
    const first = lines[0];
    const inRegister = onlyOne(lines.map((l) => l.get("Export Contract No")));
    const suggestion = inRegister ?? brcContract.get(sb) ?? "";
    sbRows.push([
      first.get("SHIPPING BILL NO."),
      first.get("SHIPPING BILL DATE"),
      first.company ?? "",
      first.get("CONSIGNEE"),
      first.get("BUYER NAME"),
      first.get("FOB VALUE INR"),
      String(lines.length),
      suggestion,
      suggestion ? (inRegister ? "Export Contract No in the shipping bill register" : "Contract in BRC status") : "",
    ]);
  }
  sbRows.sort((a, b) => (parseDate(b[1]) ?? 0) - (parseDate(a[1]) ?? 0));

  /* --- Invalidation letters without an ERP PO --- */
  const invPo = new Map<string, string[]>();
  const invKey = (r: SheetRecord) =>
    [r.licenceNo ?? "", upper(r.get("PARTY NAME")).replace(/\s+/g, " "), matchingKey(r.get("MATCHING NAME FOR IMPORT")) ?? ""].join("|");
  for (const r of tabs.invLetter.records) {
    const po = filled(r.get("ERP PO NO"));
    if (!po) continue;
    const k = invKey(r);
    if (!invPo.has(k)) invPo.set(k, []);
    invPo.get(k)!.push(po);
  }
  const invRows: string[][] = [];
  for (const r of tabs.invLetter.records) {
    if (!mine(r) || !isBlank(r.get("ERP PO NO"))) continue;
    // A row with nothing but blanks is sheet padding, not a letter.
    if (!r.arn && !r.licenceNo && isBlank(r.get("PARTY NAME"))) continue;
    const suggestion = onlyOne(invPo.get(invKey(r)) ?? []) ?? "";
    invRows.push([
      r.get("APPLICATION NUMBER"),
      r.get("ADVANCE LICENSE NO"),
      r.get("File no"),
      r.get("PARTY NAME"),
      r.get("MATCHING NAME FOR IMPORT"),
      r.get("QTY"),
      r.get("UOM"),
      r.get("ERP PO NO"),
      suggestion,
      suggestion ? "Only PO on other letters of the same licence, party and item" : "",
    ]);
  }

  /* --- ICEGATE against the register --- */
  const registerBes = new Set(tabs.boe.records.map((r) => r.beNo).filter(Boolean));
  const icegateBes = new Set(tabs.icegateBoe.records.map((r) => r.beNo).filter(Boolean));
  const icegateOnly: string[][] = [];
  const seenIcegate = new Set<string>();
  for (const r of tabs.icegateBoe.records) {
    if (!r.beNo || !mine(r) || registerBes.has(r.beNo) || seenIcegate.has(r.beNo)) continue;
    seenIcegate.add(r.beNo);
    icegateOnly.push([
      r.get("BE No."),
      r.get("BE Date"),
      r.get("Location"),
      r.get("Total Assessment Value"),
      r.get("Duty Amount(INR)"),
      r.get("Payment Status"),
    ]);
  }
  icegateOnly.sort((a, b) => (parseDate(b[1]) ?? 0) - (parseDate(a[1]) ?? 0));
  const registerOnly: string[][] = [];
  for (const [be, lines] of boeByBe) {
    const first = lines.find(mine);
    if (!first || icegateBes.has(be)) continue;
    registerOnly.push([
      first.get("BE No."),
      first.get("BE Date"),
      first.get("Location"),
      first.get("Item"),
      first.get("PO NUMBER"),
      first.get("AL NO"),
      String(lines.length),
    ]);
  }
  registerOnly.sort((a, b) => (parseDate(b[1]) ?? 0) - (parseDate(a[1]) ?? 0));

  /* --- Licence validity --- */
  const validityRows: { days: number; row: string[] }[] = [];
  const bandCount: Record<ValidityBand, number> = { Expired: 0, "Within 30 days": 0, "31 to 60 days": 0 };
  for (const s of licences.values()) {
    if (company !== ALL_COMPANIES && s.company !== company && s.company !== null) continue;
    if (s.closed) continue;
    const status = s.inAllApplication ? [...s.statuses].join(", ") : "Not in ALL APPLICATION";
    const sides = [
      { side: "Export obligation", at: s.exportValidity, text: s.exportValidityText, done: s.exportDone },
      { side: "Import", at: s.importValidity, text: s.importValidityText, done: s.importDone },
    ];
    for (const x of sides) {
      if (x.at === null || x.done) continue;
      const days = Math.round((x.at - today) / DAY);
      const band = validityBand(days);
      if (!band) continue;
      bandCount[band]++;
      validityRows.push({
        days,
        row: [s.licence, s.scheme, x.side, x.text, String(days), band, "Pending", status],
      });
    }
  }
  // Still-valid ones first (soonest end first), then the expired, most recent first.
  validityRows.sort((a, b) =>
    a.days >= 0 && b.days >= 0 ? a.days - b.days : a.days >= 0 ? -1 : b.days >= 0 ? 1 : b.days - a.days,
  );

  /* --- Notifications not responded --- */
  const FILE_DONE = /^(APPROVED|AUTO APPROVED|CLOSED|REJECTED|WITHDRAWN|DISPOSED)/;
  const notifRows: { age: number; row: string[] }[] = [];
  let notifSettled = 0;
  for (const r of tabs.notification.records) {
    if (!mine(r)) continue;
    if (isBlank(r.get("NOTIFICATION")) && isBlank(r.get("FILE NUMBER")) && !r.arn) continue;
    const responded = upper(r.get("RESPONDED/NOT"));
    if (responded.startsWith("YES") || responded.includes("RESPONDED")) continue;
    const status = filled(r.get("CURRENT STATUS"));
    if (FILE_DONE.test(upper(status))) {
      notifSettled++;
      continue;
    }
    const received = parseDate(r.get("RECEIVED DATE"));
    const age = received === null ? -1 : Math.round((today - received) / DAY);
    notifRows.push({
      age,
      row: [
        "DGFT notification",
        r.get("APPLICATION NUMBER"),
        r.get("FILE NUMBER"),
        r.get("RECEIVED DATE"),
        age < 0 ? "" : String(age),
        r.get("NOTIFICATION"),
        r.get("SCHEME"),
        r.get("REF NO-LICENSE NO"),
        filled(r.get("RESPONDED/NOT")) || "Not responded",
        status || "No status",
      ],
    });
  }
  for (const r of tabs.allApplication.records) {
    if (!mine(r) || !/DEFICIENCY TO BE RESPONDED/.test(upper(r.get("CURRENT STATUS")))) continue;
    if (FILE_DONE.test(upper(r.get("FILE STATUS")))) continue;
    const received = parseDate(r.get("DEPTT LETTER DATE"));
    const age = received === null ? -1 : Math.round((today - received) / DAY);
    notifRows.push({
      age,
      row: [
        "ALL APPLICATION status",
        r.get("APPLICATION NUMBER"),
        r.get("FILE NUMBER"),
        r.get("DEPTT LETTER DATE"),
        age < 0 ? "" : String(age),
        `File status: ${filled(r.get("FILE STATUS")) || "blank"}`,
        r.get("TYPE OF SUB SCHEME"),
        filled(r.get("ADVANCE LICENSE NO")),
        filled(r.get("REPLY STATUS")) || "Not responded",
        r.get("CURRENT STATUS"),
      ],
    });
  }
  notifRows.sort((a, b) => b.age - a.age);

  /* --- BRC not realised --- */
  const eBrcOnRecord = new Set<string>();
  for (const r of tabs.eBrc.records) {
    if (!r.sbNo) continue;
    if (upper(r.get("BRC GENERATED YES/NO")) === "YES" || !isBlank(r.get("BANK REALISATION CERTIFICATE NO"))) {
      eBrcOnRecord.add(r.sbNo);
    }
  }
  interface Brc {
    sbText: string;
    date: string;
    party: string;
    value: string;
    due: string;
    currency: string;
    reasons: Set<string>;
    remarks: Set<string>;
    size: number;
  }
  const brc = new Map<string, Brc>();
  const flag = (sb: string, reason: string, f: Omit<Brc, "reasons" | "remarks" | "size">, remark: string, due: number | null) => {
    let b = brc.get(sb);
    if (!b) {
      b = { ...f, reasons: new Set(), remarks: new Set(), size: 0 };
      brc.set(sb, b);
    } else {
      b.date ||= f.date;
      b.party ||= f.party;
      b.value ||= f.value;
      b.due ||= f.due;
      b.currency ||= f.currency;
    }
    b.reasons.add(reason);
    if (filled(remark)) b.remarks.add(remark.trim());
    b.size = Math.max(b.size, Math.abs(due ?? 0));
  };
  for (const r of tabs.brcStatus.records) {
    if (!mine(r)) continue;
    // The tab holds two lists side by side: realised bills with a due amount, and a "BRC PENDING" list.
    const due = nonZero(r.get("DUE AMOUNT"));
    if (r.sbNo && due !== null) {
      flag(
        r.sbNo,
        "Due amount",
        {
          sbText: r.get("SHB No"),
          date: r.get("SHB Date"),
          party: filled(r.get("CONTRACT NO@PARTY NAME")),
          value: r.get("FOB VALUE"),
          due: r.get("DUE AMOUNT"),
          currency: filled(r.get("CURRENCY OF REALISATION")),
        },
        r.get("REMARKS"),
        due,
      );
    }
    const sb2 = normalizeKey("sb", r.get("SB NO."));
    if (!sb2) continue;
    const due2 = nonZero(r.get("DUE AMOUNT (2)"));
    const pending = /BRC\s*PENDING/i.test(r.get("REMARKS (2)"));
    if (!pending && due2 === null) continue;
    flag(
      sb2,
      pending ? "BRC pending" : "Due amount",
      {
        sbText: r.get("SB NO."),
        date: r.get("SB DATE"),
        party: filled(r.get("CONTRACT NO@PARTY NAME (2)")) || filled(r.get("CONSIGNEE NAME")),
        value: r.get("VALUE"),
        due: filled(r.get("DUE AMOUNT (2)")),
        currency: filled(r.get("CURRENCY OF REALISATION (2)")),
      },
      r.get("REMARKS (2)"),
      due2,
    );
  }
  for (const r of tabs.eBrc.records) {
    if (!r.sbNo || !mine(r)) continue;
    const notGenerated = upper(r.get("BRC GENERATED YES/NO")) === "NO";
    const followUp = /PENDING/i.test(r.get("FOLLOW-UP REMARKS"));
    if (!notGenerated && !followUp) continue;
    flag(
      r.sbNo,
      notGenerated ? "E-BRC not generated" : "BRC pending",
      {
        sbText: r.get("SHB No"),
        date: r.get("SHB Date"),
        party: "",
        value: r.get("REALISED VALUE IN FOREIGN CURRENCY"),
        due: "",
        currency: filled(r.get("CURRENCY OF REALISATION")),
      },
      r.get("FOLLOW-UP REMARKS"),
      null,
    );
  }
  const brcRows = [...brc.entries()]
    .sort((a, b) => b[1].size - a[1].size)
    .map(([sb, b]) => [
      b.sbText,
      b.date,
      b.party,
      b.value,
      b.due,
      b.currency,
      [...b.reasons].join(", "),
      [...b.remarks].join("; "),
      eBrcOnRecord.has(sb) ? "Yes" : "No",
    ]);

  /* --- Assemble --- */
  const counts: AlertCounts = {
    boeLinesMissingLink: boeRows.length,
    boeMissingLink: boeGapBes.size,
    boeLinesMissingPo: missPo,
    boeLinesMissingLc: missLc,
    boeLinesMissingLicence: missLicence,
    boeLinesWithSuggestion: withSuggestion,
    shippingBillsWithoutContract: sbRows.length,
    invalidationLettersWithoutPo: invRows.length,
    icegateBoeMissingFromRegister: icegateOnly.length,
    registerBoeMissingFromIcegate: registerOnly.length,
    licenceValidityExpired: bandCount.Expired,
    licenceValidityWithin30Days: bandCount["Within 30 days"],
    licenceValidityWithin60Days: bandCount["Within 30 days"] + bandCount["31 to 60 days"],
    notificationsNotResponded: notifRows.length,
    brcNotRealised: brcRows.length,
  };

  const sections: AlertSection[] = [
    {
      id: "boe-links",
      group: "Linking gaps",
      title: "Bills of entry without a PO, LC or licence",
      count: boeRows.length,
      noun: "register lines",
      detail: `${boeGapBes.size} bills of entry · no PO ${missPo} · no LC ${missLc} · no licence ${missLicence} · ${withSuggestion} with a suggestion`,
      rule:
        "A line of the bill of entry register is listed when its PO NUMBER or LC Number is blank (also NA, -, Not in ERP, Copy Not Available) or its AL NO holds no licence number (also No License). " +
        "Suggestions are not saved anywhere: a value is suggested when the other lines of the same bill of entry carry exactly one, and a licence when exactly one licence in the import details lists the item and its file date to import validity covers the BE date.",
      empty: "Every line of the bill of entry register has a PO, an LC and a licence.",
      columns: [
        { name: "BE no", keyKind: "be" },
        { name: "BE date" },
        { name: "Item" },
        { name: "Qty" },
        { name: "UOM" },
        { name: "Missing", status: true },
        { name: "PO number in sheet" },
        { name: "LC number in sheet" },
        { name: "AL no in sheet" },
        { name: "Suggested PO (not saved)" },
        { name: "Suggested LC (not saved)" },
        { name: "Suggested licence (not saved)", keyKind: "licence" },
        { name: "Why suggested" },
      ],
      rows: boeRows,
      mailColumns: [0, 1, 2, 5, 11],
    },
    {
      id: "sb-contract",
      group: "Linking gaps",
      title: "Shipping bills not mapped to a contract",
      count: sbRows.length,
      noun: "shipping bills",
      detail: `${sbRows.filter((r) => r[7]).length} with a suggestion`,
      rule:
        "A shipping bill of the register is listed when the Shipping bill vs contract tab has no row for it with a filled CONTRACT NO@PARTY NAME. " +
        "The suggestion is the Export Contract No of the register when all its lines agree, otherwise the contract in BRC status; it is not saved.",
      empty: "Every shipping bill in the register is mapped to a contract.",
      columns: [
        { name: "Shipping bill no", keyKind: "sb" },
        { name: "Shipping bill date" },
        { name: "Company", status: true },
        { name: "Consignee" },
        { name: "Buyer" },
        { name: "FOB value INR" },
        { name: "Lines" },
        { name: "Suggested contract (not saved)" },
        { name: "Why suggested", status: true },
      ],
      rows: sbRows,
      mailColumns: [0, 1, 3, 7],
    },
    {
      id: "inv-letter-po",
      group: "Linking gaps",
      title: "Invalidation letters without an ERP PO",
      count: invRows.length,
      noun: "invalidation letters",
      rule:
        "A row of the invalidation letters tab is listed when ERP PO NO is blank or NA. " +
        "A PO is suggested when the other letters of the same licence, party and item carry exactly one; it is not saved.",
      empty: "Every invalidation letter carries an ERP PO number.",
      columns: [
        { name: "Application number", keyKind: "arn" },
        { name: "Licence no", keyKind: "licence" },
        { name: "File no" },
        { name: "Party" },
        { name: "Item" },
        { name: "Qty" },
        { name: "UOM" },
        { name: "ERP PO no in sheet" },
        { name: "Suggested PO (not saved)" },
        { name: "Why suggested" },
      ],
      rows: invRows,
      mailColumns: [0, 1, 3, 4, 5],
    },
    {
      id: "icegate-only",
      group: "Linking gaps",
      title: "In ICEGATE but missing from the register",
      count: icegateOnly.length,
      noun: "bills of entry",
      rule: "A BE number of the ICEGATE bills of entry tab that appears on no line of the bill of entry register.",
      empty: "Every ICEGATE bill of entry is in the register.",
      columns: [
        { name: "BE no", keyKind: "be" },
        { name: "BE date" },
        { name: "Location" },
        { name: "Total assessment value" },
        { name: "Duty amount (INR)" },
        { name: "Payment status" },
      ],
      rows: icegateOnly,
      mailColumns: [0, 1, 2, 3, 4],
    },
    {
      id: "register-only",
      group: "Linking gaps",
      title: "In the register but missing from ICEGATE",
      count: registerOnly.length,
      noun: "bills of entry",
      rule: "A BE number of the bill of entry register that is not in the ICEGATE bills of entry tab.",
      empty: "Every bill of entry in the register is also in the ICEGATE list.",
      columns: [
        { name: "BE no", keyKind: "be" },
        { name: "BE date" },
        { name: "Location" },
        { name: "Item" },
        { name: "PO number" },
        { name: "AL no" },
        { name: "Lines" },
      ],
      rows: registerOnly,
      mailColumns: [0, 1, 2, 3],
    },
    {
      id: "licence-validity",
      group: "Alerts",
      title: "Licence validity ending or past",
      count: validityRows.length,
      noun: "validity dates",
      detail: `${bandCount["Within 30 days"]} within 30 days · ${bandCount["31 to 60 days"]} in 31 to 60 days · ${bandCount.Expired} expired`,
      rule:
        `One row per licence and side (export obligation, import). Listed when the validity date ends within ${VALIDITY_WARN_DAYS} days or is past, that side is not marked COMPLETED and no row of the licence has a CURRENT STATUS starting with CLOSED. ` +
        "The date is the latest EXPORT VALIDITY or IMPORT VALIDITY across the licence's rows in ALL APPLICATION and Sheet25. Days left below zero means days overdue.",
      empty: `No open licence has an export or import validity ending within ${VALIDITY_WARN_DAYS} days or already past.`,
      columns: [
        { name: "Licence no", keyKind: "licence" },
        { name: "Scheme", status: true },
        { name: "Side", status: true },
        { name: "Validity ends" },
        { name: "Days left" },
        { name: "Band", status: true },
        { name: "Obligation", status: true },
        { name: "Current status", status: true },
      ],
      rows: validityRows.map((v) => v.row),
      mailColumns: [0, 2, 3, 4, 5, 7],
    },
    {
      id: "notifications",
      group: "Alerts",
      title: "DGFT deficiencies and notifications not responded",
      count: notifRows.length,
      noun: "notifications",
      detail: notifSettled
        ? `${notifSettled} more are not marked responded but their file is already approved, closed or rejected; they are left out`
        : undefined,
      rule:
        "A DGFT notification is listed when RESPONDED/NOT is not YES or AUTO RESPONDED and its CURRENT STATUS is not Approved, Closed, Rejected, Withdrawn or Disposed. " +
        "Applications whose CURRENT STATUS in ALL APPLICATION is DEFICIENCY TO BE RESPONDED are added while their file is still open. Days open counts from the received date.",
      empty: "Every DGFT notification on an open file is marked responded.",
      columns: [
        { name: "Source", status: true },
        { name: "Application number", keyKind: "arn" },
        { name: "File number" },
        { name: "Received" },
        { name: "Days open" },
        { name: "Notification" },
        { name: "Scheme", status: true },
        { name: "Licence no", keyKind: "licence" },
        { name: "Responded", status: true },
        { name: "Current status", status: true },
      ],
      rows: notifRows.map((n) => n.row),
      mailColumns: [1, 2, 3, 4, 6, 9],
    },
    {
      id: "brc",
      group: "Alerts",
      title: "BRC not realised",
      count: brcRows.length,
      noun: "shipping bills",
      detail: `${brcRows.filter((r) => r[6].includes("BRC pending")).length} marked BRC pending · ${brcRows.filter((r) => r[6].includes("Due amount")).length} with a due amount`,
      rule:
        "One row per shipping bill. Listed when BRC status shows a DUE AMOUNT other than zero or the remark BRC PENDING, or when E-BRC says the BRC is not generated. " +
        "Due amount is as in the sheet (realised less FOB, so a shortfall is negative). The last column says whether the E-BRC tab holds a certificate for the shipping bill.",
      empty: "No shipping bill has a due amount or a pending BRC.",
      columns: [
        { name: "Shipping bill no", keyKind: "sb" },
        { name: "Shipping bill date" },
        { name: "Contract or party" },
        { name: "FOB or invoice value" },
        { name: "Due amount" },
        { name: "Currency", status: true },
        { name: "Why listed", status: true },
        { name: "Remarks" },
        { name: "E-BRC on record", status: true },
      ],
      rows: brcRows,
      mailColumns: [0, 1, 2, 4, 6, 7],
    },
  ];

  return { generatedAt: new Date(now).toISOString(), company, counts, sections };
}

export async function loadAlertReport(company: string): Promise<AlertReport> {
  // Every tab is read for all companies: a bill belongs to one company but its
  // match may sit in a tab that carries no company column.
  const keys = [
    "boe",
    "icegate-boe",
    "import-details",
    "all-application",
    "licence-validity",
    "shipping-bill",
    "sb-vs-contract",
    "inv-letter",
    "notification",
    "brc-status",
    "e-brc",
    "rm-item-master",
  ];
  const t = await Promise.all(keys.map((k) => loadTab(k, ALL_COMPANIES)));
  return buildAlertReport(
    {
      boe: t[0],
      icegateBoe: t[1],
      importDetails: t[2],
      allApplication: t[3],
      licenceValidity: t[4],
      shippingBill: t[5],
      sbVsContract: t[6],
      invLetter: t[7],
      notification: t[8],
      brcStatus: t[9],
      eBrc: t[10],
      itemMaster: t[11],
    },
    company,
  );
}

/* ---------- Weekly mail body ---------- */

const MAIL_TOP = 10;

const esc = (v: string) =>
  v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const clip = (v: string, max = 90) => (v.length > max ? `${v.slice(0, max - 1)}…` : v);

/** A self-contained HTML body (inline styles only) for the weekly mail to management. */
export function alertMailHtml(report: AlertReport, companyLabel: string, dateLabel: string): string {
  const th = 'style="text-align:left;padding:4px 8px;border-bottom:1px solid #cbd5e1;font-size:12px;color:#475569"';
  const td = 'style="padding:4px 8px;border-bottom:1px solid #e2e8f0;font-size:12px;color:#0f172a;vertical-align:top"';
  const out: string[] = [];
  out.push(
    '<div style="font-family:Arial,Helvetica,sans-serif;color:#0f172a;max-width:900px">',
    `<h2 style="font-size:18px;margin:0 0 4px">EXIM alerts and linking gaps</h2>`,
    `<p style="font-size:12px;color:#64748b;margin:0 0 12px">${esc(companyLabel)} · ${esc(dateLabel)}</p>`,
    '<table style="border-collapse:collapse;margin:0 0 16px">',
  );
  for (const s of report.sections) {
    out.push(
      `<tr><td ${td}>${esc(s.title)}</td><td ${td} align="right"><b>${s.count}</b> ${esc(s.noun)}</td><td ${td}>${esc(s.detail ?? "")}</td></tr>`,
    );
  }
  out.push("</table>");
  for (const s of report.sections) {
    out.push(`<h3 style="font-size:14px;margin:16px 0 4px">${esc(s.title)} (${s.count})</h3>`);
    if (s.rows.length === 0) {
      out.push(`<p style="font-size:12px;color:#64748b;margin:0">${esc(s.empty)}</p>`);
      continue;
    }
    out.push('<table style="border-collapse:collapse">', "<tr>");
    for (const c of s.mailColumns) out.push(`<th ${th}>${esc(s.columns[c].name)}</th>`);
    out.push("</tr>");
    for (const r of s.rows.slice(0, MAIL_TOP)) {
      out.push("<tr>");
      for (const c of s.mailColumns) out.push(`<td ${td}>${esc(clip(r[c] ?? "")) || "–"}</td>`);
      out.push("</tr>");
    }
    out.push("</table>");
    if (s.rows.length > MAIL_TOP) {
      out.push(
        `<p style="font-size:12px;color:#64748b;margin:4px 0 0">and ${s.rows.length - MAIL_TOP} more ${esc(s.noun)}; the full list is on the Alerts and linking page of the EXIM Dashboard.</p>`,
      );
    }
  }
  out.push("</div>");
  return out.join("");
}
