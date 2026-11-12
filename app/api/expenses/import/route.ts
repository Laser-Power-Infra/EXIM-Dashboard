import { NextResponse } from "next/server";
import { IMPORT_MAX_ROWS, importExpenses } from "@/lib/expenses";
import { getCompanies, getCurrentCompany, getSessionEmail } from "@/lib/queries";

const bad = (error: string) => NextResponse.json({ error }, { status: 400 });

/**
 * Bulk load for a scheduler (bills read from the mailbox, an ERP ledger feed):
 * a JSON array of expenses shaped like POST /api/expenses, or { "expenses": [...] }.
 * Sending the same batch again adds nothing.
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => undefined);
  if (body === undefined) return bad("The request body is not valid JSON.");
  const items = Array.isArray(body) ? body : (body as { expenses?: unknown } | null)?.expenses;
  if (!Array.isArray(items)) {
    return bad('Send a JSON array of expenses, or an object { "expenses": [...] }.');
  }
  if (items.length === 0) return bad("The array is empty: there is nothing to load.");
  if (items.length > IMPORT_MAX_ROWS) {
    return bad(`${items.length} expenses sent; send at most ${IMPORT_MAX_ROWS} per request.`);
  }
  const companies = await getCompanies();
  const [header, email] = await Promise.all([getCurrentCompany(companies), getSessionEmail()]);
  const result = await importExpenses(items, email ?? "API key (import)", header);
  // Nothing usable in the batch is the sender's mistake, not a partial load.
  const status = result.added === 0 && result.skipped === 0 ? 400 : 200;
  return NextResponse.json(
    status === 400
      ? { error: "No expense in the batch could be loaded. See invalid for each reason.", ...result }
      : result,
    { status },
  );
}
