import { errorResponse, requirePermission } from "@/lib/v2/roles";
import { decideReview, ReviewError } from "@/lib/v2/feeds/review";

/** Accept or reject one review row: { decision: "accepted" | "rejected" }. Needs the check permission. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requirePermission("check");
    const id = Number((await params).id);
    if (!Number.isInteger(id) || id <= 0) return Response.json({ error: "Bad id." }, { status: 400 });
    const body = (await request.json().catch(() => ({}))) as { decision?: unknown };
    if (body.decision !== "accepted" && body.decision !== "rejected") {
      return Response.json({ error: 'decision must be "accepted" or "rejected".' }, { status: 400 });
    }
    const row = await decideReview(id, body.decision, user.email);
    return Response.json({ ok: true, row });
  } catch (err) {
    if (err instanceof ReviewError) return Response.json({ error: err.message }, { status: 409 });
    return errorResponse(err);
  }
}
