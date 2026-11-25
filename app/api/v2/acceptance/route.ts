import { runAcceptance, selfOrigin } from "@/lib/v2/acceptance";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** Step 9: the 11 go-live checks of Section 8, live, with the totals per licence and per year. */
export async function GET(request: Request) {
  try {
    const report = await runAcceptance({ origin: selfOrigin(request.url) });
    return Response.json({ ok: true, ...report });
  } catch (err) {
    return Response.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
