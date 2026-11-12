import { DataTable } from "@/components/data-table";
import { Shell } from "@/components/shell";
import { loadAlertReport, type AlertSection } from "@/lib/alerts";
import { formatIst } from "@/lib/format";
import { ALL_COMPANIES, getCompanies, getCurrentCompany } from "@/lib/queries";

export const dynamic = "force-dynamic";

const GROUPS: AlertSection["group"][] = ["Alerts", "Linking gaps"];

export default async function AlertsPage() {
  const companies = await getCompanies();
  const company = await getCurrentCompany(companies);
  const report = await loadAlertReport(company);
  const n = (v: number) => v.toLocaleString("en-IN");

  return (
    <Shell active="alerts">
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto pr-1">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Alerts and linking</h1>
          <p className="text-sm text-slate-500">
            {company === ALL_COMPANIES ? "All companies" : company} · worked out from the synced sheet
            at {formatIst(new Date(report.generatedAt))}. Suggestions are shown only; nothing is
            written back to the sheet.
          </p>
        </div>

        {GROUPS.map((group) => (
          <nav key={group} aria-label={group} className="shrink-0">
            <div className="pb-1 text-xs font-semibold uppercase tracking-wide text-slate-400">
              {group}
            </div>
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-3 xl:grid-cols-5">
              {report.sections
                .filter((s) => s.group === group)
                .map((s) => (
                  <a
                    key={s.id}
                    href={`#${s.id}`}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-2 hover:border-blue-400 hover:bg-blue-50"
                  >
                    <div
                      className={`text-2xl font-semibold tabular-nums ${
                        s.count === 0 ? "text-slate-400" : "text-slate-900"
                      }`}
                    >
                      {n(s.count)}
                    </div>
                    <div className="text-xs text-slate-600">{s.title}</div>
                  </a>
                ))}
            </div>
          </nav>
        ))}

        {GROUPS.flatMap((group) => report.sections.filter((s) => s.group === group)).map((s) => (
          <section key={s.id} id={s.id} aria-labelledby={`${s.id}-title`} className="shrink-0 scroll-mt-2">
            <h2 id={`${s.id}-title`} className="text-base font-semibold tracking-tight">
              {s.title}{" "}
              <span className="font-normal tabular-nums text-slate-500">
                · {n(s.count)} {s.noun}
              </span>
            </h2>
            {s.detail && <p className="text-sm text-slate-700">{s.detail}</p>}
            <p className="mb-2 max-w-5xl text-xs text-slate-500">{s.rule}</p>
            {s.rows.length === 0 ? (
              <p className="rounded-lg border border-slate-200 bg-white px-3 py-4 text-sm text-slate-500">
                {s.empty}
              </p>
            ) : (
              <div className="flex max-h-[36rem] flex-col">
                <DataTable
                  key={`${s.id}:${company}`}
                  columns={s.columns}
                  rows={s.rows}
                  exportName={`exim-alerts-${s.id}`}
                  noun={s.noun}
                />
              </div>
            )}
          </section>
        ))}
      </div>
    </Shell>
  );
}
