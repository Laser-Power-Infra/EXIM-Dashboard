"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

interface Props {
  datasets: { key: string; label: string; portal: string; columns: string }[];
  companies: { code: string; name: string }[];
  defaultCompany: string;
}

const field = "h-9 rounded-md border border-slate-300 bg-white px-2.5 text-sm font-normal text-slate-900 outline-none focus:border-blue-500";

/** Sends a report downloaded from a portal by hand to /api/fetch/upload. */
export function FetchUpload({ datasets, companies, defaultCompany }: Props) {
  const router = useRouter();
  const [dataset, setDataset] = useState(datasets[0].key);
  const [company, setCompany] = useState(defaultCompany);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const picked = datasets.find((d) => d.key === dataset)!;

  const upload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) return;
    setBusy(true);
    setMessage(null);
    try {
      if (/\.(xlsx?|pdf)$/i.test(file.name)) {
        throw new Error("This is an Excel or PDF file. Open it and save it as CSV, then upload the CSV.");
      }
      const res = await fetch(
        `/api/fetch/upload?dataset=${encodeURIComponent(dataset)}&company=${encodeURIComponent(company)}`,
        { method: "POST", headers: { "Content-Type": "text/csv" }, body: await file.text() },
      );
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.error ?? res.statusText);
      setMessage({
        ok: true,
        text:
          `${body.rowsReceived} rows read: ${body.rowsNew} new, ${body.rowsChanged} changed, ` +
          `${body.rowsUnchanged} unchanged` +
          (body.rowsSkipped ? `, ${body.rowsSkipped} skipped (no ${picked.label} number)` : "") +
          ".",
      });
      router.refresh();
    } catch (err) {
      setMessage({ ok: false, text: `Not uploaded. ${err instanceof Error ? err.message : err}` });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={upload} className="flex max-w-3xl flex-col gap-3 rounded-lg border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex min-w-64 flex-1 flex-col gap-1 text-xs font-medium text-slate-600">
          What the report holds
          <select value={dataset} onChange={(e) => setDataset(e.target.value)} className={field}>
            {datasets.map((d) => (
              <option key={d.key} value={d.key}>
                {d.portal}: {d.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex w-64 flex-col gap-1 text-xs font-medium text-slate-600">
          Company (IEC the report was downloaded for)
          <select value={company} onChange={(e) => setCompany(e.target.value)} className={field}>
            {companies.map((c) => (
              <option key={c.code} value={c.code}>
                {c.code}: {c.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="flex flex-col gap-1 text-xs font-medium text-slate-600">
        CSV file
        <input
          type="file"
          accept=".csv,text/csv,text/plain"
          required
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          className="text-sm font-normal text-slate-900 file:mr-3 file:h-9 file:rounded-md file:border file:border-slate-300 file:bg-white file:px-3 file:text-sm hover:file:bg-slate-50"
        />
      </label>
      <p className="text-xs text-slate-500">
        Columns read for this dataset: {picked.columns}. Column names are matched loosely (case,
        dots and spaces do not matter); other columns are kept as they are. Title lines above the
        header row are skipped.
      </p>
      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={busy || !file}
          className="h-9 rounded-md bg-blue-700 px-3 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-60"
        >
          {busy ? "Uploading…" : "Upload report"}
        </button>
        {message && (
          <span role={message.ok ? "status" : "alert"} className={`text-sm ${message.ok ? "text-green-700" : "text-red-700"}`}>
            {message.text}
          </span>
        )}
      </div>
    </form>
  );
}
