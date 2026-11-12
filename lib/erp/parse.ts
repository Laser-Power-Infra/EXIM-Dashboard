/** Turning a feed's CSV into rows: header matching, companies, numbers, dates, link keys. Pure. */
import { normalizeKey } from "../keys";
import { parseDate as parseSheetDate } from "../values";
import { JOIN_KEYS, type FeedDef, type JoinKey } from "./feeds";

const TOKEN: Record<string, string> = {
  number: "no",
  numbers: "no",
  num: "no",
  nbr: "no",
  nos: "no",
  quantity: "qty",
  qnty: "qty",
  amt: "amount",
  dt: "date",
  curr: "currency",
  realized: "realised",
};

/** "P.O. No", "PO Number", " po_no " and "PO NO." all become "pono". */
export function normalizeHeader(header: string): string {
  return header
    .toLowerCase()
    .replace(/&/g, " and ")
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((t) => TOKEN[t] ?? t)
    .join("");
}

/** The three companies, from whatever the ERP calls them. Null when the text names none. */
export function detectFeedCompany(text: string): string | null {
  const t = text.toUpperCase();
  if (/DAILMER|DAIMLER/.test(t)) return "DAILMER";
  if (/DALUI|\bG\.?\s?M\.?\s?D\b/.test(t)) return "GMD";
  if (/LASER|\bLPIPL\b/.test(t)) return "LASER";
  return null;
}

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Day-first sheet dates plus the ISO dates an ERP export tends to carry. UTC ms or null. */
export function parseFeedDate(raw: string): number | null {
  const v = raw.trim();
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/.exec(v);
  if (iso) {
    const [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
    return m >= 1 && m <= 12 && d >= 1 && d <= 31 ? Date.UTC(y, m - 1, d) : null;
  }
  return parseSheetDate(v);
}

/** One spelling for every date, and one the table sorts as a date: 05-Nov-2026. */
export function formatFeedDate(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getUTCDate()).padStart(2, "0")}-${MONTH_NAMES[d.getUTCMonth()]}-${d.getUTCFullYear()}`;
}

/** "1,53,465.50", "$ 1200", "(250.00)" -> "153465.5", "1200", "-250"; null when not a number. */
export function parseFeedNumber(raw: string): number | null {
  let v = raw.trim().replace(/[,\s₹$€£]/g, "");
  const negative = /^\(.*\)$/.test(v);
  if (negative) v = v.slice(1, -1);
  if (!/^-?\d*\.?\d+$/.test(v)) return null;
  const n = Number(v);
  return Number.isFinite(n) ? (negative ? -n : n) : null;
}

const BLANK_KEY = new Set(["", "-", "--", "NA", "N.A", "N.A.", "N/A", "NIL", "NONE", "NULL", "#N/A"]);

/** Contract, PO, LC and invoice numbers: upper case, no spaces, so both sides spell them alike. */
export function normalizeRef(raw: string): string | null {
  const v = raw.trim().toUpperCase().replace(/\s+/g, "");
  return BLANK_KEY.has(v) || !/\d/.test(v) ? null : v;
}

/** BE and SB numbers use the sheet's own spelling, so a feed row links to the sheet records. */
export function normalizeJoinKey(key: JoinKey, raw: string): string | null {
  if (key === "be_no") return normalizeKey("be", raw);
  if (key === "sb_no") return normalizeKey("sb", raw);
  return normalizeRef(raw);
}

export interface ParsedRow {
  rowNo: number;
  company: string | null;
  keys: Record<JoinKey, string | null>;
  data: Record<string, string>;
}

export interface ParsedFeed {
  rows: ParsedRow[];
  /** Things worth a second look in a load that otherwise worked. */
  warnings: string[];
}

/** Thrown for a file that cannot be loaded at all; the message is shown as is. */
export class FeedError extends Error {}

const quote = (names: string[]) => names.map((n) => `“${n}”`).join(", ");

/**
 * Finds the header row, maps it to the feed's columns and reads the rows.
 * A required column that cannot be found fails the whole file: half a feed
 * would make every outstanding amount wrong without saying so.
 */
export function parseFeed(feed: FeedDef, grid: string[][]): ParsedFeed {
  const wanted = feed.columns.map((c) => ({
    name: normalizeHeader(c.name),
    synonyms: new Set((c.synonyms ?? []).map(normalizeHeader)),
  }));

  const mapHeader = (header: string[]): number[] => {
    const cells = header.map(normalizeHeader);
    const used = new Set<number>();
    const at = Array<number>(wanted.length).fill(-1);
    const take = (match: (cell: string, w: (typeof wanted)[number]) => boolean) =>
      wanted.forEach((w, wi) => {
        if (at[wi] >= 0) return;
        const i = cells.findIndex((cell, ci) => cell !== "" && !used.has(ci) && match(cell, w));
        if (i >= 0) {
          at[wi] = i;
          used.add(i);
        }
      });
    // The feed's own names first, so a synonym never steals a column that is named exactly.
    take((cell, w) => cell === w.name);
    take((cell, w) => w.synonyms.has(cell));
    return at;
  };

  // An export often has a title line or two above the header: take the best of the first rows.
  let headerRow = -1;
  let map: number[] = [];
  let best = 0;
  for (let r = 0; r < Math.min(grid.length, 10); r++) {
    const candidate = mapHeader(grid[r]);
    const hits = candidate.filter((i) => i >= 0).length;
    if (hits > best) {
      best = hits;
      headerRow = r;
      map = candidate;
    }
  }
  if (headerRow < 0) {
    throw new FeedError(
      grid.some((r) => r.some((c) => c.trim() !== ""))
        ? `None of the expected column names were found. The first row must hold the headers: ${feed.columns.map((c) => c.name).join(", ")}.`
        : "The file is empty.",
    );
  }

  const missing = feed.columns.filter((c, i) => c.required && map[i] < 0).map((c) => c.name);
  if (missing.length > 0) {
    const found = grid[headerRow].map((h) => h.trim()).filter(Boolean);
    throw new FeedError(
      `Required ${missing.length === 1 ? "column" : "columns"} not found: ${quote(missing)}. ` +
        `The file has: ${found.join(", ")}. Nothing was imported.`,
    );
  }

  const rows: ParsedRow[] = [];
  const unknownCompanies = new Map<string, number>();
  const unreadable = new Map<string, { count: number; example: string }>();
  let blankRequired = 0;
  let firstBlank = "";

  for (let r = headerRow + 1; r < grid.length; r++) {
    const cells = map.map((i) => (i >= 0 ? (grid[r][i] ?? "").replace(/\s+/g, " ").trim() : ""));
    if (cells.every((c) => c === "")) continue;
    const rowNo = r + 1; // as the sheet shows it

    const data: Record<string, string> = {};
    const keys = Object.fromEntries(JOIN_KEYS.map((k) => [k, null])) as Record<JoinKey, string | null>;
    let company: string | null = null;

    feed.columns.forEach((c, i) => {
      let value = cells[i];
      if (value !== "" && c.type !== "text") {
        const parsed = c.type === "date" ? parseFeedDate(value) : parseFeedNumber(value);
        if (parsed === null) {
          const seen = unreadable.get(c.name);
          if (seen) seen.count++;
          else unreadable.set(c.name, { count: 1, example: `“${value}” in row ${rowNo}` });
        } else {
          value = c.type === "date" ? formatFeedDate(parsed) : String(parsed);
        }
      }
      if (value === "" && c.required) {
        blankRequired++;
        if (!firstBlank) firstBlank = `${c.name} in row ${rowNo}`;
      }
      data[c.name] = value;
      if (c.key) keys[c.key] = normalizeJoinKey(c.key, value);
      if (c.name === "Company") {
        company = detectFeedCompany(value);
        if (!company) unknownCompanies.set(value, (unknownCompanies.get(value) ?? 0) + 1);
      }
    });
    rows.push({ rowNo, company, keys, data });
  }

  const warnings: string[] = [];
  if (unknownCompanies.size > 0) {
    const count = [...unknownCompanies.values()].reduce((a, b) => a + b, 0);
    const names = [...unknownCompanies.keys()].slice(0, 3).map((n) => (n === "" ? "blank" : `“${n}”`));
    warnings.push(
      `${count} ${count === 1 ? "row has" : "rows have"} a company that is not Laser, GMD or Dailmer (${names.join(", ")}). ` +
        "They show only under All companies.",
    );
  }
  for (const [name, { count, example }] of unreadable) {
    warnings.push(
      `${count} ${count === 1 ? "value" : "values"} in “${name}” could not be read (first: ${example}); kept as text.`,
    );
  }
  if (blankRequired > 0) {
    warnings.push(
      `${blankRequired} required ${blankRequired === 1 ? "cell is" : "cells are"} blank (first: ${firstBlank}).`,
    );
  }
  return { rows, warnings };
}
