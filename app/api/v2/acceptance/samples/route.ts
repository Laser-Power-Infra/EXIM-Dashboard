import { errorResponse, requirePermission } from "@/lib/v2/roles";
import { listSamples, pickSamples } from "@/lib/v2/acceptance";

export const dynamic = "force-dynamic";

/** The checker's random samples (check 6). */
export async function GET() {
  try {
    return Response.json({ ok: true, samples: await listSamples() });
  } catch (err) {
    return errorResponse(err);
  }
}

/** Picks random records of a module until it has 10: { module }. Needs the check permission. */
export async function POST(request: Request) {
  try {
    const user = await requirePermission("check");
    const body = (await request.json().catch(() => ({}))) as { module?: unknown };
    if (typeof body.module !== "string") return Response.json({ error: "module is required." }, { status: 400 });
    const picked = await pickSamples(body.module, user.email);
    return Response.json({ ok: true, picked });
  } catch (err) {
    return errorResponse(err);
  }
}
