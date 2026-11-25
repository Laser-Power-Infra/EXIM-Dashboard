import type { Pool, PoolClient } from "pg";
import { db } from "@/lib/db";

/** Anything that can run a query: the pool, or a client inside a transaction (tests roll back). */
export type Queryable = Pick<Pool | PoolClient, "query">;

export const ALL = "ALL";

export async function pool(q?: Queryable): Promise<Queryable> {
  return q ?? (await db());
}

/** `company_code = $n` or TRUE for all companies. Push the arg yourself when it is not ALL. */
export function companyFilter(company: string, args: unknown[], column = "company_code"): string {
  if (!company || company === ALL) return "TRUE";
  args.push(company);
  return `${column} = $${args.length}`;
}

/** pg returns numeric as text; this turns it into a number (null stays null). */
export const num = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : Number(v));

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-11-25" -> "25-Nov-2026" (Section 5: dates shown DD-MMM-YYYY). */
export function showDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}-${MONTHS[Number(m[2]) - 1]}-${m[1]}` : iso;
}

/** Indian grouping, no decimals beyond 2. */
export function showNum(v: number | null | undefined, digits = 0): string {
  if (v === null || v === undefined || Number.isNaN(v)) return "";
  return v.toLocaleString("en-IN", { maximumFractionDigits: digits, minimumFractionDigits: 0 });
}

/** Days left as words: "5 days overdue", "today", "in 12 days". */
export function showDaysLeft(days: number | null): string {
  if (days === null) return "";
  if (days < 0) return `${-days} day${days === -1 ? "" : "s"} overdue`;
  if (days === 0) return "Due today";
  return `In ${days} day${days === 1 ? "" : "s"}`;
}

/** Module screen paths (owned by the module screens agent). */
export const MODULE_PATHS = {
  dgft_applications: "applications",
  authorisations: "authorisations",
  invalidation_letters: "invalidation",
  bills_of_entry: "bills-of-entry",
  shipping_bills: "shipping-bills",
  benefit_claims: "benefits",
  scrips: "scrips",
  realisations: "realisation",
  compliance_items: "compliance",
  documents: "documents",
} as const;
