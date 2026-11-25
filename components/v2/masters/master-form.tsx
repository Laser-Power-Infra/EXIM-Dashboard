"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { MASTERS, type FieldDef, type MasterKey, type Option } from "@/lib/v2/masters/defs";
import { INPUT, errorOf } from "./ui";

const LABEL = "flex flex-col gap-1 text-xs font-medium text-slate-600";


type FormValue = string | boolean;

interface Props {
  master: MasterKey;
  /** The row being changed (its key and saved values); absent for a new one. */
  editing?: { key: string; values: Record<string, unknown> };
  /** Companies for per-company masters, and the one picked in the header ("" for all). */
  companies?: { code: string; name: string }[];
  headerCompany?: string;
  /** Choices of fields filled from another master (field name -> options). */
  linkOptions?: Record<string, Option[]>;
}

function initial(f: FieldDef, v: unknown): FormValue {
  if (f.type === "bool") return v === undefined || v === null ? f.blankDefault === true : !!v;
  if (v === null || v === undefined) return "";
  if (Array.isArray(v)) return v.join(", ");
  return String(v);
}

/** Add or change one row of a master. The server checks the same rules again. */
export function MasterForm({ master, editing, companies = [], headerCompany = "", linkOptions = {} }: Props) {
  const def = MASTERS[master];
  const router = useRouter();
  const blank = () => {
    const v: Record<string, FormValue> = Object.fromEntries(def.fields.map((f) => [f.name, initial(f, undefined)]));
    if (def.perCompany) v.company_code = headerCompany;
    return v;
  };
  const [f, setF] = useState<Record<string, FormValue>>(() => {
    if (!editing) return blank();
    const v: Record<string, FormValue> = Object.fromEntries(def.fields.map((x) => [x.name, initial(x, editing.values[x.name])]));
    if (def.perCompany) v.company_code = String(editing.values.company_code ?? "");
    return v;
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = (name: string, value: FormValue) => setF((old) => ({ ...old, [name]: value }));

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    if (def.perCompany && !f.company_code) return setError("Pick the company this belongs to.");
    for (const x of def.fields) {
      if (editing && x.fixedOnEdit) continue;
      if (x.required && x.type !== "bool" && String(f[x.name]).trim() === "") return setError(`${x.label} is required.`);
    }
    const values: Record<string, unknown> = {};
    for (const x of def.fields) if (!(editing && x.fixedOnEdit)) values[x.name] = f[x.name];
    if (def.perCompany) values.company_code = f.company_code;
    setSaving(true);
    try {
      const res = await fetch(`/api/v2/masters/${master}`, {
        method: editing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editing ? { key: editing.key, values } : { values }),
      });
      if (!res.ok) {
        setError(await errorOf(res));
        return;
      }
      const body = (await res.json()) as { action: string };
      if (!editing) setF(blank());
      router.replace(`${def.page}?done=${master}:${body.action}`);
      router.refresh();
    } catch {
      setError("Could not reach the server, so nothing is saved. Check the connection and save again.");
    } finally {
      setSaving(false);
    }
  };

  const field = (x: FieldDef) => {
    const fixed = !!editing && !!x.fixedOnEdit;
    const id = `${master}-${x.name}`;
    if (x.type === "bool") {
      return (
        <label key={x.name} className="flex items-center gap-2 self-end pb-2 text-sm text-slate-700">
          <input type="checkbox" checked={!!f[x.name]} onChange={(e) => set(x.name, e.target.checked)} className="h-4 w-4" />
          {x.label}
        </label>
      );
    }
    const choices = x.options ?? (x.optionsFrom ? linkOptions[x.name] : undefined);
    const value = String(f[x.name] ?? "");
    let input: React.ReactNode;
    if (choices) {
      const known = choices.some((o) => o.value === value);
      input = (
        <select id={id} value={value} onChange={(e) => set(x.name, e.target.value)} disabled={fixed} className={INPUT}>
          <option value="">{x.required ? `Choose ${x.label.toLowerCase()}` : "(none)"}</option>
          {!known && value && <option value={value}>{value} (not in the list)</option>}
          {choices.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      );
    } else if (x.type === "textarea") {
      input = (
        <textarea id={id} value={value} onChange={(e) => set(x.name, e.target.value)} maxLength={x.maxLength} rows={2} disabled={fixed} className={`${INPUT} h-auto py-1.5`} />
      );
    } else {
      input = (
        <input
          id={id}
          type={x.type === "date" ? "date" : x.type === "number" || x.type === "int" ? "number" : "text"}
          step={x.type === "int" ? 1 : x.type === "number" ? "any" : undefined}
          value={value}
          onChange={(e) => set(x.name, e.target.value)}
          maxLength={x.maxLength}
          disabled={fixed}
          autoComplete="off"
          className={`${INPUT} ${x.type === "number" || x.type === "int" ? "text-right tabular-nums" : ""} ${x.upper ? "uppercase" : ""}`}
        />
      );
    }
    return (
      <label key={x.name} htmlFor={id} className={`${LABEL} ${x.type === "textarea" ? "sm:col-span-2" : ""}`}>
        <span>
          {x.label}
          {x.required && <span className="text-red-600"> *</span>}
        </span>
        {input}
        {(x.help || fixed) && (
          <span className="font-normal text-slate-500">{fixed ? "Cannot be changed once saved: other records point at it." : x.help}</span>
        )}
      </label>
    );
  };

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-white p-4">
      <h3 className="text-sm font-semibold">{editing ? `Change this ${def.noun}` : `Add a ${def.noun}`}</h3>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {def.perCompany && (
          <label className={LABEL}>
            <span>
              Company<span className="text-red-600"> *</span>
            </span>
            <select value={String(f.company_code)} onChange={(e) => set("company_code", e.target.value)} className={INPUT}>
              <option value="">Choose the company</option>
              {companies.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.code} · {c.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {def.fields.map(field)}
      </div>
      {error && (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">
          {error}
        </p>
      )}
      <div className="flex items-center gap-3">
        <button type="submit" disabled={saving} className="h-9 rounded-md bg-blue-700 px-3 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-60">
          {saving ? "Saving…" : editing ? "Save changes" : `Add ${def.noun}`}
        </button>
        {editing && (
          <Link href={def.page} className="text-sm text-slate-700 hover:underline">
            Cancel
          </Link>
        )}
      </div>
    </form>
  );
}
