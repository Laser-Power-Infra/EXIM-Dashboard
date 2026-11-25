"use client";

import Link from "next/link";
import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { toCsv } from "@/lib/csv";
import { useCanEdit } from "./can-edit";
import { normalizeKey } from "@/lib/keys";
import type { KeyKind } from "@/lib/tabs";
import { detectType, isUrl, parseDate, parseNumber, type ColumnType } from "@/lib/values";

export interface TableColumn {
  name: string;
  /** Cells are document numbers: each links to everything sharing it. */
  keyKind?: KeyKind;
  /** Always filtered by dropdown. */
  status?: boolean;
  /** Index of the column holding this cell's link target. */
  hrefColumn?: number;
  /** Carried in the rows but not drawn (a link target, say). */
  hidden?: boolean;
}

export interface RowMeta {
  id: string;
  company: string | null;
}

interface Props {
  columns: TableColumn[];
  rows: string[][];
  /** One per row. With `companies`, adds a Company column that can be changed. */
  meta?: RowMeta[];
  companies?: { code: string; name: string }[];
  exportName: string;
  noun?: string;
}

const BLANK = "";
const OPTIONS_SHOWN = 300;
const PAGE_SIZES = [50, 100, 250];

/** One column's filter: any of the picked values (exact), and/or cells containing the text. */
interface ColumnFilter {
  picked: string[];
  text: string;
}
const NO_FILTER: ColumnFilter = { picked: [], text: "" };
const isActive = (f: ColumnFilter | undefined) => !!f && (f.picked.length > 0 || f.text.trim() !== "");

interface FilterOption {
  value: string;
  count: number;
}

/** Filter button of one column. Opens a panel: search the values, tick as many as wanted. */
function ColumnFilterBox({
  label,
  options,
  filter,
  onChange,
}: {
  label: string;
  options: FilterOption[];
  filter: ColumnFilter;
  onChange: (f: ColumnFilter) => void;
}) {
  const [open, setOpen] = useState(false);
  const [find, setFind] = useState("");
  const [at, setAt] = useState<{ left: number; top: number }>({ left: 0, top: 0 });
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  // Fixed position, so the panel is not cut off by the table's scroll area.
  useLayoutEffect(() => {
    if (!open || !button.current) return;
    const r = button.current.getBoundingClientRect();
    setAt({ left: Math.max(8, Math.min(r.left, window.innerWidth - 296)), top: r.bottom + 4 });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !panel.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const closeOnScroll = (e: Event) => {
      if (!panel.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    window.addEventListener("scroll", closeOnScroll, true);
    window.addEventListener("resize", closeOnScroll);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
      window.removeEventListener("scroll", closeOnScroll, true);
      window.removeEventListener("resize", closeOnScroll);
    };
  }, [open]);

  const picked = useMemo(() => new Set(filter.picked), [filter.picked]);
  const needle = find.trim().toLowerCase();
  const matching = useMemo(
    () => (needle ? options.filter((o) => o.value.toLowerCase().includes(needle)) : options),
    [options, needle],
  );
  const shown = matching.slice(0, OPTIONS_SHOWN);
  const active = isActive(filter);
  const summary = !active
    ? "All"
    : filter.picked.length === 1 && !filter.text
      ? filter.picked[0] || "(Blank)"
      : filter.picked.length > 0
        ? `${filter.picked.length} selected`
        : `has "${filter.text}"`;

  const toggle = (value: string) =>
    onChange({ ...filter, picked: picked.has(value) ? filter.picked.filter((v) => v !== value) : [...filter.picked, value] });

  return (
    <>
      <button
        ref={button}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label={`Filter ${label}`}
        aria-expanded={open}
        title={active ? summary : undefined}
        className={`flex h-7 w-full min-w-24 max-w-56 items-center justify-between gap-1 rounded border px-1.5 text-left text-xs ${
          active ? "border-blue-500 bg-blue-50 font-medium text-blue-800" : "border-slate-300 bg-white text-slate-600"
        }`}
      >
        <span className="truncate">{summary}</span>
        <span aria-hidden className="text-[10px] text-slate-400">▼</span>
      </button>
      {open && (
        <div
          ref={panel}
          style={{ left: at.left, top: at.top }}
          className="fixed z-50 flex max-h-96 w-72 flex-col gap-1.5 rounded-md border border-slate-300 bg-white p-2 text-xs font-normal text-slate-700 shadow-lg"
        >
          <input
            autoFocus
            value={find}
            onChange={(e) => setFind(e.target.value)}
            placeholder={`Search ${label}`}
            className="h-7 rounded border border-slate-300 px-1.5 outline-none focus:border-blue-500"
          />
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-blue-700">
            <button
              type="button"
              className="hover:underline disabled:text-slate-400 disabled:no-underline"
              disabled={matching.length === 0}
              onClick={() => onChange({ ...filter, picked: [...new Set([...filter.picked, ...matching.map((o) => o.value)])] })}
            >
              Select {needle ? `${matching.length} found` : "all"}
            </button>
            <button
              type="button"
              className="hover:underline disabled:text-slate-400 disabled:no-underline"
              disabled={!active}
              onClick={() => onChange(NO_FILTER)}
            >
              Clear
            </button>
            {needle && (
              <button
                type="button"
                className="hover:underline"
                onClick={() => {
                  onChange({ ...filter, text: find.trim() });
                  setOpen(false);
                }}
              >
                Rows containing &quot;{find.trim()}&quot;
              </button>
            )}
          </div>
          {filter.text && (
            <div className="flex items-center justify-between rounded bg-blue-50 px-1.5 py-1 text-blue-800">
              <span className="truncate">Contains &quot;{filter.text}&quot;</span>
              <button type="button" aria-label="Remove text filter" onClick={() => onChange({ ...filter, text: "" })}>
                ✕
              </button>
            </div>
          )}
          <div className="min-h-0 flex-1 overflow-auto">
            {shown.map((o) => (
              <label key={o.value} className="flex cursor-pointer items-center gap-1.5 rounded px-1 py-0.5 hover:bg-slate-100">
                <input type="checkbox" checked={picked.has(o.value)} onChange={() => toggle(o.value)} />
                <span className={`min-w-0 flex-1 truncate ${o.value === BLANK ? "italic text-slate-500" : ""}`} title={o.value}>
                  {o.value === BLANK ? "(Blank)" : o.value}
                </span>
                <span className="tabular-nums text-slate-400">{o.count}</span>
              </label>
            ))}
            {matching.length === 0 && <p className="px-1 py-2 text-slate-500">No value matches.</p>}
            {matching.length > shown.length && (
              <p className="px-1 py-1 text-slate-500">
                First {shown.length} of {matching.length.toLocaleString("en-IN")} values. Type to narrow.
              </p>
            )}
          </div>
        </div>
      )}
    </>
  );
}

export function DataTable({ columns, rows, meta, companies, exportName, noun = "rows" }: Props) {
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [filters, setFilters] = useState<Record<number, ColumnFilter>>({});
  const [sort, setSort] = useState<{ col: number; dir: 1 | -1 } | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(PAGE_SIZES[0]);
  const [companyOf, setCompanyOf] = useState<Record<string, string>>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const canEdit = useCanEdit();

  const withCompany = !!meta && !!companies;
  const visible = useMemo(
    () => columns.map((c, i) => ({ ...c, i })).filter((c) => !c.hidden),
    [columns],
  );

  // Per column: how it sorts, and every distinct value with its row count (for the filter list).
  const info = useMemo(
    () =>
      columns.map((c, i) => {
        const type: ColumnType = c.keyKind ? "text" : detectType(rows.map((r) => r[i] ?? ""));
        const counts = new Map<string, number>();
        for (const r of rows) {
          const v = r[i] ?? "";
          counts.set(v, (counts.get(v) ?? 0) + 1);
        }
        const order = (v: string): string | number =>
          type === "number" ? (parseNumber(v) ?? 0) : type === "date" ? (parseDate(v) ?? 0) : v.toLowerCase();
        const options: FilterOption[] = [...counts]
          .map(([value, count]) => ({ value, count, key: order(value) }))
          // Blank first, then in the column's own order.
          .sort((a, b) => (a.value === "" ? -1 : b.value === "" ? 1 : a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
        return { type, options };
      }),
    [columns, rows],
  );

  // Lower-cased once, so searching does not redo it on every key press.
  const lowered = useMemo(() => rows.map((r) => r.join("\u0001").toLowerCase()), [rows]);

  const companyAt = (index: number) => {
    const m = meta?.[index];
    return m ? (companyOf[m.id] ?? m.company) : null;
  };

  const companyOptions = useMemo<FilterOption[]>(() => {
    if (!meta || !companies) return [];
    const counts = new Map<string, number>();
    meta.forEach((_, index) => {
      const v = companyAt(index) ?? "";
      counts.set(v, (counts.get(v) ?? 0) + 1);
    });
    return [...counts].map(([value, count]) => ({ value, count })).sort((a, b) => a.value.localeCompare(b.value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta, companies, companyOf]);

  const filtered = useMemo(() => {
    const needle = deferredSearch.trim().toLowerCase();
    const active = Object.entries(filters)
      .filter(([, f]) => isActive(f))
      .map(([key, f]) => ({
        col: Number(key),
        picked: f.picked.length ? new Set(f.picked) : null,
        text: f.text.trim().toLowerCase(),
      }));
    const out: number[] = [];
    rows.forEach((r, index) => {
      if (needle && !lowered[index].includes(needle)) return;
      for (const { col, picked, text } of active) {
        const cell = col === -1 ? (companyAt(index) ?? "") : (r[col] ?? "");
        if (picked && !picked.has(cell)) return;
        if (text && !cell.toLowerCase().includes(text)) return;
      }
      out.push(index);
    });
    if (sort) {
      const { col, dir } = sort;
      const type = col === -1 ? "text" : info[col].type;
      const value = (index: number): string | number | null => {
        const raw = col === -1 ? (companyAt(index) ?? "") : (rows[index][col] ?? "");
        if (raw === "") return null;
        if (type === "number") return parseNumber(raw);
        if (type === "date") return parseDate(raw);
        return raw.toLowerCase();
      };
      out.sort((a, b) => {
        const x = value(a);
        const y = value(b);
        // Blanks last, whichever way the column is sorted.
        if (x === null || y === null) return x === y ? a - b : x === null ? 1 : -1;
        return (x < y ? -1 : x > y ? 1 : 0) * dir || a - b;
      });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, lowered, deferredSearch, filters, sort, info, companyOf]);

  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const current = Math.min(page, pages);
  const shown = filtered.slice((current - 1) * pageSize, current * pageSize);
  const activeFilters = Object.entries(filters)
    .filter(([, f]) => isActive(f))
    .map(([key, f]) => ({ col: Number(key), f }));
  const filtering = search.trim() !== "" || activeFilters.length > 0;

  const setFilter = (col: number, value: ColumnFilter) => {
    setFilters((f) => ({ ...f, [col]: value }));
    setPage(1);
  };
  const columnName = (col: number) => (col === -1 ? "Company" : (columns[col]?.name ?? ""));
  const describe = (f: ColumnFilter) =>
    [
      f.picked.length > 3
        ? `${f.picked.length} values`
        : f.picked.map((v) => v || "(Blank)").join(", "),
      f.text ? `contains "${f.text}"` : "",
    ]
      .filter(Boolean)
      .join(" + ");

  const toggleSort = (col: number) =>
    setSort((s) => (s?.col !== col ? { col, dir: 1 } : s.dir === 1 ? { col, dir: -1 } : null));

  const exportCsv = () => {
    const head = [...(withCompany ? ["Company"] : []), ...visible.map((c) => c.name)];
    const body = filtered.map((index) => [
      ...(withCompany ? [companyAt(index) ?? "Shared"] : []),
      ...visible.map((c) => rows[index][c.i] ?? ""),
    ]);
    const blob = new Blob(["﻿" + toCsv([head, ...body])], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${exportName}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const changeCompany = async (id: string, company: string, previous: string | null) => {
    setSaveError(null);
    setCompanyOf((m) => ({ ...m, [id]: company }));
    try {
      const res = await fetch("/api/record", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, company }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? res.statusText);
    } catch (err) {
      setCompanyOf((m) => ({ ...m, [id]: previous ?? "" }));
      setSaveError(`Company not saved: ${err instanceof Error ? err.message : err}`);
    }
  };

  const sortMark = (col: number) => (sort?.col === col ? (sort.dir === 1 ? " ▲" : " ▼") : "");

  const cell = (r: string[], c: TableColumn & { i: number }) => {
    const v = r[c.i] ?? "";
    if (v === "") return <span className="text-slate-300">–</span>;
    if (c.hrefColumn !== undefined && r[c.hrefColumn]) {
      return (
        <Link href={r[c.hrefColumn]} className="font-medium text-blue-700 hover:underline">
          {v}
        </Link>
      );
    }
    if (isUrl(v)) {
      return (
        <a href={v} target="_blank" rel="noopener noreferrer" className="text-blue-700 hover:underline">
          Open
        </a>
      );
    }
    if (c.keyKind) {
      const key = normalizeKey(c.keyKind, v);
      if (key) {
        return (
          <Link
            href={`/link/${c.keyKind}/${encodeURIComponent(key)}`}
            className="font-mono text-xs text-blue-700 hover:underline"
          >
            {v}
          </Link>
        );
      }
    }
    return (
      <span className="line-clamp-2" title={v.length > 40 ? v : undefined}>
        {v}
      </span>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          placeholder={`Search all ${noun}`}
          aria-label={`Search all ${noun}`}
          className="h-8 w-64 rounded-md border border-slate-300 bg-white px-2.5 text-sm outline-none focus:border-blue-500"
        />
        {filtering && (
          <button
            type="button"
            onClick={() => {
              setSearch("");
              setFilters({});
              setPage(1);
            }}
            className="h-8 rounded-md border border-slate-300 bg-white px-2.5 text-sm hover:bg-slate-50"
          >
            Clear filters
          </button>
        )}
        <span className="text-sm tabular-nums text-slate-500">
          {filtering
            ? `${filtered.length.toLocaleString("en-IN")} of ${rows.length.toLocaleString("en-IN")} ${noun}`
            : `${rows.length.toLocaleString("en-IN")} ${noun}`}
        </span>
        {saveError && <span className="text-sm text-red-700">{saveError}</span>}
        <button
          type="button"
          onClick={exportCsv}
          disabled={filtered.length === 0}
          className="ml-auto h-8 rounded-md border border-slate-300 bg-white px-2.5 text-sm hover:bg-slate-50 disabled:opacity-50"
        >
          Export CSV
        </button>
      </div>

      {activeFilters.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-slate-500">Filters:</span>
          {activeFilters.map(({ col, f }) => (
            <span key={col} className="flex max-w-96 items-center gap-1 rounded-full border border-blue-200 bg-blue-50 py-0.5 pl-2 pr-1 text-blue-900">
              <span className="truncate">
                <span className="font-medium">{columnName(col)}:</span> {describe(f)}
              </span>
              <button
                type="button"
                aria-label={`Remove filter on ${columnName(col)}`}
                onClick={() => setFilter(col, NO_FILTER)}
                className="rounded-full px-1 hover:bg-blue-200"
              >
                ✕
              </button>
            </span>
          ))}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-max min-w-full border-collapse text-sm">
          <thead className="sticky top-0 z-10 bg-slate-50 text-left text-xs text-slate-600">
            <tr>
              {withCompany && (
                <th className="border-b border-slate-200 px-2.5 pt-2 font-semibold">
                  <button type="button" onClick={() => toggleSort(-1)} className="hover:text-slate-900">
                    Company{sortMark(-1)}
                  </button>
                </th>
              )}
              {visible.map((c) => (
                <th
                  key={c.i}
                  className="max-w-64 border-b border-slate-200 px-2.5 pt-2 align-bottom font-semibold"
                  aria-sort={
                    sort?.col === c.i ? (sort.dir === 1 ? "ascending" : "descending") : undefined
                  }
                >
                  <button
                    type="button"
                    onClick={() => toggleSort(c.i)}
                    className="text-left hover:text-slate-900"
                  >
                    {c.name}
                    {sortMark(c.i)}
                  </button>
                </th>
              ))}
            </tr>
            <tr>
              {withCompany && (
                <th className="border-b border-slate-200 px-2.5 pb-2 pt-1 font-normal">
                  <ColumnFilterBox
                    label="Company"
                    options={companyOptions}
                    filter={filters[-1] ?? NO_FILTER}
                    onChange={(f) => setFilter(-1, f)}
                  />
                </th>
              )}
              {visible.map((c) => (
                <th key={c.i} className="border-b border-slate-200 px-2.5 pb-2 pt-1 font-normal">
                  <ColumnFilterBox
                    label={c.name}
                    options={info[c.i].options}
                    filter={filters[c.i] ?? NO_FILTER}
                    onChange={(f) => setFilter(c.i, f)}
                  />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((index) => {
              const r = rows[index];
              const m = meta?.[index];
              const company = companyAt(index);
              return (
                <tr key={m?.id ?? index} className="border-b border-slate-100 hover:bg-slate-50">
                  {withCompany && (
                    <td className="px-2.5 py-1.5 align-top">
                      {m && company && !canEdit ? (
                        <span className="px-1 text-xs font-medium">{company}</span>
                      ) : m && company ? (
                        <select
                          value={company}
                          onChange={(e) => changeCompany(m.id, e.target.value, company)}
                          aria-label="Company of this record"
                          className="h-7 rounded border border-transparent bg-transparent px-1 text-xs font-medium hover:border-slate-300"
                        >
                          {companies!.map((co) => (
                            <option key={co.code} value={co.code}>
                              {co.code}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="px-1 text-xs text-slate-500">Shared</span>
                      )}
                    </td>
                  )}
                  {visible.map((c) => (
                    <td
                      key={c.i}
                      className={`max-w-64 px-2.5 py-1.5 align-top ${
                        info[c.i].type === "number" ? "text-right tabular-nums" : ""
                      }`}
                    >
                      {cell(r, c)}
                    </td>
                  ))}
                </tr>
              );
            })}
            {shown.length === 0 && (
              <tr>
                <td
                  colSpan={visible.length + (withCompany ? 1 : 0)}
                  className="px-3 py-10 text-center text-slate-500"
                >
                  {rows.length === 0
                    ? `No ${noun} here yet.`
                    : `No ${noun} match these filters.`}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="flex items-center gap-2 text-sm text-slate-600">
        <label className="flex items-center gap-1.5">
          Rows per page
          <select
            value={pageSize}
            onChange={(e) => {
              setPageSize(Number(e.target.value));
              setPage(1);
            }}
            className="h-7 rounded border border-slate-300 bg-white px-1"
          >
            {PAGE_SIZES.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <span className="ml-auto tabular-nums">
          Page {current} of {pages}
        </span>
        <button
          type="button"
          onClick={() => setPage(current - 1)}
          disabled={current <= 1}
          className="h-7 rounded border border-slate-300 bg-white px-2 hover:bg-slate-50 disabled:opacity-50"
        >
          Previous
        </button>
        <button
          type="button"
          onClick={() => setPage(current + 1)}
          disabled={current >= pages}
          className="h-7 rounded border border-slate-300 bg-white px-2 hover:bg-slate-50 disabled:opacity-50"
        >
          Next
        </button>
      </div>
    </div>
  );
}
