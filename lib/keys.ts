import type { KeyKind } from "./tabs";

const BLANK = new Set(["", "-", "NA", "N.A", "N.A.", "N/A", "#N/A", "#REF!", "0", "NIL", "NO"]);

/**
 * One spelling per document number, so the same licence links across tabs.
 * Sheets drops the leading zero of a licence typed as a number (211002253
 * for 0211002253), so an all-digit licence is padded back to ten digits.
 * Returns null when the cell holds no real number.
 */
export function normalizeKey(kind: KeyKind, raw: string): string | null {
  const v = raw.trim().toUpperCase().replace(/\s+/g, "");
  if (BLANK.has(v)) return null;
  if (kind === "licence") {
    if (/^\d{8,10}$/.test(v)) return v.padStart(10, "0");
    // "Old License", "No License", "Withdrawn" and the like are not numbers.
    return /\d{6,}/.test(v) ? v : null;
  }
  if (kind === "arn") return /^[A-Z0-9/]{8,}$/.test(v) && /\d/.test(v) ? v : null;
  // BE and SB numbers: keep any text that carries a run of digits.
  return /\d{4,}/.test(v) ? v.replace(/\.0+$/, "") : null;
}
