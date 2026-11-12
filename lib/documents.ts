import { db } from "./db";
import { normalizeKey } from "./keys";
import { KEY_COLUMN, tabByKey, tabLabel, type KeyKind } from "./tabs";

export interface DocumentLink {
  label: string;
  /** Dashboard name of the sheet tab the link was found in. */
  source: string;
  sourceTab: string;
  url: string;
}

const UPLOADS_TAB = "form-responses";

/** Sheet columns that hold a Drive link, per tab. The uploads tab is read differently, below. */
const LINK_COLUMNS: Record<string, { column: string; label: string }[]> = {
  "all-application": [
    { column: "LINK OF FILE", label: "Application" },
    { column: "DGFT DEFICIENCY COPY", label: "DGFT deficiency copy" },
  ],
  "inv-letter": [{ column: "APPLICATION LINK", label: "Invalidation letter" }],
  "icegate-boe": [{ column: "LINK OF BE", label: "Bill of entry copy" }],
  "icegate-sb": [{ column: "LINK OF SB", label: "Shipping bill copy" }],
};

const DOCUMENT_TABS = [...Object.keys(LINK_COLUMNS), UPLOADS_TAB];

/** Which key an uploaded document's own number is, going by its "Type of document". */
const UPLOAD_TYPE: Partial<Record<KeyKind, RegExp>> = {
  be: /BOE|BILL OF ENTRY/i,
  sb: /SHIPPING|^SB$/i,
};

const urlsIn = (cell: string): string[] => cell.match(/https?:\/\/[^\s,;]+/gi) ?? [];

const sourceName = (tabKey: string) => {
  const tab = tabByKey(tabKey);
  return tab ? tabLabel(tab) : tabKey;
};

/**
 * Every document link the sheet holds for one licence, ARN, bill of entry or
 * shipping bill, each URL once. `value` is the normalised key, as in /link URLs.
 */
export async function getDocuments(kind: KeyKind, value: string): Promise<DocumentLink[]> {
  const pool = await db();
  // Uploads are matched in code as well: a shipping bill or bill of entry uploaded
  // through the form is keyed by its document number, which the sync does not index.
  const { rows } = await pool.query<{ tab_key: string; key: string | null; data: string[]; columns: string[] }>(
    `SELECT r.tab_key, r.${KEY_COLUMN[kind]} AS key, r.data, t.columns
       FROM exim_records r JOIN exim_tabs t ON t.tab_key = r.tab_key
      WHERE r.tab_key = ANY($2::text[]) AND (r.${KEY_COLUMN[kind]} = $1 OR r.tab_key = $3)
      ORDER BY array_position($2::text[], r.tab_key), r.row_no`,
    [value, DOCUMENT_TABS, UPLOADS_TAB],
  );

  const seen = new Set<string>();
  const out: DocumentLink[] = [];
  const add = (tabKey: string, label: string, cell: string) => {
    for (const url of urlsIn(cell)) {
      if (seen.has(url)) continue;
      seen.add(url);
      out.push({ label, source: sourceName(tabKey), sourceTab: tabKey, url });
    }
  };

  for (const row of rows) {
    const cell = (name: string) => {
      const i = row.columns.findIndex((c) => c.toUpperCase() === name.toUpperCase());
      return i === -1 ? "" : (row.data[i] ?? "").trim();
    };

    if (row.tab_key === UPLOADS_TAB) {
      const type = cell("Type of document");
      const number = cell("DOCMENTS NUMBER");
      const byNumber =
        kind !== "licence" &&
        (UPLOAD_TYPE[kind]?.test(type) ?? true) &&
        normalizeKey(kind, number) === value;
      if (row.key !== value && !byNumber) continue;
      const label = ["Uploaded", type || "document", number].filter(Boolean).join(" ");
      // The link sits in a column the form left unnamed ("Column 5"), so take any link in the row.
      for (const c of row.data) add(row.tab_key, label, c ?? "");
      continue;
    }

    for (const { column, label } of LINK_COLUMNS[row.tab_key] ?? []) {
      const link = cell(column);
      if (!link) continue;
      let full = label;
      if (row.tab_key === "all-application" && column === "LINK OF FILE") {
        const arn = cell("APPLICATION NUMBER");
        full = `${label} ${link.includes("/folders/") ? "folder" : "file"}${arn ? ` (ARN ${arn})` : ""}`;
      } else if (row.tab_key === "inv-letter") {
        const party = cell("PARTY NAME");
        full = party ? `${label} – ${party}` : label;
      }
      add(row.tab_key, full, link);
    }
  }
  return out;
}

export const APPLICATION_FOLDER_KEY = "application_folder_url";

/** A stored setting; "" when it has not been set. */
export async function getSetting(key: string): Promise<string> {
  const pool = await db();
  const { rows } = await pool.query<{ value: string }>(
    "SELECT value FROM exim_settings WHERE key = $1",
    [key],
  );
  return rows[0]?.value ?? "";
}

export async function saveSetting(key: string, value: string): Promise<void> {
  const pool = await db();
  await pool.query(
    `INSERT INTO exim_settings (key, value) VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [key, value],
  );
}
