import { requirePermission } from "@/lib/v2/roles";
import { withUser } from "@/lib/v2/tx";
import { handle, idOr404, moduleOr404, readBody, sectionOr404 } from "@/lib/v2/modules/api";
import { saveLine } from "@/lib/v2/modules/save";

type Context = { params: Promise<{ module: string; id: string; section: string }> };

/** Adds a line to a record. */
export async function POST(request: Request, { params }: Context) {
  return handle(async () => {
    const p = await params;
    const def = moduleOr404(p.module);
    const section = sectionOr404(def, p.section);
    const id = idOr404(p.id);
    const user = await requirePermission("edit");
    const { data } = await readBody(request);
    await withUser(user.email, (c) => saveLine(c, user, def, section, id, data, null));
    return Response.json({ ok: true }, { status: 201 });
  });
}
