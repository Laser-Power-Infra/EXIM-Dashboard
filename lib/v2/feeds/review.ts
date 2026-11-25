/**
 * The review list: fetched values that differ from a checked (or app-edited) value.
 * Accept writes the fetched value through withUser, so the audit log records who accepted it;
 * Reject leaves the record as it is and the same fetched value is not raised again.
 */
import { db } from "@/lib/db";
import { withUser } from "@/lib/v2/tx";

/** Tables a feed may raise a review on, and the page that shows each record. */
export const REVIEW_TABLES: Record<string, { label: string; href: (id: number) => string }> = {
  m_items: { label: "M3 Item", href: (id) => `/masters/items?edit=${id}` },
  m_parties: { label: "M2 Party", href: (id) => `/masters/parties?edit=${id}` },
  dgft_applications: { label: "1 DGFT application", href: (id) => `/m/applications/${id}` },
  authorisations: { label: "2 Authorisation", href: (id) => `/m/authorisations/${id}` },
  invalidation_lines: { label: "3 Invalidation line", href: () => `/m/invalidation` },
  bills_of_entry: { label: "4 Bill of entry", href: (id) => `/m/bills-of-entry/${id}` },
  be_lines: { label: "4 BE line", href: () => `/m/bills-of-entry` },
  shipping_bills: { label: "5 Shipping bill", href: (id) => `/m/shipping-bills/${id}` },
  scrips: { label: "6 Scrip", href: (id) => `/m/benefits/${id}` },
  realisation_receipts: { label: "7 Receipt", href: () => `/m/realisation` },
  ebrcs: { label: "7 e-BRC", href: () => `/m/realisation` },
};

export interface ReviewRow {
  id: number;
  feed: string;
  company_code: string | null;
  entity_table: string;
  entity_id: number | null;
  key_value: string;
  field: string;
  app_value: string | null;
  fetched_value: string | null;
  found_at: Date;
  decision: string | null;
  decided_by: string | null;
  decided_at: Date | null;
}

export async function listReviews(opts: { open?: boolean; company?: string; limit?: number } = {}): Promise<ReviewRow[]> {
  const pool = await db();
  const where = [opts.open === false ? "decision IS NOT NULL" : "decision IS NULL"];
  const args: unknown[] = [];
  if (opts.company) {
    args.push(opts.company);
    where.push(`company_code = $${args.length}`);
  }
  args.push(opts.limit ?? 2000);
  const { rows } = await pool.query<ReviewRow & { id: string; entity_id: string | null }>(
    `SELECT id, feed, company_code, entity_table, entity_id, key_value, field, app_value, fetched_value, found_at, decision, decided_by, decided_at
       FROM feed_review WHERE ${where.join(" AND ")} ORDER BY ${opts.open === false ? "decided_at DESC" : "found_at DESC"}, id DESC LIMIT $${args.length}`,
    args,
  );
  return rows.map((r) => ({ ...r, id: Number(r.id), entity_id: r.entity_id === null ? null : Number(r.entity_id) }));
}

export class ReviewError extends Error {}

/** Accepts (writes the fetched value) or rejects one open review row, as `email`. */
export async function decideReview(id: number, decision: "accepted" | "rejected", email: string): Promise<ReviewRow> {
  return withUser(email, async (c) => {
    const { rows } = await c.query<ReviewRow>("SELECT * FROM feed_review WHERE id = $1 FOR UPDATE", [id]);
    const r = rows[0];
    if (!r) throw new ReviewError("No such review row.");
    if (r.decision) throw new ReviewError(`Already ${r.decision} by ${r.decided_by}.`);
    if (decision === "accepted") {
      if (!REVIEW_TABLES[r.entity_table] || r.entity_id === null) throw new ReviewError(`Values of ${r.entity_table} cannot be accepted from here.`);
      // The column must exist on the table; its type casts the text value back.
      const col = await c.query<{ data_type: string }>(
        "SELECT data_type FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1 AND column_name = $2",
        [r.entity_table, r.field],
      );
      const type = col.rows[0]?.data_type;
      if (!type || ["id", "company_code", "iec", "record_status", "checked_by", "checked_at", "created_by", "created_at"].includes(r.field)) {
        throw new ReviewError(`Field ${r.field} cannot be changed from the review list.`);
      }
      const cast = type === "numeric" ? "numeric" : type === "date" ? "date" : type === "integer" ? "int" : type === "bigint" ? "bigint" : "text";
      const upd = await c.query(`UPDATE "${r.entity_table}" SET "${r.field}" = $2::${cast} WHERE id = $1`, [r.entity_id, r.fetched_value]);
      if (!upd.rowCount) throw new ReviewError("The record no longer exists.");
    }
    const done = await c.query<ReviewRow>(
      "UPDATE feed_review SET decision = $2, decided_by = $3, decided_at = now() WHERE id = $1 RETURNING *",
      [id, decision, email],
    );
    return done.rows[0];
  });
}
