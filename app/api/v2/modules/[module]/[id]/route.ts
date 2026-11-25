import { requirePermission } from "@/lib/v2/roles";
import { withUser } from "@/lib/v2/tx";
import { handle, idOr404, moduleOr404, readBody } from "@/lib/v2/modules/api";
import { deleteHeader, saveHeader } from "@/lib/v2/modules/save";

type Context = { params: Promise<{ module: string; id: string }> };

/** Changes the header fields sent; the rest keep their saved value. The record goes back to "entered". */
export async function PATCH(request: Request, { params }: Context) {
  return handle(async () => {
    const p = await params;
    const def = moduleOr404(p.module);
    const id = idOr404(p.id);
    const user = await requirePermission("edit");
    const { data } = await readBody(request);
    await withUser(user.email, (c) => saveHeader(c, user, def, data, id));
    return Response.json({ id });
  });
}

/** Deletes a record with its lines. Approver only. */
export async function DELETE(_request: Request, { params }: Context) {
  return handle(async () => {
    const p = await params;
    const def = moduleOr404(p.module);
    const id = idOr404(p.id);
    const user = await requirePermission("approve");
    await withUser(user.email, (c) => deleteHeader(c, def, id));
    return Response.json({ ok: true, href: `/m/${def.slug}` });
  });
}
