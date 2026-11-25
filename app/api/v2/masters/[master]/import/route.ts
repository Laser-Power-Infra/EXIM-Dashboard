import { MASTERS, isMasterKey } from "@/lib/v2/masters/defs";
import { importCsv } from "@/lib/v2/masters/store";
import { errorResponse, requirePermission } from "@/lib/v2/roles";
import { getCompanies, getCurrentCompany } from "@/lib/queries";

type Context = { params: Promise<{ master: string }> };

/**
 * POST a CSV (approver or admin): multipart field "file", a text/csv body, or JSON { csv }.
 * Headers are matched to fields by name or label; rows are upserted on the natural key.
 * Per-company masters use a "Company" column, else ?company=CODE, else the header company.
 * Answer: { added, updated, unchanged, rejected: [{ row, reason }], mapped, ignored }.
 */
export async function POST(request: Request, { params }: Context) {
  const { master } = await params;
  if (!isMasterKey(master)) return Response.json({ error: `"${master}" is not a master.` }, { status: 404 });
  try {
    const user = await requirePermission("editMasters");
    const type = request.headers.get("content-type") ?? "";
    let text = "";
    let company = new URL(request.url).searchParams.get("company") ?? "";
    if (type.includes("multipart/form-data")) {
      const form = await request.formData();
      const file = form.get("file");
      if (!(file instanceof File)) return Response.json({ error: "Attach the CSV file as field file." }, { status: 400 });
      text = await file.text();
      company = String(form.get("company") ?? "") || company;
    } else if (type.includes("application/json")) {
      const body = (await request.json().catch(() => null)) as { csv?: string; company?: string } | null;
      text = body?.csv ?? "";
      company = body?.company ?? company;
    } else {
      text = await request.text();
    }
    if (!text.trim()) return Response.json({ error: "The file is empty." }, { status: 400 });
    const header = company ? company.toUpperCase() : await getCurrentCompany(await getCompanies());
    const report = await importCsv(user.email, MASTERS[master], text, header);
    return Response.json(report, { status: "error" in report ? 400 : 200 });
  } catch (err) {
    return errorResponse(err);
  }
}
