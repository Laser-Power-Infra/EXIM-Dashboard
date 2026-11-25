import { requireSchedulerOrAdmin, runError } from "@/lib/v2/feeds/common";
import { runPortalFeed } from "@/lib/v2/feeds/portal";

export const maxDuration = 300;

/**
 * Step 8: DGFT and ICEGATE data (already fetched per IEC by the collector / API / upload) into the
 * modules. Scheduler (x-api-key) daily, or an admin. Optional JSON body { portal, company }.
 */
export async function POST(request: Request) {
  try {
    const by = await requireSchedulerOrAdmin(request);
    const body = (await request.json().catch(() => ({}))) as { portal?: unknown; company?: unknown };
    const portal = body.portal === "dgft" || body.portal === "icegate" ? body.portal : undefined;
    const company = typeof body.company === "string" && body.company ? body.company : undefined;
    const results = await runPortalFeed({ portal, company });
    const ok = results.every((r) => r.ok);
    return Response.json({ ok, by, results }, { status: ok ? 200 : 502 });
  } catch (err) {
    return runError(err);
  }
}
