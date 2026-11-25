import Link from "next/link";
import { Shell } from "@/components/shell";
import { AddPerson, RolesEditor } from "@/components/v2/masters/roles-editor";
import { stampOf } from "@/components/v2/masters/ui";
import { masterAccess } from "@/lib/v2/masters/access";
import { GRANTABLE_ROLES, listLoginUsers } from "@/lib/v2/masters/users";
import { ROLE_LABELS } from "@/lib/v2/roles";

export const dynamic = "force-dynamic";

const SOURCE: Record<string, string> = {
  env: "Built-in login (EXIM_USERS)",
  signup: "Signed up",
  "roles only": "Not signed up yet",
};

const WHAT = [
  ["Data entry", "Create and edit records, attach documents."],
  ["Checker", "Verify a record; only checked records count in reports and claims."],
  ["Approver", "Approve replies to DGFT/Customs, closures, write-offs and master changes; sees fees."],
  ["Finance", "Sees consultant and CE fees, payments, BRC write-offs."],
  ["Viewer", "Read-only dashboards for all three companies (everyone without a role)."],
  ["Admin", "Everything, including roles and the migration. Built-in logins only."],
];

export default async function UsersPage() {
  const access = await masterAccess();
  if (!access.canManageUsers) {
    return (
      <Shell active="admin:users">
        <h1 className="text-xl font-semibold tracking-tight">Users and roles</h1>
        <p className="rounded-md border border-dashed border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-600">
          Only an admin can see and change roles.{" "}
          {!access.signedIn && (
            <Link href="/login?next=/admin/users" className="font-medium text-blue-700 hover:underline">
              Sign in
            </Link>
          )}
        </p>
      </Shell>
    );
  }
  const users = await listLoginUsers();
  return (
    <Shell active="admin:users">
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto pr-1 pb-2">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Users and roles</h1>
          <p className="text-sm text-slate-500">
            Everyone who can log in, and what they may do (maker → checker → approver). {users.length} people. Every grant
            and removal is in the audit log.
          </p>
        </div>

        <dl className="grid grid-cols-1 gap-x-4 gap-y-1 rounded-lg border border-slate-200 bg-white p-4 text-sm sm:grid-cols-[8rem_1fr]">
          {WHAT.map(([role, text]) => (
            <div key={role} className="contents">
              <dt className="font-medium">{role}</dt>
              <dd className="text-slate-600">{text}</dd>
            </div>
          ))}
        </dl>

        <div className="overflow-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full min-w-[48rem] text-left text-sm">
            <thead className="bg-slate-50 text-xs text-slate-600">
              <tr>
                <th className="px-3 py-2 font-semibold">Email</th>
                <th className="px-3 py-2 font-semibold">Name</th>
                <th className="px-3 py-2 font-semibold">Login</th>
                <th className="px-3 py-2 font-semibold">Signed up</th>
                <th className="px-3 py-2 font-semibold">Acts as</th>
                <th className="px-3 py-2 font-semibold">Roles</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.email} className="border-t border-slate-100 align-top">
                  <td className="px-3 py-2 font-medium">{u.email}</td>
                  <td className="px-3 py-2">{u.name}</td>
                  <td className="px-3 py-2 text-slate-600">{SOURCE[u.source]}</td>
                  <td className="px-3 py-2 tabular-nums text-slate-600">{u.signed_up_at ? stampOf(new Date(u.signed_up_at)) : ""}</td>
                  <td className="px-3 py-2">{u.effective.map((r) => ROLE_LABELS[r]).join(", ")}</td>
                  <td className="px-3 py-2">
                    {u.source === "env" ? (
                      <span className="text-slate-500">Always admin</span>
                    ) : (
                      <RolesEditor email={u.email} roles={u.roles} grantable={GRANTABLE_ROLES} />
                    )}
                    {u.granted.length > 0 && (
                      <div className="mt-1 text-xs text-slate-500">
                        {u.granted.map((g) => `${ROLE_LABELS[g.role]} by ${g.by} on ${stampOf(new Date(g.at))}`).join(" · ")}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <AddPerson grantable={GRANTABLE_ROLES} />
      </div>
    </Shell>
  );
}
