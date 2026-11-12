/** Reading sheet cells as numbers and dates, for sorting. Pure: used in the browser. */

const MONTHS: Record<string, number> = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};

const year = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y));
const month = (name: string) => MONTHS[name.slice(0, 3).toLowerCase()];
const utc = (y: number, m: number, d: number) =>
  m >= 0 && m < 12 && d >= 1 && d <= 31 ? Date.UTC(y, m, d) : null;

/** "1,53,465.53", "18.00%", "-66" -> number; anything else -> null. */
export function parseNumber(raw: string): number | null {
  const v = raw.trim().replace(/,/g, "").replace(/%$/, "");
  return /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : null;
}

/**
 * The sheet's date spellings: 26-Mar-2019, 1-November-22, 28 Feb 2018,
 * November 26, 2022, 06.04.2023, 14-06-2024, 03/11/2022 (day first).
 */
export function parseDate(raw: string): number | null {
  const v = raw.trim();
  let m = /^(\d{1,2})[-\s]([A-Za-z]{3,9})[-\s,]+(\d{2}|\d{4})$/.exec(v);
  if (m && month(m[2]) !== undefined) return utc(year(m[3]), month(m[2]), Number(m[1]));
  m = /^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})$/.exec(v);
  if (m && month(m[1]) !== undefined) return utc(Number(m[3]), month(m[1]), Number(m[2]));
  m = /^(\d{1,2})[./-](\d{1,2})[./-](\d{2}|\d{4})(\s.*)?$/.exec(v);
  if (m) return utc(year(m[3]), Number(m[2]) - 1, Number(m[1]));
  return null;
}

export type ColumnType = "number" | "date" | "text";

/** A column sorts as numbers or dates when nearly all of its filled cells are. */
export function detectType(values: Iterable<string>): ColumnType {
  let filled = 0;
  let numbers = 0;
  let dates = 0;
  for (const v of values) {
    if (!v || v === "NA" || v === "N.A" || v === "N.A." || v === "-") continue;
    filled++;
    if (parseNumber(v) !== null) numbers++;
    else if (parseDate(v) !== null) dates++;
    if (filled >= 300) break;
  }
  if (filled === 0) return "text";
  if (numbers / filled >= 0.8) return "number";
  if (dates / filled >= 0.8) return "date";
  return "text";
}

export const isUrl = (v: string) => /^https?:\/\/\S+$/i.test(v);
