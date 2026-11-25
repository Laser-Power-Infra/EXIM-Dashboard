import { Shell } from "@/components/shell";
import { ChecklistTable } from "@/components/v2/migration/checklist-table";
import { ExceptionsPanel, type ExceptionItem } from "@/components/v2/migration/exceptions-panel";
import { RunMigrationButton } from "@/components/v2/migration/run-button";
import { checklistByKey } from "@/lib/v2/migrate/checklist";
import { getChecklist, getExceptions, getRuns, lastOkRunId } from "@/lib/v2/migrate/queries";
import { can, currentUser } from "@/lib/v2/roles";

export const dynamic = "force-dynamic";

const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }) : "–";

export default async function MigrationPage() {
  const [user, checklist, runs, okRun] = await Promise.all([currentUser(), getChecklist(), getRuns(5), lastOkRunId()]);
  const isAdmin = can(user, "runMigration");
  const last = runs[0] ?? null;
  const lastOk = runs.find((r) => r.id === okRun) ?? null;
  const exceptions = okRun ? await getExceptions(okRun) : [];
  const items: ExceptionItem[] = exceptions.map((e) => ({
    id: e.id,
    tab: e.tabKey,
    tabTitle: checklistByKey.get(e.tabKey)?.title ?? e.tabKey,
    rowNo: e.rowNo,
    kind: e.kind,
    reason: e.reason,
    resolved: e.resolved,
    resolvedBy: e.resolvedBy,
    data: e.data ? JSON.stringify(e.data).slice(0, 400) : "",
  }));
  const s = lastOk?.summary;
  const openNotLoaded = items.filter((i) => i.kind === "not_loaded" && !i.resolved).length;

  return (
    <Shell active="migration">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Sheet migration</h1>
          <p className="max-w-3xl text-sm text-slate-500">
            Moves the IMPORT/EXPORT sheet into the app (Section 4 and 8 of Puja&apos;s document). It reads the synced copy of
            the sheet, never the sheet itself. Running it again replaces only what the migration loaded before; anything entered
            in the app is kept. Every sheet row is either loaded or listed below as an exception.
          </p>
        </div>
        {isAdmin ? <RunMigrationButton /> : <p className="text-sm text-slate-500">Only an admin can run the migration.</p>}
      </div>

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Last run</div>
          {last ? (
            <>
              <div className={`text-lg font-semibold ${last.ok ? "text-green-700" : last.ok === false ? "text-red-700" : ""}`}>
                {last.ok ? "Finished" : last.ok === false ? "Failed" : "Running"}
              </div>
              <div className="text-xs text-slate-500">
                {when(last.finishedAt ?? last.startedAt)} by {last.startedBy}
                {last.summary?.seconds ? `, ${last.summary.seconds}s` : ""}
              </div>
              {last.ok === false && last.summary?.error && <div className="mt-1 text-xs text-red-700">{last.summary.error}</div>}
            </>
          ) : (
            <div className="text-lg font-semibold text-slate-400">Not run yet</div>
          )}
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Sheet rows = app records + exceptions</div>
          {s?.totals ? (
            <>
              <div className="text-lg font-semibold tabular-nums">
                {s.totals.source.toLocaleString("en-IN")} = {s.totals.loaded.toLocaleString("en-IN")} + {s.totals.exceptions.toLocaleString("en-IN")}
              </div>
              <div className="text-xs text-slate-500">
                {s.tabs?.filter((t) => t.balanced).length ?? 0} of {s.tabs?.length ?? 26} tabs add up; {s.totals.warnings.toLocaleString("en-IN")} rows loaded with a warning
              </div>
            </>
          ) : (
            <div className="text-lg font-semibold text-slate-400">–</div>
          )}
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Advance licences in the app (Power BI shows 44)</div>
          {s?.licences ? (
            <>
              <div className={`text-lg font-semibold ${s.licences.aa === 44 ? "text-green-700" : "text-amber-700"}`}>
                {s.licences.aa} AA + {s.licences.epcg} EPCG
              </div>
              <details className="text-xs text-slate-500">
                <summary className="cursor-pointer">Why the numbers differ</summary>
                {s.licences.explanation}
              </details>
            </>
          ) : (
            <div className="text-lg font-semibold text-slate-400">–</div>
          )}
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Exceptions for Puja to review</div>
          <div className="text-lg font-semibold tabular-nums">{openNotLoaded.toLocaleString("en-IN")} open</div>
          <div className="text-xs text-slate-500">rows not loaded, not yet marked resolved</div>
        </div>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-base font-semibold">Tab checklist (Section 4)</h2>
        <ChecklistTable rows={checklist} canTick={isAdmin} />
      </section>

      {s?.records && (
        <section className="flex flex-col gap-2">
          <h2 className="text-base font-semibold">Records made by the last run</h2>
          <div className="flex flex-wrap gap-2 text-xs">
            {Object.entries(s.records).map(([t, v]) => (
              <span key={t} className="rounded-md border border-slate-200 bg-white px-2 py-1">
                {t.replace(/_/g, " ")}: <strong className="tabular-nums">{Number(v).toLocaleString("en-IN")}</strong>
              </span>
            ))}
          </div>
        </section>
      )}

      <section className="flex flex-col gap-2">
        <h2 className="text-base font-semibold">Exceptions</h2>
        <p className="text-sm text-slate-500">
          &quot;Not loaded&quot; rows are the exceptions in the row count. &quot;Loaded with a warning&quot; rows are in the app, but a value
          was blanked, flagged or repaired on the way (for example a licence no that lost its leading zero).
          {okRun ? ` From run ${okRun}.` : ""}
        </p>
        {items.length ? (
          <ExceptionsPanel items={items} canResolve={isAdmin} />
        ) : (
          <p className="text-sm text-slate-400">No exceptions yet: run the migration first.</p>
        )}
      </section>
    </Shell>
  );
}
