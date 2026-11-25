"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { DOC_TYPE_LABEL } from "@/lib/v2/modules/format";
import { BUTTON, INPUT, LABEL, PRIMARY, errorOf } from "./fields";

const MAX = 9.5 * 1024 * 1024;

/**
 * Upload form of Module 9. With entityTable + entityId it attaches to that record; without, it
 * files the document under a company and a number (the documents page).
 */
export function AttachmentUpload({
  entityTable,
  entityId,
  types,
  suggested = "",
  companies,
  headerCompany = "",
}: {
  entityTable?: string;
  entityId?: number;
  types: string[];
  suggested?: string;
  companies?: { code: string }[];
  headerCompany?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [docType, setDocType] = useState(suggested);
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const [company, setCompany] = useState(headerCompany);
  const [keyKind, setKeyKind] = useState("licence");
  const [keyValue, setKeyValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const loose = !entityTable;

  if (!open) {
    return (
      <div>
        <button type="button" onClick={() => setOpen(true)} className={BUTTON}>
          {loose ? "Add a document" : "Attach a document"}
        </button>
      </div>
    );
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!docType) return setError("Choose the document type.");
    if (!file && !url.trim()) return setError("Choose a file or paste a link.");
    if (file && file.size > MAX) return setError("The file is over 9.5 MB. Put it on Drive and paste the link instead.");
    const form = new FormData();
    form.set("doc_type", docType);
    form.set("title", title);
    if (file) form.set("file", file);
    if (url.trim()) form.set("url", url.trim());
    if (loose) {
      form.set("company", company);
      form.set("key_kind", keyKind);
      form.set("key_value", keyValue);
    } else {
      form.set("entity_table", entityTable!);
      form.set("entity_id", String(entityId));
    }
    setBusy(true);
    try {
      const res = await fetch("/api/v2/documents", { method: "POST", body: form });
      if (!res.ok) return setError((await errorOf(res)).error);
      setOpen(false);
      setFile(null);
      setUrl("");
      setTitle("");
      setKeyValue("");
      router.refresh();
    } catch {
      setError("Could not reach the server, so the document is not saved.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-3 rounded-md border border-blue-200 bg-blue-50/40 p-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {loose && (
          <>
            <label className={LABEL}>
              Company *
              <select value={company} onChange={(e) => setCompany(e.target.value)} className={INPUT}>
                <option value="">Choose…</option>
                {companies?.map((c) => (
                  <option key={c.code}>{c.code}</option>
                ))}
              </select>
            </label>
            <label className={LABEL}>
              Filed under *
              <select value={keyKind} onChange={(e) => setKeyKind(e.target.value)} className={INPUT}>
                <option value="licence">Licence no</option>
                <option value="arn">ARN</option>
                <option value="be">BE no</option>
                <option value="sb">SB no</option>
                <option value="scrip">Scrip no</option>
                <option value="letter">Invalidation letter (ARN)</option>
                <option value="file">File no</option>
              </select>
            </label>
            <label className={LABEL}>
              Number *
              <input value={keyValue} onChange={(e) => setKeyValue(e.target.value)} className={`${INPUT} font-mono`} />
            </label>
          </>
        )}
        <label className={LABEL}>
          Document type *
          <select value={docType} onChange={(e) => setDocType(e.target.value)} className={INPUT}>
            <option value="">Choose…</option>
            {types.map((t) => (
              <option key={t} value={t}>
                {DOC_TYPE_LABEL(t)}
              </option>
            ))}
          </select>
        </label>
        <label className={LABEL}>
          File (up to 9.5 MB)
          <input type="file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-sm font-normal" />
        </label>
        <label className={LABEL}>
          or a link (Drive / portal)
          <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" className={INPUT} />
        </label>
        <label className={LABEL}>
          Title
          <input value={title} onChange={(e) => setTitle(e.target.value)} className={INPUT} />
        </label>
      </div>
      {error && (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button type="submit" disabled={busy} className={PRIMARY}>
          {busy ? "Uploading…" : "Save document"}
        </button>
        <button type="button" onClick={() => setOpen(false)} className={BUTTON}>
          Cancel
        </button>
      </div>
    </form>
  );
}

export function DeleteDocument({ id }: { id: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      className="text-xs text-red-700 hover:underline"
      onClick={async () => {
        if (!confirm("Remove this document from the store?")) return;
        setBusy(true);
        const res = await fetch(`/api/v2/documents/${id}`, { method: "DELETE" });
        setBusy(false);
        if (!res.ok) alert((await errorOf(res)).error);
        else router.refresh();
      }}
    >
      Remove
    </button>
  );
}
