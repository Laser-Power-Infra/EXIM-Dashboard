import { DataTable, type TableColumn } from "@/components/data-table";
import { Shell } from "@/components/shell";
import { EditOnly } from "@/components/can-edit";
import { SyncButton } from "@/components/sync-button";
import { formatIst } from "@/lib/format";
import {
  getCompanies,
  getCurrentCompany,
  getKeyCounts,
  getLastSync,
  getTabCounts,
  getTabStates,
} from "@/lib/queries";
import { KEY_KINDS, KEY_LABEL, TABS, tabLabel } from "@/lib/tabs";

export const dynamic = "force-dynamic";

const CHECKLIST_COLUMNS: TableColumn[] = [
  { name: "Section", hrefColumn: 7 },
  { name: "Sheet tab" },
  { name: "Group" },
  { name: "Connected", status: true },
  { name: "Rows in dashboard" },
  { name: "Linked by" },
  { name: "Last synced" },
  { name: "href", hidden: true },
];

export default async function OverviewPage() {
  const companies = await getCompanies();
  const company = await getCurrentCompany(companies);
  const [states, counts, keys, lastSync] = await Promise.all([
    getTabStates(),
    getTabCounts(company),
    getKeyCounts(company),
    getLastSync(),
  ]);

  const rows = TABS.map((t) => {
    const state = states.get(t.key);
    const connected = !state?.last_sync
      ? "Not synced yet"
      : state.ok
        ? state.row_count === 0
          ? "Yes (tab is empty)"
          : "Yes"
        : `Failed: ${state.error ?? "unknown error"}`;
    return [
      tabLabel(t),
      t.title,
      t.group,
      connected,
      String(counts.get(t.key) ?? 0),
      KEY_KINDS.filter((k) => t.keys?.[k])
        .map((k) => KEY_LABEL[k])
        .join(", "),
      state?.last_sync ? formatIst(state.last_sync) : "",
      `/t/${t.key}`,
    ];
  });
  const connectedCount = TABS.filter((t) => states.get(t.key)?.ok).length;

  return (
    <Shell active="overview">
      <div className="flex flex-wrap items-center gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Overview</h1>
          <p className="text-sm text-slate-500">
            {lastSync
              ? `Last sync ${formatIst(lastSync.finished_at)}${lastSync.ok ? "" : " (some tabs failed)"}`
              : "Not synced yet. Press Sync from sheet to load the data."}
          </p>
        </div>
        <div className="ml-auto">
          <EditOnly quiet>
            <SyncButton />
          </EditOnly>
        </div>
      </div>

      <dl className="grid shrink-0 grid-cols-2 gap-3 lg:grid-cols-5">
        {KEY_KINDS.map((k) => (
          <div key={k} className="rounded-lg border border-slate-200 bg-white px-4 py-3">
            <dt className="text-xs text-slate-500">
              {k === "licence" ? "Licences" : k === "arn" ? "DGFT applications (ARN)" : k === "be" ? "Bills of entry" : "Shipping bills"}
            </dt>
            <dd className="text-2xl font-semibold tabular-nums">{keys[k].toLocaleString("en-IN")}</dd>
          </div>
        ))}
        <div className="rounded-lg border border-slate-200 bg-white px-4 py-3">
          <dt className="text-xs text-slate-500">Sheet tabs connected</dt>
          <dd className="text-2xl font-semibold tabular-nums">
            {connectedCount} of {TABS.length}
          </dd>
        </div>
      </dl>

      <h2 className="text-sm font-semibold">Sheet tabs connected to the dashboard</h2>
      <DataTable columns={CHECKLIST_COLUMNS} rows={rows} exportName="exim-connected-tabs" noun="tabs" />
    </Shell>
  );
}
