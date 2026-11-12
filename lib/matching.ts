/**
 * Pure matching rules behind the suggestions on the Alerts and linking page.
 * A suggestion is only ever shown; nothing here writes back to the sheet or the database.
 */

const BLANK_CELLS = new Set([
  "",
  "-",
  "--",
  "0",
  "NA",
  "N.A",
  "N.A.",
  "N/A",
  "NIL",
  "NONE",
  "#N/A",
  "#REF!",
  "NOT IN ERP",
  "NO LICENSE",
  "NO LICENCE",
  "COPY NOT AVAILABLE",
]);

/** The sheet's many ways of leaving a cell empty: "", NA, N.A, -, #N/A, Not in ERP, No License. */
export function isBlank(raw: string | null | undefined): boolean {
  return BLANK_CELLS.has((raw ?? "").trim().replace(/\s+/g, " ").toUpperCase());
}

/** The cell, or "" when it is one of the blank spellings. */
export const filled = (raw: string | null | undefined): string => (isBlank(raw) ? "" : (raw ?? "").trim());

const words = (text: string): string[] =>
  text
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);

const normalName = (text: string): string => words(text).join(" ");

export interface ItemMatcher {
  /** Item master: normalised item name -> matching name. */
  byItemName: Map<string, string>;
  /** Every matching name in use, normalised, with its words. */
  names: { name: string; words: string[] }[];
}

/**
 * @param itemMaster pairs of [item name, matching name] from RM ITEM MASTER
 * @param otherNames matching names used elsewhere (import details, invalidation letters)
 */
export function buildItemMatcher(
  itemMaster: Iterable<[string, string]>,
  otherNames: Iterable<string>,
): ItemMatcher {
  const byItemName = new Map<string, string>();
  const names = new Map<string, string[]>();
  const add = (raw: string) => {
    if (isBlank(raw)) return null;
    const name = normalName(raw);
    if (name && !names.has(name)) names.set(name, words(name));
    return name || null;
  };
  for (const [item, matching] of itemMaster) {
    const name = add(matching);
    const key = normalName(item);
    if (name && key) byItemName.set(key, name);
  }
  for (const raw of otherNames) add(raw);
  return { byItemName, names: [...names].map(([name, w]) => ({ name, words: w })) };
}

/**
 * The "MATCHING NAME FOR IMPORT" an item description belongs to, or null.
 * First the item master by exact item name; otherwise the one matching name
 * whose every word appears in the description ("PVC SUSPENSION RESIN GRADE
 * S-65" -> PVC RESIN). Two different names fitting means no answer.
 */
export function matchingNameFor(item: string, matcher: ItemMatcher): string | null {
  if (isBlank(item)) return null;
  const exact = matcher.byItemName.get(normalName(item));
  if (exact) return exact;
  const have = new Set(words(item));
  const hits = matcher.names.filter((n) => n.words.every((w) => have.has(w)));
  return hits.length === 1 ? hits[0].name : null;
}

export const matchingKey = (raw: string): string | null => (isBlank(raw) ? null : normalName(raw) || null);

/** The single distinct non-blank value, or null when there is none or more than one. */
export function onlyOne(values: Iterable<string>): string | null {
  const seen = new Set<string>();
  for (const v of values) {
    const f = filled(v);
    if (f) seen.add(f);
    if (seen.size > 1) return null;
  }
  return seen.size === 1 ? [...seen][0] : null;
}

export interface LicenceWindow {
  /** Earliest file date of the licence's applications (epoch ms), if known. */
  from: number | null;
  /** Latest import validity (epoch ms), if known. */
  to: number | null;
}

/**
 * The one licence that could cover an import: it lists the item's matching
 * name and the bill of entry date falls between the licence's file date and
 * its import validity. Licences with unknown dates are never candidates.
 */
export function suggestLicence(
  matchingName: string | null,
  beDate: number | null,
  licencesByMatchingName: Map<string, Set<string>>,
  windows: Map<string, LicenceWindow>,
): string | null {
  if (!matchingName || beDate === null) return null;
  const candidates: string[] = [];
  for (const licence of licencesByMatchingName.get(matchingName) ?? []) {
    const w = windows.get(licence);
    if (!w || w.from === null || w.to === null) continue;
    if (beDate >= w.from && beDate <= w.to) candidates.push(licence);
    if (candidates.length > 1) return null;
  }
  return candidates.length === 1 ? candidates[0] : null;
}
