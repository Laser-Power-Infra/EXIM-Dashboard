/**
 * Step 7: the ERP feed. Read-only, run twice a day by the scheduler (POST /api/v2/feeds/erp/run).
 *
 * 1. Load: each of the 10 Section 9 tabs is read from its link (erp_feed_sources, the same links
 *    as /erp) or, when only the workbook link ERP_FEED_SHEET_URL is set, from the tab of that name.
 *    A tab that cannot be read keeps its last good rows; the failure is logged and alerted.
 * 2. Map: the rows feed the masters and modules. ERP values are never edited in the app:
 *    item master -> m_items, party master -> m_parties (source 'erp'; once a person edits a row,
 *    ERP differences go to the review list), GRN / import POs -> BE line PO, GRN, LC and licence,
 *    export invoices -> SB contract and invoice, domestic POs -> invalidation qty supplied,
 *    export receipts -> realisation receipts, import payments -> BE payment status.
 * Every run is one feed_runs row with counts per tab.
 */
import type { PoolClient } from "pg";
import { db } from "@/lib/db";
import { JOIN_KEYS } from "@/lib/erp/feeds";
import { FeedError, normalizeRef, parseFeed } from "@/lib/erp/parse";
import { assertCsvText, csvGrid, fetchFeedGrid } from "@/lib/erp/source";
import { withUser } from "@/lib/v2/tx";
import {
  editedInApp,
  feedUser,
  finishRun,
  same,
  startRun,
  toIsoDate,
  toNumber,
  toText,
  upsertFetched,
  zeroCounts,
  type Counts,
} from "./common";
import { ERP_TABS, type ErpTab } from "./erp-tabs";

export interface TabLoad {
  tab: string;
  label: string;
  state: "loaded" | "failed" | "not configured";
  rows: number;
  from?: string;
  error?: string;
  warning?: string;
}

export interface ErpRunResult {
  runId: number;
  ok: boolean;
  error: string | null;
  loads: TabLoad[];
  mapped: Record<string, Counts>;
}

// ---------- 1. load -----------------------------------------------------------------------------------

/** The spreadsheet id of the whole-workbook link (ERP_FEED_SHEET_URL), or null. */
function workbookId(): string | null {
  const raw = process.env.ERP_FEED_SHEET_URL?.trim();
  if (!raw) return null;
  const m = /docs\.google\.com\/spreadsheets\/d\/([\w-]+)/.exec(raw) ?? /^([\w-]{20,})$/.exec(raw);
  return m ? m[1] : null;
}

/** One tab of the workbook by its name, as CSV (Google's gviz export). */
async function workbookGrid(id: string, tabName: string): Promise<string[][]> {
  const url = `https://docs.google.com/spreadsheets/d/${id}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(tabName)}`;
  let res: Response;
  try {
    res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(60_000) });
  } catch {
    throw new FeedError("The ERP sheet could not be reached.");
  }
  if (res.status === 401 || res.status === 403) throw new FeedError("The ERP sheet needs a sign-in. Share it as “Anyone with the link can view”.");
  if (!res.ok) throw new FeedError(`The ERP sheet returned an error (${res.status}).`);
  const text = await res.text();
  if (text.length > 25 * 1024 * 1024) throw new FeedError("The tab is larger than 25 MB.");
  assertCsvText(text);
  return csvGrid(text);
}

const COLS = 4 + JOIN_KEYS.length;

/** Replaces the tab's rows in erp_feed_rows. Anything that fails leaves the last good rows. */
async function storeRows(tab: ErpTab, grid: string[][], from: string): Promise<TabLoad> {
  const { rows, warnings } = parseFeed(tab.def, grid);
  const warning = warnings.length ? warnings.join(" ") : undefined;
  const pool = await db();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("DELETE FROM erp_feed_rows WHERE feed = $1", [tab.def.key]);
    for (let i = 0; i < rows.length; i += 400) {
      const part = rows.slice(i, i + 400);
      await client.query(
        `INSERT INTO erp_feed_rows (feed,row_no,company_code,${JOIN_KEYS.join(",")},data) VALUES ${part
          .map((_, r) => `(${Array.from({ length: COLS }, (_, k) => `$${r * COLS + k + 1}`).join(",")})`)
          .join(",")}`,
        part.flatMap((r) => [tab.def.key, r.rowNo, r.company, ...JOIN_KEYS.map((k) => r.keys[k]), JSON.stringify(r.data)]),
      );
    }
    await client.query(
      `INSERT INTO erp_feed_sources (feed, last_sync, ok, error, warning, row_count) VALUES ($1, now(), true, NULL, $2, $3)
       ON CONFLICT (feed) DO UPDATE SET last_sync = now(), ok = true, error = NULL, warning = $2, row_count = $3`,
      [tab.def.key, warning ?? null, rows.length],
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
  return { tab: tab.def.key, label: tab.def.label, state: "loaded", rows: rows.length, from, ...(warning ? { warning } : {}) };
}

async function loadTabs(): Promise<TabLoad[]> {
  const pool = await db();
  const links = new Map(
    (await pool.query<{ feed: string; source_url: string | null }>("SELECT feed, source_url FROM erp_feed_sources")).rows.map((r) => [r.feed, r.source_url]),
  );
  const book = workbookId();
  const headersSeen = new Map<string, string>();
  const out: TabLoad[] = [];
  for (const tab of ERP_TABS) {
    const link = links.get(tab.def.key);
    if (!link && !book) {
      out.push({ tab: tab.def.key, label: tab.def.label, state: "not configured", rows: 0 });
      continue;
    }
    try {
      const grid = link ? await fetchFeedGrid(link) : await workbookGrid(book!, tab.sheetTab);
      // Google answers a missing tab name with the first tab: never load one tab's rows as another's.
      const head = (grid[0] ?? []).join("|");
      if (!link && headersSeen.has(head)) {
        throw new FeedError(`No tab named “${tab.sheetTab}” in the ERP sheet (Google returned the tab “${headersSeen.get(head)}” instead).`);
      }
      headersSeen.set(head, tab.sheetTab);
      out.push(await storeRows(tab, grid, link ? "tab link" : `workbook tab “${tab.sheetTab}”`));
    } catch (err) {
      const error = err instanceof FeedError ? err.message : `Load failed: ${err instanceof Error ? err.message : err}`;
      await pool.query(
        `INSERT INTO erp_feed_sources (feed, ok, error) VALUES ($1, false, $2) ON CONFLICT (feed) DO UPDATE SET ok = false, error = $2`,
        [tab.def.key, error],
      );
      out.push({ tab: tab.def.key, label: tab.def.label, state: "failed", rows: 0, error });
    }
  }
  return out;
}

/** Loads one tab from CSV text handed over directly (a manual upload when the link is down). */
export async function uploadErpTab(tabKey: string, csvText: string): Promise<TabLoad> {
  const tab = ERP_TABS.find((t) => t.def.key === tabKey);
  if (!tab) throw new Error(`No ERP tab ${tabKey}.`);
  assertCsvText(csvText);
  return storeRows(tab, csvGrid(csvText), "upload");
}

/** Saves (or clears) one tab's link. Admin only (checked by the route). */
export async function setErpTabLink(tabKey: string, url: string | null): Promise<void> {
  if (!ERP_TABS.some((t) => t.def.key === tabKey)) throw new Error(`No ERP tab ${tabKey}.`);
  const pool = await db();
  await pool.query(
    `INSERT INTO erp_feed_sources (feed, source_url) VALUES ($1, $2)
     ON CONFLICT (feed) DO UPDATE SET source_url = $2, error = NULL`,
    [tabKey, url],
  );
}

// ---------- 2. map ------------------------------------------------------------------------------------

interface Row {
  company: string;
  po: string | null;
  be: string | null;
  sb: string | null;
  invoice: string | null;
  contract: string | null;
  data: Record<string, string>;
}

async function rowsOf(c: PoolClient, feed: string): Promise<{ rows: Row[]; noCompany: number }> {
  const { rows } = await c.query<{ company_code: string | null; po_no: string | null; be_no: string | null; sb_no: string | null; invoice_no: string | null; contract_no: string | null; data: Record<string, string> }>(
    "SELECT company_code, po_no, be_no, sb_no, invoice_no, contract_no, data FROM erp_feed_rows WHERE feed = $1 ORDER BY row_no",
    [feed],
  );
  const known = rows.filter((r) => r.company_code);
  return {
    noCompany: rows.length - known.length,
    rows: known.map((r) => ({ company: r.company_code!, po: r.po_no, be: r.be_no, sb: r.sb_no, invoice: r.invoice_no, contract: r.contract_no, data: r.data })),
  };
}

const ref = (v: string | null | undefined) => (v ? normalizeRef(v) : null);
const digits = (v: string | null | undefined) => {
  const d = (v ?? "").replace(/\.0+$/, "").replace(/\D/g, "");
  return d.length >= 4 ? d : null;
};
const licence = (v: string | null | undefined) => {
  const d = (v ?? "").trim();
  return /^\d{8,10}$/.test(d) ? d.padStart(10, "0") : null;
};
/** SQL spelling of a reference the way normalizeRef writes it. */
const SQL_REF = (col: string) => `upper(regexp_replace(coalesce(${col}, ''), '\\s', '', 'g'))`;

function itemType(raw: string): string | null {
  const t = raw.toUpperCase();
  if (/CAPITAL|\bCG\b/.test(t)) return "CG";
  if (/\bFG\b|FINISH/.test(t)) return "FG";
  if (/\bRM\b|RAW/.test(t)) return "RM";
  return t ? "OTHER" : null;
}

function partyType(raw: string): string {
  const t = raw.toUpperCase();
  if (/SUPPL|VENDOR|CREDITOR/.test(t)) return "supplier";
  if (/CONSIGNEE/.test(t)) return "consignee";
  if (/BUYER/.test(t)) return "buyer";
  if (/CUSTOMER|DEBTOR/.test(t)) return "customer";
  return "other";
}

/** ERP masters: protected once anyone but the ERP feed created or edited the row. */
const masterProtected = (c: PoolClient, table: string) => async (row: Record<string, unknown>) =>
  row.source !== "erp" || (await editedInApp(c, table, Number(row.id), "erp"));

async function mapItems(c: PoolClient): Promise<Counts> {
  const counts = zeroCounts();
  const { rows, noCompany } = await rowsOf(c, "item-master");
  counts.no_company = noCompany;
  for (const r of rows) {
    const code = toText(r.data["Item code"]);
    const name = toText(r.data["Item name"]);
    if (!code || !name) {
      counts.skipped++;
      continue;
    }
    await upsertFetched(
      c,
      {
        feed: "erp",
        table: "m_items",
        company: r.company,
        match: { item_code: code },
        keyLabel: `Item ${code}`,
        values: {
          name,
          uom: toText(r.data["UOM"])?.toUpperCase() ?? null,
          hsn: toText(r.data["HSN"])?.replace(/\s/g, "") ?? null,
          item_type: itemType(r.data["Type"] ?? ""),
        },
        fields: { name: { type: "text" }, uom: { type: "text" }, hsn: { type: "text" }, item_type: { type: "text" } },
        insertOnly: { source: "erp" },
        canInsert: true,
        isProtected: masterProtected(c, "m_items"),
        fillBlanks: true,
      },
      counts,
    );
  }
  return counts;
}

async function countryCode(c: PoolClient, raw: string): Promise<string | null> {
  const v = toText(raw);
  if (!v) return null;
  const { rows } = await c.query<{ code: string }>(
    "SELECT code FROM m_countries WHERE upper(code) = upper($1) OR upper(name) = upper($1) OR upper(iso3) = upper($1) LIMIT 1",
    [v],
  );
  return rows[0]?.code ?? null;
}

async function mapParties(c: PoolClient): Promise<Counts> {
  const counts = zeroCounts();
  counts.linked = 0;
  const { rows, noCompany } = await rowsOf(c, "party-master");
  counts.no_company = noCompany;
  for (const r of rows) {
    const code = toText(r.data["Party code"]);
    const name = toText(r.data["Party name"]);
    if (!code || !name) {
      counts.skipped++;
      continue;
    }
    const type = partyType(r.data["Type"] ?? "");
    // A party entered in the app (from the sheet) with the same name and type gets the ERP code.
    const link = await c.query(
      `UPDATE m_parties SET erp_code = $1 WHERE company_code = $2 AND upper(name) = upper($3) AND party_type = $4 AND erp_code IS NULL
         AND NOT EXISTS (SELECT 1 FROM m_parties p WHERE p.company_code = $2 AND p.erp_code = $1)`,
      [code, r.company, name, type],
    );
    counts.linked += link.rowCount ?? 0;
    await upsertFetched(
      c,
      {
        feed: "erp",
        table: "m_parties",
        company: r.company,
        match: { erp_code: code },
        keyLabel: `Party ${code}`,
        values: { name, country_code: await countryCode(c, r.data["Country"] ?? ""), address: toText(r.data["Address"]) },
        fields: { name: { type: "text" }, country_code: { type: "text" }, address: { type: "text" } },
        insertOnly: { source: "erp", party_type: type },
        canInsert: true,
        isProtected: masterProtected(c, "m_parties"),
        fillBlanks: true,
      },
      counts,
    );
  }
  return counts;
}

interface BeLine {
  id: number;
  be_id: number;
  be_no: string;
  company_code: string;
  po_no: string | null;
  grn_no: string | null;
  item_code: string | null;
  checked: boolean;
}

/** GRN and import POs -> PO, GRN, LC and licence on BE lines (fill blanks; differences on checked BEs to review). */
async function mapBeLinks(c: PoolClient): Promise<Counts> {
  const counts = zeroCounts();
  counts.no_be = 0;
  const grn = (await rowsOf(c, "grn")).rows;
  const pos = (await rowsOf(c, "import-pos")).rows;
  const { rows: lines } = await c.query<BeLine>(
    `SELECT l.id::int, l.be_id::int, b.be_no, l.company_code, l.po_no, l.grn_no, i.item_code, b.record_status = 'checked' AS checked
       FROM be_lines l JOIN bills_of_entry b ON b.id = l.be_id LEFT JOIN m_items i ON i.id = l.item_id`,
  );
  const byBe = new Map<string, BeLine[]>();
  for (const l of lines) {
    const k = `${l.company_code}|${l.be_no}`;
    byBe.set(k, [...(byBe.get(k) ?? []), l]);
  }
  const touched = new Map<number, Record<string, string>>();
  const set = (l: BeLine, field: string, value: string | null) => {
    if (!value) return;
    touched.set(l.id, { ...(touched.get(l.id) ?? {}), [field]: value });
  };

  // GRN rows that name their BE.
  for (const g of grn) {
    const be = digits(g.be);
    if (!be) continue;
    const beLines = byBe.get(`${g.company}|${be}`);
    if (!beLines) {
      counts.no_be++;
      continue;
    }
    const code = toText(g.data["Item code"])?.toUpperCase();
    const po = ref(g.po);
    const pick = code ? beLines.filter((l) => l.item_code?.toUpperCase() === code) : [];
    const target = pick.length ? pick : beLines.length === 1 ? beLines : beLines.filter((l) => po && ref(l.po_no) === po);
    for (const l of target) {
      set(l, "po_no", g.data["PO no"] || null);
      set(l, "grn_no", g.data["GRN no"] || null);
    }
  }
  // BE lines that already carry a PO but no GRN: the GRN of that PO (and item) without a BE, or with this BE.
  for (const l of lines) {
    const po = ref(touched.get(l.id)?.po_no ?? l.po_no);
    if (!po || l.grn_no || touched.get(l.id)?.grn_no) continue;
    const g = grn.find(
      (x) => x.company === l.company_code && ref(x.po) === po && (!digits(x.be) || digits(x.be) === l.be_no) && (!l.item_code || toText(x.data["Item code"])?.toUpperCase() === l.item_code.toUpperCase()),
    );
    if (g) set(l, "grn_no", g.data["GRN no"] || null);
  }
  // LC and licence from the import PO.
  const poInfo = new Map<string, Row>();
  for (const p of pos) if (p.po) poInfo.set(`${p.company}|${p.po}`, p);
  for (const l of lines) {
    const po = ref(touched.get(l.id)?.po_no ?? l.po_no);
    const p = po ? poInfo.get(`${l.company_code}|${po}`) : undefined;
    if (!p) continue;
    set(l, "lc_no", toText(p.data["LC no"]));
    set(l, "licence_no", licence(p.data["Licence no"]));
  }

  const lineById = new Map(lines.map((l) => [l.id, l]));
  for (const [id, values] of touched) {
    const l = lineById.get(id)!;
    await upsertFetched(
      c,
      {
        feed: "erp",
        table: "be_lines",
        company: l.company_code,
        match: { id },
        keyLabel: `BE ${l.be_no} line ${id}`,
        values,
        fields: { po_no: { type: "text", fillOnly: true }, grn_no: { type: "text", fillOnly: true }, lc_no: { type: "text", fillOnly: true }, licence_no: { type: "text", fillOnly: true } },
        canInsert: false,
        isProtected: () => l.checked,
      },
      counts,
    );
  }
  return counts;
}

/** Export invoices -> contract and invoice on the SB. Also reports FOB differences (no write). */
async function mapSbLinks(c: PoolClient): Promise<Counts> {
  const counts = zeroCounts();
  counts.no_sb = 0;
  counts.fob_differs = 0;
  counts.contract_not_in_erp = 0;
  const inv = (await rowsOf(c, "export-invoices")).rows;
  const contracts = new Set((await rowsOf(c, "export-contracts")).rows.map((r) => `${r.company}|${r.contract}`));
  const bySb = new Map<string, Row[]>();
  for (const r of inv) {
    const sb = digits(r.sb);
    if (!sb) continue;
    const k = `${r.company}|${sb}`;
    bySb.set(k, [...(bySb.get(k) ?? []), r]);
  }
  for (const [k, rows] of bySb) {
    const [company, sb] = k.split("|");
    const first = rows[0];
    const id = await upsertFetched(
      c,
      {
        feed: "erp",
        table: "shipping_bills",
        company,
        match: { sb_no: sb },
        keyLabel: `SB ${sb}`,
        values: { contract_no: toText(first.data["Contract no"]), invoice_no: toText(first.data["Invoice no"]) },
        fields: { contract_no: { type: "text" }, invoice_no: { type: "text" } },
        canInsert: false,
      },
      counts,
    );
    if (id === null) {
      counts.no_sb++;
      continue;
    }
    if (first.contract && contracts.size > 0 && !contracts.has(`${company}|${first.contract}`)) counts.contract_not_in_erp++;
    const fob = rows.reduce((s, r) => s + (toNumber(r.data["FOB"]) ?? 0), 0);
    if (fob > 0) {
      const { rows: sbRow } = await c.query<{ fob_fc: string | null }>("SELECT fob_fc FROM shipping_bills WHERE id = $1", [id]);
      if (sbRow[0]?.fob_fc !== null && sbRow[0]?.fob_fc !== undefined && !same("number", sbRow[0].fob_fc, fob)) counts.fob_differs++;
    }
  }
  return counts;
}

/**
 * Domestic POs -> qty supplied on invalidation letter lines. Qty supplied is an ERP figure
 * (Section 5 rule 6: calculated, never typed), so it is kept current on every line; the PO no is
 * filled where the line has none and the letter + item identify it.
 */
async function mapInvalidation(c: PoolClient): Promise<Counts> {
  const counts = zeroCounts();
  counts.linked = 0;
  const { rows } = await rowsOf(c, "domestic-pos");
  const qty = new Map<string, number>(); // company|po|item -> qty
  const qtyPo = new Map<string, number>(); // company|po -> qty
  for (const r of rows) {
    if (!r.po) continue;
    const q = toNumber(r.data["Qty received"]) ?? toNumber(r.data["Qty"]) ?? 0;
    const item = toText(r.data["Item code"])?.toUpperCase() ?? "";
    qty.set(`${r.company}|${r.po}|${item}`, (qty.get(`${r.company}|${r.po}|${item}`) ?? 0) + q);
    qtyPo.set(`${r.company}|${r.po}`, (qtyPo.get(`${r.company}|${r.po}`) ?? 0) + q);
  }
  const { rows: lines } = await c.query<{ id: number; company_code: string; erp_po_no: string | null; qty_supplied: string | null; item_code: string | null; arn: string; licence_no: string | null; supplier_name: string }>(
    `SELECT l.id::int, l.company_code, l.erp_po_no, l.qty_supplied, i.item_code, t.arn, t.licence_no, l.supplier_name
       FROM invalidation_lines l JOIN invalidation_letters t ON t.id = l.letter_id LEFT JOIN m_items i ON i.id = l.item_id`,
  );
  for (const l of lines) {
    let po = ref(l.erp_po_no);
    if (!po) {
      // The ERP row names the letter (ARN) or the licence, and the item or supplier.
      const r = rows.find(
        (x) =>
          x.company === l.company_code &&
          x.po &&
          ((ref(x.data["Invalidation letter no"]) && ref(x.data["Invalidation letter no"]) === ref(l.arn)) || (licence(x.data["Licence no"]) && licence(x.data["Licence no"]) === l.licence_no)) &&
          ((l.item_code && toText(x.data["Item code"])?.toUpperCase() === l.item_code.toUpperCase()) || same("text", x.data["Supplier"], l.supplier_name)),
      );
      if (!r) continue;
      po = r.po;
      await c.query("UPDATE invalidation_lines SET erp_po_no = $2 WHERE id = $1", [l.id, r.data["PO no"]]);
      counts.linked++;
    }
    const item = l.item_code?.toUpperCase() ?? "";
    const supplied = qty.get(`${l.company_code}|${po}|${item}`) ?? qtyPo.get(`${l.company_code}|${po}`);
    if (supplied === undefined) {
      counts.skipped++;
      continue;
    }
    if (same("number", l.qty_supplied, supplied)) {
      counts.unchanged++;
      continue;
    }
    await c.query("UPDATE invalidation_lines SET qty_supplied = $2 WHERE id = $1", [l.id, supplied]);
    counts.updated++;
  }
  return counts;
}

/** Export receipts -> realisation receipts (one per ERP row, found again by its source_ref). */
async function mapReceipts(c: PoolClient): Promise<Counts> {
  const counts = zeroCounts();
  counts.no_realisation = 0;
  const { rows, noCompany } = await rowsOf(c, "receipts");
  counts.no_company = noCompany;
  const seen = new Map<string, number>();
  for (const r of rows) {
    const date = toIsoDate(r.data["Date"]);
    const amount = toNumber(r.data["Amount"]);
    if (!date || amount === null) {
      counts.skipped++;
      continue;
    }
    // A realisation by invoice, else by the contract's shipping bill.
    let realisation: { id: number; checked: boolean } | undefined;
    if (r.invoice) {
      const q = await c.query<{ id: number; checked: boolean }>(
        `SELECT id::int, record_status = 'checked' AS checked FROM realisations WHERE company_code = $1 AND ${SQL_REF("invoice_no")} = $2 LIMIT 2`,
        [r.company, r.invoice],
      );
      if (q.rows.length === 1) realisation = q.rows[0];
    }
    if (!realisation && r.contract) {
      const q = await c.query<{ id: number; checked: boolean }>(
        `SELECT DISTINCT r.id::int, r.record_status = 'checked' AS checked FROM realisations r
           JOIN shipping_bills s ON (s.id = r.sb_id OR (r.sb_id IS NULL AND s.sb_no = r.sb_no AND s.company_code = r.company_code))
          WHERE r.company_code = $1 AND ${SQL_REF("s.contract_no")} = $2 LIMIT 2`,
        [r.company, r.contract],
      );
      if (q.rows.length === 1) realisation = q.rows[0];
    }
    if (!realisation) {
      counts.no_realisation++;
      continue;
    }
    const base = ["erp:receipts", r.company, date, (r.data["Customer ledger"] ?? "").toUpperCase(), r.invoice ?? "", r.contract ?? "", amount, r.data["Currency"] ?? ""].join("|");
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    const sourceRef = n === 1 ? base : `${base}|${n}`;
    const target = realisation;
    await upsertFetched(
      c,
      {
        feed: "erp",
        table: "realisation_receipts",
        company: r.company,
        match: { source_ref: sourceRef },
        keyLabel: `Receipt ${date} ${r.invoice ?? r.contract ?? ""}`.trim(),
        values: {
          received_on: date,
          amount_fc: amount,
          currency: toText(r.data["Currency"])?.toUpperCase() ?? null,
          amount_inr: toNumber(r.data["Realised INR"]),
          reference: [r.data["Invoice no"], r.data["Contract no"], r.data["Bank"]].filter(Boolean).join(" / ") || null,
        },
        fields: { received_on: { type: "date" }, amount_fc: { type: "number" }, currency: { type: "text" }, amount_inr: { type: "number" }, reference: { type: "text" } },
        insertOnly: { realisation_id: target.id, source: "erp" },
        canInsert: true,
        isProtected: () => target.checked,
      },
      counts,
    );
  }
  counts.skipped += counts.no_realisation;
  return counts;
}

/** Import payments -> payment status and date on every BE whose lines carry the PO. */
async function mapPayments(c: PoolClient): Promise<Counts> {
  const counts = zeroCounts();
  const { rows } = await rowsOf(c, "payments");
  const latest = new Map<string, { date: string; kind: string; total: number; currency: string }>();
  for (const r of rows) {
    const date = toIsoDate(r.data["Date"]);
    if (!r.po || !date) continue;
    const k = `${r.company}|${r.po}`;
    const prev = latest.get(k);
    const amount = toNumber(r.data["Amount"]) ?? 0;
    if (!prev || date > prev.date) latest.set(k, { date, kind: toText(r.data["Kind"]) ?? "Paid", total: (prev?.total ?? 0) + amount, currency: r.data["Currency"] ?? "" });
    else prev.total += amount;
  }
  if (latest.size === 0) return counts;
  const { rows: bes } = await c.query<{ id: number; company_code: string; be_no: string; po: string }>(
    `SELECT DISTINCT b.id::int, b.company_code, b.be_no, ${SQL_REF("l.po_no")} AS po
       FROM bills_of_entry b JOIN be_lines l ON l.be_id = b.id WHERE l.po_no IS NOT NULL`,
  );
  const perBe = new Map<number, { company: string; be: string; pay: { date: string; kind: string; total: number; currency: string } }>();
  for (const b of bes) {
    const p = latest.get(`${b.company_code}|${b.po}`);
    if (!p) continue;
    const have = perBe.get(b.id);
    if (!have || p.date > have.pay.date) perBe.set(b.id, { company: b.company_code, be: b.be_no, pay: p });
  }
  for (const [id, { company, be, pay }] of perBe) {
    await upsertFetched(
      c,
      {
        feed: "erp",
        table: "bills_of_entry",
        company,
        match: { id },
        keyLabel: `BE ${be}`,
        values: { payment_status: `${pay.kind} (ERP)`, payment_date: pay.date },
        fields: { payment_status: { type: "text" }, payment_date: { type: "date" } },
        canInsert: false,
      },
      counts,
    );
  }
  return counts;
}

const MAPPERS: [string, (c: PoolClient) => Promise<Counts>][] = [
  ["item-master", mapItems],
  ["party-master", mapParties],
  ["grn+import-pos → BE lines", mapBeLinks],
  ["export-invoices → SB", mapSbLinks],
  ["domestic-pos → invalidation", mapInvalidation],
  ["receipts → realisation", mapReceipts],
  ["payments → BE payment", mapPayments],
];

/** Maps the rows now in erp_feed_rows. Each step in its own savepoint: one failing step leaves the others. */
export async function mapErpRows(c: PoolClient): Promise<{ mapped: Record<string, Counts>; errors: string[] }> {
  const mapped: Record<string, Counts> = {};
  const errors: string[] = [];
  for (const [name, fn] of MAPPERS) {
    await c.query("SAVEPOINT erp_step");
    try {
      mapped[name] = await fn(c);
      await c.query("RELEASE SAVEPOINT erp_step");
    } catch (err) {
      await c.query("ROLLBACK TO SAVEPOINT erp_step");
      errors.push(`${name}: ${err instanceof Error ? err.message : err}`);
    }
  }
  return { mapped, errors };
}

export async function runErpFeed(): Promise<ErpRunResult> {
  const runId = await startRun("erp", null);
  let loads: TabLoad[] = [];
  let mapped: Record<string, Counts> = {};
  const errors: string[] = [];
  try {
    loads = await loadTabs();
    for (const l of loads) if (l.state === "failed") errors.push(`${l.label}: ${l.error}`);
    if (loads.every((l) => l.state === "not configured")) {
      errors.push("No ERP link is set: paste each tab's link on /feeds, or set ERP_FEED_SHEET_URL to Vikas's sheet.");
    }
    const m = await withUser(feedUser("erp"), (c) => mapErpRows(c));
    mapped = m.mapped;
    errors.push(...m.errors);
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
  }
  const ok = errors.length === 0;
  const error = ok ? null : errors.join(" | ");
  const counts = {
    tabs: Object.fromEntries(loads.map((l) => [l.tab, { state: l.state, rows: l.rows, ...(l.error ? { error: l.error } : {}), ...(l.warning ? { warning: l.warning } : {}) }])),
    mapped,
    notConfigured: loads.filter((l) => l.state === "not configured").map((l) => l.tab),
  };
  await finishRun(runId, ok, counts, error);
  return { runId, ok, error, loads, mapped };
}
