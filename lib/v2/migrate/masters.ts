/**
 * Masters M1–M8 from the sheet, loaded before any module.
 *   RM ITEM MASTER -> m_items, MEIS COUNTRY CODE MASTER -> m_countries, MEIS % -> m_rates.
 *   Ports, agencies and parties are collected from the module tabs as they load (Lookups).
 * Shared masters (countries, ports, agencies) are only added to, never overwritten or deleted:
 * entries made in the app win. Items and parties added here carry source='migration'.
 */
import type { PoolClient } from "pg";
import { insertMany, type MigrationRun, type SrcRow } from "./context";
import * as cl from "./clean";

export interface Item {
  id: number;
  company: string;
  code: string;
  name: string;
  uom: string;
  hsn: string;
  importName: string;
  factor: number | null;
}

export type AgencyType = "CHA" | "FORWARDER" | "DGFT_CONSULTANT" | "CHARTERED_ENGINEER" | "BANK" | "OTHER";
export type PartyType = "customer" | "consignee" | "buyer" | "supplier" | "other";

/** Pick-lists the module loaders read and add to. */
export class Lookups {
  items: Item[] = [];
  /** company|ITEM CODE */
  itemByCode = new Map<string, Item>();
  /** company|MATCHING NAME FOR IMPORT (first item with that name) */
  itemByImportName = new Map<string, Item>();
  /** company|ITEM NAME */
  itemByName = new Map<string, Item>();
  /** FROM>TO -> factor */
  conversions = new Map<string, number>();
  /** COUNTRY NAME -> code */
  countries = new Map<string, string>();
  ports = new Set<string>();
  private agencies = new Map<string, number>();
  private parties = new Map<string, number>();

  constructor(private c: PoolClient) {}

  async init() {
    const conv = await this.c.query<{ from_uom: string; to_uom: string; factor: string }>("SELECT from_uom, to_uom, factor FROM m_uom_conversions");
    for (const r of conv.rows) this.conversions.set(`${r.from_uom.toUpperCase()}>${r.to_uom.toUpperCase()}`, Number(r.factor));
    const ports = await this.c.query<{ code: string }>("SELECT code FROM m_ports");
    for (const r of ports.rows) this.ports.add(r.code);
    await this.reloadCountries();
    await this.reloadItems();
  }

  async reloadCountries() {
    const { rows } = await this.c.query<{ code: string; name: string }>("SELECT code, name FROM m_countries");
    this.countries.clear();
    for (const r of rows) {
      this.countries.set(r.name.toUpperCase(), r.code);
      this.countries.set(r.code.toUpperCase(), r.code);
    }
  }

  async reloadItems() {
    const { rows } = await this.c.query<{ id: string; company_code: string; item_code: string; name: string; uom: string; hsn: string; import_name: string; factor: string | null }>(
      "SELECT id, company_code, item_code, name, uom, hsn, import_name, factor FROM m_items WHERE active ORDER BY id",
    );
    this.items = rows.map((r) => ({
      id: Number(r.id), company: r.company_code, code: r.item_code, name: r.name, uom: cl.uom(r.uom),
      hsn: r.hsn, importName: r.import_name.toUpperCase(), factor: r.factor === null ? null : Number(r.factor),
    }));
    this.itemByCode.clear();
    this.itemByImportName.clear();
    this.itemByName.clear();
    for (const it of this.items) {
      this.itemByCode.set(`${it.company}|${it.code.toUpperCase()}`, it);
      if (it.importName && !this.itemByImportName.has(`${it.company}|${it.importName}`)) this.itemByImportName.set(`${it.company}|${it.importName}`, it);
      if (!this.itemByName.has(`${it.company}|${it.name.toUpperCase()}`)) this.itemByName.set(`${it.company}|${it.name.toUpperCase()}`, it);
    }
  }

  /** The item a sheet name points at: by matching import name, then by item name. */
  item(company: string, matchName: string): Item | null {
    const n = cl.text(matchName).toUpperCase();
    if (!n) return null;
    return this.itemByImportName.get(`${company}|${n}`) ?? this.itemByName.get(`${company}|${n}`) ?? null;
  }

  /** The item whose import name appears in a column heading ("Aluminium Ingot/Billets/Rods" -> ALUMINIUM). */
  itemInHeading(company: string, heading: string): Item | null {
    const h = heading.toUpperCase();
    let best: Item | null = null;
    for (const it of this.items) {
      if (it.company !== company || !it.importName) continue;
      if (h.includes(it.importName) && (!best || it.importName.length > best.importName.length)) best = it;
    }
    return best ?? this.itemByName.get(`${company}|${h}`) ?? null;
  }

  /**
   * Quantity in the document's unit -> the item master's unit (entry rule 5).
   * Same unit: unchanged. Otherwise m_uom_conversions. null when no conversion is known.
   */
  convert(qty: number | null, fromUom: string, toUom: string): number | null {
    if (qty === null) return null;
    const f = cl.uom(fromUom);
    const t = cl.uom(toUom);
    if (!f || !t) return null;
    if (f === t) return qty;
    const factor = this.conversions.get(`${f}>${t}`);
    return factor === undefined ? null : Math.round(qty * factor * 1e6) / 1e6;
  }

  country(raw: string): string | null {
    const t = cl.text(raw).toUpperCase().replace(/\s*\(.*\)\s*$/, "");
    return t ? (this.countries.get(t) ?? null) : null;
  }

  /** Port code, added to M5 when new. */
  async port(raw: string): Promise<string | null> {
    const p = cl.port(raw);
    if (!p) return null;
    if (!this.ports.has(p.code)) {
      await this.c.query("INSERT INTO m_ports (code, name) VALUES ($1, $2) ON CONFLICT (code) DO NOTHING", [p.code, p.name]);
      this.ports.add(p.code);
    }
    return p.code;
  }

  /** Agency id, added to M6 when new. */
  async agency(type: AgencyType, raw: string): Promise<number | null> {
    const n = cl.name(raw);
    if (!n) return null;
    const key = `${type}|${n}`;
    const hit = this.agencies.get(key);
    if (hit) return hit;
    await this.c.query("INSERT INTO m_agencies (name, agency_type) VALUES ($1, $2) ON CONFLICT (name, agency_type) DO NOTHING", [n, type]);
    const { rows } = await this.c.query<{ id: string }>("SELECT id FROM m_agencies WHERE name = $1 AND agency_type = $2", [n, type]);
    const id = Number(rows[0].id);
    this.agencies.set(key, id);
    return id;
  }

  /** Party id, added to M2 (source='migration') when new. */
  async party(company: string, type: PartyType, raw: string, country: string | null = null, address = ""): Promise<number | null> {
    const n = cl.name(raw);
    if (!n) return null;
    const key = `${company}|${type}|${n}`;
    const hit = this.parties.get(key);
    if (hit) return hit;
    await this.c.query(
      `INSERT INTO m_parties (company_code, name, party_type, country_code, address, source)
       VALUES ($1, $2, $3, $4, $5, 'migration') ON CONFLICT (company_code, name, party_type) DO NOTHING`,
      [company, n, type, country, cl.text(address)],
    );
    const { rows } = await this.c.query<{ id: string }>(
      "SELECT id FROM m_parties WHERE company_code = $1 AND name = $2 AND party_type = $3",
      [company, n, type],
    );
    const id = Number(rows[0].id);
    this.parties.set(key, id);
    return id;
  }
}

// ---------- M3 Item: RM ITEM MASTER ---------------------------------------------------------------

export async function loadItems(run: MigrationRun, lk: Lookups) {
  const rows = await run.tab("rm-item-master");
  const seen = new Map<string, SrcRow>();
  const out: { r: SrcRow; v: Record<string, string | number | null> }[] = [];
  for (const r of rows) {
    const code = cl.text(r.get("Item Code")).toUpperCase().replace(/\s+/g, "");
    const name = cl.text(r.get("Item Name"));
    if (!code || !name) {
      run.fail(r, !code ? "Item code missing" : "Item name missing");
      continue;
    }
    const key = `${r.company}|${code}`;
    const first = seen.get(key);
    if (first) {
      run.fail(r, `Duplicate item code ${code} (same as row ${first.rowNo}); first row kept`);
      continue;
    }
    seen.set(key, r);
    const factorRaw = r.get("MULTIPLYING FACTOR");
    const factor = cl.num(factorRaw);
    if (factor === null) run.warn(r, "Multiplying factor missing: fill it in M3 Item");
    out.push({
      r,
      v: {
        company_code: r.company, item_code: code, name, item_type: "RM", uom: cl.uom(r.get("Main UM")),
        hsn: cl.text(r.get("HSN No")).replace(/\s+/g, ""), import_name: cl.text(r.get("MATCHING NAME FOR IMPORT")).toUpperCase(),
        factor, source: "migration",
      },
    });
  }
  // Upsert: an item changed in the app (source <> 'migration') is left alone.
  for (const { r, v } of out) {
    const res = await run.c.query(
      `INSERT INTO m_items (company_code, item_code, name, item_type, uom, hsn, import_name, factor, source)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (company_code, item_code) DO UPDATE SET
         name = EXCLUDED.name, uom = EXCLUDED.uom, hsn = EXCLUDED.hsn, import_name = EXCLUDED.import_name,
         factor = EXCLUDED.factor
       WHERE m_items.source = 'migration'
       RETURNING id`,
      [v.company_code, v.item_code, v.name, v.item_type, v.uom, v.hsn, v.import_name, v.factor, v.source],
    );
    if (res.rowCount) run.loaded(r);
    else {
      run.merged(r);
      run.warn(r, "Item already in M3 (entered in the app); the app's values were kept");
    }
  }
  await lk.reloadItems();
}

// ---------- M4 Country: MEIS COUNTRY CODE MASTER -------------------------------------------------

export async function loadCountries(run: MigrationRun, lk: Lookups) {
  const rows = await run.tab("meis-country");
  const seen = new Set<string>();
  for (const r of rows) {
    const name = cl.text(r.get("COUNTRY NAME"));
    const group = cl.text(r.get("CODE")).toUpperCase();
    if (!name) {
      run.fail(r, "Country name missing");
      continue;
    }
    if (!/^(A|B|C)$/.test(group)) {
      run.fail(r, group ? `MEIS group "${group}" is not A, B or C` : "MEIS group missing");
      continue;
    }
    const upper = name.toUpperCase();
    if (seen.has(upper)) {
      run.fail(r, `Duplicate country ${name}; first row kept`);
      continue;
    }
    seen.add(upper);
    const existing = lk.countries.get(upper);
    if (existing) {
      // Already in M4: only fill an empty MEIS group.
      await run.c.query("UPDATE m_countries SET meis_group = $2 WHERE code = $1 AND meis_group IS NULL", [existing, group]);
      run.merged(r);
      continue;
    }
    // No ISO code in the sheet: the code is the country name until someone sets the ISO code in M4.
    await run.c.query("INSERT INTO m_countries (code, name, meis_group) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING", [upper, name, group]);
    lk.countries.set(upper, upper);
    run.loaded(r);
  }
  run.note("meis-country", "The sheet has no ISO codes: new countries use the name as code until ISO codes are filled in M4.");
  await lk.reloadCountries();
}

// ---------- M7 Scheme & rates: MEIS % (multi-row header flattened) ------------------------------

export async function loadMeisRates(run: MigrationRun) {
  const rows = await run.tab("meis-rates");
  const out: Record<string, string | number | null>[] = [];
  const outRows: SrcRow[] = [];
  const seen = new Map<string, number>();
  for (const r of rows) {
    // Columns: S.No | HS heading | ITC(HS) code | description | rate A | rate B | rate C.
    const sno = cl.text(r.get("COUNTRY CATEGORY"));
    const itc = cl.text(r.get("ITEM DESCRIPTION")).replace(/\s+/g, "");
    const desc = cl.text(r.get("%"));
    const rates = ["Column 5", "Column 6", "Column 7"].map((c) => cl.num(r.get(c)));
    if (/S\.?\s*NO/i.test(sno) || /group code/i.test(r.get("Column 5")) || (sno === "1" && itc === "3")) {
      run.fail(r, "Header row of the multi-row header (flattened, not data)");
      continue;
    }
    if (!/^\d{6,8}$/.test(itc)) {
      run.fail(r, cl.text(r.get("HSN CODE")) ? "Chapter/heading row (description only, no rate)" : "No ITC(HS) code");
      continue;
    }
    if (rates.every((x) => x === null)) {
      run.fail(r, `ITC(HS) ${itc} has no rate`);
      continue;
    }
    const first = seen.get(itc);
    if (first !== undefined) {
      run.fail(r, `Duplicate ITC(HS) ${itc} (same as row ${first}); first row kept`);
      continue;
    }
    seen.set(itc, r.rowNo);
    ["A", "B", "C"].forEach((g, i) => {
      out.push({ scheme_code: "MEIS", tariff_item: itc, country_group: g, rate_pct: rates[i], description: desc, source: "migration" });
    });
    outRows.push(r);
  }
  await insertMany(run.c, "m_rates", out, null);
  for (const r of outRows) run.loaded(r);
  run.note("meis-rates", `${outRows.length} tariff items × 3 country groups = ${out.length} rate rows.`);
}

// ---------- tabs with nothing to load ------------------------------------------------------------

export async function loadMasterSheet(run: MigrationRun) {
  const rows = await run.tab("master-sheet");
  for (const r of rows) run.fail(r, "Guide row (who updates which tab): becomes app roles + the pending-entry list; old 2023 names not carried over");
  run.note("master-sheet", "No data to load: this tab is replaced by roles (Admin > Users and roles) and the daily pending-entry list.");
}
