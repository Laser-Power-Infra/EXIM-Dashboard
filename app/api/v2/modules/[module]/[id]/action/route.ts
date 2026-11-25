import { requirePermission } from "@/lib/v2/roles";
import { withUser } from "@/lib/v2/tx";
import { handle, idOr404, moduleOr404 } from "@/lib/v2/modules/api";
import { UserError, markChecked, runAction } from "@/lib/v2/modules/save";

type Context = { params: Promise<{ module: string; id: string }> };

/**
 * { "action": "check" } marks the record checked (Checker / Approver).
 * Other actions are the module's approver actions ("approve_writeoff", "approve_reply").
 */
export async function POST(request: Request, { params }: Context) {
  return handle(async () => {
    const p = await params;
    const def = moduleOr404(p.module);
    const id = idOr404(p.id);
    const body = (await request.json().catch(() => null)) as { action?: string } | null;
    const action = body?.action ?? "";
    if (action === "check") {
      const user = await requirePermission("check");
      await withUser(user.email, (c) => markChecked(c, user.email, def, id));
      return Response.json({ ok: true, message: "Marked checked." });
    }
    if (!def.actions?.some((a) => a.key === action)) throw new UserError(`Unknown action "${action}".`);
    const user = await requirePermission("approve");
    const message = await withUser(user.email, (c) => runAction(c, user, def, id, action));
    return Response.json({ ok: true, message });
  });
}
