import { NextResponse } from "next/server";
import { BAND_LABELS, countAlerts, getAlerts, parseBands } from "@/lib/v2/rules/alerts";
import { companyParam } from "@/lib/v2/rules/access";

export const dynamic = "force-dynamic";

/**
 * Alert digest for schedulers (n8n): GET /api/v2/alerts?band=overdue|30|60|action|later|all&company=LASER
 *   band     comma separated; default overdue,30,60,action. 30 = due within alert_near_days (M7),
 *            60 = due after that and within alert_far_days.
 *   checked  checked (default: what counts) | unchecked (awaiting check) | all
 * Overdue first, then the nearest deadline. No fees or amounts restricted to Finance are included.
 */
export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const company = await companyParam(request);
    const bands = parseBands(params.get("band")) ?? undefined;
    const checkedRaw = params.get("checked") ?? "checked";
    if (!["checked", "unchecked", "all"].includes(checkedRaw)) throw new Error("checked must be checked, unchecked or all.");
    const checked = checkedRaw as "checked" | "unchecked" | "all";
    const [alerts, counts] = await Promise.all([getAlerts({ company, bands, checked }), countAlerts(company, checked)]);
    return NextResponse.json({
      generatedAt: new Date().toISOString(),
      company,
      bands: bands ?? ["overdue", "30", "60", "action"],
      bandLabels: BAND_LABELS,
      counts,
      count: alerts.length,
      alerts,
    });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 400 });
  }
}
