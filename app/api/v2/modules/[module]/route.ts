import { requirePermission } from "@/lib/v2/roles";
import { withUser } from "@/lib/v2/tx";
import { handle, moduleOr404, readBody } from "@/lib/v2/modules/api";
import { saveHeader } from "@/lib/v2/modules/save";

type Context = { params: Promise<{ module: string }> };

/** Creates a module record (header). Body: JSON, or multipart with "data" + an optional proof document. */
export async function POST(request: Request, { params }: Context) {
  return handle(async () => {
    const def = moduleOr404((await params).module);
    const user = await requirePermission("edit");
    const { data, proof } = await readBody(request);
    const id = await withUser(user.email, (c) => saveHeader(c, user, def, data, null, proof));
    return Response.json({ id, href: `/m/${def.slug}/${id}` }, { status: 201 });
  });
}
