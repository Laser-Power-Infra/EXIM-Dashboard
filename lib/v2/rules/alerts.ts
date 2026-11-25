import { companyFilter, num, pool, type Queryable } from "./common";

/**
 * Section 6 alerts for every subject, worked out by the v2_alerts view (db/features/v2_rules.sql)
 * from the module tables and the M7 time limits.
 *   overdue = deadline passed; 30 = due within alert_near_days; 60 = due within alert_far_days
 *   (and after alert_near_days); later = further out; action = no deadline, to do now.
 */
export const BANDS = ["overdue", "30", "60", "action", "later"] as const;
export type Band = (typeof BANDS)[number];

export const BAND_LABELS: Record<Band, string> = {
  overdue: "Overdue",
  "30": "Due in 30 days",
  "60": "Due in 31 to 60 days",
  action: "To do now (no date)",
  later: "Later",
};

export interface Alert {
  subject: string;
  kind: string;
  company_code: string;
  ref: string;
  title: string;
  detail: string | null;
  due_on: string | null; // YYYY-MM-DD
  days_left: number | null;
  band: Band;
  link: string;
  /** false = the record is still awaiting check; it does not count in reports. */
  checked: boolean;
}

export interface AlertQuery {
  company?: string;
  /** Default: overdue, 30, 60 and action (everything except "later"). */
  bands?: Band[];
  /** "checked" (default, what counts), "unchecked" (awaiting check) or "all". */
  checked?: "checked" | "unchecked" | "all";
}

const BAND_ORDER = `CASE band WHEN 'overdue' THEN 0 WHEN '30' THEN 1 WHEN '60' THEN 2 WHEN 'action' THEN 3 ELSE 4 END`;

/** Overdue first, then the nearest deadline first. */
export async function getAlerts(opts: AlertQuery = {}, q?: Queryable): Promise<Alert[]> {
  const c = await pool(q);
  const args: unknown[] = [];
  const where = [companyFilter(opts.company ?? "ALL", args)];
  const bands = opts.bands?.length ? opts.bands : (["overdue", "30", "60", "action"] as Band[]);
  args.push(bands);
  where.push(`band = ANY($${args.length})`);
  if ((opts.checked ?? "checked") === "checked") where.push("checked");
  else if (opts.checked === "unchecked") where.push("NOT checked");
  const { rows } = await c.query(
    `SELECT subject, kind, company_code, ref, title, detail, to_char(due_on, 'YYYY-MM-DD') AS due_on,
            days_left, band, link, checked
       FROM v2_alerts WHERE ${where.join(" AND ")}
      ORDER BY ${BAND_ORDER}, due_on NULLS LAST, subject, ref`,
    args,
  );
  return rows.map((r) => ({ ...r, days_left: num(r.days_left) }));
}

export type BandCounts = Record<Band, number>;

/** How many alerts in each band (checked records only unless asked). */
export async function countAlerts(company = "ALL", checked: AlertQuery["checked"] = "checked", q?: Queryable): Promise<BandCounts> {
  const c = await pool(q);
  const args: unknown[] = [];
  const where = [companyFilter(company, args)];
  if (checked === "checked") where.push("checked");
  else if (checked === "unchecked") where.push("NOT checked");
  const { rows } = await c.query<{ band: Band; n: string }>(
    `SELECT band, count(*) AS n FROM v2_alerts WHERE ${where.join(" AND ")} GROUP BY band`,
    args,
  );
  const out = Object.fromEntries(BANDS.map((b) => [b, 0])) as BandCounts;
  for (const r of rows) out[r.band] = Number(r.n);
  return out;
}

/** Parses ?band=30|60|overdue|action|later|all (comma separated allowed). */
export function parseBands(raw: string | null): Band[] | null {
  if (!raw) return null;
  if (raw === "all") return [...BANDS];
  const picked = raw.split(",").map((s) => s.trim().toLowerCase());
  const bad = picked.filter((b) => !(BANDS as readonly string[]).includes(b));
  if (bad.length) throw new Error(`Unknown band "${bad.join(", ")}". Use overdue, 30, 60, action, later or all.`);
  return picked as Band[];
}
