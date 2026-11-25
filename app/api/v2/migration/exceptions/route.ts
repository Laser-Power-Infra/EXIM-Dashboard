import { errorResponse, requirePermission } from "@/lib/v2/roles";
import { resolveExceptions } from "@/lib/v2/migrate/queries";

/**
 * Marks exceptions resolved (or open again). Body: { ids: number[], resolved } or
 * { runId, tabKey?, reason?, resolved }. Admin only.
 */
export async function POST(request: Request) {
  try {
    const user = await requirePermission("runMigration");
    const body = (await request.json()) as { ids?: unknown; runId?: unknown; tabKey?: unknown; reason?: unknown; resolved?: unknown };
    const ids = Array.isArray(body.ids) ? body.ids.map(Number).filter((n) => Number.isInteger(n) && n > 0) : undefined;
    const changed = await resolveExceptions(user.email, {
      ids,
      runId: body.runId ? Number(body.runId) : undefined,
      tabKey: typeof body.tabKey === "string" ? body.tabKey : undefined,
      reason: typeof body.reason === "string" ? body.reason : undefined,
      resolved: body.resolved !== false,
    });
    return Response.json({ ok: true, changed });
  } catch (err) {
    return errorResponse(err);
  }
}
