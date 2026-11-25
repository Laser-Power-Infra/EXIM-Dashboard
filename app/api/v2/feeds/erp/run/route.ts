import { requireSchedulerOrAdmin, runError } from "@/lib/v2/feeds/common";
import { runErpFeed } from "@/lib/v2/feeds/erp";

// Reads up to 10 Google Sheet tabs, then maps them: allow it time.
export const maxDuration = 300;

/** Step 7 ERP feed. Scheduler (x-api-key = SYNC_API_KEY) twice a day, or an admin. */
export async function POST(request: Request) {
  try {
    const by = await requireSchedulerOrAdmin(request);
    const result = await runErpFeed();
    return Response.json({ ...result, by }, { status: result.ok ? 200 : 502 });
  } catch (err) {
    return runError(err);
  }
}
