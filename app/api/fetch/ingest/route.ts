import { jsonBody, respond } from "@/lib/fetch/http";
import { ingest } from "@/lib/fetch/ingest";

export const maxDuration = 120;

/**
 * The collector posting what it read from a portal:
 * { portal, dataset, company, rows: [{...}], source, startedAt? }.
 * Auth is the x-api-key header (proxy.ts) or a dashboard login.
 */
export async function POST(request: Request) {
  return respond(async () => {
    const body = await jsonBody(request);
    return ingest({
      portal: body.portal,
      dataset: body.dataset,
      company: body.company,
      rows: body.rows,
      source: body.source,
      startedAt: body.startedAt,
    });
  });
}
