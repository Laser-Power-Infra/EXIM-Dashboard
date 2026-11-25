import type { PoolClient } from "pg";
import { db } from "@/lib/db";

/**
 * Runs fn in one transaction as `email`. The audit triggers (db/features/v2_core.sql) read the user
 * from set_config('exim.user'), so every change made through this is logged with who did it.
 * Any error rolls everything back.
 */
export async function withUser<T>(email: string, fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const pool = await db();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('exim.user', $1, true)", [email || "system"]);
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** A Postgres error turned into a sentence a user can act on (duplicate key, bad format, missing company). */
export function friendlyDbError(err: unknown): string {
  const e = err as { code?: string; constraint?: string; detail?: string; message?: string };
  if (e?.code === "23505") return `Already exists${e.detail ? `: ${e.detail.replace(/^Key /, "")}` : ""}.`;
  if (e?.code === "23514") {
    const c = e.constraint ?? "";
    if (c.includes("licence_no")) return "Licence no must be 10 digits (keep the leading zero).";
    if (c.includes("be_no")) return "BE no must be digits only.";
    if (c.includes("sb_no")) return "SB no must be digits only.";
    return `A value is not allowed (${c}).`;
  }
  if (e?.code === "23502") return e.message?.includes("Company") ? "Company is required." : `A required field is empty${e.detail ? ` (${e.detail})` : ""}.`;
  if (e?.code === "23503") return "A linked record does not exist (pick it from the list).";
  return e?.message ?? String(err);
}
