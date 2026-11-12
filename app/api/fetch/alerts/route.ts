import { NextResponse } from "next/server";
import { getAlerts, STALE_HOURS } from "@/lib/fetch/queries";
import { getCompanies } from "@/lib/queries";

export const dynamic = "force-dynamic";

/** For a scheduler to mail or WhatsApp: logins needed, runs failed in the last 24 hours, stale datasets. */
export async function GET() {
  try {
    const alerts = await getAlerts(await getCompanies());
    return NextResponse.json({
      ok: true,
      generatedAt: new Date().toISOString(),
      staleAfterHours: STALE_HOURS,
      count: alerts.length,
      alerts,
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Server error" },
      { status: 500 },
    );
  }
}
