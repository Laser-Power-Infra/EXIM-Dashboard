import Link from "next/link";
import { Shell } from "@/components/shell";
import { DataTable, type TableColumn } from "@/components/data-table";
import { INPUT } from "@/components/v2/masters/ui";
import { ddMmmYyyy } from "@/lib/v2/masters/defs";
import { masterAccess } from "@/lib/v2/masters/access";
import { auditChoices, auditLog, describeChange } from "@/lib/v2/masters/users";

export const dynamic = "force-dynamic";

const COLUMNS: TableColumn[] = [
  { name: "When (IST)" },
  { name: "Who", status: true },
  { name: "Table", status: true },
  { name: "Row" },
  { name: "Action", status: true },
  { name: "Old → new values" },
];

const ACTION: Record<string, string> = { INSERT: "Added", UPDATE: "Changed", DELETE: "Deleted" };
const LIMIT = 5000;

export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<{ table?: string; user?: string; from?: string; to?: string; row?: string }>;
}) {
  const f = await searchParams;
  const access = await masterAccess();
  if (!access.canSeeAudit) {
    return (
      <Shell active="admin:audit">
        <h1 className="text-xl font-semibold tracking-tight">Audit log</h1>
        <p className="rounded-md border border-dashed border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-600">
          Only an admin or an approver can see the audit log.{" "}
          {!access.signedIn && (
            <Link href="/login?next=/admin/audit" className="font-medium text-blue-700 hover:underline">
              Sign in
            </Link>
          )}
        </p>
      </Shell>
    );
  }
  const [{ rows, total }, choices] = await Promise.all([auditLog({ ...f, limit: LIMIT }), auditChoices()]);
  const table = rows.map((r) => [
    `${ddMmmYyyy(r.at)} ${r.at.slice(11, 16)}`,
    r.user_email,
    r.table_name,
    r.row_id,
    ACTION[r.action] ?? r.action,
    describeChange(r),
  ]);
  const filtered = !!(f.table || f.user || f.from || f.to || f.row);

  return (
    <Shell active="admin:audit">
      <div className="flex min-h-0 flex-1 flex-col gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Audit log</h1>
          <p className="text-sm text-slate-500">
            Every change made in the app: who, when, which table and row, old and new values.{" "}
            {total.toLocaleString("en-IN")} {filtered ? "matching changes" : "changes in all"}
            {total > rows.length ? `; the latest ${rows.length.toLocaleString("en-IN")} are shown, narrow the filters to see older ones` : ""}.
          </p>
        </div>
        <form method="get" className="flex flex-wrap items-end gap-3 rounded-lg border border-slate-200 bg-white p-3">
          <label className="flex flex-col gap-1 text-xs font-medium text-slate-600">
            Table
            <select name="table" defaultValue={f.table ?? ""} className={INPUT}>
              <option value="">All tables</option>
              {choices.tables.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-slate-600">
            User
            <select name="user" defaultValue={f.user ?? ""} className={INPUT}>
              <option value="">Everyone</option>
              {choices.users.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-slate-600">
            From
            <input type="date" name="from" defaultValue={f.from ?? ""} className={INPUT} />
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-slate-600">
            To
            <input type="date" name="to" defaultValue={f.to ?? ""} className={INPUT} />
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-slate-600">
            Row contains
            <input name="row" defaultValue={f.row ?? ""} className={`${INPUT} w-40`} />
          </label>
          <button type="submit" className="h-9 rounded-md bg-blue-700 px-3 text-sm font-medium text-white hover:bg-blue-800">
            Show
          </button>
          {filtered && (
            <Link href="/admin/audit" className="pb-2 text-sm text-slate-700 hover:underline">
              Clear
            </Link>
          )}
        </form>
        <DataTable key={JSON.stringify(f)} columns={COLUMNS} rows={table} exportName="exim-audit-log" noun="changes" />
      </div>
    </Shell>
  );
}
