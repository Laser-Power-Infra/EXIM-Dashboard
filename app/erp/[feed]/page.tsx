import Link from "next/link";
import { notFound } from "next/navigation";
import { DataTable, type TableColumn } from "@/components/data-table";
import { Shell } from "@/components/shell";
import { feedByKey } from "@/lib/erp/feeds";
import { getFeedStates, loadFeed } from "@/lib/erp/store";
import { formatIst } from "@/lib/format";
import { ALL_COMPANIES, getCompanies, getCurrentCompany } from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function ErpFeedPage({ params }: { params: Promise<{ feed: string }> }) {
  const feed = feedByKey((await params).feed);
  if (!feed) notFound();

  const companies = await getCompanies();
  const company = await getCurrentCompany(companies);
  const [states, records] = await Promise.all([getFeedStates(), loadFeed(feed.key, company)]);
  const state = states.get(feed.key);

  const columns: TableColumn[] = feed.columns.map((c) => ({
    name: c.name,
    keyKind: c.key === "be_no" ? "be" : c.key === "sb_no" ? "sb" : undefined,
    status: c.name === "Company" || c.name === "Currency",
  }));
  const rows = records.map((r) =>
    feed.columns.map((c) =>
      // The company as the dashboard reads it; the ERP's own spelling only when it was not recognised.
      c.name === "Company" ? (r.company ?? `${r.get("Company") || "Blank"} (not recognised)`) : r.get(c.name),
    ),
  );
  const who = company === ALL_COMPANIES ? "" : ` for ${company}`;

  return (
    <Shell active="erp">
      <div>
        <p className="text-sm">
          <Link href="/erp" className="text-blue-700 hover:underline">
            ERP, payments, LC and BG
          </Link>
        </p>
        <h1 className="text-xl font-semibold tracking-tight">{feed.label}</h1>
        <p className="text-sm text-slate-500">
          {feed.about} From: {feed.origin}
          {state?.last_sync ? ` · loaded ${formatIst(state.last_sync)}` : " · nothing loaded yet"}
        </p>
        {state?.error && (
          <p role="alert" className="mt-2 rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">
            The last load of this feed failed. {state.error}
            {state.last_sync ? " The rows below are from the load before it." : ""}
          </p>
        )}
        {state?.warning && !state.error && (
          <p className="mt-2 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">{state.warning}</p>
        )}
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer text-blue-700 hover:underline">Columns this feed must have</summary>
          <div className="mt-2 max-h-64 overflow-auto rounded-lg border border-slate-200 bg-white">
            <table className="w-full border-collapse text-left text-sm">
              <thead className="bg-slate-50 text-xs text-slate-600">
                <tr>
                  <th className="border-b border-slate-200 px-2.5 py-1.5 font-semibold">Column</th>
                  <th className="border-b border-slate-200 px-2.5 py-1.5 font-semibold">Holds</th>
                  <th className="border-b border-slate-200 px-2.5 py-1.5 font-semibold">Required</th>
                  <th className="border-b border-slate-200 px-2.5 py-1.5 font-semibold">Meaning</th>
                </tr>
              </thead>
              <tbody>
                {feed.columns.map((c) => (
                  <tr key={c.name} className="border-b border-slate-100">
                    <td className="px-2.5 py-1.5 font-medium">{c.name}</td>
                    <td className="px-2.5 py-1.5">
                      {c.type === "date" ? "Date" : c.type === "number" ? "Number" : "Text"}
                    </td>
                    <td className="px-2.5 py-1.5">{c.required ? "Yes" : "No"}</td>
                    <td className="px-2.5 py-1.5 text-slate-600">{c.meaning}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </div>
      {rows.length === 0 ? (
        <p className="rounded-lg border border-slate-200 bg-white px-3 py-10 text-center text-sm text-slate-500">
          {(state?.row_count ?? 0) > 0
            ? `This feed has ${state!.row_count.toLocaleString("en-IN")} rows, but none${who}. Switch the company in the header to see them.`
            : "Waiting for the ERP feed. Nothing has been loaded for this dataset yet; paste its link on the ERP page."}
        </p>
      ) : (
        <DataTable
          key={`${feed.key}:${company}`}
          columns={columns}
          rows={rows}
          exportName={`exim-erp-${feed.key}`}
        />
      )}
    </Shell>
  );
}
