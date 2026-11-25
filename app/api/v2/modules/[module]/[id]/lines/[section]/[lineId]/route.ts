import { requirePermission } from "@/lib/v2/roles";
import { withUser } from "@/lib/v2/tx";
import { handle, idOr404, moduleOr404, readBody, sectionOr404 } from "@/lib/v2/modules/api";
import { deleteLine, saveLine } from "@/lib/v2/modules/save";

type Context = { params: Promise<{ module: string; id: string; section: string; lineId: string }> };

async function target(params: Context["params"]) {
  const p = await params;
  const def = moduleOr404(p.module);
  return { def, section: sectionOr404(def, p.section), id: idOr404(p.id), lineId: decodeURIComponent(p.lineId) };
}

/** Changes the fields sent of one line. */
export async function PATCH(request: Request, { params }: Context) {
  return handle(async () => {
    const t = await target(params);
    const user = await requirePermission("edit");
    const { data } = await readBody(request);
    await withUser(user.email, (c) => saveLine(c, user, t.def, t.section, t.id, data, t.lineId));
    return Response.json({ ok: true });
  });
}

export async function DELETE(_request: Request, { params }: Context) {
  return handle(async () => {
    const t = await target(params);
    const user = await requirePermission("edit");
    await withUser(user.email, (c) => deleteLine(c, user, t.def, t.section, t.id, t.lineId));
    return Response.json({ ok: true });
  });
}
