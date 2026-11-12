import { jsonBody, respond } from "@/lib/fetch/http";
import { recordFailedRun } from "@/lib/fetch/ingest";

/** A fetch that failed: { portal, dataset, company, error, source?, startedAt? }. Shows in the run log and in the alerts. */
export async function POST(request: Request) {
  return respond(async () => {
    const body = await jsonBody(request);
    return recordFailedRun({
      portal: body.portal,
      dataset: body.dataset,
      company: body.company,
      error: body.error,
      source: body.source,
      startedAt: body.startedAt,
    });
  });
}
