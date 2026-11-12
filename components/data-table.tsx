"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { toCsv } from "@/lib/csv";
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

const BLANK = "__blank__";
const DROPDOWN_MAX = 30;
const PAGE_SIZES = [50, 100, 250];

export function DataTable({ columns, rows, meta, companies, exportName, noun = "rows" }: Props) {
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<Record<number, string>>({});
  const [sort, setSort] = useState<{ col: number; dir: 1 | -1 } | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(PAGE_SIZES[0]);
  const [companyOf, setCompanyOf] = useState<Record<string, string>>({});
  const [saveError, setSaveError] = useState<string | null>(null);

  const withCompany = !!meta && !!companies;
  const visible = useMemo(
    () => columns.map((c, i) => ({ ...c, i })).filter((c) => !c.hidden),
    [columns],
  );

  // Per column: how it sorts, and its dropdown values when there are few.
  const info = useMemo(
    () =>
      columns.map((c, i) => {
        const type: ColumnType = c.keyKind ? "text" : detectType(rows.map((r) => r[i] ?? ""));
        const distinct = new Set<string>();
        for (const r of rows) {
          distinct.add(r[i] ?? "");
          if (!c.status && distinct.size > DROPDOWN_MAX) break;
        }
        const options =
          c.status || distinct.size <= DROPDOWN_MAX
            ? [...distinct].filter(Boolean).sort((a, b) => a.localeCompare(b))
            : null;
        return { type, options, hasBlank: distinct.has("") };
      }),
    [columns, rows],
  );

  const companyAt = (index: number) => {
    const m = meta?.[index];
    return m ? (companyOf[m.id] ?? m.company) : null;
  };

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const active = Object.entries(filters).filter(([, v]) => v !== "");
    const out: number[] = [];
    rows.forEach((r, index) => {
      if (needle && !r.some((c) => c.toLowerCase().includes(needle))) return;
      for (const [key, wanted] of active) {
        const col = Number(key);
        if (col === -1) {
          if ((companyAt(index) ?? "") !== wanted) return;
          continue;
        }
        const cell = r[col] ?? "";
        if (info[col].options) {
          if (wanted === BLANK ? cell !== "" : cell !== wanted) return;
        } else if (!cell.toLowerCase().includes(wanted.toLowerCase())) return;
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
  }, [rows, search, filters, sort, info, companyOf]);

  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const current = Math.min(page, pages);
  const shown = filtered.slice((current - 1) * pageSize, current * pageSize);
  const filtering = search.trim() !== "" || Object.values(filters).some((v) => v !== "");

  const setFilter = (col: number, value: string) => {
    setFilters((f) => ({ ...f, [col]: value }));
    setPage(1);
  };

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
                  <select
                    value={filters[-1] ?? ""}
                    onChange={(e) => setFilter(-1, e.target.value)}
                    aria-label="Filter Company"
                    className="h-7 w-28 rounded border border-slate-300 bg-white px-1 text-xs"
                  >
                    <option value="">All</option>
                    {companies!.map((co) => (
                      <option key={co.code} value={co.code}>
                        {co.code}
                      </option>
                    ))}
                  </select>
                </th>
              )}
              {visible.map((c) => {
                const options = info[c.i].options;
                return (
                  <th key={c.i} className="border-b border-slate-200 px-2.5 pb-2 pt-1 font-normal">
                    {options ? (
                      <select
                        value={filters[c.i] ?? ""}
                        onChange={(e) => setFilter(c.i, e.target.value)}
                        aria-label={`Filter ${c.name}`}
                        className="h-7 w-full min-w-24 max-w-56 rounded border border-slate-300 bg-white px-1 text-xs"
                      >
                        <option value="">All</option>
                        {options.map((o) => (
                          <option key={o} value={o}>
                            {o.length > 60 ? `${o.slice(0, 60)}…` : o}
                          </option>
                        ))}
                        {info[c.i].hasBlank && <option value={BLANK}>(Blank)</option>}
                      </select>
                    ) : (
                      <input
                        value={filters[c.i] ?? ""}
                        onChange={(e) => setFilter(c.i, e.target.value)}
                        placeholder="Filter"
                        aria-label={`Filter ${c.name}`}
                        className="h-7 w-full min-w-24 rounded border border-slate-300 bg-white px-1.5 text-xs outline-none focus:border-blue-500"
                      />
                    )}
                  </th>
                );
              })}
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
                      {m && company ? (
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
