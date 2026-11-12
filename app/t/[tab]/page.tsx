import { notFound } from "next/navigation";
import { DataTable } from "@/components/data-table";
import { Shell } from "@/components/shell";
import { formatIst } from "@/lib/format";
import { getCompanies, getCurrentCompany, getTabRows, getTabStates } from "@/lib/queries";
import { padRow, tableColumns } from "@/lib/table-columns";
import { tabByKey, tabLabel } from "@/lib/tabs";

export const dynamic = "force-dynamic";

export default async function TabPage({ params }: { params: Promise<{ tab: string }> }) {
  const { tab: key } = await params;
  const tab = tabByKey(key);
  if (!tab) notFound();

  const companies = await getCompanies();
  const company = await getCurrentCompany(companies);
  const [states, records] = await Promise.all([getTabStates(), getTabRows(tab.key, company)]);
  const state = states.get(tab.key);
  const columns = tableColumns(tab, state?.columns ?? []);

  return (
    <Shell active={tab.key}>
      <div>
        <h1 className="text-xl font-semibold tracking-tight">{tabLabel(tab)}</h1>
        <p className="text-sm text-slate-500">
          Sheet tab “{tab.title}”
          {tab.shared ? " · shared master data, same for every company" : ""}
          {state?.last_sync ? ` · synced ${formatIst(state.last_sync)}` : " · not synced yet"}
        </p>
        {state && !state.ok && (
          <p role="alert" className="mt-2 rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">
            The last sync of this tab failed ({state.error}). The rows below are from the sync before
            it.
          </p>
        )}
      </div>
      <DataTable
        key={`${tab.key}:${company}`}
        columns={columns}
        rows={records.map((r) => padRow(r.data, columns.length))}
        meta={tab.shared ? undefined : records.map((r) => ({ id: r.id, company: r.company_code }))}
        companies={tab.shared ? undefined : companies}
        exportName={`exim-${tab.key}`}
      />
    </Shell>
  );
}
