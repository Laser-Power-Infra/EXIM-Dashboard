import { errorResponse, requirePermission } from "@/lib/v2/roles";
import { listLoginUsers, setRoles } from "@/lib/v2/masters/users";

/** GET -> { users }: everyone who can log in, with saved and effective roles (admin only). */
export async function GET() {
  try {
    await requirePermission("manageUsers");
    return Response.json({ users: await listLoginUsers() });
  } catch (err) {
    return errorResponse(err);
  }
}

/** POST { email, roles: ["checker", ...] } -> sets that person's roles to exactly these (admin only). */
export async function POST(request: Request) {
  try {
    const admin = await requirePermission("manageUsers");
    const body = (await request.json().catch(() => null)) as { email?: string; roles?: unknown } | null;
    if (!body?.email || !Array.isArray(body.roles)) {
      return Response.json({ error: "Send JSON { email, roles: [...] }." }, { status: 400 });
    }
    const result = await setRoles(admin.email, body.email, body.roles.map(String));
    return Response.json(result, { status: result.ok ? 200 : 400 });
  } catch (err) {
    return errorResponse(err);
  }
}
