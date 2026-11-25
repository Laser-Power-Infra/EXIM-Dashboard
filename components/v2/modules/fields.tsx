"use client";

import { useEffect, useRef, useState } from "react";
import { CURRENCIES, shown, statusListKey, type FieldDef, type MasterName } from "@/lib/v2/modules/defs";
import { fmtAmount, fmtDate, fmtQty } from "@/lib/v2/modules/format";

export const INPUT =
  "h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-sm font-normal text-slate-900 outline-none focus:border-blue-500 disabled:bg-slate-50 disabled:text-slate-600";
export const LABEL = "flex min-w-0 flex-col gap-1 text-xs font-medium text-slate-600";
export const BUTTON =
  "h-8 rounded-md border border-slate-300 bg-white px-3 text-sm font-medium hover:bg-slate-50 disabled:opacity-50";
export const PRIMARY =
  "h-8 rounded-md bg-blue-700 px-3 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-50";

export type FormValues = Record<string, string | string[]>;
export type Labels = Record<string, Record<string, string>>;
export interface StatusOption {
  value: string;
  proof: string | null;
  final: boolean;
}
export type StatusLists = Record<string, StatusOption[]>;
export interface Option {
  value: string;
  label: string;
}

/** A saved row -> the strings the inputs hold. */
export function toFormValues(fields: FieldDef[], row: Record<string, unknown>): FormValues {
  const out: FormValues = {};
  for (const f of fields) {
    if (f.kind === "qty") {
      out.qty_doc = row.qty_doc === null || row.qty_doc === undefined ? (row.qty == null ? "" : String(row.qty)) : String(row.qty_doc);
      out.uom_doc = String(row.uom_doc || row.uom || "");
      continue;
    }
    const v = row[f.name];
    if (f.kind === "flags" || f.kind === "masterMulti") out[f.name] = Array.isArray(v) ? v.map(String) : [];
    else out[f.name] = v === null || v === undefined ? "" : f.kind === "date" ? String(v).slice(0, 10) : String(v);
  }
  return out;
}

/** What a saved value looks like in a table cell. */
export function showValue(f: FieldDef, row: Record<string, unknown>, labels: Labels): string {
  if (f.kind === "qty") {
    const doc = row.qty_doc ?? null;
    const conv = row.qty ?? null;
    if (doc === null && conv === null) return "";
    const d = doc === null ? "" : `${fmtQty(doc)} ${row.uom_doc ?? ""}`.trim();
    const c = conv === null ? "" : `${fmtQty(conv)} ${row.uom ?? ""}`.trim();
    return d && c && d !== c ? `${d} = ${c}` : d || c;
  }
  const v = row[f.name];
  if (v === null || v === undefined || v === "") return "";
  if (Array.isArray(v)) return v.map((x) => labels[f.name]?.[String(x)] ?? String(x)).join(", ");
  switch (f.kind) {
    case "date":
      return fmtDate(v);
    case "amount":
      return fmtAmount(v);
    case "master":
      return labels[f.name]?.[String(v)] ?? (f.nameField && row[f.nameField] ? String(row[f.nameField]) : String(v));
    default:
      return String(v);
  }
}

// ---------------------------------------------------------------- master pick-list

/** Search-as-you-type pick-list on GET /api/v2/masters/<master>/options. No free text. */
export function MasterPicker({
  master,
  type,
  company,
  value,
  label,
  onChange,
  disabled,
  placeholder,
}: {
  master: MasterName;
  type?: string;
  company: string;
  value: string;
  label: string;
  onChange: (value: string, label: string) => void;
  disabled?: boolean;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [options, setOptions] = useState<Option[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const companyMaster = master === "parties" || master === "items";
  const needsCompany = companyMaster && !company;

  useEffect(() => {
    if (!open || needsCompany) return;
    const stop = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ q });
        if (company) params.set("company", company);
        if (type) params.set("type", type);
        const res = await fetch(`/api/v2/masters/${master}/options?${params}`, { signal: stop.signal });
        if (!res.ok) throw new Error(`${res.status}`);
        const list = (await res.json()) as { value: unknown; label: unknown }[];
        setOptions(list.map((o) => ({ value: String(o.value), label: String(o.label) })));
        setError(null);
      } catch {
        if (!stop.signal.aborted) setError("The list could not be loaded. Try again.");
      }
    }, 200);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [open, q, master, type, company, needsCompany]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  return (
    <div ref={box} className="relative">
      <div className="flex gap-1">
        <button
          type="button"
          disabled={disabled}
          onClick={() => setOpen((o) => !o)}
          className={`${INPUT} truncate text-left ${value ? "" : "text-slate-400"}`}
          title={label || undefined}
        >
          {value ? label || value : (placeholder ?? "Pick from the list")}
        </button>
        {value && !disabled && (
          <button type="button" onClick={() => onChange("", "")} aria-label="Clear" className="h-9 rounded-md px-2 text-slate-400 hover:bg-slate-100">
            ✕
          </button>
        )}
      </div>
      {open && (
        <div className="absolute z-40 mt-1 flex max-h-72 w-full min-w-64 flex-col gap-1 rounded-md border border-slate-300 bg-white p-1.5 shadow-lg">
          {needsCompany ? (
            <p className="p-2 text-xs text-slate-500">Pick the company first.</p>
          ) : (
            <>
              <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type to search" className="h-8 rounded border border-slate-300 px-2 text-sm outline-none focus:border-blue-500" />
              <div className="min-h-0 flex-1 overflow-auto text-sm">
                {error && <p className="p-2 text-xs text-red-700">{error}</p>}
                {!error && options === null && <p className="p-2 text-xs text-slate-500">Loading…</p>}
                {options?.length === 0 && (
                  <p className="p-2 text-xs text-slate-500">Nothing found. A missing entry is added in the master first (Masters menu).</p>
                )}
                {options?.map((o) => (
                  <button
                    type="button"
                    key={o.value}
                    onClick={() => {
                      onChange(o.value, o.label);
                      setOpen(false);
                    }}
                    className={`block w-full truncate rounded px-2 py-1 text-left hover:bg-blue-50 ${o.value === value ? "bg-blue-50 font-medium" : ""}`}
                    title={o.label}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** Several master codes (schemes on an SB): ticks from the master list. */
function MasterMulti({ master, company, value, onChange, disabled }: { master: MasterName; company: string; value: string[]; onChange: (v: string[]) => void; disabled?: boolean }) {
  const [options, setOptions] = useState<Option[] | null>(null);
  useEffect(() => {
    const params = new URLSearchParams({ q: "" });
    if (company) params.set("company", company);
    fetch(`/api/v2/masters/${master}/options?${params}`)
      .then((r) => (r.ok ? r.json() : []))
      .then((o: { value: unknown; label: unknown }[]) => setOptions(o.map((x) => ({ value: String(x.value), label: String(x.label) }))))
      .catch(() => setOptions([]));
  }, [master, company]);
  const all = [...(options ?? []), ...value.filter((v) => !options?.some((o) => o.value === v)).map((v) => ({ value: v, label: v }))];
  return (
    <div className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-sm font-normal">
      {options === null && <span className="text-xs text-slate-400">Loading…</span>}
      {all.map((o) => (
        <label key={o.value} className="flex items-center gap-1">
          <input
            type="checkbox"
            disabled={disabled}
            checked={value.includes(o.value)}
            onChange={(e) => onChange(e.target.checked ? [...value, o.value] : value.filter((v) => v !== o.value))}
          />
          {o.value}
        </label>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- one field

export function FieldInput({
  f,
  values,
  set,
  labels,
  setLabel,
  company,
  header,
  statusLists,
  lineOptions,
  disabled,
}: {
  f: FieldDef;
  values: FormValues;
  set: (name: string, v: string | string[]) => void;
  labels: Labels;
  setLabel: (field: string, value: string, label: string) => void;
  company: string;
  /** Header values (status list and showIf depend on them). */
  header: FormValues;
  statusLists: StatusLists;
  lineOptions?: Record<string, Option[]>;
  disabled?: boolean;
}) {
  const v = (values[f.name] as string) ?? "";
  const label = (
    <span>
      {f.label}
      {f.required && <span className="text-red-600"> *</span>}
    </span>
  );
  const wrap = (input: React.ReactNode) => (
    <label className={`${LABEL} ${f.wide ? "sm:col-span-2 lg:col-span-4" : ""}`} title={f.help}>
      {label}
      {input}
      {f.help && <span className="text-[11px] font-normal text-slate-400">{f.help}</span>}
    </label>
  );
  const off = disabled || f.readOnly;

  switch (f.kind) {
    case "textarea":
      return wrap(<textarea value={v} disabled={off} onChange={(e) => set(f.name, e.target.value)} rows={2} className={`${INPUT} h-auto py-1.5`} />);
    case "date":
      return wrap(<input type="date" value={v} disabled={off} onChange={(e) => set(f.name, e.target.value)} className={INPUT} />);
    case "amount":
    case "rate":
    case "int":
    case "seq":
      return wrap(
        <input
          value={v}
          disabled={off}
          inputMode="decimal"
          placeholder={f.kind === "seq" ? "Next number" : undefined}
          onChange={(e) => set(f.name, e.target.value)}
          className={`${INPUT} text-right tabular-nums`}
        />,
      );
    case "key":
      return wrap(<input value={v} disabled={off} autoComplete="off" onChange={(e) => set(f.name, e.target.value)} className={`${INPUT} font-mono`} />);
    case "currency":
      return wrap(
        <select value={v} disabled={off} onChange={(e) => set(f.name, e.target.value)} className={INPUT}>
          <option value="">(default)</option>
          {[...new Set([...CURRENCIES, ...(v ? [v] : [])])].map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>,
      );
    case "select":
      return wrap(
        <select value={v} disabled={off} onChange={(e) => set(f.name, e.target.value)} className={INPUT}>
          <option value="">{f.required ? "Choose…" : "(none)"}</option>
          {[...new Set([...(f.options ?? []), ...(v ? [v] : [])])].map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>,
      );
    case "flags": {
      const arr = (values[f.name] as string[]) ?? [];
      return wrap(
        <div className="flex h-9 items-center gap-3 text-sm font-normal">
          {f.options!.map((o) => (
            <label key={o} className="flex items-center gap-1">
              <input type="checkbox" disabled={off} checked={arr.includes(o)} onChange={(e) => set(f.name, e.target.checked ? [...arr, o] : arr.filter((x) => x !== o))} />
              {o.replace(/_/g, " ")}
            </label>
          ))}
        </div>,
      );
    }
    case "status": {
      const key = statusListKey(f.statusList, header);
      const list = (key && statusLists[key]) || [];
      const inList = list.some((s) => s.value === v);
      return wrap(
        <select value={v} disabled={off} onChange={(e) => set(f.name, e.target.value)} className={INPUT}>
          <option value="">Choose…</option>
          {!inList && v && <option value={v}>{v} (not in the list)</option>}
          {list.map((s) => (
            <option key={s.value} value={s.value}>
              {s.value}
              {s.proof ? ` (needs ${s.proof.replace(/_/g, " ")})` : ""}
            </option>
          ))}
        </select>,
      );
    }
    case "master":
      return wrap(
        <MasterPicker
          master={f.master!}
          type={f.masterType}
          company={company}
          value={v}
          label={labels[f.name]?.[v] ?? ""}
          disabled={off}
          onChange={(nv, nl) => {
            setLabel(f.name, nv, nl);
            set(f.name, nv);
          }}
        />,
      );
    case "masterMulti":
      return wrap(<MasterMulti master={f.master!} company={company} value={(values[f.name] as string[]) ?? []} onChange={(nv) => set(f.name, nv)} disabled={off} />);
    case "qty":
      return wrap(
        <div className="flex gap-1">
          <input
            value={(values.qty_doc as string) ?? ""}
            disabled={off}
            inputMode="decimal"
            placeholder="Qty"
            onChange={(e) => set("qty_doc", e.target.value)}
            className={`${INPUT} text-right tabular-nums`}
          />
          <input
            value={(values.uom_doc as string) ?? ""}
            disabled={off}
            placeholder="Unit"
            onChange={(e) => set("uom_doc", e.target.value.toUpperCase())}
            className={`${INPUT} w-24 shrink-0 uppercase`}
          />
        </div>,
      );
    case "lineRef":
      return wrap(
        <select value={v} disabled={off} onChange={(e) => set(f.name, e.target.value)} className={INPUT}>
          <option value="">(none)</option>
          {(lineOptions?.[f.name] ?? []).map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>,
      );
    case "parentRef":
      return wrap(<input value={labels[f.name]?.[v] ?? v} disabled className={INPUT} />);
    default:
      return wrap(<input value={v} disabled={off} onChange={(e) => set(f.name, e.target.value)} className={INPUT} />);
  }
}

/** The fields of a header or a line, laid out in a grid. */
export function FieldGrid(props: {
  fields: FieldDef[];
  values: FormValues;
  set: (name: string, v: string | string[]) => void;
  labels: Labels;
  setLabel: (field: string, value: string, label: string) => void;
  company: string;
  header: FormValues;
  statusLists: StatusLists;
  lineOptions?: Record<string, Option[]>;
  disabled?: boolean;
  seeFees: boolean;
}) {
  const { fields, header, seeFees, ...rest } = props;
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {fields
        .filter((f) => (!f.restricted || seeFees) && shown(f.showIf, header))
        .map((f) => (
          <FieldInput key={f.name} f={f} header={header} {...rest} />
        ))}
    </div>
  );
}

export async function errorOf(res: Response): Promise<{ error: string; existing: { href: string; label: string } | null }> {
  const body = (await res.json().catch(() => null)) as { error?: string; existing?: { href: string; label: string } | null } | null;
  return {
    error: body?.error ?? `The server answered ${res.status} ${res.statusText}. Try again; if it repeats, reload the page.`,
    existing: body?.existing ?? null,
  };
}

/** Sends only what the inputs hold for these fields (restricted / read-only ones are left out). */
export function payload(fields: FieldDef[], values: FormValues, seeFees: boolean): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    if (f.readOnly || f.kind === "parentRef" || (f.restricted && !seeFees)) continue;
    if (f.kind === "qty") {
      out.qty_doc = values.qty_doc ?? "";
      out.uom_doc = values.uom_doc ?? "";
    } else out[f.name] = values[f.name] ?? "";
  }
  return out;
}
