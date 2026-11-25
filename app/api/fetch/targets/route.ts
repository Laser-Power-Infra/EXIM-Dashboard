import { respond } from "@/lib/fetch/http";
import { requireCompany, requireDataset } from "@/lib/fetch/ingest";
import { getTargets } from "@/lib/fetch/targets";

export const dynamic = "force-dynamic";

/**
 * The documents a one-by-one public lookup should ask about, from the company's sheet:
 * GET ?dataset=icegate-sb&company=LASER&from=2026-09-01[&all=1]
 * all=1 also lists bills whose EGM is already on record.
 * Auth is the x-api-key header (proxy.ts) or a dashboard login.
 */
export async function GET(request: Request) {
  return respond(async () => {
    const url = new URL(request.url);
    const dataset = requireDataset(url.searchParams.get("dataset"));
    const company = await requireCompany(url.searchParams.get("company"));
    const from = url.searchParams.get("from") || new Date(Date.now() - 60 * 86_400_000).toISOString().slice(0, 10);
    return getTargets({ dataset: dataset.key, company, from, skipDone: url.searchParams.get("all") !== "1" });
  });
}
