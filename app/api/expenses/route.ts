import { NextResponse } from "next/server";
import {
  createExpense,
  listExpenses,
  lookupDoc,
  parseExpense,
  type DocKind,
} from "@/lib/expenses";
import { normalizeKey } from "@/lib/keys";
import { getCompanies, getCurrentCompany, getSessionEmail } from "@/lib/queries";

const bad = (error: string) => NextResponse.json({ error }, { status: 400 });

/**
 * With ?doc_kind=BE|SB&doc_no=...: whether that bill is in the synced sheet, and its company
 * (the form asks this while the number is typed). Without: the expenses of the header company.
 */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const kind = params.get("doc_kind");
  if (kind !== null) {
    if (kind !== "BE" && kind !== "SB") return bad('doc_kind must be "BE" or "SB".');
    const key = normalizeKey(kind === "BE" ? "be" : "sb", params.get("doc_no") ?? "");
    if (!key) return bad("doc_no must carry at least four digits in a row.");
    return NextResponse.json(await lookupDoc(kind as DocKind, key));
  }
  const companies = await getCompanies();
  const company = await getCurrentCompany(companies);
  const expenses = await listExpenses(
    company,
    companies.map((c) => c.code),
  );
  return NextResponse.json({ expenses });
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => undefined);
  if (body === undefined) return bad("The request body is not valid JSON.");
  const parsed = parseExpense(body);
  if (!parsed.ok) return bad(parsed.error);
  const companies = await getCompanies();
  const [header, email] = await Promise.all([getCurrentCompany(companies), getSessionEmail()]);
  const saved = await createExpense(parsed.value, email ?? "API key", header);
  if (!saved.ok) return NextResponse.json({ error: saved.error }, { status: saved.status });
  return NextResponse.json({ expense: saved.expense, warning: saved.warning }, { status: 201 });
}
