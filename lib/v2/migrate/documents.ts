/**
 * Module 9 Documents: every LINK column of the sheet and the Google Form uploads
 * (Form Responses 1) become documents with a url, linked to their record.
 */
import { insertMany, type MigrationRun, type SrcRow } from "./context";
import * as cl from "./clean";

export interface DocTarget {
  entity: string;
  id: number | null;
  kind: "licence" | "arn" | "be" | "sb" | "scrip" | "letter" | "file" | null;
  key: string | null;
  type: string;
  title: string;
}

const URL_RE = /https?:\/\/[^\s,;]+/gi;

export class Docs {
  private list: { r: SrcRow; company: string; url: string; t: DocTarget }[] = [];
  private seen = new Set<string>();

  constructor(private run: MigrationRun) {}

  /** Each url in the cell becomes one document (the same url on the same record only once). */
  add(r: SrcRow, cell: string, t: DocTarget): number {
    const raw = cl.text(cell);
    if (!raw) return 0;
    const urls = raw.match(URL_RE) ?? [];
    if (!urls.length) {
      this.run.warn(r, `Link cell "${raw.slice(0, 60)}" is not a web address; no document made`);
      return 0;
    }
    let n = 0;
    for (const url of urls) {
      const k = `${t.entity}|${t.id ?? t.key}|${t.type}|${url}`;
      if (this.seen.has(k)) continue;
      this.seen.add(k);
      this.list.push({ r, company: r.company, url, t });
      n++;
    }
    return n;
  }

  get size() {
    return this.list.length;
  }

  async save() {
    await insertMany(
      this.run.c,
      "documents",
      this.list.map((d) => ({
        company_code: d.company, entity_table: d.t.entity, entity_id: d.t.id, key_kind: d.t.kind, key_value: d.t.key,
        doc_type: d.t.type, title: d.t.title, url: d.url, source: "migration", source_ref: d.r.ref,
      })),
      null,
    );
  }
}

export interface DocIndex {
  sb: Map<string, number>;
  be: Map<string, number>;
  ebrcByCert: Map<string, number>;
  appByFile: Map<string, number>;
  authByLicence: Map<string, number>;
}

/** Form Responses 1: SB / BOE / BRC / S60 copies uploaded through the Google Form. */
export async function loadFormResponses(run: MigrationRun, docs: Docs, ix: DocIndex) {
  for (const r of await run.tab("form-responses")) {
    const type = cl.text(r.get("Type of document")).toUpperCase();
    const number = cl.text(r.get("DOCMENTS NUMBER"));
    const urlCell = r.get("Column 5") || Object.values(r.data).find((v) => /^https?:\/\//i.test(v)) || "";
    if (!(urlCell.match(URL_RE) ?? []).length) {
      run.fail(r, "No file link on this upload");
      continue;
    }
    const when = cl.date(r.get("Timestamp"), true);
    const licence = cl.licence(r.get("Adv.Lic No")).value;
    let t: DocTarget;
    if (type === "SHIPPING BILL") {
      const sb = cl.docNo(number);
      const id = sb ? (ix.sb.get(sb) ?? null) : null;
      t = { entity: "shipping_bills", id, kind: "sb", key: sb ?? number, type: "sb", title: `Shipping bill ${number}` };
      if (!sb) run.warn(r, `Document number "${number}" is not an SB no; kept unlinked`);
      else if (!id) run.warn(r, `SB ${sb} not in the SB registers (SHIPPING BILL / MASTER-ICEGATE-SB): document kept, not linked`);
    } else if (type === "BOE") {
      const be = cl.docNo(number);
      const id = be ? (ix.be.get(be) ?? null) : null;
      t = { entity: "bills_of_entry", id, kind: "be", key: be ?? number, type: "be", title: `Bill of entry ${number}` };
      if (!be) run.warn(r, `Document number "${number}" is not a BE no; kept unlinked`);
      else if (!id) run.warn(r, `BE ${be} not in the BE registers: document kept, not linked`);
    } else if (type === "BRC") {
      const first = number.split(/[\s,]+/).find((x) => ix.ebrcByCert.has(x.toUpperCase()));
      const id = first ? ix.ebrcByCert.get(first.toUpperCase())! : null;
      t = { entity: "ebrcs", id, kind: null, key: number.slice(0, 200), type: "ebrc", title: `BRC ${number.slice(0, 80)}` };
      if (!id) run.warn(r, "BRC certificate no not found in E-BRC: document kept, not linked");
    } else {
      // S60 and others: by file no, else by licence.
      const file = cl.ident(number);
      const appId = ix.appByFile.get(file) ?? null;
      const authId = licence ? (ix.authByLicence.get(licence) ?? null) : null;
      t = appId
        ? { entity: "dgft_applications", id: appId, kind: "file", key: file, type: type.toLowerCase() || "other", title: `${type} ${number}` }
        : { entity: "authorisations", id: authId, kind: licence ? "licence" : "file", key: licence ?? file, type: type.toLowerCase() || "other", title: `${type} ${number}` };
      if (!appId && !authId) run.warn(r, `${type || "Document"} ${number}: no application or licence found; kept unlinked`);
    }
    if (!licence && cl.text(r.get("Adv.Lic No")) && !/^0292005261$/.test(cl.text(r.get("Adv.Lic No")))) run.warn(r, `Adv.Lic No "${cl.text(r.get("Adv.Lic No"))}" is not a licence no`);
    t.title = when ? `${t.title} (uploaded ${when})` : t.title;
    docs.add(r, urlCell, t);
    run.loaded(r);
  }
}
