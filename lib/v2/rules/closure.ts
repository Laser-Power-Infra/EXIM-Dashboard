import { getExportLines, getImportLines, getLicenceBalances, type ExportLineBalance, type ImportLineBalance, type LicenceBalance } from "./balances";
import { pool, type Queryable } from "./common";

/**
 * Section 6 closure checklist per licence, in order:
 *  1 all export lines met with SB proof -> 2 all import lines reconciled with BE/invalidation ->
 *  3 e-BRC for every SB -> 4 CA/CE certificates attached -> 5 closure application filed ->
 *  6 EODC/redemption letter attached -> 7 licence Closed.
 * Documents are read by doc_type (Module 9), linked to the licence record, to the licence number,
 * or to a compliance item of the licence.
 */

/** doc_type values that count for each step (doc types of M8 proofs where one exists). */
export const CLOSURE_DOC_TYPES = {
  sb: ["sb"],
  certificates: ["ca_certificate", "ce_certificate", "certificate"],
  closure: ["closure_application"],
  eodc: ["eodc_letter", "redemption_letter"],
};

export interface ClosureStep {
  no: number;
  title: string;
  done: boolean;
  detail: string;
}

export interface ClosureSb {
  sb_no: string;
  sb_date: string | null;
  sb_id: number;
  fob_inr: number;
  has_sb_copy: boolean;
  ebrcs: number;
}

export interface ClosureDoc {
  id: number;
  doc_type: string;
  title: string;
  file_name: string | null;
  url: string | null;
  created_at: string;
}

export interface ClosureLetter {
  id: number;
  arn: string;
  status: string;
  lines: number;
  lines_without_po: number;
}

export interface ClosureChecklist {
  licence: LicenceBalance;
  steps: ClosureStep[];
  exportLines: ExportLineBalance[];
  importLines: ImportLineBalance[];
  sbs: ClosureSb[];
  docs: ClosureDoc[];
  letters: ClosureLetter[];
  epcgGoods: { item_name: string; be_no: string | null; installation_due_on: string | null; certificate_filed_on: string | null }[];
  hasClosureItem: boolean;
  ceCertificates: number;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export async function getClosureChecklist(licenceNo: string, q?: Queryable): Promise<ClosureChecklist | null> {
  const c = await pool(q);
  const [licence] = await getLicenceBalances({ licenceNo }, c);
  if (!licence) return null;
  const id = licence.id;
  const epcg = licence.auth_type === "EPCG";

  const [exportLines, importLines] = await Promise.all([getExportLines(id, c), getImportLines(id, c)]);

  const sbs = (
    await c.query(
      `SELECT m.sb_id, m.sb_no, to_char(m.sb_date, 'YYYY-MM-DD') AS sb_date, sum(m.fob_inr) AS fob_inr,
              EXISTS (SELECT 1 FROM documents d WHERE d.doc_type = ANY($2)
                        AND ((d.entity_table = 'shipping_bills' AND d.entity_id = m.sb_id) OR (d.key_kind = 'sb' AND d.key_value = m.sb_no))) AS has_sb_copy,
              (SELECT count(*) FROM ebrcs e
                 WHERE e.sb_no = m.sb_no
                    OR e.realisation_id IN (SELECT r.id FROM realisations r WHERE r.sb_id = m.sb_id OR r.sb_no = m.sb_no)) AS ebrcs
         FROM v2_sb_line_match m WHERE m.authorisation_id = $1
        GROUP BY m.sb_id, m.sb_no, m.sb_date ORDER BY m.sb_date, m.sb_no`,
      [id, CLOSURE_DOC_TYPES.sb],
    )
  ).rows.map((r) => ({ ...r, sb_id: Number(r.sb_id), fob_inr: Number(r.fob_inr ?? 0), ebrcs: Number(r.ebrcs) })) as ClosureSb[];

  const docs = (
    await c.query(
      `SELECT d.id, d.doc_type, d.title, d.file_name, d.url, to_char(d.created_at, 'YYYY-MM-DD') AS created_at
         FROM documents d
        WHERE (d.entity_table = 'authorisations' AND d.entity_id = $1)
           OR (d.key_kind = 'licence' AND d.key_value = $2)
           OR (d.entity_table = 'compliance_items' AND d.entity_id IN
                (SELECT ci.id FROM compliance_items ci WHERE ci.authorisation_id = $1 OR ci.licence_no = $2))
        ORDER BY d.created_at DESC`,
      [id, licenceNo],
    )
  ).rows.map((r) => ({ ...r, id: Number(r.id) })) as ClosureDoc[];

  const letters = (
    await c.query(
      `SELECT lt.id, lt.arn, lt.status, count(l.id) AS lines,
              count(l.id) FILTER (WHERE coalesce(trim(l.erp_po_no), '') = '') AS lines_without_po
         FROM invalidation_letters lt LEFT JOIN invalidation_lines l ON l.letter_id = lt.id
        WHERE lt.authorisation_id = $1 OR (lt.authorisation_id IS NULL AND lt.licence_no = $2)
        GROUP BY lt.id ORDER BY lt.issued_on NULLS LAST, lt.arn`,
      [id, licenceNo],
    )
  ).rows.map((r) => ({ ...r, id: Number(r.id), lines: Number(r.lines), lines_without_po: Number(r.lines_without_po) })) as ClosureLetter[];

  const epcgGoods = epcg
    ? (
        await c.query(
          `SELECT item_name, be_no, to_char(installation_due_on, 'YYYY-MM-DD') AS installation_due_on,
                  to_char(certificate_filed_on, 'YYYY-MM-DD') AS certificate_filed_on
             FROM v2_epcg_installation WHERE authorisation_id = $1 ORDER BY id`,
          [id],
        )
      ).rows
    : [];

  const items = (
    await c.query<{ kind: string; status: string }>(
      `SELECT kind, status FROM compliance_items WHERE (authorisation_id = $1 OR licence_no = $2) AND kind IN ('CLOSURE', 'CE_CERTIFICATE')`,
      [id, licenceNo],
    )
  ).rows;
  const hasClosureItem = items.some((i) => i.kind === "CLOSURE");
  const ceCertificates = items.filter((i) => i.kind === "CE_CERTIFICATE" && ["Issued", "Fee paid"].includes(i.status)).length;
  const docOf = (types: string[]) => docs.filter((d) => types.includes(d.doc_type));

  const steps: ClosureStep[] = [];

  // 1. Export lines met with SB proof
  const sbsWithoutCopy = sbs.filter((s) => !s.has_sb_copy).length;
  if (epcg) {
    steps.push({
      no: 1,
      title: "Export obligation met with SB proof",
      done: licence.eo_complete && sbs.length > 0 && sbsWithoutCopy === 0,
      detail: `EO met ${licence.eo_pct ?? 0}% (${plural(sbs.length, "shipping bill")})` +
        (sbsWithoutCopy ? `; ${plural(sbsWithoutCopy, "SB")} without the SB copy attached` : ""),
    });
  } else {
    steps.push({
      no: 1,
      title: "All export lines met with SB proof",
      done: exportLines.length > 0 && exportLines.every((l) => l.met) && sbsWithoutCopy === 0,
      detail: exportLines.length === 0
        ? "No export lines entered on this licence"
        : `${exportLines.filter((l) => l.met).length} of ${plural(exportLines.length, "export line")} met` +
          (sbsWithoutCopy ? `; ${plural(sbsWithoutCopy, "SB")} without the SB copy attached` : ""),
    });
  }

  // 2. Import lines reconciled with BE / invalidation
  if (epcg) {
    const notFiled = epcgGoods.filter((g) => !g.certificate_filed_on).length;
    const noBe = epcgGoods.filter((g) => !g.be_no).length;
    steps.push({
      no: 2,
      title: "All capital goods reconciled with BE and installed",
      done: epcgGoods.length > 0 && notFiled === 0 && noBe === 0,
      detail: epcgGoods.length === 0
        ? "No capital goods entered on this licence"
        : `${plural(epcgGoods.length, "item")}; ${noBe} without BE; ${notFiled} without installation certificate`,
    });
  } else {
    const openLetters = letters.filter((l) => l.status !== "Reconciled").length;
    const unitProblems = importLines.filter((l) => l.unit_problem).length;
    const problems = [
      licence.be_lines_unmatched ? `${plural(licence.be_lines_unmatched, "BE line")} not matched to an import line` : "",
      licence.import_lines_over ? `${plural(licence.import_lines_over, "import line")} used above the licence quantity` : "",
      unitProblems ? `${plural(unitProblems, "line")} with a unit that cannot be converted` : "",
      openLetters ? `${plural(openLetters, "invalidation letter")} not reconciled` : "",
    ].filter(Boolean);
    steps.push({
      no: 2,
      title: "All import lines reconciled with BE / invalidation",
      done: importLines.length > 0 && problems.length === 0,
      detail: importLines.length === 0
        ? "No import lines entered on this licence"
        : problems.length
          ? problems.join("; ")
          : `${plural(importLines.length, "import line")}, ${plural(licence.be_lines, "BE line")} matched`,
    });
  }

  // 3. e-BRC for every SB
  const sbsWithoutEbrc = sbs.filter((s) => s.ebrcs === 0).length;
  steps.push({
    no: 3,
    title: "e-BRC for every shipping bill",
    done: sbs.length > 0 && sbsWithoutEbrc === 0,
    detail: sbs.length === 0 ? "No shipping bills on this licence yet" : `${sbs.length - sbsWithoutEbrc} of ${plural(sbs.length, "SB")} have an e-BRC`,
  });

  // 4. CA / CE certificates
  const certs = docOf(CLOSURE_DOC_TYPES.certificates);
  steps.push({
    no: 4,
    title: "CA / CE certificates attached",
    done: certs.length > 0,
    detail: certs.length
      ? `${plural(certs.length, "certificate")} attached`
      : ceCertificates
        ? `${plural(ceCertificates, "CE certificate")} issued in the compliance register, but no certificate document attached`
        : "No CA or CE certificate attached",
  });

  // 5. Closure application filed
  const closureDocs = docOf(CLOSURE_DOC_TYPES.closure);
  const filedByStatus = ["Applied for closure", "Closed (EODC)"].includes(licence.status);
  steps.push({
    no: 5,
    title: "Closure application filed",
    done: closureDocs.length > 0,
    detail: closureDocs.length
      ? "Closure application attached"
      : filedByStatus || hasClosureItem
        ? "Marked as applied, but the closure application document is not attached"
        : "Not filed",
  });

  // 6. EODC / redemption letter
  const eodc = docOf(CLOSURE_DOC_TYPES.eodc);
  steps.push({
    no: 6,
    title: "EODC / redemption letter attached",
    done: eodc.length > 0,
    detail: eodc.length ? `${eodc.map((d) => d.doc_type.replace(/_/g, " ")).join(", ")} attached` : "Not attached",
  });

  // 7. Closed
  steps.push({
    no: 7,
    title: "Licence closed",
    done: licence.status === "Closed (EODC)",
    detail: `Status: ${licence.status}`,
  });

  return { licence, steps, exportLines, importLines, sbs, docs, letters, epcgGoods, hasClosureItem, ceCertificates };
}
