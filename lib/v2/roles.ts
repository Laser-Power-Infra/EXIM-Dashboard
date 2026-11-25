import { db } from "@/lib/db";
import { getSessionEmail } from "@/lib/queries";

/** Section 5 roles. EXIM_USERS logins are admins; a signed-in person with no role is a viewer. */
export const ROLES = ["admin", "data_entry", "checker", "approver", "finance", "viewer"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  admin: "Admin",
  data_entry: "Data entry",
  checker: "Checker",
  approver: "Approver",
  finance: "Finance",
  viewer: "Viewer",
};

/** What each permission needs. Admin can do everything. */
const NEEDS = {
  view: ["viewer", "data_entry", "checker", "approver", "finance"],
  edit: ["data_entry", "checker", "approver"],            // create/edit records, attach documents
  check: ["checker", "approver"],                         // verify a record (only checked records count)
  approve: ["approver"],                                  // replies to DGFT/Customs, closures, write-offs
  editMasters: ["approver"],                              // master changes need the approver
  seeFees: ["finance", "approver"],                       // consultant + CE fees, payments, BRC write-offs
  manageUsers: [] as string[],                            // admin only
  runMigration: [] as string[],                           // admin only
} satisfies Record<string, string[]>;
export type Permission = keyof typeof NEEDS;

export interface CurrentUser {
  email: string | null;
  roles: Role[];
}

function envAdmins(): string[] {
  return (process.env.EXIM_USERS ?? "")
    .split(",")
    .map((p) => p.split(":")[0].trim().toLowerCase())
    .filter(Boolean);
}

export async function rolesOf(email: string | null): Promise<Role[]> {
  if (!email) return [];
  const e = email.toLowerCase();
  if (envAdmins().includes(e)) return ["admin"];
  const pool = await db();
  const { rows } = await pool.query<{ role: Role }>("SELECT role FROM exim_user_roles WHERE email = $1", [e]);
  return rows.length ? rows.map((r) => r.role) : ["viewer"];
}

/** The signed-in person and their roles (server components and route handlers). */
export async function currentUser(): Promise<CurrentUser> {
  const email = await getSessionEmail();
  return { email, roles: await rolesOf(email) };
}

export function can(user: CurrentUser, perm: Permission): boolean {
  if (!user.email) return false;
  if (user.roles.includes("admin")) return true;
  return user.roles.some((r) => (NEEDS[perm] as readonly string[]).includes(r));
}

export class ForbiddenError extends Error {
  constructor(perm: Permission) {
    super(`You do not have permission to ${perm.replace(/([A-Z])/g, " $1").toLowerCase()}.`);
  }
}

/** For route handlers: the user, or throws ForbiddenError (send it back as 403). */
export async function requirePermission(perm: Permission): Promise<CurrentUser & { email: string }> {
  const user = await currentUser();
  if (!can(user, perm) || !user.email) throw new ForbiddenError(perm);
  return user as CurrentUser & { email: string };
}

/** Standard JSON error for route handlers. */
export function errorResponse(err: unknown): Response {
  if (err instanceof ForbiddenError) return Response.json({ error: err.message }, { status: 403 });
  const msg = err instanceof Error ? err.message : String(err);
  return Response.json({ error: msg }, { status: 400 });
}
