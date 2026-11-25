/**
 * Module 1 DGFT Applications (ALL APPLICATION, OTHERS), Module 2 Authorisations (licence rows of
 * ALL APPLICATION, OTHERS, epcg, Sheet25, EXPORT/IMPORT DETAILS), Module 3 Invalidation Letters.
 */
import { insertMany, type MigrationRun, type SrcRow } from "./context";
import type { Lookups } from "./masters";
import { Docs } from "./documents";
import * as cl from "./clean";

type Rec = Record<string, string | number | boolean | null | string[]>;

/** Licence numbers typed exactly as 10 digits somewhere: the reference for repairing the others. */
export async function knownLicences(run: MigrationRun): Promise<Set<string>> {
  const known = new Set<string>();
  const cols: [string, string][] = [
    ["all-application", "ADVANCE LICENSE NO"],
    ["authorisations", "Authorisation Number"],
    ["epcg", "EPCG license no"],
    ["export-details", "ADVANCE LICENSE NO"],
    ["import-details", "ADVANCE LICENSE NO"],
    ["inv-letter", "ADVANCE LICENSE NO"],
  ];
  for (const [tab, col] of cols) {
    for (const r of await run.tab(tab)) {
      const v = cl.text(r.get(col)).replace(/\s+/g, "");
      if (/^0\d{9}$/.test(v)) known.add(v);
    }
  }
  return known;
}

/** Licence cell -> value; warns about repairs and about text in the key column. */
export function licenceOf(run: MigrationRun, r: SrcRow, raw: string, known: Set<string>, column: string): string | null {
  const flag = cl.keyFlag(raw);
  if (flag) {
    run.warn(r, `${column}: "${cl.text(raw)}" is not a licence no; left blank and flagged (${flag})`);
    return null;
  }
  const fix = cl.licence(raw, known);
  if (fix.fixed) run.warn(r, `${column}: ${fix.fixed}`);
  if (fix.bad) run.warn(r, `${column}: "${fix.bad}" is not a 10-digit licence no; left blank`);
  return fix.value;
}

/** Licence type from its number (021… AA, 023… EPCG); the scheme text only when the number says nothing. */
const typeByNumber = (licence: string): "AA" | "EPCG" | null => (/^021[01]/.test(licence) ? "AA" : /^023/.test(licence) ? "EPCG" : null);
const typeByScheme = (scheme: string): "AA" | "EPCG" | null => {
  const s = scheme.toUpperCase();
  return /EPCG/.test(s) ? "EPCG" : /ADVANCE/.test(s) ? "AA" : null;
};
const authType = (scheme: string, licence: string): "AA" | "EPCG" | "OTHER" => typeByNumber(licence) ?? typeByScheme(scheme) ?? "OTHER";

function appStatus(raw: string): string {
  const s = cl.text(raw).toUpperCase();
  if (/APPROVED|CLOSED|DISPOSED/.test(s)) return "Approved";
  if (/REJECT/.test(s)) return "Rejected";
  if (/WITHDRAW/.test(s)) return "Withdrawn";
  if (/DEFICIEN/.test(s)) return "Deficient";
  return "Applied";
}

function licenceStatus(type: string, current: string): { status: string; note: string | null } {
  const s = cl.text(current).toUpperCase();
  const aa = type !== "EPCG";
  if (!s) return { status: aa ? "Active" : "Issued", note: null };
  if (/^CLOSED/.test(s)) return { status: "Closed (EODC)", note: s === "CLOSED" ? null : `Sheet status: ${s}` };
  if (/APPLIED FOR CLOSURE/.test(s)) return aa ? { status: "Applied for closure", note: null } : { status: "Issued", note: "Sheet status: APPLIED FOR CLOSURE" };
  if (/DEFICIEN/.test(s)) return { status: aa ? "Deficient" : "Issued", note: `Sheet status: ${s}` };
  if (s === "ACTIVE") return { status: aa ? "Active" : "Issued", note: null };
  return { status: aa ? "Active" : "Issued", note: `Sheet status: ${s}` };
}

interface AuthDraft {
  licence: string;
  company: string;
  type: "AA" | "EPCG" | "OTHER";
  arn: string | null;
  fileNo: string;
  issuedOn: string | null;
  importValidUntil: string | null;
  eoDueOn: string | null;
  cif: number | null;
  fob: number | null;
  dutySaved: number | null;
  eoValue: number | null;
  status: string;
  remarks: string[];
  ref: string;
  /** ARN of the application it was issued on (linked after applications load). */
  appArn: string | null;
  appFileNo: string | null;
}

/** Shared between the loaders: applications by ARN / file no, authorisations by licence. */
export class LicenceBook {
  appIdByArn = new Map<string, number>();
  appIdByFile = new Map<string, number>();
  appCompanyByArn = new Map<string, string>();
  drafts = new Map<string, AuthDraft>();
  authIdByLicence = new Map<string, number>();
  /** Licences entered in the app (not from migration): sheet rows for them are not loaded. */
  appLicences = new Set<string>();
  appArns = new Set<string>();

  constructor(readonly known: Set<string>) {}

  draft(licence: string, company: string, type: AuthDraft["type"], ref: string): AuthDraft {
    let d = this.drafts.get(licence);
    if (!d) {
      d = {
        licence, company, type, arn: null, fileNo: "", issuedOn: null, importValidUntil: null, eoDueOn: null,
        cif: null, fob: null, dutySaved: null, eoValue: null, status: type === "EPCG" ? "Issued" : "Active",
        remarks: [], ref, appArn: null, appFileNo: null,
      };
      this.drafts.set(licence, d);
    }
    return d;
  }
}

const fill = <T>(cur: T | null, v: T | null): T | null => (cur === null || cur === "" ? v : cur);

// ---------- Module 1: ALL APPLICATION ------------------------------------------------------------

export async function loadApplications(run: MigrationRun, book: LicenceBook, docs: Docs) {
  const existing = await run.c.query<{ arn: string }>("SELECT arn FROM dgft_applications WHERE source <> 'migration'");
  for (const e of existing.rows) book.appArns.add(e.arn);
  const lic = await run.c.query<{ licence_no: string }>("SELECT licence_no FROM authorisations WHERE source <> 'migration'");
  for (const e of lic.rows) book.appLicences.add(e.licence_no);

  const rows = await run.tab("all-application");
  const firstByArn = new Map<string, { r: SrcRow; rec: Rec }>();
  const out: { r: SrcRow; rec: Rec; link: string; deficiency: string }[] = [];

  for (const r of rows) {
    const scheme = cl.text(r.get("TYPE OF SCHEME"));
    const sub = cl.text(r.get("TYPE OF SUB SCHEME"));
    const arn = cl.ident(r.get("APPLICATION NUMBER"));
    const fileNo = cl.ident(r.get("FILE NUMBER"));
    const licenceRaw = r.get("ADVANCE LICENSE NO");
    const licence = licenceOf(run, r, licenceRaw, book.known, "ADVANCE LICENSE NO");
    const na = Object.entries(r.data).filter(([, v]) => cl.isSheetError(v)).map(([k]) => k);
    if (na.length) run.warn(r, `#N/A / #REF! dropped in: ${na.join(", ")}`);

    // Licence-type rows (issuance of an AA / EPCG) also make the licence in Module 2.
    let issuance = /^ISSUANCE OF (ADVANCE|EPCG)/i.test(sub);
    if (licence && typeByNumber(licence) && typeByScheme(scheme) && typeByNumber(licence) !== typeByScheme(scheme)) {
      run.warn(r, `Scheme says ${typeByScheme(scheme)} but licence ${licence} is an ${typeByNumber(licence)} number: licence data from this row not used`);
      issuance = false;
    }
    if (licence) {
      const type = authType(scheme, licence);
      if (book.appLicences.has(licence)) {
        // entered in the app: leave it alone (reported once below)
      } else {
        const d = book.draft(licence, r.company, type, r.ref);
        if (issuance || !d.appArn) {
          if (issuance) {
            d.type = type;
            d.arn = arn || d.arn;
            d.appArn = arn || d.appArn;
            d.fileNo = fileNo || d.fileNo;
            d.appFileNo = fileNo || d.appFileNo;
            d.fob = fill(d.fob, cl.num(r.get("EXPORT VALUE FOB(INR)")));
            d.cif = fill(d.cif, cl.num(r.get("IMPORT VALUE CIF (INR)")));
            d.importValidUntil = fill(d.importValidUntil, cl.date(r.get("IMPORT VALIDITY")));
            d.eoDueOn = fill(d.eoDueOn, cl.date(r.get("EXPORT VALIDITY")));
            const st = licenceStatus(type, r.get("CURRENT STATUS"));
            d.status = st.status;
            if (st.note) d.remarks.push(st.note);
            d.ref = r.ref;
          }
        }
      }
    }

    if (!arn) {
      if (licence && !book.appLicences.has(licence)) {
        run.merged(r);
        run.warn(r, "APPLICATION NUMBER (ARN) blank: no application made; the licence went to Module 2");
      } else run.fail(r, cl.keyFlag(licenceRaw) ? `ARN blank and licence column says "${cl.text(licenceRaw)}"` : "APPLICATION NUMBER (ARN) blank");
      continue;
    }
    if (book.appArns.has(arn)) {
      run.fail(r, `ARN ${arn} already entered in the app; sheet row not loaded`);
      continue;
    }
    const remarks = [
      cl.text(r.get("REMARKS")),
      cl.text(r.get("CURRENT STATUS")) && `Current status: ${cl.text(r.get("CURRENT STATUS"))}`,
      cl.text(r.get("FILE STATUS")) && `File status: ${cl.text(r.get("FILE STATUS"))}`,
      cl.text(r.get("PARTY REF")) && `Party ref: ${cl.text(r.get("PARTY REF"))}`,
      cl.text(r.get("EXPORT PENDING/ COMPLETED")) && `Export: ${cl.text(r.get("EXPORT PENDING/ COMPLETED"))}`,
      cl.text(r.get("IMPORT PENDING/ COMPLETED")) && `Import: ${cl.text(r.get("IMPORT PENDING/ COMPLETED"))}`,
      cl.text(r.get("REPLY STATUS")) && `Reply: ${cl.text(r.get("REPLY STATUS"))}`,
      cl.text(r.get("UDIN REFERENCE")) && `UDIN: ${cl.text(r.get("UDIN REFERENCE"))}`,
      !licence && cl.text(licenceRaw) && `Licence column said: ${cl.text(licenceRaw)}`,
    ].filter(Boolean).join("; ");

    const rec: Rec = {
      company_code: r.company, arn, file_no: fileNo,
      scheme_code: /EPCG/i.test(scheme) ? "EPCG" : /ADVANCE/i.test(scheme) ? "AA" : "OTHER",
      sub_scheme: [sub, cl.text(scheme) && !/ADVANCE|EPCG/i.test(scheme) ? `(${scheme})` : ""].filter(Boolean).join(" "),
      applied_on: cl.date(r.get("APPLICATION DATE")) ?? cl.date(r.get("FILE DATE")),
      status: appStatus(r.get("FILE STATUS")),
      status_on: cl.date(r.get("DEPTT LETTER DATE")),
      ra_office: cl.text(r.get("RA OFFICE")),
      licence_no: licence,
      fob_value: cl.num(r.get("EXPORT VALUE FOB(INR)")),
      cif_value: cl.num(r.get("IMPORT VALUE CIF (INR)")),
      remarks,
      source: "migration", source_ref: r.ref,
    };
    const first = firstByArn.get(arn);
    if (first) {
      // Same ARN twice: one application; fill its blanks from the repeat.
      for (const k of ["file_no", "licence_no", "applied_on", "fob_value", "cif_value", "ra_office"]) {
        if (first.rec[k] === null || first.rec[k] === "") first.rec[k] = rec[k];
      }
      run.merged(r);
      run.warn(r, `Same ARN as row ${first.r.rowNo}: merged into one application`);
      continue;
    }
    firstByArn.set(arn, { r, rec });
    out.push({ r, rec, link: r.get("LINK OF FILE"), deficiency: r.get("DGFT DEFICIENCY COPY") });
  }

  const ids = await insertMany(run.c, "dgft_applications", out.map((o) => o.rec));
  out.forEach((o, i) => {
    run.loaded(o.r);
    const arn = String(o.rec.arn);
    book.appIdByArn.set(arn, ids[i]);
    book.appCompanyByArn.set(arn, String(o.rec.company_code));
    if (o.rec.file_no) book.appIdByFile.set(String(o.rec.file_no), ids[i]);
    docs.add(o.r, o.link, { entity: "dgft_applications", id: ids[i], kind: "arn", key: arn, type: "application", title: `Application ${arn}` });
    docs.add(o.r, o.deficiency, { entity: "dgft_applications", id: ids[i], kind: "arn", key: arn, type: "deficiency_letter", title: `Deficiency copy ${arn}` });
  });
  // Applications entered in the app still link by ARN / file no.
  const all = await run.c.query<{ id: string; arn: string; file_no: string }>("SELECT id, arn, file_no FROM dgft_applications WHERE source <> 'migration'");
  for (const a of all.rows) {
    book.appIdByArn.set(a.arn, Number(a.id));
    if (a.file_no) book.appIdByFile.set(a.file_no, Number(a.id));
  }
  run.note("all-application", "Consultant-bill columns are dropped by the sheet sync (lib/tabs.ts HIDDEN_COLUMN), so no consultant bills reached dgft_application_fees.");
}

// ---------- OTHERS (authorisation list), de-duplicated against ALL APPLICATION --------------------

export async function loadOthers(run: MigrationRun, book: LicenceBook) {
  for (const r of await run.tab("authorisations")) {
    const licence = licenceOf(run, r, r.get("Authorisation Number"), book.known, "Authorisation Number");
    if (!licence) {
      run.fail(r, "Authorisation Number blank or not a licence no");
      continue;
    }
    if (book.appLicences.has(licence)) {
      run.fail(r, `Licence ${licence} already entered in the app; sheet row not loaded`);
      continue;
    }
    const fileNo = cl.ident(r.get("File Number from which Authorisation is issued"));
    const d = book.draft(licence, r.company, authType(r.get("Type of Authorisation"), licence), r.ref);
    d.issuedOn = fill(d.issuedOn, cl.date(r.get("Authorisation Date")));
    d.fileNo = d.fileNo || fileNo;
    d.appFileNo = d.appFileNo || fileNo;
    // Same subject as ALL APPLICATION: a row whose file no is already there is a duplicate.
    if (fileNo && book.appIdByFile.has(fileNo)) run.merged(r);
    else {
      run.loaded(r);
      if (fileNo) run.warn(r, `File no ${fileNo} not in ALL APPLICATION: licence kept, no application made`);
    }
  }
}

// ---------- epcg ---------------------------------------------------------------------------------

interface GoodsDraft { licence: string; r: SrcRow; rec: Rec }

export async function loadEpcg(run: MigrationRun, book: LicenceBook): Promise<GoodsDraft[]> {
  const goods: GoodsDraft[] = [];
  let last: string | null = null;
  for (const r of await run.tab("epcg")) {
    const raw = r.get("EPCG license no");
    let licence: string | null = cl.text(raw) ? licenceOf(run, r, raw, book.known, "EPCG license no") : last; // continuation rows
    if (!cl.text(raw) && licence) run.warn(r, `EPCG license no blank: taken from the row above (${licence})`);
    if (!licence) {
      run.fail(r, "EPCG license no blank or not a licence no");
      continue;
    }
    last = licence;
    if (book.appLicences.has(licence)) {
      run.fail(r, `Licence ${licence} already entered in the app; sheet row not loaded`);
      continue;
    }
    const d = book.draft(licence, r.company, "EPCG", r.ref);
    d.type = "EPCG";
    const arn = cl.ident(r.get("application no"));
    d.arn = d.arn || arn || null;
    d.appArn = d.appArn || arn || null;
    d.fileNo = d.fileNo || cl.ident(r.get("file no"));
    d.issuedOn = fill(d.issuedOn, cl.date(r.get("license date")));
    d.cif = fill(d.cif, cl.num(r.get("license import value inr")));
    d.dutySaved = fill(d.dutySaved, cl.num(r.get("duty saving amount")));
    d.eoValue = fill(d.eoValue, cl.num(r.get("value of export reqd")));
    const hsns = cl.text(r.get("license export hsn code")).split(/[\s,/]+/).filter((h) => /^\d{4,8}$/.test(h));
    if (hsns.length > 1) run.warn(r, `Two export HSN codes in one cell (${hsns.join(", ")}): kept in the licence remarks, one per line`);
    if (hsns.length) {
      const line = `Export HSN: ${hsns.join(", ")}`;
      if (!d.remarks.includes(line)) d.remarks.push(line);
    }
    const item = cl.text(r.get("item of import"));
    if (!item) {
      run.merged(r);
      run.warn(r, "No item of import on this row: only the licence data was taken");
      continue;
    }
    const install = cl.text(r.get("Recent Installation Status"));
    const installed = cl.date(r.get("Date of Installation as per License"));
    goods.push({
      licence, r,
      rec: {
        company_code: r.company, item_name: item, hsn: "",
        be_date: cl.date(r.get("Item Recv. Date as per BOE")),
        installed_on: installed,
        status: installed ? "Installed" : "Goods received (BE)",
        source: "migration", source_ref: r.ref,
      },
    });
    if (install) run.warn(r, `Installation status "${install}" kept as text in the licence remarks`);
    if (install) d.remarks.push(`${item}: ${install}`);
  }
  return goods;
}

// ---------- Sheet25 (licence validity): validity dates only; balances are calculated ------------

export async function loadValidity(run: MigrationRun, book: LicenceBook) {
  for (const r of await run.tab("licence-validity")) {
    const licence = licenceOf(run, r, r.get("ADV LIC NO."), book.known, "ADV LIC NO.");
    if (!licence) {
      run.fail(r, "ADV LIC NO. blank");
      continue;
    }
    if (book.appLicences.has(licence)) {
      run.fail(r, `Licence ${licence} already entered in the app; sheet row not loaded`);
      continue;
    }
    const d = book.draft(licence, r.company, authType("", licence), r.ref);
    d.importValidUntil = fill(d.importValidUntil, cl.date(r.get("IMPORT VALIDITY")));
    d.eoDueOn = fill(d.eoDueOn, cl.date(r.get("EXPORT VALIDITY")));
    run.merged(r);
  }
  run.note("licence-validity", "Only validity dates are taken; typed balances (executed / balance qty and value) are dropped because the app calculates them. Pasted columns Z–AA (PENDING EXP DETAIL ENTRY, PARTY REF) dropped.");
}

/** Licences seen only in the detail tabs still need a header. */
export async function draftsFromDetails(run: MigrationRun, book: LicenceBook) {
  for (const tab of ["export-details", "import-details"]) {
    for (const r of await run.tab(tab)) {
      const licence = cl.licence(r.get("ADVANCE LICENSE NO"), book.known).value;
      if (licence && !book.drafts.has(licence) && !book.appLicences.has(licence)) {
        const d = book.draft(licence, r.company, authType("", licence), r.ref);
        d.remarks.push(`Not in ALL APPLICATION / OTHERS: header made from ${tab === "export-details" ? "EXPORT" : "IMPORT"} DETAILS`);
      }
    }
  }
}

/** Writes the authorisations (one per licence) and the EPCG goods lines. */
export async function saveAuthorisations(run: MigrationRun, book: LicenceBook, goods: GoodsDraft[]) {
  const drafts = [...book.drafts.values()];
  const ids = await insertMany(
    run.c,
    "authorisations",
    drafts.map((d) => ({
      company_code: d.company, licence_no: d.licence, auth_type: d.type,
      application_id: (d.appArn && book.appIdByArn.get(d.appArn)) || (d.appFileNo && book.appIdByFile.get(d.appFileNo)) || null,
      arn: d.arn, file_no: d.fileNo, issued_on: d.issuedOn, import_valid_until: d.importValidUntil, eo_due_on: d.eoDueOn,
      cif_value: d.cif, fob_value: d.fob, duty_saved: d.dutySaved, eo_value: d.eoValue,
      status: d.status, remarks: [...new Set(d.remarks)].join("; "),
      source: "migration", source_ref: d.ref,
    })),
  );
  drafts.forEach((d, i) => book.authIdByLicence.set(d.licence, ids[i]));
  const app = await run.c.query<{ id: string; licence_no: string }>("SELECT id, licence_no FROM authorisations WHERE source <> 'migration'");
  for (const a of app.rows) book.authIdByLicence.set(a.licence_no, Number(a.id));

  await insertMany(
    run.c,
    "epcg_goods",
    goods.map((g) => ({ ...g.rec, authorisation_id: book.authIdByLicence.get(g.licence) ?? null })),
    null,
  );
  for (const g of goods) run.loaded(g.r);
}

// ---------- EXPORT DETAILS -> auth_export_lines ---------------------------------------------------

export async function loadExportLines(run: MigrationRun, book: LicenceBook, lk: Lookups) {
  const out: { r: SrcRow; rec: Rec }[] = [];
  const used = new Map<string, Map<number, number>>(); // licence -> sl -> row
  for (const r of await run.tab("export-details")) {
    const licence = licenceOf(run, r, r.get("ADVANCE LICENSE NO"), book.known, "ADVANCE LICENSE NO");
    const authId = licence ? book.authIdByLicence.get(licence) : undefined;
    if (!licence || !authId) {
      run.fail(r, licence ? `Licence ${licence} not found` : "ADVANCE LICENSE NO blank");
      continue;
    }
    if (book.appLicences.has(licence)) {
      run.fail(r, `Licence ${licence} entered in the app; its lines are entered there`);
      continue;
    }
    const slUsed = used.get(licence) ?? new Map<number, number>();
    used.set(licence, slUsed);
    let sl = cl.num(r.get("EXPORT ITEM NO AS PER ADV LICENSE"));
    if (sl === null || !Number.isInteger(sl)) {
      sl = Math.max(0, ...slUsed.keys()) + 1;
      run.warn(r, `Export item no blank: numbered ${sl}`);
    }
    if (slUsed.has(sl)) {
      const next = Math.max(...slUsed.keys()) + 1;
      run.warn(r, `Licence ${licence} export item no ${sl} repeated (also on row ${slUsed.get(sl)}): numbered ${next}; check against the licence`);
      sl = next;
    }
    slUsed.set(sl, r.rowNo);
    const cp = cl.contractParty(r.get("CONTRACT NO@PARTY NAME"));
    if (cp.note) run.warn(r, `CONTRACT NO@PARTY NAME "${cp.note}" has no "@": not split, kept as party text`);
    const partyName = cp.party ?? cp.note ?? "";
    out.push({
      r,
      rec: {
        company_code: r.company, authorisation_id: authId, sl_no: sl,
        item_name: cl.text(r.get("ITEM NAME")), hsn: cl.text(r.get("HSN CODE")).replace(/\s+/g, ""),
        qty: cl.num(r.get("QTY")), uom: cl.uom(r.get("UOM")),
        fob_inr: cl.num(r.get("FOB INR")), fob_usd: cl.num(r.get("FOB USD")),
        contract_no: cp.contract, party_id: cp.party ? await lk.party(r.company, "customer", cp.party) : null,
        party_name: cl.name(partyName),
        erp_item_code: cl.text(r.get("MATCHING ERP ITEM CODE")).toUpperCase() || null,
        source: "migration", source_ref: r.ref,
      },
    });
  }
  await insertMany(run.c, "auth_export_lines", out.map((o) => o.rec), null);
  for (const o of out) run.loaded(o.r);
}

// ---------- IMPORT DETAILS -> auth_import_lines (HSN checked against the Item master) -------------

export async function loadImportLines(run: MigrationRun, book: LicenceBook, lk: Lookups) {
  const out: { r: SrcRow; rec: Rec }[] = [];
  const seq = new Map<string, number>();
  for (const r of await run.tab("import-details")) {
    const licence = licenceOf(run, r, r.get("ADVANCE LICENSE NO"), book.known, "ADVANCE LICENSE NO");
    const authId = licence ? book.authIdByLicence.get(licence) : undefined;
    if (!licence || !authId) {
      run.fail(r, licence ? `Licence ${licence} not found` : "ADVANCE LICENSE NO blank");
      continue;
    }
    if (book.appLicences.has(licence)) {
      run.fail(r, `Licence ${licence} entered in the app; its lines are entered there`);
      continue;
    }
    const sl = (seq.get(licence) ?? 0) + 1;
    seq.set(licence, sl);
    const match = cl.text(r.get("MATCHING NAME FOR IMPORT"));
    const item = lk.item(r.company, match);
    const hsn = cl.text(r.get("HSN CODE")).replace(/\s+/g, "");
    if (match && !item) run.warn(r, `MATCHING NAME FOR IMPORT "${match}" not in M3 Item`);
    if (item && hsn) {
      const sameName = lk.items.filter((i) => i.company === r.company && i.importName === item.importName && i.hsn);
      const ok = sameName.some((i) => i.hsn.slice(0, 4) === hsn.slice(0, 4));
      if (sameName.length && !ok) run.warn(r, `HSN ${hsn} does not match the Item master HSN for ${item.importName} (${[...new Set(sameName.map((i) => i.hsn))].join(", ")})`);
    }
    const natureRaw = cl.text(r.get("NATURE")).toUpperCase();
    const nature = /INV/.test(natureRaw) && !/DIRECT/.test(natureRaw) ? "invalidation" : "direct";
    if (/DIRECT/.test(natureRaw) && /INV/.test(natureRaw)) run.warn(r, `NATURE "${natureRaw}": stored as direct (both direct and invalidation)`);
    out.push({
      r,
      rec: {
        company_code: r.company, authorisation_id: authId, sl_no: sl,
        export_sl_no: (() => { const n = cl.num(r.get("EXPORT SL NO")); return n !== null && Number.isInteger(n) ? n : null; })(),
        item_id: item?.id ?? null, item_name: cl.text(r.get("IMPORT ITEM NAME")), hsn,
        qty: cl.num(r.get("QTY")), uom: cl.uom(r.get("UOM")),
        cif_value: cl.num(r.get("VALUE CIF INR")), rm_name: match.toUpperCase(), nature,
        source: "migration", source_ref: r.ref,
      },
    });
  }
  await insertMany(run.c, "auth_import_lines", out.map((o) => o.rec), null);
  for (const o of out) run.loaded(o.r);
}

// ---------- Module 3: INV LETTER -> invalidation_letters + lines (qty in the Item master UOM) -----

export async function loadInvalidation(run: MigrationRun, book: LicenceBook, lk: Lookups, docs: Docs) {
  const existing = new Set((await run.c.query<{ arn: string }>("SELECT arn FROM invalidation_letters WHERE source <> 'migration'")).rows.map((x) => x.arn));
  const letters = new Map<string, { r: SrcRow; rec: Rec; lines: { r: SrcRow; rec: Rec }[]; link: string }>();
  for (const r of await run.tab("inv-letter")) {
    const arn = cl.ident(r.get("APPLICATION NUMBER"));
    if (!arn) {
      run.fail(r, "APPLICATION NUMBER (ARN) blank");
      continue;
    }
    if (existing.has(arn)) {
      run.fail(r, `Letter ${arn} already entered in the app; sheet row not loaded`);
      continue;
    }
    const licence = licenceOf(run, r, r.get("ADVANCE LICENSE NO"), book.known, "ADVANCE LICENSE NO");
    let letter = letters.get(arn);
    if (!letter) {
      letter = {
        r,
        rec: {
          company_code: r.company, arn, file_no: cl.ident(r.get("File no")), licence_no: licence,
          authorisation_id: (licence && book.authIdByLicence.get(licence)) || null,
          status: "Issued", source: "migration", source_ref: r.ref,
        },
        lines: [],
        link: r.get("APPLICATION LINK"),
      };
      letters.set(arn, letter);
    } else {
      if (!letter.rec.file_no) letter.rec.file_no = cl.ident(r.get("File no"));
      if (!letter.rec.licence_no && licence) {
        letter.rec.licence_no = licence;
        letter.rec.authorisation_id = book.authIdByLicence.get(licence) ?? null;
      }
      if (licence && letter.rec.licence_no && licence !== letter.rec.licence_no) run.warn(r, `Licence ${licence} differs from the letter's first row (${letter.rec.licence_no}); first kept`);
    }
    if (licence && !book.authIdByLicence.has(licence)) run.warn(r, `Licence ${licence} not found in Module 2`);

    const rm = cl.text(r.get("MATCHING NAME FOR IMPORT")).toUpperCase();
    const item = lk.item(r.company, rm);
    const qtyDoc = cl.num(r.get("QTY"));
    const uomDoc = cl.uom(r.get("UOM"));
    let qty: number | null = null;
    let uom = "";
    if (item) {
      qty = lk.convert(qtyDoc, uomDoc, item.uom);
      uom = item.uom;
      if (qtyDoc !== null && qty === null) run.warn(r, `No conversion from ${uomDoc || "(blank)"} to the Item master UOM ${item.uom}`);
    } else run.warn(r, `RM "${rm}" not in M3 Item: qty kept in the letter's unit only`);
    const po = cl.text(r.get("ERP PO NO"));
    const poFlag = cl.keyFlag(po);
    if (!po || poFlag) run.warn(r, po ? `ERP PO NO "${po}": left blank` : "ERP PO NO blank");
    letter.lines.push({
      r,
      rec: {
        company_code: r.company, supplier_id: await lk.party(r.company, "supplier", r.get("PARTY NAME")),
        supplier_name: cl.name(r.get("PARTY NAME")), item_id: item?.id ?? null, rm_name: rm,
        qty_doc: qtyDoc, uom_doc: uomDoc, qty, uom,
        erp_po_no: po && !poFlag ? po.toUpperCase() : null,
        source: "migration", source_ref: r.ref,
      },
    });
  }
  const list = [...letters.values()];
  const ids = await insertMany(run.c, "invalidation_letters", list.map((l) => l.rec));
  const lines: Rec[] = [];
  list.forEach((l, i) => {
    docs.add(l.r, l.link, { entity: "invalidation_letters", id: ids[i], kind: "arn", key: String(l.rec.arn), type: "invalidation_letter", title: `Invalidation letter ${l.rec.arn}` });
    for (const line of l.lines) {
      lines.push({ ...line.rec, letter_id: ids[i] });
      run.loaded(line.r);
    }
  });
  await insertMany(run.c, "invalidation_lines", lines, null);
}
