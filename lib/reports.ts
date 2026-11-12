import { db } from "./db";

/** Dashboard sections a Power BI report can belong to. "All" shows everywhere. */
export const REPORT_AREAS = [
  "Licences and applications",
  "Imports",
  "Exports",
  "Realisation and incentives",
  "ERP / payments / LC and BG",
  "Clearing expenses",
  "All",
] as const;
export type ReportArea = (typeof REPORT_AREAS)[number];

export interface ReportLink {
  key: string;
  name: string;
  covers: string;
  area: string;
  /** "" until someone pastes the Power BI link. */
  url: string;
  updated_by: string | null;
  updated_at: Date | null;
}

const FIELDS = "key, name, covers, area, url, updated_by, updated_at";

export async function getReports(): Promise<ReportLink[]> {
  const pool = await db();
  return (await pool.query<ReportLink>(`SELECT ${FIELDS} FROM exim_report_links ORDER BY sort, name`))
    .rows;
}

/** Reports of one dashboard area that have a link, plus the ones marked "All". */
export async function getReportsForArea(area: ReportArea): Promise<ReportLink[]> {
  const pool = await db();
  return (
    await pool.query<ReportLink>(
      `SELECT ${FIELDS} FROM exim_report_links
        WHERE url <> '' AND (area = $1 OR area = 'All') ORDER BY sort, name`,
      [area],
    )
  ).rows;
}

/**
 * A pasted link as it will be stored: "" clears it, null means it is not an
 * https:// address. Shared by the report links and the Drive folder setting.
 */
export function cleanHttpsUrl(raw: string): string | null {
  const v = raw.trim();
  if (v === "") return "";
  if (v.length > 2000 || /\s/.test(v) || !/^https:\/\//i.test(v)) return null;
  try {
    const url = new URL(v);
    return url.protocol === "https:" && url.hostname.includes(".") ? v : null;
  } catch {
    return null;
  }
}

/** False when no report has this key. */
export async function saveReportUrl(key: string, url: string, by: string | null): Promise<boolean> {
  const pool = await db();
  const done = await pool.query(
    "UPDATE exim_report_links SET url = $2, updated_by = $3, updated_at = now() WHERE key = $1",
    [key, url, by],
  );
  return (done.rowCount ?? 0) > 0;
}
