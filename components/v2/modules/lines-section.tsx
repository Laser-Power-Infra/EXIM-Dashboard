"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { moduleDef } from "@/lib/v2/modules/defs";
import {
  BUTTON,
  FieldGrid,
  PRIMARY,
  errorOf,
  payload,
  showValue,
  toFormValues,
  type FormValues,
  type Labels,
  type Option,
  type StatusLists,
} from "./fields";
import { ErrorBox, type Perms } from "./record-form";

/** One line section of a record (export lines, BE lines, receipts...): table, add, change, delete. */
export function LinesSection({
  slug,
  recordId,
  sectionKey,
  rows,
  labels: initialLabels,
  company,
  header,
  perms,
  statusLists,
  lineOptions,
}: {
  slug: string;
  recordId: number;
  sectionKey: string;
  rows: Record<string, unknown>[];
  labels: Labels;
  company: string;
  header: Record<string, unknown>;
  perms: Perms;
  statusLists: StatusLists;
  lineOptions?: Record<string, Option[]>;
}) {
  const def = moduleDef(slug)!;
  const section = def.sections.find((s) => s.key === sectionKey)!;
  const router = useRouter();
  const fields = section.fields.filter((f) => !f.restricted || perms.seeFees);
  const headerValues = toFormValues(def.fields, header);
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [values, setValues] = useState<FormValues>({});
  const [labels, setLabels] = useState<Labels>(initialLabels);
  const [error, setError] = useState<Awaited<ReturnType<typeof errorOf>> | null>(null);
  const [busy, setBusy] = useState(false);

  const lineId = (r: Record<string, unknown>) => (section.pk ? String(r[section.pk[0]]) : String(r.id));
  const blankLine = (): FormValues => {
    const v = toFormValues(fields, {});
    // New lines start in the record's currency.
    if ("currency" in v && header.currency) v.currency = String(header.currency);
    const st = fields.find((f) => f.kind === "select" && f.required && f.options?.length);
    if (st && !v[st.name]) v[st.name] = st.options![0];
    return v;
  };
  const open = (r: Record<string, unknown> | null) => {
    setError(null);
    setEditing(r ? lineId(r) : "new");
    setValues(r ? toFormValues(fields, r) : blankLine());
  };
  const set = (name: string, v: string | string[]) => setValues((old) => ({ ...old, [name]: v }));
  const setLabel = (field: string, value: string, label: string) =>
    setLabels((old) => ({ ...old, [field]: { ...(old[field] ?? {}), [value]: label } }));

  const base = `/api/v2/modules/${slug}/${recordId}/lines/${section.key}`;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(editing === "new" ? base : `${base}/${encodeURIComponent(editing!)}`, {
        method: editing === "new" ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload(fields, values, perms.seeFees)),
      });
      if (!res.ok) return setError(await errorOf(res));
      setEditing(null);
      router.refresh();
    } catch {
      setError({ error: "Could not reach the server, so the line is not saved.", existing: null });
    } finally {
      setBusy(false);
    }
  };
  const remove = async (r: Record<string, unknown>) => {
    if (!confirm(`Delete this ${section.noun}?`)) return;
    setBusy(true);
    try {
      const res = await fetch(`${base}/${encodeURIComponent(lineId(r))}`, { method: "DELETE" });
      if (!res.ok) return setError(await errorOf(res));
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  const cellLabels: Labels = { ...labels };
  for (const f of fields) if (f.kind === "lineRef") cellLabels[f.name] = Object.fromEntries((lineOptions?.[f.name] ?? []).map((o) => [o.value, o.label]));

  return (
    <section className="flex flex-col gap-2 rounded-lg border border-slate-200 bg-white p-4">
      <div className="flex items-center gap-3">
        <h2 className="text-sm font-semibold">
          {section.title} <span className="font-normal text-slate-500">({rows.length})</span>
        </h2>
        {perms.edit && editing === null && (
          <button type="button" onClick={() => open(null)} className={`${BUTTON} ml-auto`}>
            Add {section.noun}
          </button>
        )}
      </div>
      {rows.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-max min-w-full border-collapse text-sm">
            <thead className="bg-slate-50 text-left text-xs text-slate-600">
              <tr>
                {fields.map((f) => (
                  <th key={f.name} className="border-b border-slate-200 px-2 py-1.5 font-semibold">
                    {f.kind === "qty" ? "Qty (document = master unit)" : f.label}
                  </th>
                ))}
                {perms.edit && <th className="border-b border-slate-200 px-2 py-1.5" />}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={lineId(r)} className={`border-b border-slate-100 ${editing === lineId(r) ? "bg-blue-50" : ""}`}>
                  {fields.map((f) => {
                    const v = f.kind === "lineRef" ? (cellLabels[f.name]?.[String(r[f.name] ?? "")] ?? "") : showValue(f, r, cellLabels);
                    return (
                      <td key={f.name} className={`max-w-72 px-2 py-1.5 align-top ${f.kind === "amount" || f.kind === "qty" ? "text-right tabular-nums" : ""}`}>
                        {v === "" ? <span className="text-slate-300">–</span> : <span className="line-clamp-3 whitespace-pre-line">{v}</span>}
                      </td>
                    );
                  })}
                  {perms.edit && (
                    <td className="whitespace-nowrap px-2 py-1.5 align-top">
                      <button type="button" disabled={busy} onClick={() => open(r)} className="text-blue-700 hover:underline">
                        Change
                      </button>{" "}
                      <button type="button" disabled={busy} onClick={() => remove(r)} className="ml-2 text-red-700 hover:underline">
                        Delete
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows.length === 0 && editing === null && <p className="text-sm text-slate-500">No {section.noun}s yet.</p>}
      {editing !== null && (
        <form onSubmit={save} noValidate className="flex flex-col gap-3 rounded-md border border-blue-200 bg-blue-50/40 p-3">
          <h3 className="text-xs font-semibold text-slate-700">{editing === "new" ? `New ${section.noun}` : `Change ${section.noun}`}</h3>
          <FieldGrid
            fields={fields}
            values={values}
            set={set}
            labels={labels}
            setLabel={setLabel}
            company={company}
            header={headerValues}
            statusLists={statusLists}
            lineOptions={lineOptions}
            seeFees={perms.seeFees}
          />
          <ErrorBox error={error} />
          <div className="flex gap-2">
            <button type="submit" disabled={busy} className={PRIMARY}>
              {busy ? "Saving…" : "Save"}
            </button>
            <button type="button" onClick={() => setEditing(null)} className={BUTTON}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
