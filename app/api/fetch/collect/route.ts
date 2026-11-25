import { collectorStatus, openPortalBrowser, startCollector } from "@/lib/fetch/collector-run";
import { jsonBody, respond } from "@/lib/fetch/http";
import { FetchInputError } from "@/lib/fetch/ingest";

export const dynamic = "force-dynamic";

/** Progress of the portal fetch for one company: ?company=LASER. */
export async function GET(request: Request) {
  return respond(() => collectorStatus(new URL(request.url).searchParams.get("company")));
}

/**
 * { company, action: "open-browser" } opens that company's portal browser on this PC.
 * { company, action: "start", fromDate? } starts the fetch; it runs in the background.
 */
export async function POST(request: Request) {
  return respond(async () => {
    const body = await jsonBody(request);
    if (body.action === "open-browser") return openPortalBrowser(body.company);
    if (body.action === "start") {
      // The collector posts its rows back to this same server.
      const origin = `http://127.0.0.1:${new URL(request.url).port || process.env.PORT || 3995}`;
      return startCollector(body.company, origin, body.fromDate);
    }
    throw new FetchInputError('Unknown action. Use "open-browser" or "start".');
  });
}
