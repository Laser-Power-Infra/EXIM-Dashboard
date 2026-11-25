import { errorResponse, requirePermission } from "@/lib/v2/roles";
import { setConfigured } from "@/lib/v2/migrate/queries";
import { checklistByKey } from "@/lib/v2/migrate/checklist";

/** Ticks / unticks "Configured" for one tab: { tabKey, configured }. Admin only. */
export async function POST(request: Request) {
  try {
    const user = await requirePermission("runMigration");
    const body = (await request.json()) as { tabKey?: string; configured?: boolean };
    if (!body.tabKey || !checklistByKey.has(body.tabKey)) throw new Error("Unknown tab.");
    await setConfigured(user.email, body.tabKey, !!body.configured);
    return Response.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
