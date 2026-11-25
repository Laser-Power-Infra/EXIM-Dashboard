"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { moduleDef, statusListKey } from "@/lib/v2/modules/defs";
import { DOC_TYPE_LABEL } from "@/lib/v2/modules/format";
import {
  BUTTON,
  FieldGrid,
  INPUT,
  LABEL,
  PRIMARY,
  errorOf,
  payload,
  toFormValues,
  type FormValues,
  type Labels,
  type StatusLists,
} from "./fields";

export interface Perms {
  edit: boolean;
  check: boolean;
  approve: boolean;
  seeFees: boolean;
}

export function ErrorBox({ error }: { error: { error: string; existing: { href: string; label: string } | null } | null }) {
  if (!error) return null;
  return (
    <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">
      {error.error}{" "}
      {error.existing && (
        <Link href={error.existing.href} className="font-medium text-blue-700 underline">
          {error.existing.label}
        </Link>
      )}
    </p>
  );
}

/** The header form of a module record: new (with an optional proof document) or saved. */
export function RecordForm({
  slug,
  row,
  labels: initialLabels,
  companies,
  headerCompany,
  isNew,
  perms,
  statusLists,
  docTypes,
}: {
  slug: string;
  row: Record<string, unknown>;
  labels: Labels;
  companies: { code: string; name: string }[];
  headerCompany: string;
  isNew: boolean;
  perms: Perms;
  statusLists: StatusLists;
  docTypes: string[];
}) {
  const def = moduleDef(slug)!;
  const router = useRouter();
  const [values, setValues] = useState<FormValues>(() => toFormValues(def.fields, row));
  const [labels, setLabels] = useState<Labels>(initialLabels);
  const [company, setCompany] = useState<string>(String(row.company_code ?? headerCompany ?? ""));
  const [error, setError] = useState<Awaited<ReturnType<typeof errorOf>> | null>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [proof, setProof] = useState<{ doc_type: string; title: string; url: string; file: File | null }>({ doc_type: "", title: "", url: "", file: null });

  const set = (name: string, v: string | string[]) => {
    setDone(null);
    setValues((old) => ({ ...old, [name]: v }));
  };
  const setLabel = (field: string, value: string, label: string) =>
    setLabels((old) => ({ ...old, [field]: { ...(old[field] ?? {}), [value]: label } }));

  // The proof the chosen status needs (entry rule 7), suggested for the upload on a new record.
  const statusField = def.fields.find((f) => f.kind === "status");
  const listKey = statusField ? statusListKey(statusField.statusList, values) : null;
  const needs = statusField && listKey ? statusLists[listKey]?.find((s) => s.value === values[statusField.name])?.proof : null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setDone(null);
    if (isNew && !company) return setError({ error: "Company is required: pick LASER, GMD or DAILMER.", existing: null });
    const data: Record<string, unknown> = { ...payload(def.fields, values, perms.seeFees) };
    if (isNew) {
      data.company_code = company;
      for (const f of def.fields) if (f.kind === "parentRef" && values[f.name]) data[f.name] = values[f.name];
    }
    setSaving(true);
    try {
      let body: BodyInit;
      const headers: HeadersInit = {};
      if (isNew && (proof.file || proof.url)) {
        const form = new FormData();
        form.set("data", JSON.stringify(data));
        form.set("doc_type", proof.doc_type || needs || "");
        form.set("title", proof.title);
        if (proof.file) form.set("file", proof.file);
        if (proof.url) form.set("url", proof.url);
        body = form;
      } else {
        body = JSON.stringify(data);
        headers["Content-Type"] = "application/json";
      }
      const res = await fetch(isNew ? `/api/v2/modules/${slug}` : `/api/v2/modules/${slug}/${row.id}`, {
        method: isNew ? "POST" : "PATCH",
        headers,
        body,
      });
      if (!res.ok) return setError(await errorOf(res));
      const out = (await res.json()) as { id: number; href?: string };
      if (isNew) router.push(out.href ?? `/m/${slug}/${out.id}`);
      else {
        setDone("Saved. The record is back to “entered” until it is checked again.");
        router.refresh();
      }
    } catch {
      setError({ error: "Could not reach the server, so nothing is saved. Check the connection and save again.", existing: null });
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-white p-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className={LABEL}>
          <span>
            Company<span className="text-red-600"> *</span>
          </span>
          {isNew ? (
            <select value={company} onChange={(e) => setCompany(e.target.value)} className={INPUT}>
              <option value="">Choose…</option>
              {companies.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.code} · {c.name}
                </option>
              ))}
            </select>
          ) : (
            <input value={`${company}${row.iec ? ` · IEC ${row.iec}` : ""}`} disabled className={INPUT} />
          )}
        </label>
      </div>
      <FieldGrid
        fields={def.fields}
        values={values}
        set={set}
        labels={labels}
        setLabel={setLabel}
        company={company}
        header={values}
        statusLists={statusLists}
        disabled={!perms.edit}
        seeFees={perms.seeFees}
      />

      {isNew && perms.edit && (
        <fieldset className="flex flex-col gap-2 rounded-md border border-dashed border-slate-300 p-3">
          <legend className="px-1 text-xs font-semibold text-slate-600">Proof document (optional)</legend>
          <p className="text-xs text-slate-500">
            A status moves forward only with its proof attached.
            {needs ? ` “${values[statusField!.name]}” needs the ${DOC_TYPE_LABEL(needs).toLowerCase()} document.` : ""} More documents can be attached after saving.
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className={LABEL}>
              Document type
              <select value={proof.doc_type || needs || ""} onChange={(e) => setProof({ ...proof, doc_type: e.target.value })} className={INPUT}>
                <option value="">Choose…</option>
                {docTypes.map((t) => (
                  <option key={t} value={t}>
                    {DOC_TYPE_LABEL(t)}
                  </option>
                ))}
              </select>
            </label>
            <label className={LABEL}>
              File (up to 9.5 MB)
              <input type="file" onChange={(e) => setProof({ ...proof, file: e.target.files?.[0] ?? null })} className="text-sm font-normal" />
            </label>
            <label className={LABEL}>
              or a link (Drive / portal)
              <input value={proof.url} onChange={(e) => setProof({ ...proof, url: e.target.value })} placeholder="https://" className={INPUT} />
            </label>
            <label className={LABEL}>
              Title
              <input value={proof.title} onChange={(e) => setProof({ ...proof, title: e.target.value })} className={INPUT} />
            </label>
          </div>
        </fieldset>
      )}

      <ErrorBox error={error} />
      {done && (
        <p role="status" className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">
          {done}
        </p>
      )}
      {perms.edit ? (
        <div className="flex gap-2">
          <button type="submit" disabled={saving} className={PRIMARY}>
            {saving ? "Saving…" : isNew ? `Save ${def.singular}` : "Save changes"}
          </button>
          {isNew && (
            <Link href={`/m/${slug}`} className={`${BUTTON} leading-8`}>
              Cancel
            </Link>
          )}
        </div>
      ) : (
        <p className="text-xs text-slate-500">View only: creating and changing records needs the Data entry, Checker or Approver role.</p>
      )}
    </form>
  );
}

/** Mark checked, approver actions and delete. */
export function RecordActions({
  slug,
  id,
  recordStatus,
  perms,
  actions,
}: {
  slug: string;
  id: number;
  recordStatus: string;
  perms: Perms;
  actions: { key: string; label: string; help: string; enabled: boolean }[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const run = async (action: string) => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch(`/api/v2/modules/${slug}/${id}/action`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      if (!res.ok) return setMsg({ ok: false, text: (await errorOf(res)).error });
      setMsg({ ok: true, text: ((await res.json()) as { message: string }).message });
      router.refresh();
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!confirm("Delete this record with all its lines? Its documents stay in the document store.")) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/v2/modules/${slug}/${id}`, { method: "DELETE" });
      if (!res.ok) return setMsg({ ok: false, text: (await errorOf(res)).error });
      router.push(`/m/${slug}`);
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      {perms.check && recordStatus !== "checked" && (
        <button type="button" disabled={busy} onClick={() => run("check")} className={PRIMARY} title="Checker or Approver: only checked records count in reports and claims.">
          Mark checked
        </button>
      )}
      {perms.approve &&
        actions.map((a) => (
          <button key={a.key} type="button" disabled={busy || !a.enabled} onClick={() => run(a.key)} className={BUTTON} title={a.help}>
            {a.label}
          </button>
        ))}
      {perms.approve && (
        <button type="button" disabled={busy} onClick={remove} className={`${BUTTON} text-red-700`}>
          Delete
        </button>
      )}
      {msg && <span className={`text-sm ${msg.ok ? "text-green-700" : "text-red-700"}`}>{msg.text}</span>}
    </div>
  );
}
