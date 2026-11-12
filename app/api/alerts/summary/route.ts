import { NextResponse } from "next/server";
import { alertMailHtml, loadAlertReport } from "@/lib/alerts";
import { formatIst } from "@/lib/format";
import { ALL_COMPANIES, getCompanies } from "@/lib/queries";

export const dynamic = "force-dynamic";

/**
 * Counts and a ready HTML mail body for the weekly mail to management.
 * Called by a scheduler (x-api-key, checked in proxy.ts); sending is the scheduler's job.
 */
export async function GET(request: Request) {
  try {
    const asked = (new URL(request.url).searchParams.get("company") ?? ALL_COMPANIES).trim().toUpperCase();
    const companies = await getCompanies();
    const found = companies.find((c) => c.code.toUpperCase() === asked);
    if (asked !== ALL_COMPANIES && !found) {
      return NextResponse.json(
        { error: `Unknown company. Use ${[...companies.map((c) => c.code), ALL_COMPANIES].join(", ")}.` },
        { status: 400 },
      );
    }
    const company = found?.code ?? ALL_COMPANIES;
    const report = await loadAlertReport(company);
    const label = found ? found.name : "All companies";
    return NextResponse.json({
      generatedAt: report.generatedAt,
      company,
      counts: report.counts,
      html: alertMailHtml(report, label, formatIst(new Date(report.generatedAt))),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Alerts could not be worked out" },
      { status: 500 },
    );
  }
}
