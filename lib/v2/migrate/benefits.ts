/**
 * Module 6 Benefits & Scrips: RODTEP VS SHIPPING BILL, MEIS RECVD STATUS (drawback comes from the
 * SHIPPING BILL tab, see trade.ts). Module 7 Realisation: BRC STATUS (two side-by-side tables) and E-BRC.
 */
import { insertMany, type MigrationRun, type SrcRow } from "./context";
import type { Lookups } from "./masters";
import type { TradeBook } from "./trade";
import * as cl from "./clean";

type Rec = Record<string, string | number | boolean | null | string[]>;

const today = () => new Date().toISOString().slice(0, 10);

/** Scrip numbers of both benefit tabs, read before the BOE lines (whose AL NO may hold one). */
export async function collectScripNos(run: MigrationRun): Promise<Set<string>> {
  const s = new Set<string>();
  for (const r of await run.tab("meis-recvd")) {
    const v = cl.text(r.get("MEIS SCRIP NO")).replace(/\s+/g, "");
    if (/^\d{6,}$/.test(v)) s.add(v);
  }
  for (const r of await run.tab("rodtep-vs-sb")) {
    const v = cl.text(r.get("RODTEP SCRIP NO")).replace(/\s+/g, "");
    if (/^\d{6,}$/.test(v)) s.add(v);
  }
  return s;
}

interface ScripDraft {
  r: SrcRow;
  rec: Rec;
  sbs: Map<string, number | null>;
  uses: Rec[];
  claimKey: string | null;
}

async function existingKeys(run: MigrationRun) {
  const claims = new Set((await run.c.query<{ k: string }>("SELECT sb_no || '|' || benefit AS k FROM benefit_claims WHERE source <> 'migration'")).rows.map((x) => x.k));
  const scrips = new Set((await run.c.query<{ scrip_no: string }>("SELECT scrip_no FROM scrips WHERE source <> 'migration'")).rows.map((x) => x.scrip_no));
  return { claims, scrips };
}

export async function loadBenefits(run: MigrationRun, lk: Lookups, trade: TradeBook) {
  const existing = await existingKeys(run);
  // Drawback claims were written with the shipping bills; their keys count as taken.
  for (const x of (await run.c.query<{ k: string }>("SELECT sb_no || '|' || benefit AS k FROM benefit_claims WHERE source = 'migration'")).rows) existing.claims.add(x.k);
  const claims = new Map<string, { r: SrcRow; rec: Rec }>();
  const scrips = new Map<string, ScripDraft>();

  // ----- RoDTEP
  let lastScrip: ScripDraft | null = null;
  for (const r of await run.tab("rodtep-vs-sb")) {
    const sb = cl.docNo(r.get("SHIPPING BILL NO."));
    const scripNo = cl.text(r.get("RODTEP SCRIP NO")).replace(/\s+/g, "");
    await lk.port(r.get("SHIPPING LOCATION"));
    let scrip: ScripDraft | null = null;
    if (scripNo) {
      if (existing.scrips.has(scripNo)) {
        run.fail(r, `Scrip ${scripNo} already entered in the app; sheet row not loaded`);
        continue;
      }
      scrip = scrips.get(scripNo) ?? null;
      if (!scrip) {
        const expires = cl.date(r.get("SCRIP EXPIRY DATE"));
        scrip = {
          r, sbs: new Map(), uses: [], claimKey: null,
          rec: {
            company_code: r.company, scrip_no: scripNo, benefit: "RODTEP", file_no: "", fob_value: null,
            issued_on: cl.date(r.get("SCRIP ISSUE DATE")), expires_on: expires,
            duty_credit: cl.num(r.get("TOTAL AMOUNT")), status: expires && expires < today() ? "Expired" : "Scrip generated",
            source: "migration", source_ref: r.ref,
          },
        };
        scrips.set(scripNo, scrip);
      } else if (scrip.rec.duty_credit === null) scrip.rec.duty_credit = cl.num(r.get("TOTAL AMOUNT"));
      lastScrip = scrip;
    }
    const balance = cl.num(r.get("TOTAL BALANCE"));
    if (scrip && balance && balance > 0 && scrip.rec.expires_on && String(scrip.rec.expires_on) < today()) {
      run.warn(r, `Scrip ${scrip.rec.scrip_no} expired on ${scrip.rec.expires_on} but the sheet shows balance ${balance}`);
    }
    // Utilisation against a BE (on the scrip's own row or a following row).
    const usedBe = cl.docNo(r.get("USED AGAINST BOE NO"));
    const usedAmt = cl.num(r.get("UTILIZED AMOUNT"));
    const useScrip = scrip ?? lastScrip;
    if (usedBe && useScrip) {
      if (usedAmt === null) run.warn(r, `Use against BE ${usedBe}: amount blank; not recorded`);
      else useScrip.uses.push({ company_code: r.company, be_no: usedBe, be_id: trade.beIdByNo.get(usedBe) ?? null, used_on: cl.date(r.get("BOE DATE")), amount: usedAmt, source: "migration", source_ref: r.ref });
    }
    if (!sb) {
      if (scrip || (usedBe && useScrip)) {
        run.merged(r);
        run.warn(r, "SHIPPING BILL NO. blank (flagged): only the scrip / its use was taken");
      } else run.fail(r, "SHIPPING BILL NO. blank (flagged)");
      continue;
    }
    if (scrip) scrip.sbs.set(sb, cl.num(r.get("SANCTION AMOUNT AS PER ICEGATE")) ?? cl.num(r.get("RODTEP AMOUNT")));
    const key = `${sb}|RODTEP`;
    if (existing.claims.has(key)) {
      run.fail(r, `RoDTEP claim for SB ${sb} already entered in the app`);
      continue;
    }
    const sanctioned = cl.num(r.get("SANCTION AMOUNT AS PER ICEGATE"));
    const prev = claims.get(key);
    if (prev) {
      run.merged(r);
      continue;
    }
    if (!trade.sbIdByNo.has(sb)) run.warn(r, `SB ${sb} not in the SB registers: claim kept with the SB no only`);
    claims.set(key, {
      r,
      rec: {
        company_code: trade.sbCompany.get(sb) ?? r.company, sb_id: trade.sbIdByNo.get(sb) ?? null, sb_no: sb, benefit: "RODTEP",
        claim_amount: cl.num(r.get("RODTEP AMOUNT")), sanctioned_amount: sanctioned && sanctioned > 0 ? sanctioned : null,
        status: scrip ? "Scrip generated" : sanctioned ? "Claimed" : "SB filed",
        remarks: "", source: "migration", source_ref: r.ref,
      },
    });
    if (scrip && !scrip.claimKey) scrip.claimKey = key;
    run.loaded(r);
  }

  // ----- MEIS (closed scheme, history; scrip status from its validity)
  for (const r of await run.tab("meis-recvd")) {
    const sb = cl.docNo(r.get("SHIPPING BILL NO"));
    if (!sb) {
      run.fail(r, "SHIPPING BILL NO blank");
      continue;
    }
    const applicable = cl.text(r.get("MEIS APPLICABLE")).toUpperCase();
    const scripNo = cl.text(r.get("MEIS SCRIP NO")).replace(/\s+/g, "");
    if (applicable === "NO" && !scripNo) {
      run.fail(r, "MEIS APPLICABLE = NO: no MEIS claim for this SB, nothing to load");
      continue;
    }
    const key = `${sb}|MEIS`;
    if (existing.claims.has(key)) {
      run.fail(r, `MEIS claim for SB ${sb} already entered in the app`);
      continue;
    }
    if (claims.has(key)) {
      run.fail(r, `Duplicate MEIS row for SB ${sb}`);
      continue;
    }
    let status = "Claimed";
    if (scripNo) {
      if (existing.scrips.has(scripNo)) {
        run.fail(r, `Scrip ${scripNo} already entered in the app; sheet row not loaded`);
        continue;
      }
      const validity = cl.date(r.get("VALIDITY OF SCRIP"));
      status = validity && validity < today() ? "Expired" : "Scrip received";
      const credit = cl.num(r.get("DUTY CREDIT"));
      const sheetStatus = cl.text(r.get("CURRENT STATUS")).toUpperCase();
      if ((credit ?? 0) === 0 && sheetStatus === "ACTIVE") run.warn(r, `Scrip ${scripNo}: duty credit 0.00 but marked ACTIVE`);
      if (sheetStatus && status === "Expired" && sheetStatus === "ACTIVE") run.warn(r, `Scrip ${scripNo} marked ACTIVE in the sheet but its validity ended ${validity}: status set to Expired`);
      let s = scrips.get(scripNo);
      if (!s) {
        s = {
          r, sbs: new Map(), uses: [], claimKey: key,
          rec: {
            company_code: trade.sbCompany.get(sb) ?? r.company, scrip_no: scripNo, benefit: "MEIS",
            file_no: cl.ident(r.get("FILE NUMBER")).replace(/\/+$/, ""), issued_on: cl.date(r.get("SCRIP DATE")), expires_on: validity,
            fob_value: cl.num(r.get("FOB VALUE")), duty_credit: credit, status,
            source: "migration", source_ref: r.ref,
          },
        };
        scrips.set(scripNo, s);
      }
      s.sbs.set(sb, cl.num(r.get("DUTY CREDIT")));
    }
    if (!trade.sbIdByNo.has(sb)) run.warn(r, `SB ${sb} not in the SB registers: claim kept with the SB no only`);
    claims.set(key, {
      r,
      rec: {
        company_code: trade.sbCompany.get(sb) ?? r.company, sb_id: trade.sbIdByNo.get(sb) ?? null, sb_no: sb, benefit: "MEIS",
        claim_amount: null, sanctioned_amount: cl.num(r.get("DUTY CREDIT")) || null,
        status, remarks: [cl.text(r.get("PAYMENT STATUS")), cl.text(r.get("CURRENT STATUS")) && `Sheet status: ${cl.text(r.get("CURRENT STATUS"))}`].filter(Boolean).join("; "),
        source: "migration", source_ref: r.ref,
      },
    });
    run.loaded(r);
  }

  const claimList = [...claims.entries()];
  const claimIds = await insertMany(run.c, "benefit_claims", claimList.map(([, c]) => c.rec));
  const claimIdByKey = new Map(claimList.map(([k], i) => [k, claimIds[i]]));
  const scripList = [...scrips.values()];
  const scripIds = await insertMany(run.c, "scrips", scripList.map((s) => ({ ...s.rec, claim_id: s.claimKey ? (claimIdByKey.get(s.claimKey) ?? null) : null })));
  const links: Rec[] = [];
  const uses: Rec[] = [];
  scripList.forEach((s, i) => {
    for (const [sb, amount] of s.sbs) links.push({ scrip_id: scripIds[i], sb_no: sb, amount });
    for (const u of s.uses) uses.push({ ...u, scrip_id: scripIds[i] });
  });
  await insertMany(run.c, "scrip_sbs", links, null);
  await insertMany(run.c, "scrip_utilisations", uses, null);
  run.note("rodtep-vs-sb", `${scrips.size} scrips (RoDTEP + MEIS), ${uses.length} uses against BEs. Typed balances are not loaded (calculated).`);
}

// ---------- Module 7 ------------------------------------------------------------------------------

export async function loadRealisation(run: MigrationRun, lk: Lookups, trade: TradeBook): Promise<Map<string, number>> {
  const appEbrc = new Set((await run.c.query<{ ebrc_no: string }>("SELECT ebrc_no FROM ebrcs WHERE source <> 'migration'")).rows.map((x) => x.ebrc_no));
  const real = new Map<string, { r: SrcRow; rec: Rec; receipts: Rec[] }>();
  const realKey = (sb: string, inv: string | null) => `${sb}|${inv ?? ""}`;
  const anyForSb = (sb: string) => [...real.entries()].find(([k]) => k.startsWith(`${sb}|`))?.[0] ?? null;

  for (const r of await run.tab("brc-status")) {
    let used = false;
    // Left table: realised vs FOB per SB.
    const sbL = cl.docNo(r.get("SHB No"));
    if (sbL) {
      const due = cl.num(r.get("DUE AMOUNT"));
      const remark = cl.text(r.get("REMARKS"));
      const k = realKey(sbL, null);
      if (!real.has(k)) {
        const cp = cl.contractParty(r.get("CONTRACT NO@PARTY NAME"));
        real.set(k, {
          r, receipts: [],
          rec: {
            company_code: trade.sbCompany.get(sbL) ?? r.company, sb_id: trade.sbIdByNo.get(sbL) ?? null, sb_no: sbL, invoice_no: null,
            invoice_value: cl.num(r.get("FOB VALUE")), currency: cl.text(r.get("CURRENCY OF REALISATION")).toUpperCase() || "USD",
            writeoff_reason: /WRIT/i.test(remark) ? remark : "",
            status: due !== null && due <= 0 ? "Realised" : cl.num(r.get("REALISED VALUE IN FOREIGN CURRENCY")) ? "Part realised" : "Invoiced",
            remarks: [remark, cp.contract && `Contract ${cp.contract}`, cp.party, cp.note, due !== null && `Due as per sheet: ${due}`].filter(Boolean).join("; "),
            source: "migration", source_ref: r.ref,
          },
        });
        if (due !== null && due < 0) run.warn(r, `SB ${sbL}: realised less than FOB by ${-due}${remark ? ` (${remark})` : ""}; write-off needs approval in the app`);
      } else run.warn(r, `SB ${sbL} repeated in the left table; first row kept`);
      used = true;
    }
    // Right table: invoices with BRC pending.
    const sbR = cl.docNo(r.get("SB NO."));
    if (sbR) {
      const inv = cl.text(r.get("INVOICE DETAILS")) || null;
      const k = realKey(sbR, inv);
      if (!real.has(k)) {
        const received = cl.num(r.get("PAYMENT RECEIVED"));
        const value = cl.num(r.get("VALUE"));
        const cp = cl.contractParty(r.get("CONTRACT NO@PARTY NAME (2)"));
        const entry = {
          r, receipts: [] as Rec[],
          rec: {
            company_code: trade.sbCompany.get(sbR) ?? r.company, sb_id: trade.sbIdByNo.get(sbR) ?? null, sb_no: sbR, invoice_no: inv,
            invoice_value: value, currency: cl.text(r.get("CURRENCY OF REALISATION (2)")).toUpperCase() || "USD",
            writeoff_reason: "",
            status: received && value && received >= value ? "Realised" : received ? "Part realised" : "Invoiced",
            remarks: [cl.text(r.get("REMARKS (2)")), cl.text(r.get("AS PER REMARKS OF SAJAL SAHA")), cl.text(r.get("CONSIGNEE NAME")) && `Consignee: ${cl.text(r.get("CONSIGNEE NAME"))}`, cp.contract && `Contract ${cp.contract}`, cp.party].filter(Boolean).join("; "),
            source: "migration", source_ref: r.ref,
          } as Rec,
        };
        if (received) entry.receipts.push({ company_code: entry.rec.company_code as string, amount_fc: received, currency: entry.rec.currency as string, reference: "BRC STATUS: payment received (no date in the sheet)", source: "migration", source_ref: r.ref });
        real.set(k, entry);
      } else run.warn(r, `SB ${sbR} / invoice ${inv ?? "-"} repeated in the right table; first row kept`);
      used = true;
    }
    if (used) run.loaded(r);
    else run.fail(r, "No SB no in either of the two tables");
  }

  const ebrcs: { r: SrcRow; rec: Rec; sb: string | null; cert: string; bill: string }[] = [];
  const seenNo = new Map<string, number>();
  for (const r of await run.tab("e-brc")) {
    // The bank realisation certificate no is the e-BRC no; "Bill ID" is the bank's bill/LC reference
    // and repeats across many e-BRCs (one bill paid for several SBs).
    const bill = cl.ident(r.get("Bill ID"));
    const cert = cl.ident(r.get("BANK REALISATION CERTIFICATE NO"));
    const no = cert || bill;
    if (!no) {
      run.fail(r, "e-BRC no (bank realisation certificate no) and Bill ID both blank");
      continue;
    }
    if (!cert) run.warn(r, "Bank realisation certificate no blank: Bill ID used as the e-BRC no");
    if (appEbrc.has(no)) {
      run.fail(r, `e-BRC ${no} already entered in the app`);
      continue;
    }
    const first = seenNo.get(no);
    if (first !== undefined) {
      run.fail(r, `Duplicate e-BRC ${no} (same as row ${first})`);
      continue;
    }
    seenNo.set(no, r.rowNo);
    const sb = cl.docNo(r.get("SHB No"));
    if (!sb) run.warn(r, "SHB No blank: e-BRC kept without SB");
    await lk.port(r.get("SHB Port"));
    const currency = cl.text(r.get("CURRENCY OF REALISATION")).toUpperCase() || "USD";
    if (sb && !anyForSb(sb)) {
      real.set(realKey(sb, null), {
        r, receipts: [],
        rec: {
          company_code: trade.sbCompany.get(sb) ?? r.company, sb_id: trade.sbIdByNo.get(sb) ?? null, sb_no: sb, invoice_no: null,
          invoice_value: null, currency, writeoff_reason: "", status: "Realised",
          remarks: "Made from E-BRC", source: "migration", source_ref: r.ref,
        },
      });
    }
    const bankName = cl.name(r.get("BANKS NAME"));
    ebrcs.push({
      r, sb, cert, bill,
      rec: {
        company_code: (sb && trade.sbCompany.get(sb)) || r.company, ebrc_no: no, sb_no: sb,
        bank_id: await lk.agency("BANK", bankName), bank_name: bankName,
        realised_on: cl.date(r.get("DATE OF REALISATION OF MONEY BY BANK")) ?? cl.date(r.get("BRC Date")),
        value_fc: cl.num(r.get("REALISED VALUE IN FOREIGN CURRENCY")), currency,
        source: "migration", source_ref: r.ref,
      },
    });
    run.loaded(r);
  }

  const list = [...real.entries()];
  const ids = await insertMany(run.c, "realisations", list.map(([, v]) => v.rec));
  const idByKey = new Map(list.map(([k], i) => [k, ids[i]]));
  const receipts: Rec[] = [];
  list.forEach(([, v], i) => v.receipts.forEach((x) => receipts.push({ ...x, realisation_id: ids[i] })));
  await insertMany(run.c, "realisation_receipts", receipts, null);
  const ebrcIds = await insertMany(run.c, "ebrcs", ebrcs.map((e) => {
    const k = e.sb ? (idByKey.has(realKey(e.sb, null)) ? realKey(e.sb, null) : anyForSb(e.sb)) : null;
    return { ...e.rec, realisation_id: k ? (idByKey.get(k) ?? null) : null };
  }));
  const byCert = new Map<string, number>();
  ebrcs.forEach((e, i) => {
    if (e.cert) byCert.set(e.cert, ebrcIds[i]);
    if (e.bill && !byCert.has(e.bill)) byCert.set(e.bill, ebrcIds[i]);
  });
  run.note("brc-status", "The two side-by-side tables are split: left = realised vs FOB per SB, right = invoices with BRC pending (one realisation per SB + invoice). Write-offs are only noted; approval is done in the app.");
  run.note("e-brc", "e-BRC no = bank realisation certificate no (Bill ID repeats: it is the bank's bill reference).");
  return byCert;
}
