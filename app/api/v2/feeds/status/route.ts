import { getFeedStatus } from "@/lib/v2/feeds/status";

export const dynamic = "force-dynamic";

/**
 * For the scheduler to notify: per feed and company the last run, ok, counts and next run;
 * per IEC whether a DGFT / ICEGATE login is needed and who to alert (M1 nominated person).
 * `alerts` is the list to send. No credential is ever part of this answer.
 */
export async function GET() {
  try {
    const status = await getFeedStatus();
    return Response.json({ ok: true, generatedAt: new Date().toISOString(), ...status });
  } catch (err) {
    return Response.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
