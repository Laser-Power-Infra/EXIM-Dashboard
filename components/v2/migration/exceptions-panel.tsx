"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { DataTable, type TableColumn } from "@/components/data-table";

export interface ExceptionItem {
  id: number;
  tab: string;
  tabTitle: string;
  rowNo: number | null;
  kind: string;
  reason: string;
  resolved: boolean;
  resolvedBy: string | null;
  data: string;
}

const KIND_LABEL: Record<string, string> = { not_loaded: "Not loaded", warning: "Loaded with a warning" };

const COLUMNS: TableColumn[] = [
  { name: "Sheet tab", status: true },
  { name: "Row" },
  { name: "Type", status: true },
  { name: "Reason" },
  { name: "Resolved", status: true },
  { name: "Row data (as in the sheet)" },
];

/** Every row that failed a rule (not loaded) or was changed on the way (warning), with filters and bulk resolve. */
export function ExceptionsPanel({ items, canResolve }: { items: ExceptionItem[]; canResolve: boolean }) {
  const router = useRouter();
  const [tab, setTab] = useState("");
  const [kind, setKind] = useState("not_loaded");
  const [reason, setReason] = useState("");
  const [state, setState] = useState("open");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const tabs = useMemo(() => [...new Map(items.map((i) => [i.tab, i.tabTitle])).entries()].sort((a, b) => a[1].localeCompare(b[1])), [items]);
  const byFilterExceptReason = useMemo(
    () => items.filter((i) => (!tab || i.tab === tab) && (!kind || i.kind === kind) && (state === "all" || (state === "open") !== i.resolved)),
    [items, tab, kind, state],
  );
  const reasons = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of byFilterExceptReason) m.set(i.reason, (m.get(i.reason) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [byFilterExceptReason]);
  const shown = useMemo(() => byFilterExceptReason.filter((i) => !reason || i.reason === reason), [byFilterExceptReason, reason]);

  const rows = useMemo(
    () => shown.map((i) => [i.tabTitle, i.rowNo === null ? "" : String(i.rowNo), KIND_LABEL[i.kind] ?? i.kind, i.reason, i.resolved ? `Yes${i.resolvedBy ? ` (${i.resolvedBy})` : ""}` : "No", i.data]),
    [shown],
  );

  const mark = async (resolved: boolean) => {
    const ids = shown.filter((i) => i.resolved !== resolved).map((i) => i.id);
    if (!ids.length) return;
    if (!window.confirm(`Mark ${ids.length} exception(s) as ${resolved ? "resolved" : "open"}?`)) return;
    setBusy(true);
    setMessage(null);
    try {
      for (let i = 0; i < ids.length; i += 2000) {
        const res = await fetch("/api/v2/migration/exceptions", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ids: ids.slice(i, i + 2000), resolved }),
        });
        const body = await res.json();
        if (!res.ok) throw new Error(body.error ?? res.statusText);
      }
      setMessage({ ok: true, text: `${ids.length} marked ${resolved ? "resolved" : "open"}.` });
      router.refresh();
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const select = "h-9 rounded-md border border-slate-300 bg-white px-2 text-sm";
  const openCount = shown.filter((i) => !i.resolved).length;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-xs font-medium text-slate-600">
          Sheet tab
          <select className={select} value={tab} onChange={(e) => { setTab(e.target.value); setReason(""); }}>
            <option value="">All tabs</option>
            {tabs.map(([k, t]) => <option key={k} value={k}>{t}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-slate-600">
          Type
          <select className={select} value={kind} onChange={(e) => { setKind(e.target.value); setReason(""); }}>
            <option value="not_loaded">Not loaded (counts as exception)</option>
            <option value="warning">Loaded with a warning</option>
            <option value="">Both</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-slate-600">
          Status
          <select className={select} value={state} onChange={(e) => { setState(e.target.value); setReason(""); }}>
            <option value="open">Open</option>
            <option value="resolved">Resolved</option>
            <option value="all">All</option>
          </select>
        </label>
        <label className="flex min-w-72 flex-1 flex-col gap-1 text-xs font-medium text-slate-600">
          Reason
          <select className={select} value={reason} onChange={(e) => setReason(e.target.value)}>
            <option value="">All reasons ({byFilterExceptReason.length})</option>
            {reasons.map(([r, c]) => <option key={r} value={r}>{c} × {r.length > 110 ? `${r.slice(0, 110)}…` : r}</option>)}
          </select>
        </label>
        {canResolve && (
          <div className="flex gap-2">
            <button type="button" disabled={busy || openCount === 0} onClick={() => mark(true)} className="h-9 rounded-md bg-green-700 px-3 text-sm font-medium text-white hover:bg-green-800 disabled:opacity-50">
              Mark {openCount} shown as resolved
            </button>
            <button type="button" disabled={busy || shown.length - openCount === 0} onClick={() => mark(false)} className="h-9 rounded-md border border-slate-300 bg-white px-3 text-sm hover:bg-slate-50 disabled:opacity-50">
              Reopen
            </button>
          </div>
        )}
      </div>
      {message && <p role="status" className={`text-sm ${message.ok ? "text-green-700" : "text-red-700"}`}>{message.text}</p>}
      <DataTable columns={COLUMNS} rows={rows} exportName="migration-exceptions" noun="exceptions" />
    </div>
  );
}
