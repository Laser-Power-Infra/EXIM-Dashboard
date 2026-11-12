import { NextResponse } from "next/server";
import { deleteExpense, isExpenseId, updateExpense } from "@/lib/expenses";

type Context = { params: Promise<{ id: string }> };

const badId = (id: string) =>
  NextResponse.json(
    { error: `"${id}" is not an expense id. Use the number from the id field of an expense.` },
    { status: 400 },
  );

/** Changes the fields sent; the rest keep their saved value. */
export async function PATCH(request: Request, { params }: Context) {
  const { id } = await params;
  if (!isExpenseId(id)) return badId(id);
  const body = await request.json().catch(() => undefined);
  if (body === undefined) {
    return NextResponse.json({ error: "The request body is not valid JSON." }, { status: 400 });
  }
  const saved = await updateExpense(id, body);
  if (!saved.ok) return NextResponse.json({ error: saved.error }, { status: saved.status });
  return NextResponse.json({ expense: saved.expense, warning: saved.warning });
}

export async function DELETE(_request: Request, { params }: Context) {
  const { id } = await params;
  if (!isExpenseId(id)) return badId(id);
  if (!(await deleteExpense(id))) {
    return NextResponse.json(
      { error: `Expense ${id} does not exist. It may already have been deleted.` },
      { status: 404 },
    );
  }
  return NextResponse.json({ ok: true, id });
}
