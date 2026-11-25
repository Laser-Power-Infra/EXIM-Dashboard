/** Module 8 Compliance Register: NOTIFICATION (deficiencies), AEO (one row per point), CE CERTIFICATE (fees). */
import { insertMany, type MigrationRun, type SrcRow } from "./context";
import type { Lookups } from "./masters";
import { licenceOf, type LicenceBook } from "./licences";
import * as cl from "./clean";

type Rec = Record<string, string | number | boolean | null | string[]>;

export async function loadNotifications(run: MigrationRun, book: LicenceBook) {
  const out: { r: SrcRow; rec: Rec }[] = [];
  for (const r of await run.tab("notification")) {
    const arn = cl.ident(r.get("APPLICATION NUMBER"));
    const fileNo = cl.ident(r.get("FILE NUMBER"));
    const text = cl.text(r.get("NOTIFICATION"));
    if (!arn && !fileNo && !text) {
      run.fail(r, "No ARN, file no or notice text");
      continue;
    }
    const licence = licenceOf(run, r, r.get("REF NO-LICENSE NO"), book.known, "REF NO-LICENSE NO");
    const appId = (fileNo && book.appIdByFile.get(fileNo)) || (arn && book.appIdByArn.get(arn)) || null;
    if (!appId) run.warn(r, `No application with file no ${fileNo || "-"}${arn ? ` / ARN ${arn}` : ""}: notice kept unlinked`);
    const responded = cl.truthy(r.get("RESPONDED/NOT"));
    const repliedOn = cl.date(r.get("Response date"));
    const approved = cl.truthy(r.get("APPROVAL OF MD SIR"));
    const scheme = cl.text(r.get("SCHEME"));
    out.push({
      r,
      rec: {
        company_code: r.company, kind: "DEFICIENCY",
        title: `${scheme || "DGFT"} deficiency${fileNo ? ` – file ${fileNo}` : ""}`.slice(0, 300),
        arn: arn || null, file_no: fileNo, licence_no: licence,
        application_id: appId, authorisation_id: licence ? (book.authIdByLicence.get(licence) ?? null) : null,
        received_on: cl.date(r.get("RECEIVED DATE")), replied_on: repliedOn,
        approved_by: approved ? "MD (as per sheet)" : null,
        status: responded || repliedOn ? "Replied" : approved ? "Approved" : "Received",
        details: [
          text,
          cl.text(r.get("NOTIFICATION SENT TO")) && `Sent to: ${cl.text(r.get("NOTIFICATION SENT TO"))}`,
          cl.text(r.get("RESPONSES TO BE ATTACHED")) && `Response: ${cl.text(r.get("RESPONSES TO BE ATTACHED"))}`,
          cl.text(r.get("CURRENT STATUS")) && `DGFT status: ${cl.text(r.get("CURRENT STATUS"))}`,
          cl.text(r.get("As per Sangeeta/ Rajesh")) && `Note: ${cl.text(r.get("As per Sangeeta/ Rajesh"))}`,
        ].filter(Boolean).join("\n"),
        source: "migration", source_ref: r.ref,
      },
    });
  }
  await insertMany(run.c, "compliance_items", out.map((o) => o.rec), null);
  for (const o of out) run.loaded(o.r);
}

/** AEO tab is free text: an intro line, then numbered deficiency points with a remark column. */
export async function loadAeo(run: MigrationRun) {
  const rows = await run.tab("aeo");
  if (!rows.length) return;
  const cols: string[] = (await run.c.query<{ columns: string[] }>("SELECT columns FROM exim_tabs WHERE tab_key = 'aeo'")).rows[0]?.columns ?? [];
  const pointCol = cols[0] ?? "Column 1";
  const replyCol = cols[1] ?? "";
  const letterDate = cl.date(replyCol); // the column header is the letter date (04-Oct-23)
  const intro: string[] = [];
  const points: { r: SrcRow; no: number; point: string; reply: string }[] = [];
  let n = 0;
  for (const r of rows) {
    const p = cl.text(r.get(pointCol));
    const reply = [cl.text(r.get(replyCol)), cl.text(r.get("DETAILS"))].filter(Boolean).join(" — ");
    const m = /^(\d+)\s*[.)]\s*(.*)$/.exec(p);
    if (m) {
      n = Math.max(n + 1, Number(m[1]));
      if (points.some((x) => x.no === n)) n = Math.max(...points.map((x) => x.no)) + 1;
      points.push({ r, no: n, point: m[2] || p, reply });
    } else if (p || reply) intro.push([p, reply].filter(Boolean).join(" — "));
    else run.fail(r, "Blank row");
  }
  const company = rows[0].company;
  const [id] = await insertMany(run.c, "compliance_items", [{
    company_code: company, kind: "AEO", title: `AEO-T1 deficiency letter${letterDate ? ` of ${letterDate}` : ""}`,
    received_on: letterDate, status: "Deficiency", details: intro.join("\n"), source: "migration", source_ref: rows[0].ref,
  }]);
  await insertMany(run.c, "compliance_points", points.map((p) => ({
    company_code: company, item_id: id, point_no: p.no, point: p.point, reply: p.reply, status: "Open",
  })), null);
  for (const r of rows) if (!points.some((p) => p.r === r) && (cl.text(r.get(pointCol)) || cl.text(r.get(replyCol)))) run.merged(r);
  for (const p of points) run.loaded(p.r);
  run.note("aeo", `${points.length} deficiency points under one AEO item; replies are the sheet's remarks, status Open until replied in the app.`);
}

export async function loadCeCertificates(run: MigrationRun, lk: Lookups, book: LicenceBook) {
  const out: { r: SrcRow; rec: Rec }[] = [];
  const seen = new Map<string, number>();
  for (const r of await run.tab("ce-certificate")) {
    const inv = cl.text(r.get("INVOICE NO"));
    if (!inv) {
      run.fail(r, "INVOICE NO blank");
      continue;
    }
    if (seen.has(inv)) {
      run.fail(r, `Duplicate invoice ${inv} (same as row ${seen.get(inv)})`);
      continue;
    }
    seen.set(inv, r.rowNo);
    const service = cl.text(r.get("SERVICE"));
    const licMatch = /(?:NO\.?\s*|AUTHORI[SZ]ATION\s*)(0?\d{9,10})/i.exec(service);
    const licence = licMatch ? cl.licence(licMatch[1], book.known).value : null;
    const paidCell = cl.text(r.get("PAYMENT MODE & DATE"));
    const paidOn = cl.date(paidCell);
    if (paidCell && !paidOn) run.warn(r, `Payment "${paidCell}": date not readable`);
    out.push({
      r,
      rec: {
        company_code: r.company, kind: "CE_CERTIFICATE", title: service.slice(0, 300) || "CE certificate",
        licence_no: licence, authorisation_id: licence ? (book.authIdByLicence.get(licence) ?? null) : null,
        agency_id: await lk.agency("CHARTERED_ENGINEER", r.get("COMPANY NAME")),
        invoice_no: inv, fee_amount: cl.num(r.get("INVOICE AMOUNT WITH TAX")), fee_paid_on: paidOn,
        status: paidCell ? "Fee paid" : "Issued", status_on: cl.date(r.get("DATE")),
        details: paidCell ? `Payment: ${paidCell}` : "",
        source: "migration", source_ref: r.ref,
      },
    });
  }
  await insertMany(run.c, "compliance_items", out.map((o) => o.rec), null);
  for (const o of out) run.loaded(o.r);
  run.note("ce-certificate", "Fee amounts are in compliance_items.fee_amount (restricted to Finance and Approver).");
}
