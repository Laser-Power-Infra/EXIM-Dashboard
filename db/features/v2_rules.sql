-- =====================================================================================================
-- EXIM app v2, Step 5: calculated balances, deadlines and alerts (Section 5 + 6 of Puja's document).
-- Views only (plus a few extra M7 settings). Nothing here stores data: every figure is worked out
-- from the module tables on each read, so balances are never typed (entry rule 6).
-- Every time limit comes from m_rules (M7); change a setting there, not here.
-- Only records with record_status = 'checked' count towards balances (Section 5). Alert rows carry
-- `checked` so screens can show the unchecked ones apart, as "awaiting check".
-- Applied on every start after v2_core.sql: every statement is idempotent.
-- =====================================================================================================

-- Settings the Section 6 table needs that v2_core.sql did not seed. Not confirmed until the DGFT
-- consultant confirms them (M7 screen).
INSERT INTO m_rules (key, value, unit, description) VALUES
  ('scrip_validity_months', 12, 'months', 'RoDTEP/MEIS scrip: validity from issue date when the expiry is not on the scrip'),
  ('ce_fee_due_days',       30, 'days',   'CE certificate: fee to be paid this many days after the linked application date')
ON CONFLICT (key) DO NOTHING;

-- Views are rebuilt on every start so a changed column list never blocks the start.
DROP VIEW IF EXISTS v2_alerts, v2_licence_balances, v2_import_line_balances, v2_export_line_balances,
  v2_be_line_match, v2_sb_line_match, v2_epcg_block_balances, v2_epcg_installation, v2_scrip_balances,
  v2_brc_balances, v2_benefit_status, v2_auth_deadlines CASCADE;

-- ---------- helpers -----------------------------------------------------------------------------------

-- Today in India.
CREATE OR REPLACE FUNCTION v2_today() RETURNS date LANGUAGE sql STABLE AS
$$ SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date $$;

-- A setting's value (NULL when the setting is missing, so the deadline shows blank, never a guess).
CREATE OR REPLACE FUNCTION v2_rule(k text) RETURNS numeric LANGUAGE sql STABLE AS
$$ SELECT value FROM m_rules WHERE key = k $$;

-- d plus the period of a setting, in the setting's own unit (days, months or years).
CREATE OR REPLACE FUNCTION v2_after(d date, k text) RETURNS date LANGUAGE sql STABLE AS $$
  SELECT (d + (r.value::text || ' ' || r.unit)::interval)::date
    FROM m_rules r WHERE r.key = k AND d IS NOT NULL AND r.unit IN ('days', 'months', 'years')
$$;

-- d minus the period of a setting.
CREATE OR REPLACE FUNCTION v2_before(d date, k text) RETURNS date LANGUAGE sql STABLE AS $$
  SELECT (d - (r.value::text || ' ' || r.unit)::interval)::date
    FROM m_rules r WHERE r.key = k AND d IS NOT NULL AND r.unit IN ('days', 'months', 'years')
$$;

-- Quantity from one unit to another: same or blank unit = as is; else M3 UOM conversions; else NULL.
CREATE OR REPLACE FUNCTION v2_convert(numeric, text, text) RETURNS numeric LANGUAGE sql STABLE AS $$
  SELECT CASE
    WHEN $1 IS NULL THEN NULL
    WHEN coalesce(trim($2), '') = '' OR coalesce(trim($3), '') = '' OR upper(trim($2)) = upper(trim($3)) THEN $1
    ELSE $1 * (SELECT c.factor FROM m_uom_conversions c
                WHERE upper(c.from_uom) = upper(trim($2)) AND upper(c.to_uom) = upper(trim($3)))
  END
$$;

-- Alert band of a due date: overdue, 30 (within alert_near_days), 60 (within alert_far_days), later.
-- No date = 'action' (something to do now that has no deadline of its own).
CREATE OR REPLACE FUNCTION v2_band(due date) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT CASE
    WHEN due IS NULL THEN 'action'
    WHEN due < v2_today() THEN 'overdue'
    WHEN due <= v2_today() + coalesce(v2_rule('alert_near_days'), 0)::int THEN '30'
    WHEN due <= v2_today() + coalesce(v2_rule('alert_far_days'), 0)::int THEN '60'
    ELSE 'later'
  END
$$;

-- Is this status the last one of its life-cycle (M8)?
CREATE OR REPLACE FUNCTION v2_is_final(list text, status text) RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT coalesce((SELECT is_final FROM m_status_lists WHERE list_key = list AND value = status), false) $$;

-- ---------- Module 2: licence deadlines -------------------------------------------------------------
-- Import validity and EO date from the issue date unless set on the record; EPCG EO value =
-- epcg_eo_times × duty saved unless set.
CREATE VIEW v2_auth_deadlines AS
SELECT a.id, a.company_code, a.licence_no, a.auth_type, a.status, a.record_status,
       a.record_status = 'checked' AS checked,
       a.issued_on,
       CASE WHEN a.auth_type = 'EPCG' THEN 'epcg' ELSE 'aa' END AS status_list,
       v2_is_final(CASE WHEN a.auth_type = 'EPCG' THEN 'epcg' ELSE 'aa' END, a.status) AS is_final,
       coalesce(a.import_valid_until,
                CASE WHEN a.auth_type <> 'EPCG' THEN v2_after(a.issued_on, 'aa_import_validity_months') END) AS import_valid_until,
       coalesce(a.eo_due_on,
                CASE WHEN a.auth_type = 'EPCG' THEN v2_after(a.issued_on, 'epcg_eo_years')
                     ELSE v2_after(a.issued_on, 'aa_eo_months') END) AS eo_due_on,
       CASE WHEN a.auth_type = 'EPCG' THEN coalesce(a.eo_value, v2_rule('epcg_eo_times') * a.duty_saved) END AS epcg_eo_value
  FROM authorisations a;

-- Each BE line debiting a licence, matched to ONE import line of that licence (same item, else same
-- HSN, else same name; lowest sl no wins), with its quantity in the import line's unit.
-- Only checked BEs count. Written set-based (no per-row subqueries) so it stays fast on full tables.
CREATE VIEW v2_be_line_match AS
WITH bl AS (
  SELECT bl.*, be.be_no AS h_be_no, be.be_date AS h_be_date,
         coalesce(bl.authorisation_id, la.id) AS auth_id
    FROM be_lines bl
    JOIN bills_of_entry be ON be.id = bl.be_id AND be.record_status = 'checked'
    LEFT JOIN authorisations la ON bl.authorisation_id IS NULL AND la.licence_no = bl.licence_no
), cand AS (
  SELECT DISTINCT ON (bl.id) bl.id AS be_line_id, il.id AS import_line_id, il.uom
    FROM bl JOIN auth_import_lines il ON il.authorisation_id = bl.auth_id
   WHERE (il.item_id IS NOT NULL AND il.item_id = bl.item_id)
      OR (il.hsn <> '' AND il.hsn = bl.hsn)
      OR (bl.item_name <> '' AND upper(trim(bl.item_name)) IN (upper(trim(il.item_name)), upper(trim(il.rm_name))))
   ORDER BY bl.id, (il.item_id IS NOT NULL AND il.item_id = bl.item_id) DESC, (il.hsn <> '' AND il.hsn = bl.hsn) DESC, il.sl_no
)
SELECT bl.id AS be_line_id, bl.be_id, bl.h_be_no AS be_no, bl.h_be_date AS be_date, bl.auth_id AS authorisation_id,
       m.import_line_id,
       v2_convert(coalesce(bl.qty, bl.qty_doc), CASE WHEN bl.qty IS NULL THEN bl.uom_doc ELSE bl.uom END, m.uom) AS qty_in_line_uom,
       bl.assessable_value
  FROM bl LEFT JOIN cand m ON m.be_line_id = bl.id
 WHERE bl.auth_id IS NOT NULL;

-- Each SB line meeting a licence's EO, matched to ONE export line (same rules as above).
CREATE VIEW v2_sb_line_match AS
WITH sl AS (
  SELECT sl.*, sb.sb_no AS h_sb_no, sb.sb_date AS h_sb_date, sb.currency AS h_currency,
         coalesce(sl.authorisation_id, la.id) AS auth_id
    FROM sb_lines sl
    JOIN shipping_bills sb ON sb.id = sl.sb_id AND sb.record_status = 'checked'
    LEFT JOIN authorisations la ON sl.authorisation_id IS NULL AND la.licence_no = sl.licence_no
), cand AS (
  SELECT DISTINCT ON (sl.id) sl.id AS sb_line_id, el.id AS export_line_id, el.uom
    FROM sl JOIN auth_export_lines el ON el.authorisation_id = sl.auth_id
   WHERE (el.item_id IS NOT NULL AND el.item_id = sl.item_id)
      OR (el.hsn <> '' AND el.hsn = sl.hsn)
      OR (sl.item_name <> '' AND upper(trim(sl.item_name)) = upper(trim(el.item_name)))
   ORDER BY sl.id, (el.item_id IS NOT NULL AND el.item_id = sl.item_id) DESC, (el.hsn <> '' AND el.hsn = sl.hsn) DESC, el.sl_no
)
SELECT sl.id AS sb_line_id, sl.sb_id, sl.h_sb_no AS sb_no, sl.h_sb_date AS sb_date, sl.h_currency AS currency,
       sl.auth_id AS authorisation_id, m.export_line_id,
       v2_convert(coalesce(sl.qty, sl.qty_doc), CASE WHEN sl.qty IS NULL THEN sl.uom_doc ELSE sl.uom END, m.uom) AS qty_in_line_uom,
       sl.fob_inr,
       CASE WHEN upper(sl.h_currency) = 'USD' THEN sl.fob_fc END AS fob_usd
  FROM sl LEFT JOIN cand m ON m.sb_line_id = sl.id
 WHERE sl.auth_id IS NOT NULL;

-- Licence import used per import line: BEs debiting the licence + invalidation letters supplied
-- against it (checked letters, same item or RM name), against the entitlement.
CREATE VIEW v2_import_line_balances AS
WITH be AS (
  SELECT import_line_id, sum(qty_in_line_uom) AS qty, sum(assessable_value) AS value, count(*) AS n,
         bool_or(qty_in_line_uom IS NULL) AS unit_problem
    FROM v2_be_line_match WHERE import_line_id IS NOT NULL GROUP BY import_line_id
), inv AS (
  SELECT il.id AS import_line_id,
         sum(v2_convert(coalesce(l.qty, l.qty_doc), CASE WHEN l.qty IS NULL THEN l.uom_doc ELSE l.uom END, il.uom)) AS qty,
         bool_or(coalesce(l.qty, l.qty_doc) IS NOT NULL
                 AND v2_convert(coalesce(l.qty, l.qty_doc), CASE WHEN l.qty IS NULL THEN l.uom_doc ELSE l.uom END, il.uom) IS NULL) AS unit_problem
    FROM invalidation_lines l
    JOIN invalidation_letters lt ON lt.id = l.letter_id AND lt.record_status = 'checked'
    LEFT JOIN authorisations la ON lt.authorisation_id IS NULL AND la.licence_no = lt.licence_no
    JOIN auth_import_lines il ON il.authorisation_id = coalesce(lt.authorisation_id, la.id)
     AND ((il.item_id IS NOT NULL AND l.item_id = il.item_id)
          OR (l.rm_name <> '' AND upper(trim(l.rm_name)) IN (upper(trim(il.rm_name)), upper(trim(il.item_name)))))
   GROUP BY il.id
)
SELECT il.id, il.company_code, il.authorisation_id, il.sl_no, il.item_id, il.item_name, il.rm_name, il.hsn, il.uom,
       il.qty AS allowed_qty, il.cif_value AS allowed_value,
       coalesce(be.qty, 0) AS be_qty, coalesce(be.value, 0) AS be_value, coalesce(be.n, 0) AS be_lines,
       coalesce(inv.qty, 0) AS invalidation_qty,
       coalesce(be.qty, 0) + coalesce(inv.qty, 0) AS used_qty,
       il.qty - coalesce(be.qty, 0) - coalesce(inv.qty, 0) AS balance_qty,
       il.cif_value - coalesce(be.value, 0) AS balance_value,
       coalesce(be.unit_problem, false) OR coalesce(inv.unit_problem, false) AS unit_problem
  FROM auth_import_lines il
  LEFT JOIN be ON be.import_line_id = il.id
  LEFT JOIN inv ON inv.import_line_id = il.id;

-- Export obligation met per export line from checked SBs. A line is met by quantity when both
-- quantities are known, else by USD FOB, else by INR FOB.
CREATE VIEW v2_export_line_balances AS
WITH sb AS (
  SELECT export_line_id, sum(qty_in_line_uom) AS qty, sum(fob_usd) AS usd, sum(fob_inr) AS inr, count(*) AS n,
         count(DISTINCT sb_id) AS sbs, bool_or(qty_in_line_uom IS NULL) AS unit_problem
    FROM v2_sb_line_match WHERE export_line_id IS NOT NULL GROUP BY export_line_id
)
SELECT el.id, el.company_code, el.authorisation_id, el.sl_no, el.item_id, el.item_name, el.hsn, el.uom,
       el.qty AS required_qty, el.fob_usd AS required_usd, el.fob_inr AS required_inr,
       coalesce(sb.qty, 0) AS met_qty, coalesce(sb.usd, 0) AS met_usd, coalesce(sb.inr, 0) AS met_inr,
       coalesce(sb.n, 0) AS sb_lines, coalesce(sb.sbs, 0) AS sbs,
       coalesce(sb.unit_problem, false) AS unit_problem,
       coalesce(
         CASE WHEN el.qty IS NOT NULL AND el.qty > 0 AND NOT coalesce(sb.unit_problem, false) THEN coalesce(sb.qty, 0) >= el.qty END,
         CASE WHEN el.fob_usd IS NOT NULL AND el.fob_usd > 0 THEN coalesce(sb.usd, 0) >= el.fob_usd END,
         CASE WHEN el.fob_inr IS NOT NULL AND el.fob_inr > 0 THEN coalesce(sb.inr, 0) >= el.fob_inr END,
         false) AS met
  FROM auth_export_lines el
  LEFT JOIN sb ON sb.export_line_id = el.id;

-- One row per licence: import used vs entitlement, EO met vs obligation, deadlines.
CREATE VIEW v2_licence_balances AS
WITH il AS (
  SELECT authorisation_id, count(*) AS n,
         count(*) FILTER (WHERE balance_qty <= 0 OR (allowed_qty IS NULL AND balance_value <= 0)) AS done,
         count(*) FILTER (WHERE balance_qty < 0) AS over, sum(allowed_value) AS allowed_value
    FROM v2_import_line_balances GROUP BY authorisation_id
), bu AS (
  SELECT authorisation_id, sum(assessable_value) AS value, count(*) AS n, count(*) FILTER (WHERE import_line_id IS NULL) AS unmatched
    FROM v2_be_line_match GROUP BY authorisation_id
), el AS (
  SELECT authorisation_id, count(*) AS n, count(*) FILTER (WHERE met) AS met, sum(required_inr) AS required_inr, sum(required_usd) AS required_usd
    FROM v2_export_line_balances GROUP BY authorisation_id
), su AS (
  SELECT authorisation_id, sum(fob_inr) AS inr, sum(fob_usd) AS usd, count(DISTINCT sb_id) AS sbs
    FROM v2_sb_line_match GROUP BY authorisation_id
), eg AS (
  SELECT authorisation_id, count(*) AS n, count(*) FILTER (WHERE certificate_filed_on IS NULL) AS pending
    FROM epcg_goods GROUP BY authorisation_id
)
SELECT d.*,
       coalesce(il.n, 0) AS import_lines, coalesce(il.done, 0) AS import_lines_done,
       coalesce(il.allowed_value, a.cif_value) AS import_allowed_value,
       coalesce(bu.value, 0) AS import_used_value,
       coalesce(il.allowed_value, a.cif_value) - coalesce(bu.value, 0) AS import_balance_value,
       coalesce(bu.n, 0) AS be_lines, coalesce(bu.unmatched, 0) AS be_lines_unmatched,
       coalesce(il.over, 0) AS import_lines_over,
       coalesce(el.n, 0) AS export_lines, coalesce(el.met, 0) AS export_lines_met,
       coalesce(el.required_inr, a.fob_value) AS eo_required_inr, el.required_usd AS eo_required_usd,
       coalesce(su.inr, 0) AS eo_met_inr, coalesce(su.usd, 0) AS eo_met_usd,
       coalesce(su.sbs, 0) AS sbs,
       coalesce(eg.n, 0) AS epcg_goods,
       -- EO done: AA = every export line met; EPCG = SB FOB (INR) reached the EO value.
       CASE WHEN a.auth_type = 'EPCG' THEN coalesce(d.epcg_eo_value > 0 AND coalesce(su.inr, 0) >= d.epcg_eo_value, false)
            ELSE coalesce(el.n, 0) > 0 AND el.met = el.n END AS eo_complete,
       -- Imports done: every import line fully used, or the import validity has passed.
       CASE WHEN a.auth_type = 'EPCG' THEN coalesce(eg.n, 0) > 0 AND eg.pending = 0
            ELSE (coalesce(il.n, 0) > 0 AND il.done = il.n) OR coalesce(d.import_valid_until < v2_today(), false) END AS import_complete,
       CASE WHEN a.auth_type = 'EPCG' THEN round(100 * coalesce(su.inr, 0) / nullif(d.epcg_eo_value, 0), 1)
            WHEN el.required_usd > 0 THEN round(100 * coalesce(su.usd, 0) / el.required_usd, 1)
            ELSE round(100 * coalesce(su.inr, 0) / nullif(coalesce(el.required_inr, a.fob_value), 0), 1) END AS eo_pct
  FROM v2_auth_deadlines d
  JOIN authorisations a ON a.id = d.id
  LEFT JOIN il ON il.authorisation_id = a.id
  LEFT JOIN bu ON bu.authorisation_id = a.id
  LEFT JOIN el ON el.authorisation_id = a.id
  LEFT JOIN su ON su.authorisation_id = a.id
  LEFT JOIN eg ON eg.authorisation_id = a.id;

-- EPCG: EO met per block from checked SBs dated inside the block.
CREATE VIEW v2_epcg_block_balances AS
WITH s AS (
  SELECT b.id, sum(m.fob_inr) AS inr
    FROM epcg_eo_blocks b
    JOIN v2_sb_line_match m ON m.authorisation_id = b.authorisation_id
     AND (b.from_date IS NULL OR m.sb_date >= b.from_date) AND (b.to_date IS NULL OR m.sb_date <= b.to_date)
   GROUP BY b.id
)
SELECT b.id, b.company_code, b.authorisation_id, a.licence_no, b.block_no, b.from_date, b.to_date,
       b.eo_required, coalesce(s.inr, 0) AS eo_met,
       b.eo_required - coalesce(s.inr, 0) AS shortfall,
       a.record_status = 'checked' AS checked
  FROM epcg_eo_blocks b
  JOIN authorisations a ON a.id = b.authorisation_id
  LEFT JOIN s ON s.id = b.id;

-- EPCG: installation certificate due from the BE date unless set.
CREATE VIEW v2_epcg_installation AS
SELECT g.id, g.company_code, g.authorisation_id, a.licence_no, g.item_name, g.be_no, g.be_date,
       coalesce(g.installation_due_on, v2_after(g.be_date, 'epcg_install_days')) AS installation_due_on,
       g.installed_on, g.certificate_filed_on, g.status,
       a.record_status = 'checked' AS checked
  FROM epcg_goods g JOIN authorisations a ON a.id = g.authorisation_id;

-- Module 6: scrip balance = duty credit − utilisations; expiry from the issue date unless set.
CREATE VIEW v2_scrip_balances AS
SELECT s.id, s.company_code, s.scrip_no, s.benefit, s.claim_id, s.issued_on,
       coalesce(s.expires_on, v2_after(s.issued_on, 'scrip_validity_months')) AS expires_on,
       s.duty_credit, coalesce(u.used, 0) AS used, coalesce(s.duty_credit, 0) - coalesce(u.used, 0) AS balance,
       s.status, v2_is_final(lower(s.benefit), s.status) AS is_final,
       s.record_status = 'checked' AS checked
  FROM scrips s
  LEFT JOIN LATERAL (SELECT sum(amount) AS used FROM scrip_utilisations WHERE scrip_id = s.id) u ON true;

-- Module 7: BRC due = invoice value − realised − approved write-off. Money received counts once:
-- the larger of the bank receipts and the e-BRC value (the e-BRC certifies the same receipt).
CREATE VIEW v2_brc_balances AS
SELECT r.id, r.company_code, r.sb_no, r.invoice_no, r.currency, r.invoice_value,
       coalesce(rc.amount, 0) AS received, coalesce(eb.amount, 0) AS ebrc_realised, coalesce(eb.n, 0) AS ebrcs,
       CASE WHEN r.writeoff_approved_on IS NOT NULL THEN coalesce(r.writeoff_amount, 0) ELSE 0 END AS writeoff_approved,
       r.invoice_value - greatest(coalesce(rc.amount, 0), coalesce(eb.amount, 0))
         - CASE WHEN r.writeoff_approved_on IS NOT NULL THEN coalesce(r.writeoff_amount, 0) ELSE 0 END AS due_amount,
       sb.sb_date,
       coalesce(r.due_on, v2_after(sb.sb_date, 'brc_realisation_months')) AS due_on,
       r.status, v2_is_final('brc', r.status) AS is_final,
       r.record_status = 'checked' AS checked
  FROM realisations r
  LEFT JOIN LATERAL (
    SELECT s.sb_date FROM shipping_bills s
     WHERE s.id = r.sb_id OR (r.sb_id IS NULL AND s.sb_no = r.sb_no)
     ORDER BY (s.id = r.sb_id) DESC, s.sb_date DESC LIMIT 1
  ) sb ON true
  LEFT JOIN LATERAL (SELECT sum(amount_fc) AS amount FROM realisation_receipts WHERE realisation_id = r.id) rc ON true
  LEFT JOIN (SELECT realisation_id, sum(value_fc) AS amount, count(*) AS n FROM ebrcs
              WHERE realisation_id IS NOT NULL GROUP BY realisation_id) e1 ON e1.realisation_id = r.id
  LEFT JOIN (SELECT sb_no, sum(value_fc) AS amount, count(*) AS n FROM ebrcs
              WHERE realisation_id IS NULL AND sb_no IS NOT NULL GROUP BY sb_no) e2 ON e2.sb_no = r.sb_no
  CROSS JOIN LATERAL (SELECT coalesce(e1.amount, 0) + coalesce(e2.amount, 0) AS amount,
                             coalesce(e1.n, 0) + coalesce(e2.n, 0) AS n) eb;

-- Module 6: drawback / RoDTEP position of every shipping bill that carries the scheme.
CREATE VIEW v2_benefit_status AS
SELECT sb.id AS sb_id, sb.company_code, sb.sb_no, sb.sb_date, sb.leo_date, b.benefit,
       c.id AS claim_id, coalesce(c.status, 'SB filed') AS status,
       c.claim_amount, c.sanctioned_amount, c.credited_amount, c.claimed_on, c.sanctioned_on, c.credited_on,
       (sb.leo_date + CASE b.benefit WHEN 'DRAWBACK' THEN st.drawback ELSE st.rodtep END)::date AS due_on,
       sb.record_status = 'checked' AS sb_checked,
       c.record_status = 'checked' AS claim_checked
  FROM shipping_bills sb
  CROSS JOIN LATERAL (
    SELECT DISTINCT CASE WHEN upper(x) IN ('DBK', 'DRAWBACK') THEN 'DRAWBACK' ELSE 'RODTEP' END AS benefit
      FROM unnest(sb.scheme_codes) x WHERE upper(x) IN ('DBK', 'DRAWBACK', 'RODTEP')
  ) b
  LEFT JOIN benefit_claims c ON c.benefit = b.benefit AND c.sb_no = sb.sb_no AND (c.sb_id IS NULL OR c.sb_id = sb.id)
  -- The two settings, read once (not once per shipping bill).
  CROSS JOIN (SELECT (SELECT (value::text || ' ' || unit)::interval FROM m_rules WHERE key = 'drawback_credit_days' AND unit IN ('days', 'months', 'years')) AS drawback,
                     (SELECT (value::text || ' ' || unit)::interval FROM m_rules WHERE key = 'rodtep_claim_days' AND unit IN ('days', 'months', 'years')) AS rodtep) st;

-- ---------- Section 6 alerts, every subject -----------------------------------------------------------
-- band: overdue / 30 / 60 / later / action (no date, to do now). Screens show overdue first.
CREATE VIEW v2_alerts AS
WITH a AS (
  -- Advance Authorisation: import validity while imports are pending
  SELECT 'Advance Authorisation' AS subject, 'aa_import_validity' AS kind, l.company_code, l.licence_no AS ref,
         'Import validity ends' AS title,
         format('Import balance %s of %s lines', l.import_lines - l.import_lines_done, l.import_lines) AS detail,
         l.import_valid_until AS due_on, '/m/authorisations/' || l.id AS link, l.checked
    FROM v2_licence_balances l
   WHERE l.auth_type <> 'EPCG' AND NOT l.is_final AND l.status <> 'Applied for closure'
     AND l.import_valid_until IS NOT NULL
     AND (l.import_lines = 0 OR l.import_lines_done < l.import_lines)
  UNION ALL
  -- Advance Authorisation: export obligation date while exports are pending
  SELECT 'Advance Authorisation', 'aa_eo_due', l.company_code, l.licence_no,
         'Export obligation due',
         format('EO met %s%% · %s of %s export lines met', coalesce(l.eo_pct, 0), l.export_lines_met, l.export_lines),
         l.eo_due_on, '/m/authorisations/' || l.id, l.checked
    FROM v2_licence_balances l
   WHERE l.auth_type <> 'EPCG' AND NOT l.is_final AND l.status <> 'Applied for closure'
     AND l.eo_due_on IS NOT NULL AND NOT l.eo_complete
  UNION ALL
  -- Any licence with exports and imports completed but no closure filed
  SELECT CASE WHEN l.auth_type = 'EPCG' THEN 'EPCG' ELSE 'Advance Authorisation' END, 'closure_not_filed',
         l.company_code, l.licence_no, 'Obligations completed, closure not filed',
         'Export obligation met and imports completed', NULL::date, '/closure/' || l.licence_no, l.checked
    FROM v2_licence_balances l
   WHERE NOT l.is_final AND l.status <> 'Applied for closure' AND l.eo_complete AND l.import_complete
     AND NOT EXISTS (SELECT 1 FROM compliance_items ci WHERE ci.kind = 'CLOSURE' AND (ci.authorisation_id = l.id OR ci.licence_no = l.licence_no))
     AND NOT EXISTS (SELECT 1 FROM documents dc WHERE dc.doc_type = 'closure_application'
                       AND ((dc.entity_table = 'authorisations' AND dc.entity_id = l.id) OR (dc.key_kind = 'licence' AND dc.key_value = l.licence_no)))
  UNION ALL
  -- EPCG: overall export obligation
  SELECT 'EPCG', 'epcg_eo_due', l.company_code, l.licence_no, 'EPCG export obligation due',
         format('EO met %s%%', coalesce(l.eo_pct, 0)), l.eo_due_on, '/m/authorisations/' || l.id, l.checked
    FROM v2_licence_balances l
   WHERE l.auth_type = 'EPCG' AND NOT l.is_final AND l.status <> 'Applied for closure'
     AND l.eo_due_on IS NOT NULL AND NOT l.eo_complete
  UNION ALL
  -- EPCG: EO shortfall per block
  SELECT 'EPCG', 'epcg_block_shortfall', b.company_code, b.licence_no,
         format('EO block %s shortfall', b.block_no),
         format('Required %s, met %s', b.eo_required, b.eo_met), b.to_date,
         '/m/authorisations/' || b.authorisation_id, b.checked
    FROM v2_epcg_block_balances b JOIN v2_auth_deadlines d ON d.id = b.authorisation_id
   WHERE NOT d.is_final AND b.eo_required > 0 AND b.shortfall > 0
  UNION ALL
  -- EPCG: installation certificate
  SELECT 'EPCG', 'epcg_installation', g.company_code, g.licence_no, 'Installation certificate due',
         concat_ws(' · ', nullif(g.item_name, ''), 'BE ' || g.be_no), g.installation_due_on,
         '/m/authorisations/' || g.authorisation_id, g.checked
    FROM v2_epcg_installation g JOIN v2_auth_deadlines d ON d.id = g.authorisation_id
   WHERE NOT d.is_final AND g.certificate_filed_on IS NULL
  UNION ALL
  -- Invalidation: issued letter with no PO on any line (deadline = parent licence import validity)
  SELECT 'Invalidation letter', 'invalidation_no_po', lt.company_code, lt.arn, 'Issued letter with no PO',
         'Licence ' || coalesce(lt.licence_no, '?'), d.import_valid_until,
         '/m/invalidation/' || lt.id, lt.record_status = 'checked'
    FROM invalidation_letters lt
    LEFT JOIN v2_auth_deadlines d ON d.id = lt.authorisation_id OR (lt.authorisation_id IS NULL AND d.licence_no = lt.licence_no)
   WHERE lt.status <> 'Applied' AND NOT v2_is_final('invalidation', lt.status)
     AND NOT EXISTS (SELECT 1 FROM invalidation_lines l WHERE l.letter_id = lt.id AND coalesce(trim(l.erp_po_no), '') <> '')
  UNION ALL
  -- Invalidation: quantity supplied above the letter quantity
  SELECT 'Invalidation letter', 'invalidation_over_supplied', lt.company_code, lt.arn, 'Quantity supplied above letter quantity',
         format('%s: supplied %s, letter %s %s', coalesce(nullif(l.rm_name, ''), 'line ' || l.id), l.qty_supplied, coalesce(l.qty, l.qty_doc), coalesce(nullif(l.uom, ''), l.uom_doc)),
         NULL::date, '/m/invalidation/' || lt.id, lt.record_status = 'checked'
    FROM invalidation_lines l JOIN invalidation_letters lt ON lt.id = l.letter_id
   WHERE l.qty_supplied IS NOT NULL AND l.qty_supplied > coalesce(l.qty, l.qty_doc)
  UNION ALL
  -- Drawback: SB with the drawback scheme but nothing credited after the setting days
  SELECT 'Duty drawback', 'drawback_not_credited', s.company_code, s.sb_no, 'Drawback not credited',
         'Status ' || s.status, s.due_on, '/m/shipping-bills/' || s.sb_id, s.sb_checked
    FROM v2_benefit_status s
   WHERE s.benefit = 'DRAWBACK' AND s.status NOT IN ('Credited', 'Short/excess raised') AND s.due_on IS NOT NULL
  UNION ALL
  -- RoDTEP: SB unclaimed after the setting days
  SELECT 'RoDTEP', 'rodtep_unclaimed', s.company_code, s.sb_no, 'RoDTEP not claimed',
         'Status ' || s.status, s.due_on, '/m/shipping-bills/' || s.sb_id, s.sb_checked
    FROM v2_benefit_status s
   WHERE s.benefit = 'RODTEP' AND s.status = 'SB filed' AND s.due_on IS NOT NULL
  UNION ALL
  -- Scrips: balance left with expiry coming
  SELECT CASE WHEN s.benefit = 'MEIS' THEN 'MEIS (history)' ELSE 'RoDTEP' END, 'scrip_expiry', s.company_code, s.scrip_no,
         'Scrip balance expiring', format('Balance %s of %s', s.balance, s.duty_credit), s.expires_on,
         '/m/scrips/' || s.id, s.checked
    FROM v2_scrip_balances s
   WHERE NOT s.is_final AND s.balance > 0 AND s.expires_on IS NOT NULL
  UNION ALL
  -- BRC: realisation due; part realised = difference awaiting write-off
  SELECT 'BRC realisation', 'brc_due', r.company_code, r.sb_no,
         CASE WHEN r.received > 0 OR r.ebrc_realised > 0 THEN 'Part realised, difference awaiting write-off' ELSE 'Realisation due' END,
         format('Due %s %s of %s', r.currency, r.due_amount, r.invoice_value), r.due_on,
         '/m/realisation/' || r.id, r.checked
    FROM v2_brc_balances r
   WHERE NOT r.is_final AND r.due_amount > 0
  UNION ALL
  -- DGFT deficiency: reply due after the setting days
  SELECT 'DGFT deficiency', 'deficiency_reply', ci.company_code, coalesce(ci.arn, ci.licence_no, ci.file_no, '#' || ci.id),
         'Notice unanswered', nullif(ci.title, ''),
         coalesce(ci.reply_due_on, v2_after(ci.received_on, 'deficiency_reply_days')),
         '/m/compliance/' || ci.id, ci.record_status = 'checked'
    FROM compliance_items ci
   WHERE ci.kind = 'DEFICIENCY' AND ci.replied_on IS NULL AND NOT v2_is_final('deficiency', ci.status)
     AND (ci.reply_due_on IS NOT NULL OR ci.received_on IS NOT NULL)
  UNION ALL
  -- DGFT deficiency: DGFT's own 30 / 90 day reminders while unanswered
  SELECT 'DGFT deficiency', 'deficiency_reminder_' || r.n, ci.company_code, coalesce(ci.arn, ci.licence_no, ci.file_no, '#' || ci.id),
         CASE r.n WHEN 1 THEN 'DGFT first reminder' ELSE 'DGFT second reminder' END, nullif(ci.title, ''),
         v2_after(ci.received_on, 'deficiency_reminder_' || r.n || '_days'),
         '/m/compliance/' || ci.id, ci.record_status = 'checked'
    FROM compliance_items ci CROSS JOIN (VALUES (1), (2)) r(n)
   WHERE ci.kind = 'DEFICIENCY' AND ci.replied_on IS NULL AND NOT v2_is_final('deficiency', ci.status)
     AND ci.received_on IS NOT NULL
  UNION ALL
  -- AEO: renewal to be applied the setting days before the certificate ends
  SELECT 'AEO', 'aeo_renewal', ci.company_code, coalesce(nullif(ci.title, ''), 'AEO'), 'AEO renewal due',
         'Certificate valid until ' || to_char(ci.valid_until, 'DD-Mon-YYYY'),
         v2_before(ci.valid_until, 'aeo_renewal_days'), '/m/compliance/' || ci.id, ci.record_status = 'checked'
    FROM compliance_items ci
   WHERE ci.kind = 'AEO' AND ci.valid_until IS NOT NULL AND ci.status IN ('Certified', 'Renewal due')
  UNION ALL
  -- AEO: open deficiency points
  SELECT 'AEO', 'aeo_open_points', ci.company_code, coalesce(nullif(ci.title, ''), 'AEO'), 'Open deficiency points',
         p.n || ' point(s) open', NULL::date, '/m/compliance/' || ci.id, ci.record_status = 'checked'
    FROM compliance_items ci
    JOIN LATERAL (SELECT count(*) AS n FROM compliance_points WHERE item_id = ci.id AND status = 'Open') p ON p.n > 0
   WHERE ci.kind = 'AEO'
  UNION ALL
  -- CE certificate: fee unpaid (deadline from the linked application date)
  SELECT 'CE certificate', 'ce_fee_unpaid', ci.company_code, coalesce(ci.licence_no, ci.arn, ci.invoice_no, '#' || ci.id),
         'CE fee unpaid', nullif(ci.title, ''),
         v2_after(coalesce(ap.applied_on, ci.received_on, ci.status_on), 'ce_fee_due_days'),
         '/m/compliance/' || ci.id, ci.record_status = 'checked'
    FROM compliance_items ci LEFT JOIN dgft_applications ap ON ap.id = ci.application_id
   WHERE ci.kind = 'CE_CERTIFICATE' AND ci.fee_paid_on IS NULL AND ci.status = 'Issued'
)
SELECT a.*, a.due_on - t.today AS days_left,
       CASE WHEN a.due_on IS NULL THEN 'action'
            WHEN a.due_on < t.today THEN 'overdue'
            WHEN a.due_on <= t.today + t.near THEN '30'
            WHEN a.due_on <= t.today + t.far THEN '60'
            ELSE 'later' END AS band
  FROM a CROSS JOIN (SELECT v2_today() AS today, coalesce(v2_rule('alert_near_days'), 0)::int AS near,
                            coalesce(v2_rule('alert_far_days'), 0)::int AS far) t;
