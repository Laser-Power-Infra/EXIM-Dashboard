import { db } from "@/lib/db";
import { loadTab } from "@/lib/records";
import { normalizeItemKey } from "./datasets";
import { parseAnyDate } from "./compare";
import { FetchInputError } from "./ingest";

/**
 * The documents a one-by-one public lookup should ask about: ICEGATE's public
 * shipping bill enquiry answers one bill at a time (port + number + date) and
 * has no list by IEC, so the list comes from the company's own sheet.
 */
export interface Target {
  key: string;
  /** YYYY-MM-DD */
  date: string;
  /** ICEGATE location code, e.g. INJIGB */
  port: string;
}

// Where the sheet keeps a shipping bill's number, date and port. The register
// ("shipping-bill") is second: it fills in bills the ICEGATE tab does not have yet.
const SB_SOURCES = [
  { tab: "icegate-sb", date: "SB Date", port: "Location" },
  { tab: "shipping-bill", date: "SHIPPING BILL DATE", port: "PORT OF LDG. CODE" },
];

const PORT = /^IN[A-Z0-9]{4}$/;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export interface TargetQuery {
  dataset: string;
  company: string;
  /** Only documents dated on or after this day. */
  from: string;
  /** Leave out bills whose EGM is already on record: nothing changes on them any more. */
  skipDone: boolean;
}

export async function getTargets(q: TargetQuery): Promise<{ targets: Target[]; skippedDone: number; noPort: number }> {
  if (q.dataset !== "icegate-sb") {
    throw new FetchInputError(
      `No public lookup list for "${q.dataset}". Only icegate-sb has one: ICEGATE's public bill of entry enquiry answers "auth error" without a login.`,
    );
  }
  const fromMs = parseAnyDate(q.from);
  if (fromMs === null) throw new FetchInputError(`from is not a date: "${q.from}". Use YYYY-MM-DD.`);

  const found = new Map<string, Target>();
  let noPort = 0;
  for (const src of SB_SOURCES) {
    const tab = await loadTab(src.tab, q.company);
    for (const r of tab.records) {
      // A shared row (no company) could belong to anyone: ask only about the company's own bills.
      if (r.company !== q.company) continue;
      const key = r.sbNo ?? normalizeItemKey("sb", r.get("SB No.") || r.get("SHIPPING BILL NO."));
      if (!key || found.has(key)) continue;
      const ms = parseAnyDate(r.get(src.date));
      if (ms === null || ms < fromMs) continue;
      const port = r.get(src.port).trim().toUpperCase();
      if (!PORT.test(port)) {
        noPort++;
        continue;
      }
      found.set(key, { key, date: iso(ms), port });
    }
  }

  let skippedDone = 0;
  if (q.skipDone && found.size) {
    const pool = await db();
    const { rows } = await pool.query<{ key: string }>(
      `SELECT key FROM fetch_items
        WHERE dataset = $1 AND company_code = $2 AND key = ANY($3) AND COALESCE(data->>'egm_no', '') <> ''`,
      [q.dataset, q.company, [...found.keys()]],
    );
    for (const { key } of rows) {
      if (found.delete(key)) skippedDone++;
    }
  }

  const targets = [...found.values()].sort((a, b) => b.date.localeCompare(a.date) || a.key.localeCompare(b.key));
  return { targets, skippedDone, noPort };
}
