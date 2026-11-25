-- =====================================================================================================
-- EXIM app v2, Step 4 (module screens): small additions to v2_core.sql. Idempotent.
-- =====================================================================================================

-- Entry rule 5: quantities are entered as on the document and converted to the item master UOM.
-- These line tables had only the converted qty/uom; keep the document quantity too.
ALTER TABLE auth_export_lines ADD COLUMN IF NOT EXISTS qty_doc numeric;
ALTER TABLE auth_export_lines ADD COLUMN IF NOT EXISTS uom_doc text NOT NULL DEFAULT '';
ALTER TABLE auth_import_lines ADD COLUMN IF NOT EXISTS qty_doc numeric;
ALTER TABLE auth_import_lines ADD COLUMN IF NOT EXISTS uom_doc text NOT NULL DEFAULT '';
ALTER TABLE epcg_goods        ADD COLUMN IF NOT EXISTS qty_doc numeric;
ALTER TABLE epcg_goods        ADD COLUMN IF NOT EXISTS uom_doc text NOT NULL DEFAULT '';
ALTER TABLE sb_rm_consumed    ADD COLUMN IF NOT EXISTS qty_doc numeric;
ALTER TABLE sb_rm_consumed    ADD COLUMN IF NOT EXISTS uom_doc text NOT NULL DEFAULT '';

-- Entry rule 3: the consignee is a party from M2, not free text (consignee_name keeps the name).
ALTER TABLE shipping_bills ADD COLUMN IF NOT EXISTS consignee_id bigint REFERENCES m_parties(id);

-- Compliance items of kind CLOSURE (EODC / redemption) need their own status list.
INSERT INTO m_status_lists (list_key, value, sort, proof_doc_type, is_final) VALUES
  ('closure', 'Preparing', 1, NULL, false),
  ('closure', 'Applied for closure', 2, 'closure_application', false),
  ('closure', 'Deficiency', 3, NULL, false),
  ('closure', 'Closed (EODC)', 4, 'eodc_letter', true)
ON CONFLICT (list_key, value) DO NOTHING;

-- scrip_sbs was the one module table without an audit trigger.
SELECT exim_track('scrip_sbs', false);

CREATE INDEX IF NOT EXISTS documents_company ON documents (company_code, created_at DESC);
