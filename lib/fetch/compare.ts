import { loadTab, type SheetRecord } from "@/lib/records";
import { tabByKey, tabLabel, type KeyKind } from "@/lib/tabs";
import { parseDate, parseNumber } from "@/lib/values";
import {
  fieldLabel,
  looseName,
  normalizeItemKey,
  type FetchDataset,
  type SheetCompare,
  type SheetRef,
} from "./datasets";
import { getItems, type ItemRow } from "./queries";

export type DiffKind = "In portal, not in sheet" | "In sheet, not in portal" | "Value differs";

export interface DiffRow {
  company: string;
  dataset: string;
  kind: DiffKind;
  /** Document number the difference is about. */
  key: string;
  keyKind?: KeyKind;
  tab: string;
  field: string;
  portal: string;
  sheet: string;
}

const BLANK = new Set(["", "-", "na", "n a", "nil", "ref", "0"]);
const blank = (v: string) => BLANK.has(looseName(v));

/** Portal dates may come as 2025-01-03; the sheet's spellings are handled by parseDate. */
export function parseAnyDate(raw: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw.trim());
  if (m) return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return parseDate(raw);
}

function same(c: SheetCompare, portal: string, sheet: string): boolean {
  if (c.as === "date") {
    const a = parseAnyDate(portal);
    const b = parseAnyDate(sheet);
    if (a !== null && b !== null) return a === b;
  }
  if (c.as === "number") {
    const a = parseNumber(portal);
    const b = parseNumber(sheet);
    if (a !== null && b !== null) return Math.abs(a - b) < 0.5;
  }
  return looseName(portal) === looseName(sheet);
}

const sheetKey = (ref: SheetRef, r: SheetRecord): string | null => {
  if (typeof ref.match !== "string") return normalizeItemKey(undefined, r.get(ref.match.column));
  return { licence: r.licenceNo, arn: r.arn, be: r.beNo, sb: r.sbNo }[ref.match];
};

/**
 * Portal items against the sheet registers, for one dataset and one company:
 * documents only the portal has, documents only the sheet has, and fields
 * where the two disagree. Empty until the dataset has been fetched once.
 */
export async function compareDataset(dataset: FetchDataset, company: string): Promise<DiffRow[]> {
  const items = await getItems(dataset.key, company);
  if (items.length === 0) return [];

  const matchKind = dataset.sheetField ? dataset.sheetKind : dataset.keyKind;
  const matchKey = (i: ItemRow) =>
    dataset.sheetField ? normalizeItemKey(dataset.sheetKind, i.data[dataset.sheetField] ?? "") : i.key;
  const byKey = new Map<string, ItemRow[]>();
  for (const i of items) {
    const k = matchKey(i);
    if (k) byKey.set(k, [...(byKey.get(k) ?? []), i]);
  }

  // The period the fetch covers: older sheet records are not "missing from the portal".
  const dates = dataset.dateField
    ? items.map((i) => parseAnyDate(i.data[dataset.dateField!] ?? "")).filter((d): d is number => d !== null)
    : [];
  const from = dates.length ? Math.min(...dates) : null;
  const to = dates.length ? Math.max(...dates) : null;

  const out: DiffRow[] = [];
  const base = { company, dataset: dataset.key, keyKind: matchKind };
  const foundAnywhere = new Set<string>();
  const tabNames: string[] = [];

  for (const ref of dataset.sheet) {
    const def = tabByKey(ref.tab);
    const name = def ? tabLabel(def) : ref.tab;
    tabNames.push(name);
    const tab = await loadTab(ref.tab, company);
    const inSheet = new Map<string, SheetRecord[]>();
    for (const r of tab.records) {
      if (r.company !== company) continue;
      const k = sheetKey(ref, r);
      if (k) inSheet.set(k, [...(inSheet.get(k) ?? []), r]);
    }

    for (const [k, records] of inSheet) {
      const hits = byKey.get(k);
      if (!hits) {
        if (ref.dateColumn && from !== null && to !== null) {
          const d = parseAnyDate(records[0].get(ref.dateColumn));
          if (d === null || d < from || d > to) continue;
        }
        out.push({ ...base, kind: "In sheet, not in portal", key: k, tab: name, field: "", portal: "", sheet: `Sheet row ${records[0].rowNo + 1}` });
        continue;
      }
      foundAnywhere.add(k);
      for (const c of ref.compare ?? []) {
        // A BE or licence can sit on several sheet rows; any row agreeing is agreement.
        const sheetValues = [...new Set(records.map((r) => r.get(c.column)).filter((v) => !blank(v)))];
        for (const item of hits) {
          const portal = item.data[c.field];
          if (portal === undefined || blank(portal)) continue;
          if (sheetValues.some((v) => same(c, portal, v))) continue;
          out.push({
            ...base,
            kind: "Value differs",
            key: k,
            tab: name,
            field: `${fieldLabel(dataset, c.field)} / ${c.column}`,
            portal,
            sheet: sheetValues.length ? sheetValues.join(" | ") : "(blank in sheet)",
          });
        }
      }
    }

    // Registers that should list every document of this kind are checked one by one.
    if (dataset.sheet.length <= 2) {
      for (const k of byKey.keys()) {
        if (!inSheet.has(k)) out.push({ ...base, kind: "In portal, not in sheet", key: k, tab: name, field: "", portal: summary(byKey.get(k)![0], dataset), sheet: "" });
      }
    }
  }

  // Licences live in different tabs by scheme: missing means missing from all of them.
  if (dataset.sheet.length > 2) {
    for (const k of byKey.keys()) {
      if (!foundAnywhere.has(k)) out.push({ ...base, kind: "In portal, not in sheet", key: k, tab: tabNames.join(", "), field: "", portal: summary(byKey.get(k)![0], dataset), sheet: "" });
    }
  }
  return out;
}

const summary = (item: ItemRow, dataset: FetchDataset): string =>
  [dataset.dateField ? item.data[dataset.dateField] : "", item.data.status ?? item.data.closure_status ?? ""]
    .filter(Boolean)
    .join(" · ");
