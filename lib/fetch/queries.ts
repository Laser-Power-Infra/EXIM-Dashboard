import { db } from "@/lib/db";
import { ALL_COMPANIES, type Company } from "@/lib/queries";
import { FETCH_DATASETS, PORTALS, type Portal } from "./datasets";
import type { SessionState } from "./ingest";

/** A dataset with no successful fetch for this long is stale: the daily fetch was missed. */
export const STALE_HOURS = 26;
const STALE_MS = STALE_HOURS * 60 * 60 * 1000;

// fetch tables always carry a company, so "ALL" is the only special case.
const COMPANY = (param: number) => `($${param} = '${ALL_COMPANIES}' OR company_code = $${param})`;

export interface SessionRow {
  portal: Portal;
  company_code: string;
  nominated_person: string;
  nominated_contact: string;
  state: SessionState;
  state_since: Date;
  note: string;
}

export interface DatasetState {
  dataset: string;
  company_code: string;
  last_ok: Date | null;
  last_run: Date | null;
  last_run_ok: boolean | null;
  last_error: string | null;
  items: number;
}

export async function getSessions(): Promise<SessionRow[]> {
  const pool = await db();
  return (
    await pool.query<SessionRow>(
      `SELECT portal, company_code, nominated_person, nominated_contact, state, state_since, note
         FROM fetch_sessions`,
    )
  ).rows;
}

export async function getDatasetStates(): Promise<DatasetState[]> {
  const pool = await db();
  const { rows } = await pool.query<DatasetState & { items: string }>(
    `WITH runs AS (
       SELECT dataset, company_code,
              max(finished_at) FILTER (WHERE ok) AS last_ok,
              max(finished_at) AS last_run
         FROM fetch_runs GROUP BY dataset, company_code
     ), items AS (
       SELECT dataset, company_code, count(*) AS items FROM fetch_items GROUP BY dataset, company_code
     )
     SELECT COALESCE(r.dataset, i.dataset) AS dataset,
            COALESCE(r.company_code, i.company_code) AS company_code,
            r.last_ok, r.last_run, COALESCE(i.items, 0) AS items,
            l.ok AS last_run_ok, l.error AS last_error
       FROM runs r
       FULL JOIN items i ON i.dataset = r.dataset AND i.company_code = r.company_code
       LEFT JOIN LATERAL (
         SELECT ok, error FROM fetch_runs f
          WHERE f.dataset = r.dataset AND f.company_code = r.company_code
          ORDER BY f.finished_at DESC NULLS LAST, f.id DESC LIMIT 1
       ) l ON true`,
  );
  return rows.map((r) => ({ ...r, items: Number(r.items) }));
}

export const isStale = (lastOk: Date | null, now = Date.now()): boolean =>
  lastOk !== null && now - lastOk.getTime() > STALE_MS;

export interface RunRow {
  id: string;
  portal: string;
  dataset: string;
  company_code: string;
  started_at: Date;
  finished_at: Date | null;
  ok: boolean | null;
  rows_received: number;
  rows_new: number;
  rows_changed: number;
  rows_skipped: number;
  error: string | null;
  source: string;
}

export async function getRuns(company: string, limit = 1000): Promise<RunRow[]> {
  const pool = await db();
  return (
    await pool.query<RunRow>(
      `SELECT id, portal, dataset, company_code, started_at, finished_at, ok, rows_received,
              rows_new, rows_changed, rows_skipped, error, source
         FROM fetch_runs WHERE ${COMPANY(1)} ORDER BY id DESC LIMIT $2`,
      [company, limit],
    )
  ).rows;
}

export interface ItemRow {
  id: string;
  company_code: string;
  key: string;
  data: Record<string, string>;
  first_seen: Date;
  last_seen: Date;
  last_changed: Date;
}

export async function getItems(dataset: string, company: string): Promise<ItemRow[]> {
  const pool = await db();
  return (
    await pool.query<ItemRow>(
      `SELECT id, company_code, key, data, first_seen, last_seen, last_changed
         FROM fetch_items WHERE dataset = $1 AND ${COMPANY(2)} ORDER BY last_seen DESC, key`,
      [dataset, company],
    )
  ).rows;
}

export interface ChangeRow {
  changed_at: Date;
  dataset: string;
  company_code: string;
  key: string;
  field: string;
  old: string | null;
  new: string | null;
  run_id: string | null;
  source: string | null;
  /** Made by the most recent fetch of that dataset and company. */
  latest: boolean;
}

export async function getChanges(company: string, limit = 5000): Promise<ChangeRow[]> {
  const pool = await db();
  return (
    await pool.query<ChangeRow>(
      `WITH latest AS (
         SELECT dataset, company_code, max(id) AS run_id FROM fetch_runs WHERE ok GROUP BY 1, 2
       )
       SELECT c.changed_at, i.dataset, i.company_code, i.key, c.field, c.old, c.new, c.run_id,
              r.source, (l.run_id IS NOT NULL) AS latest
         FROM fetch_item_changes c
         JOIN fetch_items i ON i.id = c.item_id
         LEFT JOIN fetch_runs r ON r.id = c.run_id
         LEFT JOIN latest l ON l.run_id = c.run_id
        WHERE ${COMPANY(1).replace(/company_code/g, "i.company_code")}
        ORDER BY c.id DESC LIMIT $2`,
      [company, limit],
    )
  ).rows;
}

export interface FetchAlert {
  type: "login-needed" | "run-failed" | "stale";
  portal: string;
  company: string;
  iec: string;
  dataset?: string;
  since: string;
  nominatedPerson: string;
  nominatedContact: string;
  message: string;
}

const datasetLabel = (key: string) => FETCH_DATASETS.find((d) => d.key === key)?.label ?? key;
const portalLabel = (key: string) => PORTALS.find((p) => p.key === key)?.label ?? key;

/** What a scheduler should mail or WhatsApp: logins needed, failed runs, stale datasets. */
export async function getAlerts(companies: Company[], now = new Date()): Promise<FetchAlert[]> {
  const pool = await db();
  const [sessions, states, failed] = await Promise.all([
    getSessions(),
    getDatasetStates(),
    pool.query<RunRow>(
      // A failure already followed by a successful fetch of the same data needs no one.
      `SELECT f.id, f.portal, f.dataset, f.company_code, f.started_at, f.finished_at, f.error, f.source
         FROM fetch_runs f
        WHERE f.ok = false AND f.finished_at > $1::timestamptz - interval '24 hours'
          AND NOT EXISTS (
            SELECT 1 FROM fetch_runs s
             WHERE s.ok AND s.dataset = f.dataset AND s.company_code = f.company_code AND s.id > f.id)
        ORDER BY f.id DESC`,
      [now],
    ),
  ]);
  const iecOf = new Map(companies.map((c) => [c.code, c.iec]));
  const nominee = (portal: string, company: string) => {
    const s = sessions.find((x) => x.portal === portal && x.company_code === company);
    return { nominatedPerson: s?.nominated_person ?? "", nominatedContact: s?.nominated_contact ?? "" };
  };
  const who = (n: { nominatedPerson: string }) => n.nominatedPerson || "the nominated person (not set yet)";
  const alerts: FetchAlert[] = [];

  for (const s of sessions.filter((x) => x.state === "login-needed")) {
    const n = nominee(s.portal, s.company_code);
    alerts.push({
      type: "login-needed",
      portal: s.portal,
      company: s.company_code,
      iec: iecOf.get(s.company_code) ?? "",
      since: s.state_since.toISOString(),
      ...n,
      message: `${portalLabel(s.portal)} login needed for ${s.company_code}: ask ${who(n)} to log in once in the office browser.${s.note ? ` (${s.note})` : ""}`,
    });
  }
  for (const f of failed.rows) {
    const n = nominee(f.portal, f.company_code);
    alerts.push({
      type: "run-failed",
      portal: f.portal,
      company: f.company_code,
      iec: iecOf.get(f.company_code) ?? "",
      dataset: f.dataset,
      since: (f.finished_at ?? f.started_at).toISOString(),
      ...n,
      message: `${datasetLabel(f.dataset)} fetch failed for ${f.company_code}: ${f.error ?? "no error text"}`,
    });
  }
  for (const d of states.filter((x) => isStale(x.last_ok, now.getTime()))) {
    const portal = FETCH_DATASETS.find((x) => x.key === d.dataset)?.portal ?? "";
    const n = nominee(portal, d.company_code);
    const hours = Math.floor((now.getTime() - d.last_ok!.getTime()) / 3_600_000);
    alerts.push({
      type: "stale",
      portal,
      company: d.company_code,
      iec: iecOf.get(d.company_code) ?? "",
      dataset: d.dataset,
      since: d.last_ok!.toISOString(),
      ...n,
      message: `${datasetLabel(d.dataset)} for ${d.company_code} was last fetched ${hours} hours ago (limit ${STALE_HOURS}).`,
    });
  }
  return alerts;
}
