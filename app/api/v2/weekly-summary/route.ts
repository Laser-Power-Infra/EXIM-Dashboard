import { NextResponse } from "next/server";
import { isSchedulerOrAdmin } from "@/lib/v2/rules/access";
import { buildWeeklySummary } from "@/lib/v2/rules/weekly";

export const dynamic = "force-dynamic";

/**
 * Section 6 weekly summary (all three companies), ready to mail:
 *   GET /api/v2/weekly-summary  ->  { to, subject, html, text, generatedAt, companies }
 * Needs header x-api-key = SYNC_API_KEY (scheduler) or a signed-in admin.
 * n8n: every Monday 09:00 IST, GET this and send `html` to `to` with `subject`
 * (or call POST /api/v2/weekly-summary/send when WEEKLY_MAIL_WEBHOOK_URL is set).
 */
export async function GET(request: Request) {
  if (!(await isSchedulerOrAdmin(request))) {
    return NextResponse.json({ error: "Send the scheduler key (x-api-key) or sign in as an admin." }, { status: 401 });
  }
  try {
    return NextResponse.json(await buildWeeklySummary());
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
