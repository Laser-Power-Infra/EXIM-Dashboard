import { jsonBody, respond } from "@/lib/fetch/http";
import { reportSession } from "@/lib/fetch/ingest";

/** The collector reporting the browser session: { portal, company, state, note }. State only, never a credential. */
export async function POST(request: Request) {
  return respond(async () => {
    const body = await jsonBody(request);
    return reportSession({ portal: body.portal, company: body.company, state: body.state, note: body.note });
  });
}
