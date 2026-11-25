import Link from "next/link";
import { DataTable, type TableColumn } from "@/components/data-table";
import { MASTERS, ddMmmYyyy, numIn, rowKeyOf, type FieldDef, type MasterKey, type Option } from "@/lib/v2/masters/defs";
import { getRow, listRows, options, type Row } from "@/lib/v2/masters/store";
import { getCompanies, getCurrentCompany, ALL_COMPANIES, getSessionEmail } from "@/lib/queries";
import { masterAccess, type MasterAccess } from "@/lib/v2/masters/access";
import { MasterForm } from "./master-form";
import { MasterImport } from "./master-import";
import { stampOf } from "./ui";


function cellOf(f: FieldDef, v: unknown): string {
  if (v === null || v === undefined) return "";
  if (f.type === "bool") return v ? "Yes" : "No";
  if (f.type === "date") return ddMmmYyyy(String(v));
  if (f.type === "number") return numIn(v);
  if (f.type === "int") return String(v);
  if (f.type === "list") return Array.isArray(v) ? v.join(", ") : String(v);
  if (f.options) return f.options.find((o) => o.value === v)?.label ?? String(v);
  return String(v);
}

/** Context every master page needs: who is looking, the companies, the header company, the ?edit row. */
export interface PageCtx {
  access: MasterAccess;
  companies: { code: string; name: string }[];
  company: string;
  edit?: string;
}

export async function pageContext(edit?: string): Promise<PageCtx> {
  const companies = await getCompanies();
  const [access, company] = await Promise.all([masterAccess(), getCurrentCompany(companies)]);
  return { access, companies, company, edit };
}

/** Pick-list choices of the fields filled from another master. */
async function linkOptionsFor(master: MasterKey): Promise<Record<string, Option[]>> {
  const out: Record<string, Option[]> = {};
  for (const f of MASTERS[master].fields) {
    if (!f.optionsFrom) continue;
    const res = await options(f.optionsFrom as "countries" | "schemes", { limit: 2000 });
    out[f.name] = Array.isArray(res) ? res : [];
  }
  return out;
}

/**
 * One master: its table (sort, filter on every column, CSV export), and for approvers/admins the
 * add/change form and the CSV import. `?edit=<master>:<key>` opens a row in the form.
 */
export async function MasterSection({
  master,
  ctx,
  intro,
  rows: given,
  extraColumns,
}: {
  master: MasterKey;
  ctx: PageCtx;
  intro?: React.ReactNode;
  /** Rows already loaded (else read here). */
  rows?: Row[];
  /** Extra computed columns appended after the fields. */
  extraColumns?: { name: string; value: (r: Row) => string }[];
}) {
  const def = MASTERS[master];
  const rows = given ?? (await listRows(def, ctx.company));
  const editKey = ctx.edit?.startsWith(`${master}:`) ? ctx.edit.slice(master.length + 1) : null;
  const [editing, linkOptions] = await Promise.all([
    editKey && ctx.access.canEdit ? getRow(def, editKey) : null,
    ctx.access.canEdit ? linkOptionsFor(master) : {},
  ]);
  const hasStamp = def.stamp || def.perCompany;
  const canEdit = ctx.access.canEdit;

  const columns: TableColumn[] = [
    ...(def.perCompany ? [{ name: "Company", status: true }] : []),
    ...def.fields.map((f) => ({ name: f.label, status: f.type === "bool" || (f.type === "select" && !!f.options) })),
    ...(extraColumns ?? []).map((c) => ({ name: c.name })),
    ...(hasStamp ? [{ name: "Last changed by" }, { name: "Last changed on" }] : []),
  ];
  const hrefAt = columns.length + 1;
  if (canEdit) columns.push({ name: "Change", hrefColumn: hrefAt }, { name: "edit href", hidden: true });

  const table = rows.map((r) => [
    ...(def.perCompany ? [String(r.company_code ?? "")] : []),
    ...def.fields.map((f) => cellOf(f, r[f.name])),
    ...(extraColumns ?? []).map((c) => c.value(r)),
    ...(hasStamp ? [String(r.updated_by ?? ""), stampOf(r.updated_at)] : []),
    ...(canEdit ? ["Change", `${def.page}?edit=${master}:${encodeURIComponent(rowKeyOf(def, r))}`] : []),
  ]);

  const headerCompany = ctx.company === ALL_COMPANIES ? "" : ctx.company;
  const scope = def.perCompany ? (headerCompany ? ` · ${headerCompany}` : " · all companies") : "";

  return (
    <section id={master} className="flex flex-col gap-3">
      <div>
        <h2 className="text-base font-semibold">
          {def.title}
          <span className="font-normal text-slate-500">
            {scope} · {rows.length.toLocaleString("en-IN")} {rows.length === 1 ? def.noun : def.nouns}
          </span>
        </h2>
        {intro && <div className="text-sm text-slate-500">{intro}</div>}
      </div>

      {editKey && canEdit && !editing && (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">
          That {def.noun} does not exist any more. Pick one from the table below.
        </p>
      )}

      {canEdit ? (
        editing ? (
          <MasterForm
            key={`edit:${editKey}`}
            master={master}
            editing={{ key: editKey!, values: editing }}
            companies={ctx.companies}
            headerCompany={headerCompany}
            linkOptions={linkOptions}
          />
        ) : (
          <details className="group rounded-lg border border-slate-200 bg-slate-50/50">
            <summary className="cursor-pointer select-none px-4 py-2.5 text-sm font-medium text-blue-800">
              Add a {def.noun} or load {def.nouns} from a CSV file
            </summary>
            <div className="flex flex-col gap-3 p-3 pt-0">
              <MasterForm key="new" master={master} companies={ctx.companies} headerCompany={headerCompany} linkOptions={linkOptions} />
              <MasterImport master={master} headerCompany={headerCompany} />
            </div>
          </details>
        )
      ) : (
        <p className="rounded-md border border-dashed border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-600">
          View only. Masters are changed by an approver or an admin.
        </p>
      )}

      <div className="flex h-[30rem] shrink-0 flex-col">
        <DataTable key={`${master}:${ctx.company}`} columns={columns} rows={table} exportName={`exim-${master}`} noun={def.nouns} />
      </div>
    </section>
  );
}

const DONE: Record<string, string> = { added: "Added.", updated: "Changes saved.", unchanged: "Nothing changed: the values were already the same." };

/** Page frame of a master page: title, the "saved" note, and the sign-in gate (masters need a login to view). */
export async function MasterPageFrame({
  title,
  subtitle,
  done,
  children,
}: {
  title: string;
  subtitle: React.ReactNode;
  done?: string;
  children: React.ReactNode;
}) {
  const email = await getSessionEmail();
  const doneText = done ? DONE[done.split(":")[1] ?? ""] : undefined;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto pr-1 pb-2">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        <p className="text-sm text-slate-500">{subtitle}</p>
      </div>
      {doneText && (
        <p role="status" className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">
          {doneText}
        </p>
      )}
      {email ? (
        children
      ) : (
        <p className="rounded-md border border-dashed border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-600">
          Masters are shown to signed-in users only.{" "}
          <Link href="/login" className="font-medium text-blue-700 hover:underline">
            Sign in
          </Link>{" "}
          to see them.
        </p>
      )}
    </div>
  );
}
