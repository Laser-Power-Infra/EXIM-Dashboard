import Link from "next/link";
import { notFound } from "next/navigation";
import { DataTable } from "@/components/data-table";
import { LinkedDocuments } from "@/components/linked-documents";
import { ReportLinks } from "@/components/report-links";
import { Shell } from "@/components/shell";
import { getCompanies, getLinkedRows, getTabStates } from "@/lib/queries";
import type { ReportArea } from "@/lib/reports";
import { padRow, tableColumns } from "@/lib/table-columns";
import { KEY_KINDS, KEY_LABEL, TABS, tabLabel, type KeyKind } from "@/lib/tabs";

export const dynamic = "force-dynamic";

const REPORT_AREA: Record<KeyKind, ReportArea> = {
  licence: "Licences and applications",
  arn: "Licences and applications",
  be: "Imports",
  sb: "Exports",
};

/** Everything recorded against one licence, ARN, bill of entry or shipping bill. */
export default async function LinkPage({
  params,
}: {
  params: Promise<{ kind: string; value: string }>;
}) {
  const { kind: rawKind, value: rawValue } = await params;
  if (!KEY_KINDS.includes(rawKind as KeyKind)) notFound();
  const kind = rawKind as KeyKind;
  const value = decodeURIComponent(rawValue);

  const [companies, states, linked] = await Promise.all([
    getCompanies(),
    getTabStates(),
    getLinkedRows(kind, value),
  ]);
  const sections = TABS.map((tab) => ({
    tab,
    records: linked.filter((r) => r.tab_key === tab.key),
  })).filter((s) => s.records.length > 0);

  return (
    <Shell active="">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">
          {KEY_LABEL[kind]} <span className="font-mono">{value}</span>
        </h1>
        <p className="text-sm text-slate-500">
          {linked.length === 0
            ? "No record carries this number."
            : `${linked.length} records across ${sections.length} sections, all companies.`}
        </p>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto">
        <div className="flex flex-col gap-2">
          <LinkedDocuments kind={kind} value={value} />
          <ReportLinks area={REPORT_AREA[kind]} />
        </div>
        {sections.map(({ tab, records }) => {
          const columns = tableColumns(tab, states.get(tab.key)?.columns ?? []);
          return (
            <section key={tab.key} className="flex flex-col gap-2">
              <h2 className="text-sm font-semibold">
                <Link href={`/t/${tab.key}`} className="text-blue-700 hover:underline">
                  {tabLabel(tab)}
                </Link>
              </h2>
              <DataTable
                columns={columns}
                rows={records.map((r) => padRow(r.data, columns.length))}
                meta={tab.shared ? undefined : records.map((r) => ({ id: r.id, company: r.company_code }))}
                companies={tab.shared ? undefined : companies}
                exportName={`exim-${kind}-${value}-${tab.key}`}
              />
            </section>
          );
        })}
      </div>
    </Shell>
  );
}
