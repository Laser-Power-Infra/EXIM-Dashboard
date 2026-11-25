import { parseDate } from "@/lib/values";
import { ALL, pool, type Queryable } from "./common";

/** Portal and sheet dates come in many spellings; this gives YYYY-MM-DD (or the text as it was). */
export function isoDate(raw: string): string {
  const v = (raw ?? "").trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10);
  const t = v ? parseDate(v) : null;
  return t === null ? v : new Date(t).toISOString().slice(0, 10);
}

/**
 * Section 5 daily "pending entry" list (replaces the MASTER SHEET):
 *  - BE / SB found on ICEGATE (portal fetch, and the sheet's ICEGATE tabs) but missing in the app,
 *  - licences found on DGFT but missing in the app,
 *  - licences with no export / import lines (EPCG: no capital goods),
 *  - invalidation letters with no PO on any line,
 *  - records awaiting check, per module,
 *  - records whose status needs a proof document that is not attached (entry rule 7),
 *  - open migration exceptions (count).
 * Every row says where to fix it.
 */

export const PENDING_SECTIONS = [
  { key: "be_missing", title: "Bills of entry on ICEGATE, missing in the app", fix: "Add the bill of entry" },
  { key: "sb_missing", title: "Shipping bills on ICEGATE, missing in the app", fix: "Add the shipping bill" },
  { key: "licence_missing", title: "Licences on DGFT, missing in the app", fix: "Add the authorisation" },
  { key: "licence_no_lines", title: "Licences with no export or import lines", fix: "Add the lines" },
  { key: "letter_no_po", title: "Invalidation letters with no PO", fix: "Add the PO on the lines" },
  { key: "awaiting_check", title: "Records awaiting check", fix: "Check the record" },
  { key: "status_no_proof", title: "Status without its proof document", fix: "Attach the document" },
] as const;
export type PendingSection = (typeof PENDING_SECTIONS)[number]["key"];

export interface PendingRow {
  section: PendingSection;
  company_code: string;
  module: string;
  ref: string;
  date: string;
  detail: string;
  link: string;
}

export interface PendingReport {
  rows: PendingRow[];
  counts: Record<PendingSection, number>;
  /** Rows not listed because a section is very long (counts are still complete). */
  truncated: Record<PendingSection, number>;
  migrationExceptionsOpen: number;
  total: number;
}

/** Rows listed per section; counts are always complete. */
const LIST_LIMIT = 2000;

const digits = (col: string) => `nullif(ltrim(regexp_replace(coalesce(${col}, ''), '[^0-9]', '', 'g'), '0'), '')`;
const enc = (col: string) => `replace(replace(${col}, '&', '%26'), ' ', '%20')`;

/** Record tables with a record_status, their module path and how to name a record. */
const CHECK_TABLES: { table: string; module: string; label: string; ref: string; date: string }[] = [
  { table: "dgft_applications", module: "applications", label: "DGFT application", ref: "arn", date: "applied_on" },
  { table: "authorisations", module: "authorisations", label: "Authorisation", ref: "licence_no", date: "issued_on" },
  { table: "invalidation_letters", module: "invalidation", label: "Invalidation letter", ref: "arn", date: "issued_on" },
  { table: "bills_of_entry", module: "bills-of-entry", label: "Bill of entry", ref: "be_no", date: "be_date" },
  { table: "shipping_bills", module: "shipping-bills", label: "Shipping bill", ref: "sb_no", date: "sb_date" },
  { table: "benefit_claims", module: "benefits", label: "Benefit claim", ref: "sb_no || ' ' || benefit", date: "claimed_on" },
  { table: "scrips", module: "scrips", label: "Scrip", ref: "scrip_no", date: "issued_on" },
  { table: "realisations", module: "realisation", label: "Realisation", ref: "sb_no || coalesce(' / ' || invoice_no, '')", date: "due_on" },
  { table: "compliance_items", module: "compliance", label: "Compliance item", ref: "kind || ' ' || coalesce(nullif(title, ''), arn, licence_no, '')", date: "received_on" },
];

/** Status list (M8) of each record table, for entry rule 7. */
const STATUS_TABLES: { table: string; module: string; list: string; ref: string }[] = [
  { table: "dgft_applications", module: "applications", list: "'application'", ref: "arn" },
  { table: "authorisations", module: "authorisations", list: "CASE WHEN t.auth_type = 'EPCG' THEN 'epcg' ELSE 'aa' END", ref: "licence_no" },
  { table: "invalidation_letters", module: "invalidation", list: "'invalidation'", ref: "arn" },
  { table: "bills_of_entry", module: "bills-of-entry", list: "'be'", ref: "be_no" },
  { table: "shipping_bills", module: "shipping-bills", list: "'sb'", ref: "sb_no" },
  { table: "benefit_claims", module: "benefits", list: "lower(t.benefit)", ref: "sb_no || ' ' || benefit" },
  { table: "realisations", module: "realisation", list: "'brc'", ref: "sb_no" },
  { table: "compliance_items", module: "compliance", list: "CASE t.kind WHEN 'DEFICIENCY' THEN 'deficiency' WHEN 'AEO' THEN 'aeo' WHEN 'CE_CERTIFICATE' THEN 'ce_certificate' WHEN 'CLOSURE' THEN 'closure' END", ref: "kind || ' ' || coalesce(nullif(title, ''), arn, licence_no, '')" },
];

/** The company is always $1 (no parameter at all for ALL). */
const companyArgs = (company: string): unknown[] => (company && company !== ALL ? [company] : []);

function sectionSql(company: string): Record<PendingSection, string> {
  const co = (col = "company_code") => (company && company !== ALL ? `${col} = $1` : "TRUE");
  // Every select returns: company_code, module, ref, date (text), detail, link
  return {
    be_missing: `
      WITH found AS (
        SELECT f.company_code, f.key AS be_no, coalesce(f.data->>'be_date', '') AS dt, 'ICEGATE fetch' AS src
          FROM fetch_items f WHERE f.dataset = 'icegate-boe' AND ${co("f.company_code")}
        UNION ALL
        SELECT r.company_code, r.be_no, coalesce(r.data->>(SELECT (x.ord - 1)::int FROM exim_tabs t, jsonb_array_elements_text(t.columns) WITH ORDINALITY x(name, ord)
                                                         WHERE t.tab_key = 'icegate-boe' AND upper(x.name) = 'BE DATE' LIMIT 1), ''),
               'Sheet: MASTER-ICEGATE-BOE'
          FROM exim_records r WHERE r.tab_key = 'icegate-boe' AND r.be_no IS NOT NULL AND r.company_code IS NOT NULL AND ${co("r.company_code")}
      ), one AS (
        SELECT DISTINCT ON (${digits("be_no")}) company_code, be_no, dt, string_agg(src, ', ') OVER (PARTITION BY ${digits("be_no")}) AS srcs
          FROM found WHERE ${digits("be_no")} IS NOT NULL ORDER BY ${digits("be_no")}, src
      )
      SELECT o.company_code, 'bills-of-entry' AS module, o.be_no AS ref, o.dt AS date, 'Found in ' || o.srcs AS detail,
             '/m/bills-of-entry/new?be_no=' || ${enc("regexp_replace(o.be_no, '[^0-9]', '', 'g')")} || '&company=' || o.company_code AS link
        FROM one o
       WHERE NOT EXISTS (SELECT 1 FROM bills_of_entry b WHERE ${digits("b.be_no")} = ${digits("o.be_no")})`,
    sb_missing: `
      WITH found AS (
        SELECT f.company_code, f.key AS sb_no, coalesce(f.data->>'sb_date', '') AS dt, 'ICEGATE fetch' AS src
          FROM fetch_items f WHERE f.dataset = 'icegate-sb' AND ${co("f.company_code")}
        UNION ALL
        SELECT r.company_code, r.sb_no, coalesce(r.data->>(SELECT (x.ord - 1)::int FROM exim_tabs t, jsonb_array_elements_text(t.columns) WITH ORDINALITY x(name, ord)
                                                         WHERE t.tab_key = 'icegate-sb' AND upper(x.name) = 'SB DATE' LIMIT 1), ''),
               'Sheet: MASTER-ICEGATE-SB'
          FROM exim_records r WHERE r.tab_key = 'icegate-sb' AND r.sb_no IS NOT NULL AND r.company_code IS NOT NULL AND ${co("r.company_code")}
      ), one AS (
        SELECT DISTINCT ON (${digits("sb_no")}) company_code, sb_no, dt, string_agg(src, ', ') OVER (PARTITION BY ${digits("sb_no")}) AS srcs
          FROM found WHERE ${digits("sb_no")} IS NOT NULL ORDER BY ${digits("sb_no")}, src
      )
      SELECT o.company_code, 'shipping-bills', o.sb_no, o.dt, 'Found in ' || o.srcs,
             '/m/shipping-bills/new?sb_no=' || ${enc("regexp_replace(o.sb_no, '[^0-9]', '', 'g')")} || '&company=' || o.company_code
        FROM one o
       WHERE NOT EXISTS (SELECT 1 FROM shipping_bills s WHERE ${digits("s.sb_no")} = ${digits("o.sb_no")})`,
    licence_missing: `
      SELECT f.company_code, 'authorisations', f.key, coalesce(f.data->>'issue_date', ''),
             concat_ws(' · ', 'Found on DGFT', nullif(f.data->>'scheme', ''), nullif(f.data->>'Current Status', '')),
             '/m/authorisations/new?licence_no=' || ${enc("f.key")} || '&company=' || f.company_code
        FROM fetch_items f
       WHERE f.dataset = 'dgft-authorisations' AND ${co("f.company_code")}
         AND NOT EXISTS (SELECT 1 FROM authorisations a WHERE a.licence_no = lpad(f.key, 10, '0'))`,
    licence_no_lines: `
      SELECT a.company_code, 'authorisations', a.licence_no, coalesce(to_char(a.issued_on, 'YYYY-MM-DD'), ''),
             CASE WHEN a.auth_type = 'EPCG' THEN 'EPCG: no capital goods lines'
                  ELSE concat_ws(' and ',
                         CASE WHEN NOT EXISTS (SELECT 1 FROM auth_export_lines e WHERE e.authorisation_id = a.id) THEN 'no export lines' END,
                         CASE WHEN NOT EXISTS (SELECT 1 FROM auth_import_lines i WHERE i.authorisation_id = a.id) THEN 'no import lines' END) END,
             '/m/authorisations/' || a.id
        FROM authorisations a
       WHERE ${co("a.company_code")}
         AND NOT v2_is_final(CASE WHEN a.auth_type = 'EPCG' THEN 'epcg' ELSE 'aa' END, a.status)
         AND CASE WHEN a.auth_type = 'EPCG' THEN NOT EXISTS (SELECT 1 FROM epcg_goods g WHERE g.authorisation_id = a.id)
                  ELSE NOT EXISTS (SELECT 1 FROM auth_export_lines e WHERE e.authorisation_id = a.id)
                    OR NOT EXISTS (SELECT 1 FROM auth_import_lines i WHERE i.authorisation_id = a.id) END`,
    letter_no_po: `
      SELECT lt.company_code, 'invalidation', lt.arn, coalesce(to_char(lt.issued_on, 'YYYY-MM-DD'), ''),
             concat_ws(' · ', 'Licence ' || lt.licence_no, 'Status ' || lt.status,
                       (SELECT count(*) FROM invalidation_lines l WHERE l.letter_id = lt.id) || ' line(s), none with a PO'),
             '/m/invalidation/' || lt.id
        FROM invalidation_letters lt
       WHERE ${co("lt.company_code")} AND lt.status <> 'Applied'
         AND NOT EXISTS (SELECT 1 FROM invalidation_lines l WHERE l.letter_id = lt.id AND coalesce(trim(l.erp_po_no), '') <> '')`,
    awaiting_check: CHECK_TABLES.map(
      (t) => `
      SELECT t.company_code, '${t.module}', ${t.ref.replace(/\b(arn|licence_no|be_no|sb_no|benefit|invoice_no|scrip_no|kind|title)\b/g, "t.$1")},
             coalesce(to_char(t.${t.date}, 'YYYY-MM-DD'), ''),
             '${t.label} entered by ' || coalesce(t.created_by, '?') || ' on ' || to_char(t.created_at, 'DD-Mon-YYYY'),
             '/m/${t.module}/' || t.id
        FROM ${t.table} t WHERE t.record_status = 'entered' AND ${co("t.company_code")}`,
    ).join("\n UNION ALL \n"),
    status_no_proof: STATUS_TABLES.map(
      (t) => `
      SELECT t.company_code, '${t.module}', ${t.ref.replace(/\b(arn|licence_no|be_no|sb_no|benefit|kind|title)\b/g, "t.$1")}, '',
             'Status "' || t.status || '" needs the ' || replace(s.proof_doc_type, '_', ' ') || ' document',
             '/m/${t.module}/' || t.id
        FROM ${t.table} t
        JOIN m_status_lists s ON s.list_key = ${t.list} AND s.value = t.status
       WHERE s.proof_doc_type IS NOT NULL AND ${co("t.company_code")}
         AND NOT EXISTS (SELECT 1 FROM documents d WHERE d.entity_table = '${t.table}' AND d.entity_id = t.id AND d.doc_type = s.proof_doc_type)`,
    ).join("\n UNION ALL \n"),
  };
}

export async function getPendingEntries(company = "ALL", q?: Queryable): Promise<PendingReport> {
  const c = await pool(q);
  const rows: PendingRow[] = [];
  const counts = {} as Record<PendingSection, number>;
  const truncated = {} as Record<PendingSection, number>;
  for (const s of PENDING_SECTIONS) {
    const args = companyArgs(company);
    const sql = sectionSql(company)[s.key];
    const res = await c.query(
      `WITH x(company_code, module, ref, date, detail, link) AS (${sql})
       SELECT *, count(*) OVER () AS total FROM x ORDER BY date DESC NULLS LAST, ref LIMIT ${LIST_LIMIT}`,
      args,
    );
    const total = res.rows.length ? Number(res.rows[0].total) : 0;
    counts[s.key] = total;
    truncated[s.key] = Math.max(0, total - res.rows.length);
    const section: PendingRow[] = [];
    for (const r of res.rows) {
      section.push({
        section: s.key,
        company_code: r.company_code,
        module: r.module,
        ref: r.ref ?? "",
        date: isoDate(r.date ?? ""),
        detail: r.detail ?? "",
        link: r.link,
      });
    }
    // Newest first (dates are normalised above, so this sorts by date, not by spelling).
    section.sort((a, b) => b.date.localeCompare(a.date) || a.ref.localeCompare(b.ref));
    rows.push(...section);
  }
  const migrationExceptionsOpen = Number(
    (await c.query("SELECT count(*) AS n FROM migration_exceptions WHERE NOT resolved")).rows[0].n,
  );
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  return { rows, counts, truncated, migrationExceptionsOpen, total };
}

/** Just the counts (dashboard tiles, weekly mail). */
export async function countPendingEntries(company = "ALL", q?: Queryable): Promise<{ counts: Record<PendingSection, number>; migrationExceptionsOpen: number; total: number }> {
  const c = await pool(q);
  const counts = {} as Record<PendingSection, number>;
  for (const s of PENDING_SECTIONS) {
    const args = companyArgs(company);
    const sql = sectionSql(company)[s.key];
    counts[s.key] = Number((await c.query(`WITH x(company_code, module, ref, date, detail, link) AS (${sql}) SELECT count(*) AS n FROM x`, args)).rows[0].n);
  }
  const migrationExceptionsOpen = Number(
    (await c.query("SELECT count(*) AS n FROM migration_exceptions WHERE NOT resolved")).rows[0].n,
  );
  return { counts, migrationExceptionsOpen, total: Object.values(counts).reduce((a, b) => a + b, 0) };
}
