"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { ChecklistRow } from "@/lib/v2/migrate/queries";

const n = (v: number | null) => (v === null ? "–" : v.toLocaleString("en-IN"));

/**
 * Section 4 checklist: one row per sheet tab with its counts. An admin ticks "Configured" once a
 * tab's sheet rows equal loaded + exceptions (the server checks this too).
 */
export function ChecklistTable({ rows, canTick }: { rows: ChecklistRow[]; canTick: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const tick = async (tabKey: string, configured: boolean) => {
    setBusy(tabKey);
    setError(null);
    try {
      const res = await fetch("/api/v2/migration/tabs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tabKey, configured }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? res.statusText);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const done = rows.filter((r) => r.configured).length;

  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-slate-600">
        <strong>{done} of {rows.length}</strong> tabs ticked Configured. The sheet is made read-only only when all {rows.length} are ticked.
      </p>
      {error && (
        <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}
      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="min-w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs font-semibold text-slate-600">
            <tr>
              <th className="px-3 py-2">#</th>
              <th className="px-3 py-2">Sheet tab</th>
              <th className="px-3 py-2">Goes to</th>
              <th className="px-3 py-2 text-right">Sheet rows</th>
              <th className="px-3 py-2 text-right">Loaded</th>
              <th className="px-3 py-2 text-right">Exceptions</th>
              <th className="px-3 py-2">Rows = loaded + exceptions</th>
              <th className="px-3 py-2 text-right">Warnings</th>
              <th className="px-3 py-2">Configured</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => {
              const ran = r.sourceRows !== null;
              const balanced = ran && r.sourceRows === (r.loadedRows ?? 0) + (r.exceptionRows ?? 0);
              const stale = ran && r.sheetRowsNow !== r.sourceRows;
              return (
                <tr key={r.tabKey} className="align-top">
                  <td className="px-3 py-2 text-slate-500">{r.no}</td>
                  <td className="px-3 py-2">
                    <div className="font-medium">{r.title}</div>
                    <div className="max-w-xs text-xs text-slate-500">{r.docNote}</div>
                  </td>
                  <td className="px-3 py-2">
                    <div>{r.goesTo}</div>
                    {r.note && <div className="max-w-sm text-xs text-slate-500">{r.note}</div>}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {n(r.sourceRows)}
                    {stale && <div className="text-xs text-amber-700">now {n(r.sheetRowsNow)}: run again</div>}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {n(r.loadedRows)}
                    {!!r.mergedRows && <div className="text-xs text-slate-500">{n(r.mergedRows)} merged</div>}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{n(r.exceptionRows)}</td>
                  <td className="px-3 py-2">
                    {!ran ? (
                      <span className="text-slate-400">not run</span>
                    ) : balanced ? (
                      <span className="text-green-700">
                        {n(r.sourceRows)} = {n(r.loadedRows)} + {n(r.exceptionRows)}
                      </span>
                    ) : (
                      <span className="font-medium text-red-700">
                        {n(r.sourceRows)} ≠ {n(r.loadedRows)} + {n(r.exceptionRows)}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-600">{n(r.warningRows)}</td>
                  <td className="px-3 py-2">
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={r.configured}
                        disabled={!canTick || busy !== null || (!r.configured && !balanced)}
                        onChange={(e) => tick(r.tabKey, e.target.checked)}
                        title={!balanced ? "Possible only when sheet rows = loaded + exceptions" : undefined}
                      />
                      {r.configured && r.configuredBy && <span className="text-xs text-slate-500">{r.configuredBy}</span>}
                    </label>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
