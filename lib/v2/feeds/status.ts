/**
 * What the scheduler and the /feeds page need: per feed and company the last run, ok/failed,
 * counts and when the next run is due; per IEC whether a portal login is needed and whom to alert.
 */
import { db } from "@/lib/db";
import { smartsheetConfigured } from "./smartsheet";

export const FEEDS = [
  { key: "erp", label: "ERP (Vikas's sheet)", schedule: "Twice a day: 08:00 and 14:00 IST", hours: [8, 14] },
  { key: "dgft", label: "DGFT", schedule: "Daily: 09:00 IST (after the collector's morning fetch)", hours: [9] },
  { key: "icegate", label: "ICEGATE", schedule: "Daily: 09:00 IST (after the collector's morning fetch)", hours: [9] },
  { key: "smartsheet", label: "Smartsheet LC & BG", schedule: "Daily: 08:30 IST", hours: [8.5] },
] as const;
export type FeedName = (typeof FEEDS)[number]["key"];

/** The next scheduled time after now, from the hours of the day (IST). */
export function nextRun(hours: readonly number[], now = new Date()): Date {
  const istNow = new Date(now.getTime() + 5.5 * 3_600_000);
  const dayStartIst = Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate());
  for (let d = 0; d < 2; d++) {
    for (const h of [...hours].sort((a, b) => a - b)) {
      const t = dayStartIst + d * 86_400_000 + h * 3_600_000 - 5.5 * 3_600_000;
      if (t > now.getTime()) return new Date(t);
    }
  }
  return new Date(now.getTime() + 86_400_000);
}

export interface FeedRunRow {
  id: number;
  feed: string;
  company_code: string | null;
  started_at: Date;
  finished_at: Date | null;
  ok: boolean | null;
  counts: Record<string, unknown>;
  error: string | null;
}

export interface FeedStatus {
  feed: string;
  label: string;
  company: string | null;
  schedule: string;
  nextRun: string;
  lastRun: FeedRunRow | null;
  lastOk: Date | null;
  /** Hours since the last good run; null when never. */
  ageHours: number | null;
  stale: boolean;
  note?: string;
}

export interface IecStatus {
  company: string;
  name: string;
  iec: string;
  portal: string;
  state: string;
  since: Date | null;
  needsLogin: boolean;
  note: string;
  alertPerson: string;
  alertEmail: string;
}

export interface FeedAlert {
  type: "run-failed" | "stale" | "login-needed" | "not-configured";
  feed: string;
  company: string | null;
  iec?: string;
  alertPerson?: string;
  alertEmail?: string;
  message: string;
}

const STALE_HOURS: Record<string, number> = { erp: 14, dgft: 26, icegate: 26, smartsheet: 26 };

export async function recentRuns(limit = 200): Promise<FeedRunRow[]> {
  const pool = await db();
  const { rows } = await pool.query<FeedRunRow & { id: string }>(
    "SELECT id, feed, company_code, started_at, finished_at, ok, counts, error FROM feed_runs ORDER BY id DESC LIMIT $1",
    [limit],
  );
  return rows.map((r) => ({ ...r, id: Number(r.id) }));
}

export async function getFeedStatus(now = new Date()): Promise<{ feeds: FeedStatus[]; iecs: IecStatus[]; alerts: FeedAlert[]; openReviews: number }> {
  const pool = await db();
  const [{ rows: last }, { rows: lastOk }, { rows: companies }, { rows: sessions }, { rows: rev }] = await Promise.all([
    pool.query<FeedRunRow & { id: string }>(
      `SELECT DISTINCT ON (feed, coalesce(company_code, '')) id, feed, company_code, started_at, finished_at, ok, counts, error
         FROM feed_runs ORDER BY feed, coalesce(company_code, ''), id DESC`,
    ),
    pool.query<{ feed: string; company_code: string | null; at: Date }>(
      "SELECT feed, company_code, max(finished_at) AS at FROM feed_runs WHERE ok GROUP BY 1, 2",
    ),
    pool.query<{ code: string; name: string; iec: string; portal_person: string; portal_email: string }>(
      "SELECT code, name, iec, portal_person, portal_email FROM companies ORDER BY sort, code",
    ),
    pool.query<{ portal: string; company_code: string; state: string; state_since: Date; note: string; nominated_person: string; nominated_contact: string }>(
      "SELECT portal, company_code, state, state_since, note, nominated_person, nominated_contact FROM fetch_sessions",
    ),
    pool.query<{ n: string }>("SELECT count(*) AS n FROM feed_review WHERE decision IS NULL"),
  ]);

  const feeds: FeedStatus[] = [];
  const alerts: FeedAlert[] = [];
  for (const f of FEEDS) {
    // ERP and Smartsheet run once for all companies; DGFT and ICEGATE per company (IEC).
    const perCompany = f.key === "dgft" || f.key === "icegate";
    const targets: (string | null)[] = perCompany ? companies.map((c) => c.code) : [null];
    for (const company of targets) {
      const run = last.find((r) => r.feed === f.key && (r.company_code ?? null) === company);
      const okAt = lastOk.find((r) => r.feed === f.key && (r.company_code ?? null) === company)?.at ?? null;
      const ageHours = okAt ? Math.round(((now.getTime() - okAt.getTime()) / 3_600_000) * 10) / 10 : null;
      const stale = ageHours !== null && ageHours > STALE_HOURS[f.key];
      if (perCompany && !run && !companies.find((c) => c.code === company)?.iec) continue; // no IEC yet, nothing to fetch
      const status: FeedStatus = {
        feed: f.key,
        label: f.label,
        company,
        schedule: f.schedule,
        nextRun: nextRun(f.hours, now).toISOString(),
        lastRun: run ? { ...run, id: Number(run.id) } : null,
        lastOk: okAt,
        ageHours,
        stale,
      };
      if (f.key === "smartsheet" && !smartsheetConfigured()) {
        status.note = "Not configured: SMARTSHEET_TOKEN and SMARTSHEET_LC_BG_SHEET_ID are not set.";
        alerts.push({ type: "not-configured", feed: f.key, company, message: status.note });
      }
      feeds.push(status);
      const co = companies.find((c) => c.code === company);
      if (run && run.ok === false) {
        alerts.push({
          type: "run-failed",
          feed: f.key,
          company,
          iec: co?.iec,
          alertPerson: co?.portal_person,
          alertEmail: co?.portal_email,
          message: `${f.label}${company ? ` for ${company}` : ""} failed: ${run.error ?? "no error text"}`,
        });
      }
      if (stale) alerts.push({ type: "stale", feed: f.key, company, message: `${f.label}${company ? ` for ${company}` : ""}: last good run ${ageHours} hours ago (limit ${STALE_HOURS[f.key]}).` });
    }
  }

  const iecs: IecStatus[] = [];
  for (const co of companies) {
    for (const portal of ["dgft", "icegate"]) {
      const s = sessions.find((x) => x.portal === portal && x.company_code === co.code);
      if (!s && !co.iec) continue;
      // M1 (companies.portal_person / portal_email) first; the v1 fetch nominee as a fallback.
      const alertPerson = co.portal_person || s?.nominated_person || "";
      const alertEmail = co.portal_email || s?.nominated_contact || "";
      const needsLogin = s?.state === "login-needed";
      iecs.push({
        company: co.code,
        name: co.name,
        iec: co.iec,
        portal,
        state: s?.state ?? "unknown",
        since: s?.state_since ?? null,
        needsLogin,
        note: s?.note ?? "",
        alertPerson,
        alertEmail,
      });
      if (needsLogin) {
        alerts.push({
          type: "login-needed",
          feed: portal,
          company: co.code,
          iec: co.iec,
          alertPerson,
          alertEmail,
          message: `${portal.toUpperCase()} login needed for ${co.code} (IEC ${co.iec || "not entered"}): ask ${alertPerson || alertEmail || "the nominated person (not set in M1 yet)"} to log in once in the office browser.`,
        });
      }
    }
  }
  return { feeds, iecs, alerts, openReviews: Number(rev[0]?.n ?? 0) };
}
