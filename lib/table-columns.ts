import type { TableColumn } from "@/components/data-table";
import { KEY_KINDS, type TabDef } from "./tabs";

const same = (a: string, b: string) => a.toUpperCase() === b.toUpperCase();

/** A tab's stored column names, marked up with what the tab config says about them. */
export function tableColumns(tab: TabDef, names: string[]): TableColumn[] {
  return names.map((name) => ({
    name,
    keyKind: KEY_KINDS.find((k) => tab.keys?.[k] && same(tab.keys[k]!, name)),
    status: tab.statusColumns?.some((s) => same(s, name)),
  }));
}

/** Rows padded to the column count: a sync can change a tab's width. */
export const padRow = (cells: string[], width: number): string[] =>
  cells.length >= width ? cells : [...cells, ...Array<string>(width - cells.length).fill("")];
