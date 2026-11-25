import { errorResponse } from "@/lib/v2/roles";
import { requireAuditAccess } from "@/lib/v2/masters/access";
import { auditLog } from "@/lib/v2/masters/users";

/**
 * GET ?table=&user=&from=YYYY-MM-DD&to=YYYY-MM-DD&row=&limit= -> { total, rows } (admin and approver).
 * Each row: { id, at (IST, YYYY-MM-DDTHH:MM:SS), user_email, table_name, row_id, action, old_values, new_values }.
 */
export async function GET(request: Request) {
  try {
    await requireAuditAccess();
    const p = new URL(request.url).searchParams;
    const result = await auditLog({
      table: p.get("table") ?? undefined,
      user: p.get("user") ?? undefined,
      from: p.get("from") ?? undefined,
      to: p.get("to") ?? undefined,
      row: p.get("row") ?? undefined,
      limit: p.get("limit") ? Number(p.get("limit")) || undefined : undefined,
    });
    return Response.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
