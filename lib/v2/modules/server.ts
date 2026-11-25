import { db } from "@/lib/db";
import { ALL_COMPANIES } from "@/lib/queries";
import type { FieldDef, MasterName, ModuleDef, SectionDef } from "./defs";
import { MODULE_BY_SLUG, MODULE_BY_TABLE, recordLabel } from "./defs";
import { documentTypes } from "./save";

/** Reading module records for the pages. Writes live in save.ts. */

export type Row = Record<string, unknown>;

/** Master value -> label, per master field of a page. */
export type Labels = Record<string, Record<string, string>>;

const LABEL_SQL: Record<MasterName, string> = {
  parties: "SELECT id::text AS v, name || ' (' || party_type || ')' AS l FROM m_parties WHERE id::text = ANY($1)",
  items: "SELECT id::text AS v, item_code || ' · ' || name || CASE WHEN uom <> '' THEN ' [' || uom || ']' ELSE '' END AS l FROM m_items WHERE id::text = ANY($1)",
  countries: "SELECT code AS v, name || ' (' || code || ')' AS l FROM m_countries WHERE code = ANY($1)",
  ports: "SELECT code AS v, code || CASE WHEN name <> '' THEN ' · ' || name ELSE '' END AS l FROM m_ports WHERE code = ANY($1)",
  agencies: "SELECT id::text AS v, name || ' (' || agency_type || ')' AS l FROM m_agencies WHERE id::text = ANY($1)",
  schemes: "SELECT code AS v, code || ' · ' || name AS l FROM m_schemes WHERE code = ANY($1)",
};

/** Labels for every master field of these rows, read in one query per master. */
export async function masterLabels(fields: FieldDef[], rows: Row[]): Promise<Labels> {
  const pool = await db();
  const byMaster = new Map<MasterName, Set<string>>();
  for (const f of fields) {
    if (!f.master) continue;
    const set = byMaster.get(f.master) ?? new Set<string>();
    for (const r of rows) {
      const v = r[f.name];
      if (Array.isArray(v)) v.forEach((x) => set.add(String(x)));
      else if (v !== null && v !== undefined && v !== "") set.add(String(v));
    }
    byMaster.set(f.master, set);
  }
  const perMaster = new Map<MasterName, Record<string, string>>();
  await Promise.all(
    [...byMaster].map(async ([m, set]) => {
      const map: Record<string, string> = {};
      if (set.size) {
        const { rows: found } = await pool.query<{ v: string; l: string }>(LABEL_SQL[m], [[...set]]);
        for (const r of found) map[r.v] = r.l;
      }
      perMaster.set(m, map);
    }),
  );
  const out: Labels = {};
  for (const f of fields) if (f.master) out[f.name] = perMaster.get(f.master) ?? {};
  return out;
}

const companyFilter = (company: string) => (company === ALL_COMPANIES ? "TRUE" : "t.company_code = $1");
const companyArgs = (company: string) => (company === ALL_COMPANIES ? [] : [company]);

/** The list page rows of a module, newest first, with the line counts the list shows. */
export async function listRecords(def: ModuleDef, company: string): Promise<Row[]> {
  const pool = await db();
  const counts = def.sections
    .filter((s) => s.countInList)
    .map((s) => `, (SELECT count(*) FROM ${s.table} x WHERE x.${s.fk} = t.id)::int AS "count:${s.key}"`)
    .join("");
  const children = (def.childModules ?? [])
    .map((cm) => `, (SELECT count(*) FROM ${MODULE_BY_SLUG.get(cm.module)!.table} x WHERE x.${cm.fk} = t.id)::int AS "count:${cm.module}"`)
    .join("");
  const docs = `, (SELECT count(*) FROM documents d WHERE d.entity_table = '${def.table}' AND d.entity_id = t.id)::int AS "count:documents"`;
  const { rows } = await pool.query<{ r: Row }>(
    `SELECT to_jsonb(t) AS r ${counts}${children}${docs}
       FROM ${def.table} t WHERE ${companyFilter(company)} ORDER BY t.id DESC LIMIT 20000`,
    companyArgs(company),
  );
  return rows.map((x) => {
    const { r, ...rest } = x as unknown as { r: Row } & Row;
    return { ...r, ...rest };
  });
}

export async function getRecord(def: ModuleDef, id: number): Promise<Row | null> {
  const pool = await db();
  const { rows } = await pool.query<{ r: Row }>(`SELECT to_jsonb(t) AS r FROM ${def.table} t WHERE id = $1`, [id]);
  return rows[0]?.r ?? null;
}

export async function getSectionRows(section: SectionDef, parentId: number): Promise<Row[]> {
  const pool = await db();
  const { rows } = await pool.query<{ r: Row }>(
    `SELECT to_jsonb(t) AS r FROM ${section.table} t WHERE ${section.fk} = $1 ORDER BY ${section.orderBy}`,
    [parentId],
  );
  return rows.map((x) => x.r);
}

export async function getChildRecords(slug: string, fk: string, parentId: number): Promise<Row[]> {
  const def = MODULE_BY_SLUG.get(slug)!;
  const pool = await db();
  const { rows } = await pool.query<{ r: Row }>(`SELECT to_jsonb(t) AS r FROM ${def.table} t WHERE ${fk} = $1 ORDER BY id`, [parentId]);
  return rows.map((x) => x.r);
}

export interface StatusOption {
  value: string;
  proof: string | null;
  final: boolean;
}

/** Every M8 status list (small), for the status dropdowns. */
export async function statusOptions(): Promise<Record<string, StatusOption[]>> {
  const pool = await db();
  const { rows } = await pool.query<{ list_key: string; value: string; proof_doc_type: string | null; is_final: boolean }>(
    "SELECT list_key, value, proof_doc_type, is_final FROM m_status_lists ORDER BY list_key, sort",
  );
  const out: Record<string, StatusOption[]> = {};
  for (const r of rows) (out[r.list_key] ??= []).push({ value: r.value, proof: r.proof_doc_type, final: r.is_final });
  return out;
}

export async function getDocumentTypes(): Promise<string[]> {
  return documentTypes(await db());
}

export interface DocumentRow {
  id: string;
  company_code: string;
  entity_table: string;
  entity_id: string | null;
  key_kind: string | null;
  key_value: string | null;
  doc_type: string;
  title: string;
  url: string | null;
  file_name: string | null;
  size_bytes: string | null;
  created_by: string | null;
  created_at: string;
  has_file: boolean;
}

const DOC_COLUMNS = `id::text, company_code, entity_table, entity_id::text, key_kind, key_value, doc_type, title, url,
  file_name, size_bytes::text, created_by, created_at::text, content IS NOT NULL AS has_file`;

/** Documents of one record, plus those filed under its number without a record. */
export async function documentsFor(entityTable: string, entityId: number, keyKind: string | null, keyValue: string | null): Promise<DocumentRow[]> {
  const pool = await db();
  const { rows } = await pool.query<DocumentRow>(
    `SELECT ${DOC_COLUMNS} FROM documents
      WHERE (entity_table = $1 AND entity_id = $2)
         OR ($3::text IS NOT NULL AND key_kind = $3 AND key_value = $4 AND entity_id IS NULL)
      ORDER BY created_at DESC`,
    [entityTable, entityId, keyKind, keyValue],
  );
  return rows;
}

export async function listDocuments(company: string): Promise<DocumentRow[]> {
  const pool = await db();
  const { rows } = await pool.query<DocumentRow>(
    `SELECT ${DOC_COLUMNS} FROM documents t WHERE ${companyFilter(company)} ORDER BY created_at DESC LIMIT 20000`,
    companyArgs(company),
  );
  return rows;
}

/** Where a document's record lives in the app. */
export function entityHref(entityTable: string, entityId: string | number | null): string | null {
  const def = MODULE_BY_TABLE.get(entityTable);
  return def && entityId ? `/m/${def.slug}/${entityId}` : null;
}

// ---------------------------------------------------------------- linked records by key

export interface LinkedRecord {
  module: string;
  title: string;
  href: string;
  label: string;
  company: string;
  via: string;
}

type LinkKind = "licence" | "arn" | "be" | "sb";

/** Module records carrying the number, header or line: (module slug, header table, SQL giving id, via). */
const LINK_QUERIES: Record<LinkKind, { slug: string; sql: string; via: string }[]> = {
  licence: [
    { slug: "applications", sql: "SELECT id FROM dgft_applications WHERE licence_no = $1", via: "application" },
    { slug: "authorisations", sql: "SELECT id FROM authorisations WHERE licence_no = $1", via: "licence" },
    { slug: "invalidation", sql: "SELECT id FROM invalidation_letters WHERE licence_no = $1", via: "letter" },
    { slug: "bills-of-entry", sql: "SELECT DISTINCT be_id AS id FROM be_lines WHERE licence_no = $1", via: "licence debited on a line" },
    { slug: "shipping-bills", sql: "SELECT DISTINCT sb_id AS id FROM sb_lines WHERE licence_no = $1", via: "EO line" },
    { slug: "compliance", sql: "SELECT id FROM compliance_items WHERE licence_no = $1", via: "compliance item" },
  ],
  arn: [
    { slug: "applications", sql: "SELECT id FROM dgft_applications WHERE arn = $1", via: "application" },
    { slug: "authorisations", sql: "SELECT id FROM authorisations WHERE arn = $1", via: "licence" },
    { slug: "invalidation", sql: "SELECT id FROM invalidation_letters WHERE arn = $1", via: "letter" },
    { slug: "compliance", sql: "SELECT id FROM compliance_items WHERE arn = $1", via: "compliance item" },
  ],
  be: [
    { slug: "bills-of-entry", sql: "SELECT id FROM bills_of_entry WHERE be_no = $1", via: "bill of entry" },
    { slug: "authorisations", sql: "SELECT DISTINCT authorisation_id AS id FROM epcg_goods WHERE be_no = $1", via: "EPCG capital goods" },
    { slug: "scrips", sql: "SELECT DISTINCT scrip_id AS id FROM scrip_utilisations WHERE be_no = $1", via: "scrip used" },
  ],
  sb: [
    { slug: "shipping-bills", sql: "SELECT id FROM shipping_bills WHERE sb_no = $1", via: "shipping bill" },
    { slug: "benefits", sql: "SELECT id FROM benefit_claims WHERE sb_no = $1", via: "claim" },
    { slug: "scrips", sql: "SELECT DISTINCT scrip_id AS id FROM scrip_sbs WHERE sb_no = $1", via: "scrip covers it" },
    { slug: "realisation", sql: "SELECT id FROM realisations WHERE sb_no = $1", via: "realisation" },
    { slug: "realisation", sql: "SELECT DISTINCT realisation_id AS id FROM ebrcs WHERE sb_no = $1 AND realisation_id IS NOT NULL", via: "e-BRC" },
  ],
};

export async function linkedRecords(kind: LinkKind, value: string, self?: { slug: string; id: number }): Promise<LinkedRecord[]> {
  const pool = await db();
  const out: LinkedRecord[] = [];
  const seen = new Set<string>();
  for (const q of LINK_QUERIES[kind]) {
    const def = MODULE_BY_SLUG.get(q.slug)!;
    const { rows } = await pool.query<{ r: Row }>(
      `SELECT to_jsonb(t) - 'content' AS r FROM ${def.table} t WHERE id IN (${q.sql}) ORDER BY id LIMIT 50`,
      [value],
    );
    for (const { r } of rows) {
      const key = `${q.slug}/${r.id}`;
      if (seen.has(key) || (self && self.slug === q.slug && Number(r.id) === self.id)) continue;
      seen.add(key);
      out.push({
        module: q.slug,
        title: def.singular,
        href: `/m/${q.slug}/${r.id}`,
        label: recordLabel(def, r),
        company: String(r.company_code ?? ""),
        via: q.via,
      });
    }
  }
  return out;
}

/** Labels of parentRef fields (the claim a scrip comes from). */
export async function parentLabels(fields: FieldDef[], rows: Row[]): Promise<Labels> {
  const out: Labels = {};
  const pool = await db();
  for (const f of fields) {
    if (f.kind !== "parentRef" || !f.parentModule) continue;
    const parent = MODULE_BY_SLUG.get(f.parentModule)!;
    const ids = [...new Set(rows.map((r) => r[f.name]).filter((v) => v !== null && v !== undefined && v !== "").map(String))];
    const map: Record<string, string> = {};
    if (ids.length) {
      const { rows: found } = await pool.query<{ r: Row }>(`SELECT to_jsonb(t) AS r FROM ${parent.table} t WHERE id::text = ANY($1)`, [ids]);
      for (const { r } of found) map[String(r.id)] = parentLabel(parent, r);
    }
    out[f.name] = map;
  }
  return out;
}

function parentLabel(def: ModuleDef, r: Row): string {
  if (def.slug === "benefits") return `SB ${r.sb_no} · ${r.benefit}`;
  return recordLabel(def, r);
}

/** Drops Finance/Approver-only fields from a row before it reaches the browser. */
export function stripRestricted(fields: FieldDef[], row: Row, seeFees: boolean): Row {
  if (seeFees) return row;
  const out = { ...row };
  for (const f of fields) if (f.restricted) delete out[f.name];
  return out;
}
