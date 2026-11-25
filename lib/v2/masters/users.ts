import { db } from "@/lib/db";
import { withUser } from "@/lib/v2/tx";
import type { Role } from "@/lib/v2/roles";

/** Roles an admin may give or take on /admin/users (admin itself comes from EXIM_USERS). */
export const GRANTABLE_ROLES = ["data_entry", "checker", "approver", "finance", "viewer"] as const satisfies readonly Role[];
export type GrantableRole = (typeof GRANTABLE_ROLES)[number];

export interface LoginUser {
  email: string;
  name: string;
  /** "env": EXIM_USERS login (always admin); "signup": account from /signup; "roles only": has roles but no login yet. */
  source: "env" | "signup" | "roles only";
  signed_up_at: string | null;
  /** Roles saved in exim_user_roles. */
  roles: Role[];
  /** What the app treats them as (env -> admin; none saved -> viewer). */
  effective: Role[];
  granted: { role: Role; by: string; at: string }[];
}

function envAdmins(): string[] {
  return (process.env.EXIM_USERS ?? "")
    .split(",")
    .map((p) => p.split(":")[0].trim().toLowerCase())
    .filter(Boolean);
}

export const isEnvAdmin = (email: string) => envAdmins().includes(email.trim().toLowerCase());

/** Everyone who can log in, plus anyone holding a role, with their roles. */
export async function listLoginUsers(): Promise<LoginUser[]> {
  const pool = await db();
  const [signups, grants] = await Promise.all([
    pool.query<{ email: string; name: string; created_at: Date }>("SELECT email, name, created_at FROM exim_users ORDER BY email"),
    pool.query<{ email: string; role: Role; granted_by: string; granted_at: Date }>(
      "SELECT email, role, granted_by, granted_at FROM exim_user_roles ORDER BY email, role",
    ),
  ]);
  const users = new Map<string, LoginUser>();
  const add = (email: string, source: LoginUser["source"], name = "", at: Date | null = null) => {
    if (!users.has(email)) {
      users.set(email, { email, name, source, signed_up_at: at ? at.toISOString() : null, roles: [], effective: [], granted: [] });
    }
  };
  for (const e of envAdmins()) add(e, "env");
  for (const s of signups.rows) add(s.email, "signup", s.name, s.created_at);
  for (const g of grants.rows) {
    add(g.email, "roles only");
    const u = users.get(g.email)!;
    u.roles.push(g.role);
    u.granted.push({ role: g.role, by: g.granted_by, at: g.granted_at.toISOString() });
  }
  for (const u of users.values()) {
    u.effective = u.source === "env" ? ["admin"] : u.roles.length ? u.roles : ["viewer"];
  }
  return [...users.values()].sort((a, b) =>
    a.source === b.source ? a.email.localeCompare(b.email) : a.source === "env" ? -1 : b.source === "env" ? 1 : a.email.localeCompare(b.email),
  );
}

/**
 * Sets the roles of one person to exactly `roles` (grants the missing, removes the rest), as `by`.
 * The audit log records each grant and removal. A saved 'admin' row is left alone.
 */
export async function setRoles(
  by: string,
  rawEmail: string,
  roles: string[],
): Promise<{ ok: true; roles: Role[]; added: string[]; removed: string[]; hasLogin: boolean } | { ok: false; error: string }> {
  const email = rawEmail.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, error: "That is not an email address." };
  if (isEnvAdmin(email)) return { ok: false, error: `${email} signs in through EXIM_USERS and is always an admin; its roles cannot be changed here.` };
  const bad = roles.filter((r) => !(GRANTABLE_ROLES as readonly string[]).includes(r));
  if (bad.length) return { ok: false, error: `Not a role that can be given here: ${bad.join(", ")}. Use ${GRANTABLE_ROLES.join(", ")}.` };
  const want = [...new Set(roles)] as GrantableRole[];
  return withUser(by, async (c) => {
    // Roles may be given before the person signs up; the answer says whether a login exists.
    const login = await c.query("SELECT 1 FROM exim_users WHERE email = $1", [email]);
    const removed = await c.query<{ role: string }>(
      "DELETE FROM exim_user_roles WHERE email = $1 AND role <> 'admin' AND NOT (role = ANY($2::text[])) RETURNING role",
      [email, want],
    );
    const added = await c.query<{ role: string }>(
      `INSERT INTO exim_user_roles (email, role, granted_by)
       SELECT $1, r, $3 FROM unnest($2::text[]) AS r
       ON CONFLICT (email, role) DO NOTHING RETURNING role`,
      [email, want, by],
    );
    const now = await c.query<{ role: Role }>("SELECT role FROM exim_user_roles WHERE email = $1 ORDER BY role", [email]);
    return {
      ok: true as const,
      roles: now.rows.map((r) => r.role),
      added: added.rows.map((r) => r.role),
      removed: removed.rows.map((r) => r.role),
      hasLogin: !!login.rowCount,
    };
  });
}

// ---------- audit log ------------------------------------------------------------------------------

export interface AuditFilter {
  table?: string;
  user?: string;
  from?: string; // YYYY-MM-DD
  to?: string; // YYYY-MM-DD (inclusive)
  row?: string;
  limit?: number;
}

export interface AuditRow {
  id: string;
  at: string;
  user_email: string;
  table_name: string;
  row_id: string;
  action: "INSERT" | "UPDATE" | "DELETE";
  old_values: Record<string, unknown> | null;
  new_values: Record<string, unknown> | null;
}

const isDay = (s?: string) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);

export async function auditLog(f: AuditFilter): Promise<{ rows: AuditRow[]; total: number }> {
  const pool = await db();
  const where: string[] = [];
  const args: unknown[] = [];
  const arg = (v: unknown) => {
    args.push(v);
    return `$${args.length}`;
  };
  if (f.table) where.push(`table_name = ${arg(f.table)}`);
  if (f.user) where.push(`user_email = ${arg(f.user)}`);
  // Days are Indian days.
  if (isDay(f.from)) where.push(`at >= (${arg(f.from)}::date::timestamp AT TIME ZONE 'Asia/Kolkata')`);
  if (isDay(f.to)) where.push(`at < ((${arg(f.to)}::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')`);
  if (f.row?.trim()) where.push(`row_id ILIKE ${arg(`%${f.row.trim()}%`)}`);
  const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const limit = Math.min(Math.max(f.limit ?? 2000, 1), 10000);
  const [rows, total] = await Promise.all([
    pool.query<AuditRow>(
      `SELECT id::text, to_char(at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD"T"HH24:MI:SS') AS at, user_email, table_name, row_id, action, old_values, new_values
         FROM audit_log ${w} ORDER BY at DESC, id DESC LIMIT ${limit}`,
      args,
    ),
    pool.query<{ n: string }>(`SELECT count(*) AS n FROM audit_log ${w}`, args),
  ]);
  return { rows: rows.rows, total: Number(total.rows[0].n) };
}

export async function auditChoices(): Promise<{ tables: string[]; users: string[] }> {
  const pool = await db();
  const [t, u] = await Promise.all([
    pool.query<{ v: string }>("SELECT DISTINCT table_name AS v FROM audit_log ORDER BY 1"),
    pool.query<{ v: string }>("SELECT DISTINCT user_email AS v FROM audit_log ORDER BY 1"),
  ]);
  return { tables: t.rows.map((r) => r.v), users: u.rows.map((r) => r.v) };
}

const show = (v: unknown): string => {
  if (v === null || v === undefined) return "(blank)";
  if (typeof v === "string") return v === "" ? "(blank)" : v;
  return JSON.stringify(v);
};

const SKIP = new Set(["created_at", "updated_at", "updated_by", "created_by"]);

/** "field: old → new; ..." for an update, "field = value; ..." for an insert or delete. */
export function describeChange(r: AuditRow): string {
  if (r.action === "UPDATE") {
    const n = r.new_values ?? {};
    const o = r.old_values ?? {};
    return Object.keys(n)
      .filter((k) => !SKIP.has(k))
      .map((k) => `${k}: ${show(o[k])} → ${show(n[k])}`)
      .join("; ");
  }
  const v = (r.action === "INSERT" ? r.new_values : r.old_values) ?? {};
  return Object.entries(v)
    .filter(([k, x]) => !SKIP.has(k) && x !== null && x !== "" && !(Array.isArray(x) && x.length === 0))
    .map(([k, x]) => `${k} = ${show(x)}`)
    .join("; ");
}
