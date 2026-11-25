import Link from "next/link";
import { DataTable, type TableColumn } from "@/components/data-table";
import { ReportLinks } from "@/components/report-links";
import { Shell } from "@/components/shell";
import { EditFieldset } from "@/components/can-edit";
import { formatIst } from "@/lib/format";
import { getReports } from "@/lib/reports";

export const dynamic = "force-dynamic";

const COLUMNS: TableColumn[] = [
  { name: "Report" },
  { name: "What it covers" },
  { name: "Dashboard area", status: true },
  { name: "Link" },
  { name: "Status", status: true },
  { name: "Last updated" },
  { name: "Updated by" },
];

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; cleared?: string; error?: string }>;
}) {
  const { saved, cleared, error } = await searchParams;
  const reports = await getReports();
  const linked = reports.filter((r) => r.url).length;

  return (
    <Shell active="reports">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Power BI reports</h1>
        <p className="text-sm text-slate-500">
          {linked} of {reports.length} reports have a link.
          {linked < reports.length
            ? ` ${reports.length - linked} still need one: paste it under “Add or change a link”.`
            : ""}{" "}
          <Link href="/reports/documents" className="text-blue-700 hover:underline">
            Licence and application documents
          </Link>
        </p>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto">
        <ReportLinks area="All" />

        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold">Report register</h2>
          <DataTable
            columns={COLUMNS}
            rows={reports.map((r) => [
              r.name,
              r.covers,
              r.area,
              r.url,
              r.url ? "Linked" : "Link not added yet",
              r.updated_at ? formatIst(r.updated_at) : "",
              r.updated_by ?? "",
            ])}
            exportName="exim-power-bi-reports"
            noun="reports"
          />
        </section>

        <section className="flex max-w-4xl flex-col gap-2">
          <div>
            <h2 className="text-sm font-semibold">Add or change a link</h2>
            <p className="text-sm text-slate-500">
              Paste the report’s Power BI address (it must start with https://) and save. Save an
              empty box to remove a link.
            </p>
          </div>
          <EditFieldset>
          {reports.map((r) => (
            <form
              key={r.key}
              id={r.key}
              action="/api/reports/link"
              method="post"
              className="flex flex-wrap items-end gap-3 rounded-lg border border-slate-200 bg-white p-3"
            >
              <input type="hidden" name="key" value={r.key} />
              <label className="flex min-w-64 flex-1 flex-col gap-1 text-xs font-medium text-slate-600">
                <span>
                  <span className="text-sm font-semibold text-slate-900">{r.name}</span> · Power BI
                  link
                </span>
                <input
                  name="url"
                  type="text"
                  inputMode="url"
                  defaultValue={r.url}
                  placeholder="https://app.powerbi.com/…"
                  maxLength={2000}
                  autoComplete="off"
                  className="h-9 rounded-md border border-slate-300 px-2.5 text-sm font-normal text-slate-900 outline-none focus:border-blue-500"
                />
              </label>
              <button
                type="submit"
                className="h-9 rounded-md bg-blue-700 px-3 text-sm font-medium text-white hover:bg-blue-800"
              >
                Save
              </button>
              {saved === r.key && (
                <span role="status" className="pb-2 text-sm text-green-700">
                  Link saved
                </span>
              )}
              {cleared === r.key && (
                <span role="status" className="pb-2 text-sm text-green-700">
                  Link removed
                </span>
              )}
              {error === r.key && (
                <span role="alert" className="w-full text-sm text-red-700">
                  Not saved. The link must be a full address starting with https:// and without
                  spaces. The previous link is unchanged.
                </span>
              )}
            </form>
          ))}
          </EditFieldset>
        </section>
      </div>
    </Shell>
  );
}
