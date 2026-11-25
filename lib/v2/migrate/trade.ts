/**
 * Module 4 Bills of Entry: MASTER-ICEGATE-BOE (header) merged with Bill of Entry (BOE) (lines) on BE no.
 * Module 5 Shipping Bills: MASTER-ICEGATE-SB (header) merged with SHIPPING BILL (lines, per-RM
 * columns -> sb_rm_consumed, containers) on SB no; contract from SHIPPING BILL VS CONTRACT.
 * The SHIPPING BILL drawback block becomes Module 6 drawback claims (never copying #REF!).
 */
import { insertMany, type MigrationRun, type SrcRow } from "./context";
import type { Lookups } from "./masters";
import type { LicenceBook } from "./licences";
import type { Docs } from "./documents";
import * as cl from "./clean";

type Rec = Record<string, string | number | boolean | null | string[]>;

export interface TradeBook {
  beIdByNo: Map<string, number>;
  sbIdByNo: Map<string, number>;
  sbCompany: Map<string, string>;
  sbDate: Map<string, string | null>;
  /** Scrip numbers (MEIS / RoDTEP): told apart from licences in BOE "AL NO". */
  scripNos: Set<string>;
}

interface Header {
  r: SrcRow;
  rec: Rec;
  lines: { r: SrcRow; rec: Rec; extra?: Rec[] }[];
  link: string;
  fromRegister: boolean;
}

// ---------- Module 4 ------------------------------------------------------------------------------

export async function loadBillsOfEntry(run: MigrationRun, lk: Lookups, book: LicenceBook, trade: TradeBook, docs: Docs) {
  const appKeys = new Set(
    (await run.c.query<{ be_no: string; be_date: string | null }>("SELECT be_no, be_date::text FROM bills_of_entry WHERE source <> 'migration'")).rows.map((x) => `${x.be_no}|${x.be_date ?? ""}`),
  );
  const headers = new Map<string, Header>(); // be|date
  const byNo = new Map<string, Header[]>();
  const headerFrom = async (r: SrcRow, be: string, beDate: string | null, fromRegister: boolean): Promise<Header> => {
    const paidOn = cl.date(r.get("Payment Status"));
    const payText = paidOn ? "Paid" : cl.text(r.get("Payment Status"));
    const h: Header = {
      r, fromRegister, link: r.get("LINK OF BE"), lines: [],
      rec: {
        company_code: r.company, be_no: be, be_date: beDate, port_code: await lk.port(r.get("Location")),
        assessable_value: cl.num(r.get("Total Assessment Value")), duty: cl.num(r.get("Duty Amount(INR)")),
        payment_status: payText, payment_date: paidOn, queue: cl.text(r.get("Queue")),
        status: paidOn ? "Duty paid" : "Filed", source: "migration", source_ref: r.ref,
      },
    };
    headers.set(`${be}|${beDate ?? ""}`, h);
    byNo.set(be, [...(byNo.get(be) ?? []), h]);
    return h;
  };

  for (const r of await run.tab("icegate-boe")) {
    const be = cl.docNo(r.get("BE No."));
    if (!be) {
      run.fail(r, `BE No. "${cl.text(r.get("BE No."))}" is not a number`);
      continue;
    }
    const beDate = cl.date(r.get("BE Date"));
    if (!beDate) run.warn(r, `BE Date "${cl.text(r.get("BE Date"))}" not readable`);
    const key = `${be}|${beDate ?? ""}`;
    if (appKeys.has(key)) {
      run.fail(r, `BE ${be} already entered in the app; sheet row not loaded`);
      continue;
    }
    const dup = headers.get(key);
    if (dup) {
      run.fail(r, `Duplicate BE ${be} of ${beDate} (same as row ${dup.r.rowNo})`);
      continue;
    }
    await headerFrom(r, be, beDate, true);
    if (/^\d/.test(cl.text(r.get("Payment Status"))) && !cl.date(r.get("Payment Status"))) run.warn(r, "Payment Status holds an unreadable date");
    run.loaded(r);
  }

  let prevBe: { be: string; date: string | null; rowNo: number } | null = null;
  for (const r of await run.tab("boe")) {
    let be = cl.docNo(r.get("BE No."));
    // A BE with several items: the extra item rows leave BE no, date and S No. blank.
    if (!be && prevBe && !cl.text(r.get("BE No.")) && !cl.text(r.get("BE Date")) && !cl.text(r.get("S No.")) && cl.text(r.get("Item"))) {
      be = prevBe.be;
      run.warn(r, `BE No. blank: taken as a further item of BE ${be} (row ${prevBe.rowNo} above)`);
    }
    if (!be) {
      run.fail(r, cl.text(r.get("BE No.")) ? `BE No. "${cl.text(r.get("BE No."))}" is not a number` : "BE No. blank");
      continue;
    }
    const beDate: string | null = cl.date(r.get("BE Date")) ?? (prevBe && prevBe.be === be ? prevBe.date : null);
    if (cl.docNo(r.get("BE No."))) prevBe = { be, date: beDate, rowNo: r.rowNo };
    let h = headers.get(`${be}|${beDate ?? ""}`);
    if (!h) {
      const same = byNo.get(be) ?? [];
      if (same.length === 1 && (!beDate || !same[0].rec.be_date)) h = same[0];
      else if (same.length === 1) {
        h = same[0];
        run.warn(r, `BE date ${beDate} differs from MASTER-ICEGATE-BOE (${same[0].rec.be_date}); merged on BE no`);
      }
    }
    if (!h) {
      if (appKeys.has(`${be}|${beDate ?? ""}`)) {
        run.fail(r, `BE ${be} already entered in the app; sheet row not loaded`);
        continue;
      }
      h = await headerFrom(r, be, beDate, false);
      run.warn(r, `BE ${be} not in MASTER-ICEGATE-BOE: header made from this row`);
    }
    const flags: string[] = [];
    // Licence debited: "No License" etc -> blank + flag; scrip numbers go to scrip_no.
    const alRaw = cl.text(r.get("AL NO"));
    const alFlag = cl.keyFlag(alRaw);
    let licence: string | null = null;
    let scrip: string | null = null;
    if (alFlag) flags.push(alFlag);
    else if (alRaw) {
      const v = alRaw.replace(/\s+/g, "");
      if (trade.scripNos.has(v) || (/^0219\d{6}$/.test(v) && !book.known.has(v))) scrip = v;
      else {
        const fix = cl.licence(v, book.known);
        if (fix.value) licence = fix.value;
        if (fix.fixed) run.warn(r, `AL NO: ${fix.fixed}`);
        if (!fix.value) {
          flags.push("bad_licence");
          run.warn(r, `AL NO "${alRaw}" is not a licence or scrip no; left blank`);
        }
      }
    }
    if (licence && !book.authIdByLicence.has(licence)) run.warn(r, `AL NO ${licence} not found in Module 2`);
    const poRaw = cl.text(r.get("PO NUMBER"));
    const poFlag = cl.keyFlag(poRaw);
    if (poFlag) flags.push(poFlag);
    else if (!poRaw) {
      flags.push("po_blank");
      run.warn(r, "PO NUMBER blank");
    }
    const itemName = cl.text(r.get("Item"));
    const item = lk.item(r.company, itemName);
    const qtyDoc = cl.num(r.get("Qyt/Unit"));
    const uomDoc = cl.uom(r.get("UOM"));
    if (!itemName && qtyDoc === null && !licence && !scrip && !(poRaw && !poFlag)) {
      // Only the BE header data: nothing for a line.
      if (h.r === r) run.loaded(r);
      else run.merged(r);
      continue;
    }
    h.lines.push({
      r,
      rec: {
        company_code: r.company, line_no: h.lines.length + 1, item_id: item?.id ?? null, item_name: itemName,
        qty_doc: qtyDoc, uom_doc: uomDoc, qty: item ? lk.convert(qtyDoc, uomDoc, item.uom) : null, uom: item?.uom ?? "",
        po_no: poRaw && !poFlag ? poRaw.toUpperCase() : null,
        licence_no: licence, authorisation_id: licence ? (book.authIdByLicence.get(licence) ?? null) : null,
        lc_no: cl.text(r.get("LC Number")) || null, scrip_no: scrip, voucher_no: cl.text(r.get("Vrno")) || null,
        flags, source: "migration", source_ref: r.ref,
      },
    });
    if (!itemName && qtyDoc === null) run.warn(r, "BE line has no item and no quantity (only PO / licence)");
  }

  const list = [...headers.values()];
  const ids = await insertMany(run.c, "bills_of_entry", list.map((h) => h.rec));
  const lines: Rec[] = [];
  list.forEach((h, i) => {
    trade.beIdByNo.set(String(h.rec.be_no), ids[i]);
    docs.add(h.r, h.link, { entity: "bills_of_entry", id: ids[i], kind: "be", key: String(h.rec.be_no), type: "be", title: `Bill of entry ${h.rec.be_no}` });
    for (const l of h.lines) {
      lines.push({ ...l.rec, be_id: ids[i] });
      run.loaded(l.r);
    }
  });
  await insertMany(run.c, "be_lines", lines, null);
  run.note("boe", "\"Amount\", \"BOE SUBMISSION DATE TO BANK\", \"Import Qty. as per Advance License\" and \"MATCHING ERP QTY\" have no field in be_lines (balances and ERP qty are calculated/fed); not carried.");
}

// ---------- Module 5 ------------------------------------------------------------------------------

const CONTAINER_RE = /^[A-Z]{4}\d{6,7}$/;

export async function loadShippingBills(run: MigrationRun, lk: Lookups, book: LicenceBook, trade: TradeBook, docs: Docs) {
  const appNos = new Set((await run.c.query<{ sb_no: string }>("SELECT sb_no FROM shipping_bills WHERE source <> 'migration'")).rows.map((x) => x.sb_no));
  const headers = new Map<string, Header & { schemes: Set<string>; dbk: number; dbkRows: SrcRow[]; containers: Map<string, Rec>; remarks: string[]; fob: number; fobFc: number; firstLine: boolean }>();
  const newHeader = (r: SrcRow, sb: string, fromRegister: boolean) => {
    const h = {
      r, fromRegister, link: r.get("LINK OF SB"), lines: [], schemes: new Set<string>(), dbk: 0, dbkRows: [] as SrcRow[],
      containers: new Map<string, Rec>(), remarks: [] as string[], fob: 0, fobFc: 0, firstLine: true,
      rec: {
        company_code: r.company, sb_no: sb, sb_date: null, leo_date: null, port_code: null, cha_id: null, buyer_id: null,
        buyer_name: "", consignee_name: "", country_code: null, fob_inr: null, fob_fc: null, currency: "USD",
        exchange_rate: null, igst_amount: null, scheme_codes: [] as string[], contract_no: null, invoice_no: null,
        status: "Filed", query_text: "", remarks: "", source: "migration", source_ref: r.ref,
      } as Rec,
    };
    headers.set(sb, h);
    return h;
  };

  for (const r of await run.tab("icegate-sb")) {
    const sb = cl.docNo(r.get("SB No."));
    if (!sb) {
      run.fail(r, `SB No. "${cl.text(r.get("SB No."))}" is not a number`);
      continue;
    }
    if (appNos.has(sb)) {
      run.fail(r, `SB ${sb} already entered in the app; sheet row not loaded`);
      continue;
    }
    const dup = headers.get(sb);
    if (dup) {
      run.fail(r, `Duplicate SB ${sb} (same as row ${dup.r.rowNo})`);
      continue;
    }
    const h = newHeader(r, sb, true);
    h.rec.sb_date = cl.date(r.get("SB Date"));
    h.rec.port_code = await lk.port(r.get("Location"));
    const q = [cl.text(r.get("Query Raised")) && `Raised: ${cl.text(r.get("Query Raised"))}`, cl.text(r.get("Query Replied")) && `Replied: ${cl.text(r.get("Query Replied"))}`].filter(Boolean);
    h.rec.query_text = q.join("; ");
    h.rec.invoice_no = cl.text(r.get("TAX INV NO")) || null;
    if (cl.text(r.get("Current Status"))) h.remarks.push(`ICEGATE status: ${cl.text(r.get("Current Status"))}`);
    if (!h.rec.sb_date) run.warn(r, `SB Date "${cl.text(r.get("SB Date"))}" not readable`);
    run.loaded(r);
  }

  const sbRows = await run.tab("shipping-bill");
  const cols = sbRows[0] ? Object.keys(sbRows[0].data) : [];
  const allCols: string[] = (await run.c.query<{ columns: string[] }>("SELECT columns FROM exim_tabs WHERE tab_key = 'shipping-bill'")).rows[0]?.columns ?? cols;
  const from = allCols.findIndex((c) => c.toUpperCase() === "FOB EXP ITEM");
  const to = allCols.findIndex((c) => c.toUpperCase() === "EPCG LICENSE DESCRIPTION");
  const rmCols = from >= 0 && to > from ? allCols.slice(from + 1, to) : [];
  run.note("shipping-bill", `Per-RM columns turned into RM-consumed lines: ${rmCols.join(", ")}.`);

  for (const r of sbRows) {
    const sb = cl.docNo(r.get("SHIPPING BILL NO."));
    if (!sb) {
      run.fail(r, cl.text(r.get("SHIPPING BILL NO.")) ? `SHIPPING BILL NO. "${cl.text(r.get("SHIPPING BILL NO."))}" is not a number` : "SHIPPING BILL NO. blank");
      continue;
    }
    if (appNos.has(sb)) {
      run.fail(r, `SB ${sb} already entered in the app; sheet row not loaded`);
      continue;
    }
    let h = headers.get(sb);
    if (!h) {
      h = newHeader(r, sb, false);
      h.rec.sb_date = cl.date(r.get("SHIPPING BILL DATE"));
      run.warn(r, `SB ${sb} not in MASTER-ICEGATE-SB: header made from SHIPPING BILL`);
    }
    if (h.firstLine) {
      h.firstLine = false;
      const rec = h.rec;
      rec.company_code = r.company;
      rec.sb_date = rec.sb_date ?? cl.date(r.get("SHIPPING BILL DATE"));
      rec.leo_date = cl.date(r.get("LEO DATE"));
      rec.port_code = rec.port_code ?? (await lk.port(r.get("PORT OF LDG. CODE")));
      rec.cha_id = await lk.agency("CHA", r.get("CHA"));
      const country = lk.country(r.get("COUNTRY OF FINAL DESTINATION")) ?? lk.country(r.get("COUNTRY OF DISCHARGE")) ?? lk.country(r.get("COUNTRY OF BL"));
      rec.country_code = country;
      rec.buyer_name = cl.name(r.get("BUYER NAME"));
      rec.buyer_id = await lk.party(r.company, "buyer", r.get("BUYER NAME"), country, r.get("BUYER ADDRESS"));
      rec.consignee_name = cl.name(r.get("CONSIGNEE"));
      await lk.party(r.company, "consignee", r.get("CONSIGNEE"), country, r.get("CONSIGNEE ADDRESS"));
      rec.currency = cl.text(r.get("CURRENCY OF SHIPPING BILL")).toUpperCase() || "USD";
      const xr = cl.num(r.get("EXCHANGE RATE"));
      rec.exchange_rate = xr && xr > 0 ? xr : null;
      rec.igst_amount = cl.num(r.get("IGST VALUE"));
      rec.contract_no = cl.text(r.get("Export Contract No")) || null;
      rec.invoice_no = rec.invoice_no ?? (cl.text(r.get("COMMERCIAL INVOICE NO")) || null);
      rec.status = rec.leo_date ? "LEO" : "Filed";
      const st = cl.text(r.get("Shipping Bill Status"));
      if (st && !/^NOT CANCELLED$/i.test(st)) h.remarks.push(`Sheet status: ${st}`);
      if (cl.text(r.get("Remarks"))) h.remarks.push(cl.text(r.get("Remarks")));
      if (cl.text(r.get("Bank Lodgement"))) h.remarks.push(`Bank lodgement: ${cl.text(r.get("Bank Lodgement"))}${cl.date(r.get("Bank Lodgement Receiving Date")) ? ` (${cl.date(r.get("Bank Lodgement Receiving Date"))})` : ""}`);
      if (!country && cl.text(r.get("COUNTRY OF FINAL DESTINATION"))) run.warn(r, `Country "${cl.text(r.get("COUNTRY OF FINAL DESTINATION"))}" not in M4 Country`);
    }
    const scheme = cl.text(r.get("SCHEME DESCRIPTION")).toUpperCase();
    if (/ADVANCE/.test(scheme)) h.schemes.add("AA");
    if (/EPCG/.test(scheme)) h.schemes.add("EPCG");
    if (/DRAWBACK|DBK/.test(scheme)) h.schemes.add("DRAWBACK");
    if (cl.truthy(r.get("MEIS"))) h.schemes.add("MEIS");
    if (cl.truthy(r.get("RODTEPN"))) h.schemes.add("RODTEP");

    // Licence whose export obligation this line meets (10 digits and known; the IEC is not a licence).
    let licence: string | null = null;
    for (const col of ["ADV LICENSE NO/ RECPT NO", "Licence/Authorisation/Scrip No.", "E LICENSE DETAILS"]) {
      const v = cl.text(r.get(col)).replace(/\s+/g, "");
      if (!v || /^0292005261$/.test(v)) continue;
      const fix = cl.licence(v, book.known);
      if (fix.value && book.authIdByLicence.has(fix.value)) {
        licence = fix.value;
        if (fix.fixed) run.warn(r, `${col}: ${fix.fixed}`);
        break;
      }
    }
    const lineDbkRaw = r.get("TOTAL DBK AMOUNT FOR ITEM -INR");
    if (cl.isSheetError(lineDbkRaw) || cl.isSheetError(r.get("TOTAL DBK-INR"))) run.warn(r, "Drawback cell shows #REF!: not copied; drawback rebuilt from the item amounts that are numbers");
    const lineDbk = cl.num(lineDbkRaw);
    if (lineDbk && lineDbk > 0) {
      h.dbk += lineDbk;
      h.dbkRows.push(r);
      h.schemes.add("DRAWBACK");
    }
    const fob = cl.num(r.get("FOB INR"));
    const fobFc = cl.num(r.get("TOTAL VALUE FC"));
    if (fob) h.fob += fob;
    if (fobFc) h.fobFc += fobFc;
    const itemCode = cl.text(r.get("ITEM CODE")).toUpperCase();
    const item = itemCode ? (lk.itemByCode.get(`${r.company}|${itemCode}`) ?? null) : null;
    const qtyDoc = cl.num(r.get("QUANTITY"));
    const uomDoc = cl.uom(r.get("UOM"));
    const rm: Rec[] = [];
    for (const col of rmCols) {
      const q = cl.num(r.get(col));
      if (!q) continue;
      const rmItem = lk.itemInHeading(r.company, col);
      rm.push({ company_code: r.company, item_id: rmItem?.id ?? null, rm_name: col.toUpperCase(), qty: q, uom: rmItem?.uom ?? "", source: "migration", source_ref: r.ref });
    }
    for (const token of cl.text(r.get("CONTAINER NO")).toUpperCase().split(/[\s,;/&]+/)) {
      if (!CONTAINER_RE.test(token) || h.containers.has(token)) continue;
      h.containers.set(token, {
        company_code: r.company, container_no: token, seal_no: cl.text(r.get("SEAL NO")),
        size: cl.num(r.get("CONTAINER SIZE")) ? cl.text(r.get("CONTAINER SIZE")) : "",
      });
    }
    h.lines.push({
      r,
      extra: rm,
      rec: {
        company_code: r.company, line_no: h.lines.length + 1, item_id: item?.id ?? null,
        item_name: cl.text(r.get("ITEM NAME")) || cl.text(r.get("ITEM DESCRIPTION")),
        hsn: cl.text(r.get("OTE")).replace(/\s+/g, ""),
        qty_doc: qtyDoc, uom_doc: uomDoc,
        qty: item ? lk.convert(qtyDoc, uomDoc, item.uom) : qtyDoc, uom: item ? item.uom : uomDoc,
        fob_inr: fob, fob_fc: fobFc, licence_no: licence,
        authorisation_id: licence ? (book.authIdByLicence.get(licence) ?? null) : null,
        drawback_sr_no: cl.text(r.get("DBK SR NO")) && cl.text(r.get("DBK SR NO")) !== "0" ? cl.text(r.get("DBK SR NO")) : null,
        source: "migration", source_ref: r.ref,
      },
    });
  }

  // SHIPPING BILL VS CONTRACT: contract and consignee per SB.
  for (const r of await run.tab("sb-vs-contract")) {
    const sb = cl.docNo(r.get("SHIPPING BILL NO."));
    const h = sb ? headers.get(sb) : undefined;
    if (!sb || !h) {
      run.fail(r, sb ? `SB ${sb} not in the SB registers` : "SHIPPING BILL NO. blank");
      continue;
    }
    const cp = cl.contractParty(r.get("CONTRACT NO@PARTY NAME"));
    if (cp.contract) {
      if (h.rec.contract_no && h.rec.contract_no !== cp.contract) h.remarks.push(`Contract on SB: ${h.rec.contract_no}`);
      h.rec.contract_no = cp.contract;
      if (cp.party) await lk.party(String(h.rec.company_code), "customer", cp.party);
    } else run.warn(r, cp.note ? `Not mapped to an ERP contract ("${cp.note}")` : "Not mapped to an ERP contract (blank)");
    if (!h.rec.consignee_name && cl.text(r.get("CONSIGNEE"))) h.rec.consignee_name = cl.name(r.get("CONSIGNEE"));
    if (cl.text(r.get("CONSIGNEE"))) await lk.party(String(h.rec.company_code), "consignee", r.get("CONSIGNEE"), null, r.get("CONSIGNEE ADDRESS"));
    run.merged(r);
  }

  const list = [...headers.values()];
  for (const h of list) {
    h.rec.scheme_codes = [...h.schemes].sort();
    if (h.fob) h.rec.fob_inr = Math.round(h.fob * 100) / 100;
    if (h.fobFc) h.rec.fob_fc = Math.round(h.fobFc * 100) / 100;
    h.rec.remarks = [...new Set(h.remarks)].join("; ");
  }
  const appDbk = new Set((await run.c.query<{ sb_no: string }>("SELECT sb_no FROM benefit_claims WHERE benefit = 'DRAWBACK' AND source <> 'migration'")).rows.map((x) => x.sb_no));
  const ids = await insertMany(run.c, "shipping_bills", list.map((h) => h.rec));
  const lineRecs: Rec[] = [];
  const lineExtra: Rec[][] = [];
  const lineSb: number[] = [];
  const containers: Rec[] = [];
  const claims: Rec[] = [];
  list.forEach((h, i) => {
    const sb = String(h.rec.sb_no);
    trade.sbIdByNo.set(sb, ids[i]);
    trade.sbCompany.set(sb, String(h.rec.company_code));
    trade.sbDate.set(sb, (h.rec.sb_date as string | null) ?? null);
    docs.add(h.r, h.link, { entity: "shipping_bills", id: ids[i], kind: "sb", key: sb, type: "sb", title: `Shipping bill ${sb}` });
    for (const l of h.lines) {
      lineRecs.push({ ...l.rec, sb_id: ids[i] });
      lineExtra.push(l.extra ?? []);
      lineSb.push(ids[i]);
      run.loaded(l.r);
    }
    for (const c of h.containers.values()) containers.push({ ...c, sb_id: ids[i] });
    if (h.dbk > 0 && appDbk.has(sb)) run.warn(h.dbkRows[0], `Drawback claim for SB ${sb} already entered in the app; sheet amounts not loaded`);
    else if (h.dbk > 0) {
      claims.push({
        company_code: String(h.rec.company_code), sb_id: ids[i], sb_no: sb, benefit: "DRAWBACK",
        claim_amount: Math.round(h.dbk * 100) / 100, status: "Claimed",
        remarks: "Rebuilt from the item drawback amounts of SHIPPING BILL", source: "migration", source_ref: h.dbkRows[0].ref,
      });
    }
  });
  const lineIds = await insertMany(run.c, "sb_lines", lineRecs);
  const rm: Rec[] = [];
  lineIds.forEach((id, i) => {
    for (const x of lineExtra[i]) rm.push({ ...x, sb_id: lineSb[i], sb_line_id: id });
  });
  await insertMany(run.c, "sb_rm_consumed", rm, null);
  await insertMany(run.c, "sb_containers", containers, null);
  await insertMany(run.c, "benefit_claims", claims, null);
  run.note("shipping-bill", `${rm.length} RM-consumed lines, ${containers.length} containers, ${claims.length} drawback claims rebuilt.`);
  run.note("icegate-sb", "Backfill of 2024–2026 SBs missing here is done by the ICEGATE fetch (feeds), not by this migration.");
}
