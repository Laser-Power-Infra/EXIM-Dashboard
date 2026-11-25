"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { MASTERS, type MasterKey } from "@/lib/v2/masters/defs";
import { errorOf } from "./ui";

interface Report {
  added: number;
  updated: number;
  unchanged: number;
  rejected: { row: number; reason: string }[];
  mapped: Record<string, string>;
  ignored: string[];
}

/** Upload a CSV: columns matched by header name, rows added or updated on the natural key. */
export function MasterImport({ master, headerCompany = "" }: { master: MasterKey; headerCompany?: string }) {
  const def = MASTERS[master];
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<Report | null>(null);

  const headers = [...(def.perCompany ? ["Company"] : []), ...def.fields.map((f) => f.label)];
  const keyLabels = [...(def.perCompany ? ["Company"] : []), ...def.naturalKey.map((k) => def.fields.find((f) => f.name === k)?.label ?? k)];

  const template = () => {
    const blob = new Blob(["﻿" + headers.map((h) => (/[",]/.test(h) ? `"${h.replace(/"/g, '""')}"` : h)).join(",") + "\r\n"], {
      type: "text/csv;charset=utf-8",
    });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `exim-${master}-template.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const upload = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!file) return setError("Choose a CSV file first.");
    setError(null);
    setReport(null);
    setBusy(true);
    try {
      const form = new FormData();
      form.set("file", file);
      if (headerCompany) form.set("company", headerCompany);
      const res = await fetch(`/api/v2/masters/${master}/import`, { method: "POST", body: form });
      if (!res.ok) {
        setError(await errorOf(res));
        return;
      }
      setReport((await res.json()) as Report);
      router.refresh();
    } catch {
      setError("Could not reach the server, so nothing is loaded. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={upload} className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-white p-4">
      <h3 className="text-sm font-semibold">Load {def.nouns} from a CSV file</h3>
      <p className="text-sm text-slate-600">
        The first row must be headers. Columns are matched by name: {headers.join(", ")}. A row whose{" "}
        {keyLabels.join(" + ")} already exists is updated (only the columns in the file); any other row is added.
        {def.perCompany && (
          <> Without a Company column, rows go to {headerCompany || "the company picked in the header (pick one first)"}.</>
        )}{" "}
        <button type="button" onClick={template} className="font-medium text-blue-700 hover:underline">
          Download a blank template
        </button>
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <input
          type="file"
          accept=".csv,text/csv"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          className="text-sm file:mr-3 file:h-9 file:rounded-md file:border file:border-slate-300 file:bg-white file:px-3 file:text-sm"
        />
        <button type="submit" disabled={busy || !file} className="h-9 rounded-md bg-blue-700 px-3 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-60">
          {busy ? "Loading…" : "Load file"}
        </button>
      </div>
      {error && (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">
          {error}
        </p>
      )}
      {report && (
        <div role="status" className="flex flex-col gap-2 text-sm">
          <p className={`rounded-md px-3 py-2 ${report.rejected.length ? "bg-amber-50 text-amber-900" : "bg-green-50 text-green-800"}`}>
            {report.added.toLocaleString("en-IN")} added, {report.updated.toLocaleString("en-IN")} updated,{" "}
            {report.unchanged.toLocaleString("en-IN")} already the same, {report.rejected.length.toLocaleString("en-IN")} rejected.
          </p>
          {report.ignored.length > 0 && (
            <p className="text-slate-600">Columns not read (no matching field): {report.ignored.join(", ")}.</p>
          )}
          {report.rejected.length > 0 && (
            <div className="max-h-64 overflow-auto rounded-md border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-2 py-1.5 font-semibold">Row in file</th>
                    <th className="px-2 py-1.5 font-semibold">Why it was rejected</th>
                  </tr>
                </thead>
                <tbody>
                  {report.rejected.map((r) => (
                    <tr key={r.row} className="border-t border-slate-100">
                      <td className="px-2 py-1 tabular-nums">{r.row}</td>
                      <td className="px-2 py-1">{r.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </form>
  );
}
