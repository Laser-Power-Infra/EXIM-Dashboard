import { MASTERS, isMasterKey } from "@/lib/v2/masters/defs";
import { requireSignedIn } from "@/lib/v2/masters/access";
import { createRow, listRows, updateRow } from "@/lib/v2/masters/store";
import { errorResponse, requirePermission } from "@/lib/v2/roles";
import { getCompanies, getCurrentCompany } from "@/lib/queries";

type Context = { params: Promise<{ master: string }> };

const unknownMaster = (m: string) =>
  Response.json({ error: `"${m}" is not a master. Use one of: ${Object.keys(MASTERS).join(", ")}.` }, { status: 404 });

/** Which company: ?company=CODE / values.company_code, else the header switch (ALL = every company). */
async function companyFrom(explicit: string | null | undefined): Promise<string> {
  if (explicit) return explicit.toUpperCase();
  return getCurrentCompany(await getCompanies());
}

/** GET /api/v2/masters/[master]?company=CODE -> { rows } (anyone signed in). */
export async function GET(request: Request, { params }: Context) {
  const { master } = await params;
  if (!isMasterKey(master)) return unknownMaster(master);
  try {
    await requireSignedIn();
    const company = await companyFrom(new URL(request.url).searchParams.get("company"));
    return Response.json({ rows: await listRows(MASTERS[master], company) });
  } catch (err) {
    return errorResponse(err);
  }
}

/** POST { values: {...} } -> adds a row (approver or admin). Per-company masters take values.company_code or the header company. */
export async function POST(request: Request, { params }: Context) {
  const { master } = await params;
  if (!isMasterKey(master)) return unknownMaster(master);
  try {
    const user = await requirePermission("editMasters");
    const body = (await request.json().catch(() => null)) as { values?: Record<string, unknown> } | null;
    if (!body?.values || typeof body.values !== "object") {
      return Response.json({ error: "Send JSON { values: { ... } }." }, { status: 400 });
    }
    const company = await companyFrom(String(body.values.company_code ?? "") || null);
    const saved = await createRow(user.email, MASTERS[master], body.values, company);
    return Response.json(saved, { status: saved.ok ? 201 : 400 });
  } catch (err) {
    return errorResponse(err);
  }
}

/** PATCH { key, values } -> changes a row (approver or admin). key = id, or the natural key as a JSON array. */
export async function PATCH(request: Request, { params }: Context) {
  const { master } = await params;
  if (!isMasterKey(master)) return unknownMaster(master);
  try {
    const user = await requirePermission("editMasters");
    const body = (await request.json().catch(() => null)) as { key?: string; values?: Record<string, unknown> } | null;
    if (!body?.key || !body.values) {
      return Response.json({ error: "Send JSON { key: ..., values: { ... } }." }, { status: 400 });
    }
    const saved = await updateRow(user.email, MASTERS[master], String(body.key), body.values);
    return Response.json(saved, { status: saved.ok ? 200 : 400 });
  } catch (err) {
    return errorResponse(err);
  }
}
