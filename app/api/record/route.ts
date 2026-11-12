import { NextResponse } from "next/server";
import { db } from "@/lib/db";

/** Sets the company of one record, and remembers it for later syncs. */
export async function PATCH(request: Request) {
  const body = (await request.json().catch(() => null)) as { id?: string; company?: string } | null;
  if (!body?.id || !body.company) {
    return NextResponse.json({ error: "id and company are required" }, { status: 400 });
  }
  const pool = await db();
  const known = await pool.query("SELECT 1 FROM companies WHERE code = $1", [body.company]);
  if (known.rowCount === 0) {
    return NextResponse.json({ error: "Unknown company" }, { status: 400 });
  }
  const updated = await pool.query<{ tab_key: string; row_hash: string }>(
    `UPDATE exim_records SET company_code = $2
      WHERE id = $1 AND company_code IS NOT NULL
      RETURNING tab_key, row_hash`,
    [body.id, body.company],
  );
  if (updated.rowCount === 0) {
    return NextResponse.json({ error: "Record not found, or it is shared master data" }, { status: 404 });
  }
  const { tab_key, row_hash } = updated.rows[0];
  await pool.query(
    `INSERT INTO company_overrides (tab_key, row_hash, company_code) VALUES ($1, $2, $3)
     ON CONFLICT (tab_key, row_hash) DO UPDATE SET company_code = $3`,
    [tab_key, row_hash, body.company],
  );
  return NextResponse.json({ ok: true });
}
