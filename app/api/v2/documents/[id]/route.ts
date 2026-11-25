import { requirePermission } from "@/lib/v2/roles";
import { withUser } from "@/lib/v2/tx";
import { handle, idOr404, NotFound } from "@/lib/v2/modules/api";

type Context = { params: Promise<{ id: string }> };

/** Removes a document from the store. */
export async function DELETE(_request: Request, { params }: Context) {
  return handle(async () => {
    const id = idOr404((await params).id);
    const user = await requirePermission("edit");
    const n = await withUser(user.email, async (c) => (await c.query("DELETE FROM documents WHERE id = $1", [id])).rowCount);
    if (!n) throw new NotFound("This document does not exist any more.");
    return Response.json({ ok: true });
  });
}
