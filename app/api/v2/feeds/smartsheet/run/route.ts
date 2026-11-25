import { requireSchedulerOrAdmin, runError } from "@/lib/v2/feeds/common";
import { runSmartsheetFeed } from "@/lib/v2/feeds/smartsheet";

export const maxDuration = 120;

/** Smartsheet "LC & BG Requirement", daily. Scheduler (x-api-key) or an admin. */
export async function POST(request: Request) {
  try {
    const by = await requireSchedulerOrAdmin(request);
    const result = await runSmartsheetFeed();
    return Response.json({ ...result, by }, { status: result.ok ? 200 : result.configured ? 502 : 503 });
  } catch (err) {
    return runError(err);
  }
}
