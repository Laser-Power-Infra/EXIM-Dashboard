import { OPTION_MASTERS, type OptionMaster } from "@/lib/v2/masters/defs";
import { requireSignedIn } from "@/lib/v2/masters/access";
import { options } from "@/lib/v2/masters/store";
import { errorResponse } from "@/lib/v2/roles";
import { getCompanies, getCurrentCompany } from "@/lib/queries";

type Context = { params: Promise<{ master: string }> };

/**
 * Pick-list for dropdowns (anyone signed in): [{ value, label }].
 *   parties, items: ?company=CODE (default: header company; ALL = every company), ?type=supplier / RM
 *   agencies: ?type=CHA | FORWARDER | DGFT_CONSULTANT | CHARTERED_ENGINEER | BANK | OTHER
 *   statuses: ?list=aa (required)
 *   all: ?q=text (contains), ?limit=N (default 500, max 2000)
 * value = id (parties, items, agencies), code (countries, ports, schemes) or the status text.
 */
export async function GET(request: Request, { params }: Context) {
  const { master } = await params;
  if (!(OPTION_MASTERS as readonly string[]).includes(master)) {
    return Response.json({ error: `No pick-list for "${master}". Use one of: ${OPTION_MASTERS.join(", ")}.` }, { status: 404 });
  }
  try {
    await requireSignedIn();
    const p = new URL(request.url).searchParams;
    const company = p.get("company") ?? (await getCurrentCompany(await getCompanies()));
    const result = await options(master as OptionMaster, {
      company,
      q: p.get("q"),
      list: p.get("list"),
      type: p.get("type"),
      limit: p.get("limit") ? Number(p.get("limit")) || undefined : undefined,
    });
    if ("error" in result) return Response.json(result, { status: 400 });
    return Response.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
