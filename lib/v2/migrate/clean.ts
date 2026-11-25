/**
 * Section 8 cleaning rules, as plain functions (no database): dates, numbers, keys, units,
 * "contract@party", typed-in placeholders. Every function returns null for "no real value".
 */
import { parseDate } from "@/lib/values";

/** Spreadsheet errors and lookups that failed: never copied. */
const SHEET_ERRORS = /^#(REF!|N\/A|VALUE!|DIV\/0!|NAME\?|NUM!|NULL!|ERROR!)/i;
/** Cells that mean "nothing here". */
const EMPTY = new Set(["", "-", "--", "NA", "N.A", "N.A.", "N/A", "NIL", "NONE", "NULL", "."]);

export const isSheetError = (v: string | null | undefined) => !!v && SHEET_ERRORS.test(v.trim());

/** Trimmed text with inner runs of spaces collapsed; "" for errors and placeholders. */
export function text(v: string | null | undefined): string {
  if (v == null) return "";
  const t = String(v).replace(/\s+/g, " ").trim();
  if (SHEET_ERRORS.test(t)) return "";
  if (EMPTY.has(t.toUpperCase())) return "";
  return t;
}

/** "1,53,465.53", "$0.00", "18.00%", "(1,200)", "₹ 5,310" -> number. */
export function num(v: string | null | undefined): number | null {
  const t = text(v);
  if (!t) return null;
  let s = t.replace(/[,\s₹$]/g, "").replace(/^(INR|USD|RS\.?)/i, "").replace(/%$/, "");
  let neg = false;
  if (/^\(.*\)$/.test(s)) {
    neg = true;
    s = s.slice(1, -1);
  }
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? (neg ? -n : n) : null;
}

const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const okYear = (ms: number) => {
  const y = new Date(ms).getUTCFullYear();
  return y >= 1990 && y <= 2100;
};

/**
 * Any of the sheet's date spellings -> 'YYYY-MM-DD'. Day first for 03/11/2022 (the sheet's
 * Indian dates); `monthFirst` for Google Form timestamps (12/2/2022 16:58:12 = 2 Dec).
 * Also reads "PAID- 08-01-2026" and ISO 2019-04-26.
 */
export function date(v: string | null | undefined, monthFirst = false): string | null {
  let t = text(v);
  if (!t) return null;
  const paid = /^[A-Za-z][A-Za-z .]*[-:]\s*(\d.*)$/.exec(t); // "PAID- 08-01-2026"
  if (paid) t = paid[1];
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t);
  if (m) {
    const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return okYear(ms) ? iso(ms) : null;
  }
  if (monthFirst) {
    m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(t);
    if (m) {
      const ms = Date.UTC(Number(m[3]), Number(m[1]) - 1, Number(m[2]));
      return okYear(ms) ? iso(ms) : null;
    }
  }
  // "21 November 2021" (day month year with full month) and the forms lib/values knows.
  const ms = parseDate(t);
  if (ms === null) return null;
  return okYear(ms) ? iso(ms) : null;
}

/** BE / SB number: digits only ("3456363.0", " 625253 " -> "3456363"); null when not a number. */
export function docNo(v: string | null | undefined): string | null {
  const t = text(v).replace(/\s+/g, "").replace(/\.0+$/, "");
  return /^\d{4,10}$/.test(t) ? t : null;
}

/** What a typed placeholder in a key column means. */
export type KeyFlag = "no_licence" | "not_in_erp" | "copy_not_available" | "old_licence" | "withdrawn" | "not_in_dgft";

export function keyFlag(v: string | null | undefined): KeyFlag | null {
  const t = text(v).toUpperCase();
  if (!t) return null;
  if (/^NO\.?\s*LICEN[CS]E/.test(t) || t === "NO" || t === "NO AL") return "no_licence";
  if (/NOT\s*IN\s*ERP/.test(t)) return "not_in_erp";
  if (/COPY\s*NOT\s*AVAILABLE/.test(t)) return "copy_not_available";
  if (/OLD\s*LICEN[CS]E/.test(t)) return "old_licence";
  if (/WITHDRAWN/.test(t)) return "withdrawn";
  if (/NOT\s*SHOWING|NOT\s*IN\s*DGFT/.test(t)) return "not_in_dgft";
  return null;
}

export interface LicenceFix {
  value: string | null;
  /** What was done to get there, for the warning list. */
  fixed?: string;
  /** Not a licence number at all (text or a wrong length that could not be repaired). */
  bad?: string;
}

/**
 * Licence no: 10 digits, leading zero kept. Restores the zero Sheets drops (211002253), and
 * repairs one digit too many or too few (02310003974, 21100217) when exactly one known licence
 * matches by adding or removing a single zero.
 */
export function licence(v: string | null | undefined, known?: Set<string>): LicenceFix {
  const t = text(v).replace(/[\s.]/g, "");
  if (!t) return { value: null };
  if (!/^\d+$/.test(t)) return { value: null, bad: text(v) };
  if (t.length === 10) return { value: t };
  if (t.length === 9) {
    const padded = "0" + t;
    if (!known || known.size === 0 || known.has(padded)) return { value: padded, fixed: `leading zero restored (${t} -> ${padded})` };
  }
  if (known && known.size) {
    const candidates = new Set<string>();
    if (t.length === 11) {
      for (let i = 0; i < t.length; i++) if (t[i] === "0") candidates.add(t.slice(0, i) + t.slice(i + 1));
    } else if (t.length === 8 || t.length === 9) {
      const base = t.length === 8 ? ["0" + t, t] : [t];
      for (const b of base)
        for (let i = 0; i <= b.length; i++) {
          const c = b.slice(0, i) + "0" + b.slice(i);
          if (c.length === 10) candidates.add(c);
        }
    }
    const hits = [...candidates].filter((c) => known.has(c));
    if (hits.length === 1) return { value: hits[0], fixed: `${t} read as ${hits[0]} (one zero ${t.length > 10 ? "too many" : "missing"})` };
  }
  if (t.length === 9) return { value: "0" + t, fixed: `leading zero restored (${t} -> 0${t})` };
  return { value: null, bad: t };
}

/** "S220Y-00004@ETHIOPIAN ELECTRIC UTILITY" -> contract + party. Text without "@" is a remark. */
export function contractParty(v: string | null | undefined): { contract: string | null; party: string | null; note: string | null } {
  const t = text(v);
  if (!t) return { contract: null, party: null, note: null };
  const at = t.indexOf("@");
  if (at < 0) return { contract: null, party: null, note: t };
  return { contract: text(t.slice(0, at)) || null, party: text(t.slice(at + 1)) || null, note: null };
}

/** One spelling per unit: KGS / KILOGRAMS(KGS) -> KG, MTS / METRIC TON -> MT, KILOMETERS(KME) -> KM. */
export function uom(v: string | null | undefined): string {
  const t = text(v).toUpperCase().replace(/\s+/g, "");
  if (!t) return "";
  if (/^(KG|KGS|KILOGRAMS?(\(KGS\))?)$/.test(t)) return "KG";
  if (/^(MT|MTS|TON|TONS|TONNES?|METRICTONS?(\(MTS\))?)$/.test(t)) return "MT";
  if (/^(MTR|MTRS|METERS?(\(MTR\))?|METRES?)$/.test(t)) return "MTR";
  if (/^(KM|KME|KMS|KILOMETERS?(\(KME\))?|KILOMETRES?)$/.test(t)) return "KM";
  if (/^(NOS|NO|NUMBERS?)$/.test(t)) return "NOS";
  if (/^(PCS|PC|PIECES?)$/.test(t)) return "PCS";
  if (t === "SETS") return "SET";
  return t;
}

/** Party / agency names: trimmed, single spaces, upper case (one spelling per name). */
export const name = (v: string | null | undefined) => text(v).toUpperCase();

/** Port code from "INJBNB(JOGBANI)", " INCCU1", "TZDAR (Dar Es Salaam)". */
export function port(v: string | null | undefined): { code: string; name: string } | null {
  const t = text(v).toUpperCase();
  const m = /^([A-Z]{2}[A-Z0-9]{3}[0-9A-Z]?)\s*(?:\((.*)\))?$/.exec(t);
  if (!m) return null;
  return { code: m[1], name: text(m[2] ?? "") };
}

/** ARN / file no as issued: no spaces, upper case. */
export const ident = (v: string | null | undefined) => text(v).replace(/\s+/g, "").toUpperCase();

export const truthy = (v: string | null | undefined) => /^(YES|Y|TRUE|DONE|1)$/i.test(text(v));
