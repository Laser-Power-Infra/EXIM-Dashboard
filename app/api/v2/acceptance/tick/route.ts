import { errorResponse, requirePermission } from "@/lib/v2/roles";
import { tickSample } from "@/lib/v2/acceptance";

/** The checker ticks one sample against its source document: { table, id, result: "match" | "mismatch" | null, note }. */
export async function POST(request: Request) {
  try {
    const user = await requirePermission("check");
    const body = (await request.json().catch(() => ({}))) as { table?: unknown; id?: unknown; result?: unknown; note?: unknown };
    const id = Number(body.id);
    if (typeof body.table !== "string" || !Number.isInteger(id)) return Response.json({ error: "table and id are required." }, { status: 400 });
    const result = body.result === "match" || body.result === "mismatch" ? body.result : null;
    await tickSample(body.table, id, result, typeof body.note === "string" ? body.note : "", user.email);
    return Response.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
