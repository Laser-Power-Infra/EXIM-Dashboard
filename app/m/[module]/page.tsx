import Link from "next/link";
import { notFound } from "next/navigation";
import { DataTable, type TableColumn } from "@/components/data-table";
import { Shell } from "@/components/shell";
import { ALL_COMPANIES, getCompanies, getCurrentCompany } from "@/lib/queries";
import { can, currentUser } from "@/lib/v2/roles";
import { MODULE_BY_SLUG, moduleDef, type FieldDef } from "@/lib/v2/modules/defs";
import { fmtAmount, fmtDate, fmtDateTime } from "@/lib/v2/modules/format";
import { listRecords, masterLabels, parentLabels, type Labels, type Row } from "@/lib/v2/modules/server";

export const dynamic = "force-dynamic";

const LINK_KINDS = new Set(["licence", "arn", "be", "sb"]);

function cell(f: FieldDef, r: Row, labels: Labels): string {
  const v = r[f.name];
  if (v === null || v === undefined || v === "") return "";
  if (Array.isArray(v)) return v.join(", ");
  if (f.kind === "date") return fmtDate(v);
  if (f.kind === "amount") return fmtAmount(v);
  if (f.kind === "master" || f.kind === "parentRef") return labels[f.name]?.[String(v)] ?? (f.nameField ? String(r[f.nameField] ?? v) : String(v));
  return String(v);
}

/** List page of a module: every column sortable and filterable, following the company switch. */
export default async function ModuleListPage({ params }: { params: Promise<{ module: string }> }) {
  const { module: slug } = await params;
  const def = moduleDef(slug);
  if (!def) notFound();

  const [companies, user] = await Promise.all([getCompanies(), currentUser()]);
  const company = await getCurrentCompany(companies);
  const seeFees = can(user, "seeFees");
  const records = await listRecords(def, company);
  const fields = def.fields.filter((f) => f.list && (!f.restricted || seeFees));
  const labels: Labels = { ...(await masterLabels(fields, records)), ...(await parentLabels(fields, records)) };

  // The column that opens the record: its document number (the title for compliance items).
  const mainKey = def.key.fields[0] ?? (def.fields.some((f) => f.name === "title") ? "title" : def.fields[0].name);
  const counted = def.sections.filter((s) => s.countInList && (!s.restricted || seeFees));
  const children = def.childModules ?? [];
  const columns: TableColumn[] = [
    { name: "Company", status: true },
    ...fields.map<TableColumn>((f) => ({
      name: f.label,
      status: f.kind === "status" || f.kind === "select" || f.kind === "currency",
      keyKind: f.name !== mainKey && f.kind === "key" && LINK_KINDS.has(f.keyFormat!) ? (f.keyFormat as "licence") : undefined,
    })),
    ...counted.map<TableColumn>((s) => ({ name: s.countInList! })),
    ...children.map<TableColumn>((c) => ({ name: MODULE_BY_SLUG.get(c.module)!.title })),
    { name: "Documents" },
    { name: "Record status", status: true },
    { name: "Checked by", status: true },
    { name: "Last change" },
    { name: "href", hidden: true },
  ];
  const hrefCol = columns.length - 1;
  const linkCol = 1 + fields.findIndex((f) => f.name === mainKey);
  columns[linkCol] = { ...columns[linkCol], hrefColumn: hrefCol, keyKind: undefined };

  const rows = records.map((r) => [
      String(r.company_code ?? ""),
      ...fields.map((f) => cell(f, r, labels)),
      ...counted.map((s) => String(r[`count:${s.key}`] ?? 0)),
      ...children.map((c) => String(r[`count:${c.module}`] ?? 0)),
      String(r["count:documents"] ?? 0),
      String(r.record_status ?? ""),
      String(r.checked_by ?? ""),
      fmtDateTime(r.updated_at),
      `/m/${def.slug}/${r.id}`,
  ]);

  const scope = company === ALL_COMPANIES ? "all companies" : company;
  const entered = records.filter((r) => r.record_status !== "checked").length;

  return (
    <Shell active={`m:${def.slug}`}>
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">{def.title}</h1>
          <p className="text-sm text-slate-500">
            {scope} · {records.length.toLocaleString("en-IN")} {def.noun} · {entered.toLocaleString("en-IN")} awaiting check
            {def.menuNote ? ` · ${def.menuNote}` : ""}
          </p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          {def.slug === "benefits" && (
            <Link href="/m/scrips" className="h-8 rounded-md border border-slate-300 bg-white px-3 text-sm font-medium leading-8 hover:bg-slate-50">
              Scrips
            </Link>
          )}
          {def.slug === "scrips" && (
            <Link href="/m/benefits" className="h-8 rounded-md border border-slate-300 bg-white px-3 text-sm font-medium leading-8 hover:bg-slate-50">
              Benefit claims
            </Link>
          )}
          {can(user, "edit") && (
            <Link href={`/m/${def.slug}/new`} className="h-8 rounded-md bg-blue-700 px-3 text-sm font-medium leading-8 text-white hover:bg-blue-800">
              Add {def.singular}
            </Link>
          )}
        </div>
      </div>
      <DataTable key={`${def.slug}:${company}`} columns={columns} rows={rows} exportName={`exim-${def.slug}`} noun={def.noun} />
    </Shell>
  );
}
