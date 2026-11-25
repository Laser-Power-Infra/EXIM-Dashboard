-- =====================================================================================================
-- EXIM app v2 (Puja's "EXIM App – Build Instructions & Sheet Migration", 25-Nov-2026), Step 1.
-- 8 masters (M1–M8) + 9 modules (header -> lines), Company + IEC on every record, audit log,
-- documents linked to any record, settings (M7 time limits), roles, migration staging/exceptions.
-- Sits next to the v1 tables (exim_records etc.), which stay as the raw copy of the sheet.
-- Applied on every start: every statement is idempotent.
-- =====================================================================================================

-- ---------- shared helpers ---------------------------------------------------------------------------

-- The signed-in user, set per transaction by lib/v2/tx.ts (set_config('exim.user', email, true)).
CREATE OR REPLACE FUNCTION exim_current_user() RETURNS text LANGUAGE sql STABLE AS
$$ SELECT coalesce(nullif(current_setting('exim.user', true), ''), 'system') $$;

-- Fills iec from the company (the app never asks for it twice), stamps updated_*.
CREATE OR REPLACE FUNCTION exim_row_defaults() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.company_code IS NULL THEN
    RAISE EXCEPTION 'Company is required' USING ERRCODE = 'not_null_violation';
  END IF;
  IF NEW.iec IS NULL OR NEW.iec = '' THEN
    SELECT c.iec INTO NEW.iec FROM companies c WHERE c.code = NEW.company_code;
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.created_by := coalesce(NEW.created_by, exim_current_user());
  END IF;
  NEW.updated_by := exim_current_user();
  NEW.updated_at := now();
  RETURN NEW;
END $$;

-- Every change: who, when, table, row id, old and new values (only the changed fields on update).
CREATE TABLE IF NOT EXISTS audit_log (
  id          bigserial PRIMARY KEY,
  at          timestamptz NOT NULL DEFAULT now(),
  user_email  text NOT NULL,
  table_name  text NOT NULL,
  row_id      text NOT NULL,
  action      text NOT NULL CHECK (action IN ('INSERT', 'UPDATE', 'DELETE')),
  old_values  jsonb,
  new_values  jsonb
);
CREATE INDEX IF NOT EXISTS audit_log_row ON audit_log (table_name, row_id, at DESC);
CREATE INDEX IF NOT EXISTS audit_log_at ON audit_log (at DESC);

-- Row id for the log: id, or the natural key of tables without one.
CREATE OR REPLACE FUNCTION exim_row_key(r jsonb) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(r->>'id', r->>'code', r->>'key', r->>'tab_key',
                  (r->>'email') || coalesce('/' || (r->>'role'), ''),
                  (r->>'list_key') || '/' || (r->>'value'),
                  (r->>'from_uom') || '/' || (r->>'to_uom'), '?')
$$;

CREATE OR REPLACE FUNCTION exim_audit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE o jsonb; n jsonb; k text; oc jsonb := '{}'; nc jsonb := '{}';
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO audit_log (user_email, table_name, row_id, action, new_values)
    VALUES (exim_current_user(), TG_TABLE_NAME, exim_row_key(to_jsonb(NEW)), 'INSERT', to_jsonb(NEW));
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    INSERT INTO audit_log (user_email, table_name, row_id, action, old_values)
    VALUES (exim_current_user(), TG_TABLE_NAME, exim_row_key(to_jsonb(OLD)), 'DELETE', to_jsonb(OLD));
    RETURN OLD;
  END IF;
  o := to_jsonb(OLD); n := to_jsonb(NEW);
  FOR k IN SELECT jsonb_object_keys(n) LOOP
    IF k NOT IN ('updated_at', 'updated_by') AND (o->k) IS DISTINCT FROM (n->k) THEN
      oc := oc || jsonb_build_object(k, o->k);
      nc := nc || jsonb_build_object(k, n->k);
    END IF;
  END LOOP;
  IF nc <> '{}' THEN
    INSERT INTO audit_log (user_email, table_name, row_id, action, old_values, new_values)
    VALUES (exim_current_user(), TG_TABLE_NAME, exim_row_key(n), 'UPDATE', oc, nc);
  END IF;
  RETURN NEW;
END $$;

-- Attaches the defaults + audit triggers to a table (call once per table below).
CREATE OR REPLACE FUNCTION exim_track(tbl text, with_defaults boolean DEFAULT true) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', tbl || '_audit', tbl);
  EXECUTE format('CREATE TRIGGER %I AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION exim_audit()', tbl || '_audit', tbl);
  IF with_defaults THEN
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', tbl || '_defaults', tbl);
    EXECUTE format('CREATE TRIGGER %I BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION exim_row_defaults()', tbl || '_defaults', tbl);
  END IF;
END $$;

-- ---------- roles (Section 5: maker -> checker -> approver) -------------------------------------------
-- EXIM_USERS logins are admins. Everyone else gets 'viewer' until an admin gives a role.
CREATE TABLE IF NOT EXISTS exim_user_roles (
  email      text NOT NULL,
  role       text NOT NULL CHECK (role IN ('admin', 'data_entry', 'checker', 'approver', 'finance', 'viewer')),
  granted_by text NOT NULL DEFAULT 'system',
  granted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (email, role)
);

-- ---------- M1 Company & IEC (extends the v1 companies table) -----------------------------------------
ALTER TABLE companies ADD COLUMN IF NOT EXISTS gstin         text NOT NULL DEFAULT '';
ALTER TABLE companies ADD COLUMN IF NOT EXISTS ad_code       text NOT NULL DEFAULT '';
ALTER TABLE companies ADD COLUMN IF NOT EXISTS bank_account  text NOT NULL DEFAULT '';
ALTER TABLE companies ADD COLUMN IF NOT EXISTS address       text NOT NULL DEFAULT '';
ALTER TABLE companies ADD COLUMN IF NOT EXISTS portal_person text NOT NULL DEFAULT '';
ALTER TABLE companies ADD COLUMN IF NOT EXISTS portal_email  text NOT NULL DEFAULT '';

-- Common columns of every module record and of company-specific masters:
--   company_code, iec, record_status ('entered' -> 'checked'), checked_by/at, source, source_ref,
--   created_by/at, updated_by/at.  Only 'checked' records count in reports and claims (Section 5).

-- ---------- M2 Party ----------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS m_parties (
  id            bigserial PRIMARY KEY,
  company_code  text NOT NULL REFERENCES companies(code),
  iec           text NOT NULL DEFAULT '',
  name          text NOT NULL,
  party_type    text NOT NULL DEFAULT 'customer' CHECK (party_type IN ('customer', 'consignee', 'buyer', 'supplier', 'other')),
  country_code  text,
  address       text NOT NULL DEFAULT '',
  erp_code      text,
  active        boolean NOT NULL DEFAULT true,
  source        text NOT NULL DEFAULT 'app',
  created_by    text, created_at timestamptz NOT NULL DEFAULT now(),
  updated_by    text, updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_code, name, party_type)
);
CREATE UNIQUE INDEX IF NOT EXISTS m_parties_erp ON m_parties (company_code, erp_code) WHERE erp_code IS NOT NULL;

-- ---------- M3 Item -----------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS m_items (
  id            bigserial PRIMARY KEY,
  company_code  text NOT NULL REFERENCES companies(code),
  iec           text NOT NULL DEFAULT '',
  item_code     text NOT NULL,              -- ERP item code
  name          text NOT NULL,
  item_type     text NOT NULL DEFAULT 'RM' CHECK (item_type IN ('RM', 'FG', 'CG', 'OTHER')),
  uom           text NOT NULL DEFAULT '',   -- master UOM; quantities are converted to it
  hsn           text NOT NULL DEFAULT '',
  import_name   text NOT NULL DEFAULT '',   -- matching name on licences / BEs
  factor        numeric,                    -- multiplying factor (document UOM -> master UOM)
  active        boolean NOT NULL DEFAULT true,
  source        text NOT NULL DEFAULT 'app',
  created_by    text, created_at timestamptz NOT NULL DEFAULT now(),
  updated_by    text, updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_code, item_code)
);

-- UOM conversions beyond the item factor (KG <-> MT etc.).
CREATE TABLE IF NOT EXISTS m_uom_conversions (
  from_uom text NOT NULL,
  to_uom   text NOT NULL,
  factor   numeric NOT NULL,
  PRIMARY KEY (from_uom, to_uom)
);
INSERT INTO m_uom_conversions VALUES ('MT', 'KG', 1000), ('KG', 'MT', 0.001), ('KM', 'MTR', 1000), ('MTR', 'KM', 0.001)
ON CONFLICT DO NOTHING;

-- ---------- M4 Country (shared by all companies) ------------------------------------------------------
CREATE TABLE IF NOT EXISTS m_countries (
  code        text PRIMARY KEY,             -- ISO 2-letter where known, else the sheet's code
  name        text NOT NULL UNIQUE,
  iso3        text NOT NULL DEFAULT '',
  meis_group  text CHECK (meis_group IN ('A', 'B', 'C')),
  updated_by  text, updated_at timestamptz NOT NULL DEFAULT now()
);

-- ---------- M5 Port (shared) --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS m_ports (
  code        text PRIMARY KEY,             -- INCCU1, INNSA1, INJNB…
  name        text NOT NULL DEFAULT '',
  updated_by  text, updated_at timestamptz NOT NULL DEFAULT now()
);

-- ---------- M6 Agency (shared) ------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS m_agencies (
  id          bigserial PRIMARY KEY,
  name        text NOT NULL,
  agency_type text NOT NULL CHECK (agency_type IN ('CHA', 'FORWARDER', 'DGFT_CONSULTANT', 'CHARTERED_ENGINEER', 'BANK', 'OTHER')),
  contact     text NOT NULL DEFAULT '',
  updated_by  text, updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (name, agency_type)
);

-- ---------- M7 Scheme & rates, and every time limit as a setting --------------------------------------
CREATE TABLE IF NOT EXISTS m_schemes (
  code        text PRIMARY KEY,             -- AA, EPCG, DRAWBACK, RODTEP, MEIS, INVALIDATION, OTHER…
  name        text NOT NULL,
  sub_schemes text[] NOT NULL DEFAULT '{}',
  active      boolean NOT NULL DEFAULT true,
  updated_by  text, updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO m_schemes (code, name) VALUES
  ('AA', 'Advance Authorisation'), ('EPCG', 'Export Promotion Capital Goods'),
  ('DRAWBACK', 'Duty drawback'), ('RODTEP', 'RoDTEP'), ('MEIS', 'MEIS (closed, history only)'),
  ('INVALIDATION', 'Invalidation letter'), ('OTHER', 'Other authorisation')
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS m_rates (
  id           bigserial PRIMARY KEY,
  scheme_code  text NOT NULL REFERENCES m_schemes(code),   -- DRAWBACK / RODTEP / MEIS
  tariff_item  text NOT NULL,                              -- tariff item / HS code
  country_group text NOT NULL DEFAULT '',                  -- MEIS A/B/C; '' otherwise
  rate_pct     numeric,
  cap_per_unit numeric,
  cap_unit     text NOT NULL DEFAULT '',
  valid_from   date,
  valid_to     date,
  description  text NOT NULL DEFAULT '',
  updated_by   text, updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (scheme_code, tariff_item, country_group, valid_from)
);

-- Section 6 time limits. A rule change is a setting change, not a code change.
-- Defaults are what the sheet's own dates show; the DGFT consultant confirms each before go-live.
CREATE TABLE IF NOT EXISTS m_rules (
  key         text PRIMARY KEY,
  value       numeric NOT NULL,
  unit        text NOT NULL CHECK (unit IN ('days', 'months', 'years', 'times', 'percent')),
  description text NOT NULL,
  confirmed   boolean NOT NULL DEFAULT false,
  updated_by  text, updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO m_rules (key, value, unit, description) VALUES
  ('alert_far_days',           60,  'days',   'First alert before any deadline'),
  ('alert_near_days',          30,  'days',   'Second alert before any deadline'),
  ('aa_import_validity_months',12,  'months', 'Advance Authorisation: import validity from issue date'),
  ('aa_eo_months',             18,  'months', 'Advance Authorisation: export obligation period from issue date'),
  ('epcg_install_days',        180, 'days',   'EPCG: installation certificate due from BE date'),
  ('epcg_eo_times',            6,   'times',  'EPCG: export obligation = this × duty saved'),
  ('epcg_eo_years',            6,   'years',  'EPCG: export obligation period'),
  ('epcg_eo_block_years',      2,   'years',  'EPCG: length of each EO block'),
  ('drawback_credit_days',     30,  'days',   'Drawback: alert when nothing credited this many days after LEO'),
  ('rodtep_claim_days',        30,  'days',   'RoDTEP: alert when an SB is unclaimed this many days after LEO'),
  ('brc_realisation_months',   15,  'months', 'BRC: realisation period from SB date'),
  ('deficiency_reply_days',    7,   'days',   'DGFT deficiency: alert when unanswered after this many days'),
  ('deficiency_reminder_1_days',30, 'days',   'DGFT deficiency: first DGFT reminder'),
  ('deficiency_reminder_2_days',90, 'days',   'DGFT deficiency: second DGFT reminder'),
  ('aeo_renewal_days',         60,  'days',   'AEO: alert this many days before certificate validity ends')
ON CONFLICT (key) DO NOTHING;

-- ---------- M8 Status lists (one dropdown per status field, in life-cycle order) ----------------------
-- proof_doc_type: a record may move to this status only with a document of that type attached.
CREATE TABLE IF NOT EXISTS m_status_lists (
  list_key       text NOT NULL,   -- application, aa, epcg, invalidation, be, sb, drawback, rodtep, meis, brc, deficiency, aeo, ce_certificate
  value          text NOT NULL,
  sort           int  NOT NULL,
  proof_doc_type text,
  is_final       boolean NOT NULL DEFAULT false,
  PRIMARY KEY (list_key, value)
);
INSERT INTO m_status_lists (list_key, value, sort, proof_doc_type, is_final) VALUES
  ('application','Draft',1,NULL,false),('application','Applied',2,'application',false),('application','Deficient',3,NULL,false),
  ('application','Approved',4,NULL,false),('application','Rejected',5,NULL,true),('application','Withdrawn',6,NULL,true),
  ('aa','Applied',1,'application',false),('aa','Deficient',2,NULL,false),('aa','Approved',3,'licence',false),('aa','Active',4,NULL,false),
  ('aa','EO met',5,NULL,false),('aa','Applied for closure',6,'closure_application',false),('aa','Closed (EODC)',7,'eodc_letter',true),('aa','Surrendered',8,NULL,true),
  ('epcg','Applied',1,'application',false),('epcg','Issued',2,'licence',false),('epcg','Goods received (BE)',3,'be',false),('epcg','Installed',4,NULL,false),
  ('epcg','Installation certificate filed',5,'installation_certificate',false),('epcg','EO block-wise',6,NULL,false),('epcg','Closed (EODC)',7,'eodc_letter',true),
  ('invalidation','Applied',1,'application',false),('invalidation','Issued',2,'invalidation_letter',false),('invalidation','Supplied against PO',3,NULL,false),('invalidation','Reconciled',4,NULL,true),
  ('be','Filed',1,NULL,false),('be','Assessed',2,NULL,false),('be','Duty paid',3,'challan',false),('be','Out of charge',4,'be',true),
  ('sb','Filed',1,NULL,false),('sb','LEO',2,'sb',false),('sb','EGM filed',3,NULL,false),('sb','Closed',4,NULL,true),
  ('drawback','SB filed',1,NULL,false),('drawback','Claimed',2,NULL,false),('drawback','Sanctioned',3,NULL,false),('drawback','Credited',4,'bank_credit',false),('drawback','Short/excess raised',5,NULL,true),
  ('rodtep','SB filed',1,NULL,false),('rodtep','Claimed',2,NULL,false),('rodtep','Scrip generated',3,'scrip',false),('rodtep','Used against BE',4,NULL,false),('rodtep','Fully used',5,NULL,true),('rodtep','Expired',6,NULL,true),
  ('meis','Claimed',1,NULL,false),('meis','Scrip received',2,'scrip',false),('meis','Used',3,NULL,true),('meis','Expired',4,NULL,true),
  ('brc','Invoiced',1,NULL,false),('brc','Part realised',2,NULL,false),('brc','Realised',3,'ebrc',true),('brc','Write-off approved',4,'writeoff_approval',true),
  ('deficiency','Received',1,'deficiency_letter',false),('deficiency','Reply drafted',2,NULL,false),('deficiency','Approved',3,NULL,false),('deficiency','Replied',4,'reply',false),('deficiency','Accepted',5,NULL,true),
  ('aeo','Applied',1,'application',false),('aeo','Deficiency',2,NULL,false),('aeo','Replied',3,'reply',false),('aeo','Certified',4,'certificate',false),('aeo','Renewal due',5,NULL,false),
  ('ce_certificate','Requested',1,NULL,false),('ce_certificate','Issued',2,'certificate',false),('ce_certificate','Fee paid',3,'payment_proof',true)
ON CONFLICT (list_key, value) DO NOTHING;

-- =====================================================================================================
-- Modules. Keys (Section 3): licence no = 10 digits text with leading zero; ARN as issued;
-- BE/SB no = digits only. A duplicate key is blocked by a unique index.
-- =====================================================================================================

-- ---------- Module 1: DGFT Applications (ALL APPLICATION, OTHERS) -------------------------------------
CREATE TABLE IF NOT EXISTS dgft_applications (
  id            bigserial PRIMARY KEY,
  company_code  text NOT NULL REFERENCES companies(code),
  iec           text NOT NULL DEFAULT '',
  arn           text NOT NULL,
  file_no       text NOT NULL DEFAULT '',
  scheme_code   text REFERENCES m_schemes(code),
  sub_scheme    text NOT NULL DEFAULT '',
  applied_on    date,
  status        text NOT NULL DEFAULT 'Applied',
  status_on     date,
  ra_office     text NOT NULL DEFAULT '',
  consultant_id bigint REFERENCES m_agencies(id),
  licence_no    text CHECK (licence_no ~ '^[0-9]{10}$'),
  fob_value     numeric, cif_value numeric, currency text NOT NULL DEFAULT 'INR',
  remarks       text NOT NULL DEFAULT '',
  record_status text NOT NULL DEFAULT 'entered' CHECK (record_status IN ('entered', 'checked')),
  checked_by    text, checked_at timestamptz,
  source        text NOT NULL DEFAULT 'app', source_ref text,
  created_by    text, created_at timestamptz NOT NULL DEFAULT now(),
  updated_by    text, updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (arn)
);
CREATE INDEX IF NOT EXISTS dgft_applications_company ON dgft_applications (company_code);
CREATE INDEX IF NOT EXISTS dgft_applications_file ON dgft_applications (file_no);

-- Consultant bills: restricted (Finance + Approver only).
CREATE TABLE IF NOT EXISTS dgft_application_fees (
  id             bigserial PRIMARY KEY,
  company_code   text NOT NULL REFERENCES companies(code),
  iec            text NOT NULL DEFAULT '',
  application_id bigint NOT NULL REFERENCES dgft_applications(id) ON DELETE CASCADE,
  agency_id      bigint REFERENCES m_agencies(id),
  bill_no        text NOT NULL DEFAULT '',
  bill_date      date,
  amount         numeric,
  paid_on        date,
  source         text NOT NULL DEFAULT 'app', source_ref text,
  created_by     text, created_at timestamptz NOT NULL DEFAULT now(),
  updated_by     text, updated_at timestamptz NOT NULL DEFAULT now()
);

-- ---------- Module 2: Authorisations (EXPORT/IMPORT DETAILS, Sheet25, epcg, IMPORT RECO) -------------
CREATE TABLE IF NOT EXISTS authorisations (
  id                 bigserial PRIMARY KEY,
  company_code       text NOT NULL REFERENCES companies(code),
  iec                text NOT NULL DEFAULT '',
  licence_no         text NOT NULL CHECK (licence_no ~ '^[0-9]{10}$'),
  auth_type          text NOT NULL CHECK (auth_type IN ('AA', 'EPCG', 'OTHER')),
  application_id     bigint REFERENCES dgft_applications(id),
  arn                text,
  file_no            text NOT NULL DEFAULT '',
  issued_on          date,
  import_valid_until date,            -- from issued_on + aa_import_validity_months unless set from the licence
  eo_due_on          date,            -- from issued_on + aa_eo_months / epcg_eo_years unless set
  cif_value          numeric,
  fob_value          numeric,
  duty_saved         numeric,         -- EPCG
  eo_value           numeric,         -- EPCG: epcg_eo_times × duty_saved unless set
  currency           text NOT NULL DEFAULT 'INR',
  port_code          text REFERENCES m_ports(code),
  status             text NOT NULL DEFAULT 'Active',
  status_on          date,
  closed_on          date,
  remarks            text NOT NULL DEFAULT '',
  record_status      text NOT NULL DEFAULT 'entered' CHECK (record_status IN ('entered', 'checked')),
  checked_by         text, checked_at timestamptz,
  source             text NOT NULL DEFAULT 'app', source_ref text,
  created_by         text, created_at timestamptz NOT NULL DEFAULT now(),
  updated_by         text, updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (licence_no)
);
CREATE INDEX IF NOT EXISTS authorisations_company ON authorisations (company_code, auth_type);

CREATE TABLE IF NOT EXISTS auth_export_lines (       -- export obligation lines
  id               bigserial PRIMARY KEY,
  company_code     text NOT NULL REFERENCES companies(code),
  iec              text NOT NULL DEFAULT '',
  authorisation_id bigint NOT NULL REFERENCES authorisations(id) ON DELETE CASCADE,
  sl_no            int NOT NULL,
  item_id          bigint REFERENCES m_items(id),
  item_name        text NOT NULL DEFAULT '',
  hsn              text NOT NULL DEFAULT '',
  qty              numeric, uom text NOT NULL DEFAULT '',
  fob_inr          numeric, fob_usd numeric,
  contract_no      text,            -- split from "contract@party"
  party_id         bigint REFERENCES m_parties(id),
  party_name       text NOT NULL DEFAULT '',
  erp_item_code    text,
  source           text NOT NULL DEFAULT 'app', source_ref text,
  created_by       text, created_at timestamptz NOT NULL DEFAULT now(),
  updated_by       text, updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (authorisation_id, sl_no)
);

CREATE TABLE IF NOT EXISTS auth_import_lines (       -- import entitlement lines
  id               bigserial PRIMARY KEY,
  company_code     text NOT NULL REFERENCES companies(code),
  iec              text NOT NULL DEFAULT '',
  authorisation_id bigint NOT NULL REFERENCES authorisations(id) ON DELETE CASCADE,
  sl_no            int NOT NULL,
  export_sl_no     int,
  item_id          bigint REFERENCES m_items(id),
  item_name        text NOT NULL DEFAULT '',
  hsn              text NOT NULL DEFAULT '',
  qty              numeric, uom text NOT NULL DEFAULT '',
  cif_value        numeric,
  rm_name          text NOT NULL DEFAULT '',
  nature           text NOT NULL DEFAULT 'direct' CHECK (nature IN ('direct', 'invalidation')),
  source           text NOT NULL DEFAULT 'app', source_ref text,
  created_by       text, created_at timestamptz NOT NULL DEFAULT now(),
  updated_by       text, updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (authorisation_id, sl_no)
);

CREATE TABLE IF NOT EXISTS epcg_goods (               -- EPCG capital-goods lines with installation
  id                   bigserial PRIMARY KEY,
  company_code         text NOT NULL REFERENCES companies(code),
  iec                  text NOT NULL DEFAULT '',
  authorisation_id     bigint NOT NULL REFERENCES authorisations(id) ON DELETE CASCADE,
  item_id              bigint REFERENCES m_items(id),
  item_name            text NOT NULL DEFAULT '',
  hsn                  text NOT NULL DEFAULT '',      -- one HSN per line
  qty                  numeric, uom text NOT NULL DEFAULT '',
  be_no                text CHECK (be_no ~ '^[0-9]+$'),
  be_date              date,
  installation_due_on  date,                          -- be_date + epcg_install_days unless set
  installed_on         date,
  certificate_filed_on date,
  status               text NOT NULL DEFAULT 'Goods received (BE)',
  source               text NOT NULL DEFAULT 'app', source_ref text,
  created_by           text, created_at timestamptz NOT NULL DEFAULT now(),
  updated_by           text, updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS epcg_eo_blocks (
  id               bigserial PRIMARY KEY,
  company_code     text NOT NULL REFERENCES companies(code),
  iec              text NOT NULL DEFAULT '',
  authorisation_id bigint NOT NULL REFERENCES authorisations(id) ON DELETE CASCADE,
  block_no         int NOT NULL,
  from_date        date, to_date date,
  eo_required      numeric,
  created_by       text, created_at timestamptz NOT NULL DEFAULT now(),
  updated_by       text, updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (authorisation_id, block_no)
);

-- ---------- Module 3: Invalidation Letters (INV LETTER) -----------------------------------------------
CREATE TABLE IF NOT EXISTS invalidation_letters (
  id               bigserial PRIMARY KEY,
  company_code     text NOT NULL REFERENCES companies(code),
  iec              text NOT NULL DEFAULT '',
  arn              text NOT NULL,
  file_no          text NOT NULL DEFAULT '',
  licence_no       text CHECK (licence_no ~ '^[0-9]{10}$'),
  authorisation_id bigint REFERENCES authorisations(id),
  issued_on        date,
  status           text NOT NULL DEFAULT 'Issued',
  status_on        date,
  remarks          text NOT NULL DEFAULT '',
  record_status    text NOT NULL DEFAULT 'entered' CHECK (record_status IN ('entered', 'checked')),
  checked_by       text, checked_at timestamptz,
  source           text NOT NULL DEFAULT 'app', source_ref text,
  created_by       text, created_at timestamptz NOT NULL DEFAULT now(),
  updated_by       text, updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (arn)
);

CREATE TABLE IF NOT EXISTS invalidation_lines (
  id            bigserial PRIMARY KEY,
  company_code  text NOT NULL REFERENCES companies(code),
  iec           text NOT NULL DEFAULT '',
  letter_id     bigint NOT NULL REFERENCES invalidation_letters(id) ON DELETE CASCADE,
  supplier_id   bigint REFERENCES m_parties(id),
  supplier_name text NOT NULL DEFAULT '',
  item_id       bigint REFERENCES m_items(id),
  rm_name       text NOT NULL DEFAULT '',
  qty_doc       numeric, uom_doc text NOT NULL DEFAULT '',   -- as on the letter
  qty           numeric, uom text NOT NULL DEFAULT '',       -- converted to the item master UOM
  erp_po_no     text,
  qty_supplied  numeric,                                     -- from ERP domestic POs / GRN
  source        text NOT NULL DEFAULT 'app', source_ref text,
  created_by    text, created_at timestamptz NOT NULL DEFAULT now(),
  updated_by    text, updated_at timestamptz NOT NULL DEFAULT now()
);

-- ---------- Module 4: Bills of Entry (MASTER-ICEGATE-BOE + Bill of Entry (BOE)) ----------------------
CREATE TABLE IF NOT EXISTS bills_of_entry (
  id               bigserial PRIMARY KEY,
  company_code     text NOT NULL REFERENCES companies(code),
  iec              text NOT NULL DEFAULT '',
  be_no            text NOT NULL CHECK (be_no ~ '^[0-9]+$'),
  be_date          date,
  port_code        text REFERENCES m_ports(code),
  be_type          text NOT NULL DEFAULT '',
  supplier_id      bigint REFERENCES m_parties(id),
  supplier_name    text NOT NULL DEFAULT '',
  assessable_value numeric,
  duty             numeric,
  currency         text NOT NULL DEFAULT 'INR',
  payment_status   text NOT NULL DEFAULT '',
  payment_date     date,
  queue            text NOT NULL DEFAULT '',
  status           text NOT NULL DEFAULT 'Filed',
  status_on        date,
  remarks          text NOT NULL DEFAULT '',
  record_status    text NOT NULL DEFAULT 'entered' CHECK (record_status IN ('entered', 'checked')),
  checked_by       text, checked_at timestamptz,
  source           text NOT NULL DEFAULT 'app', source_ref text,
  created_by       text, created_at timestamptz NOT NULL DEFAULT now(),
  updated_by       text, updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (be_no, be_date)
);
CREATE INDEX IF NOT EXISTS bills_of_entry_no ON bills_of_entry (be_no);
CREATE INDEX IF NOT EXISTS bills_of_entry_company ON bills_of_entry (company_code, be_date);

CREATE TABLE IF NOT EXISTS be_lines (
  id               bigserial PRIMARY KEY,
  company_code     text NOT NULL REFERENCES companies(code),
  iec              text NOT NULL DEFAULT '',
  be_id            bigint NOT NULL REFERENCES bills_of_entry(id) ON DELETE CASCADE,
  line_no          int NOT NULL,
  item_id          bigint REFERENCES m_items(id),
  item_name        text NOT NULL DEFAULT '',
  hsn              text NOT NULL DEFAULT '',
  qty_doc          numeric, uom_doc text NOT NULL DEFAULT '',
  qty              numeric, uom text NOT NULL DEFAULT '',
  assessable_value numeric,
  duty             numeric,
  po_no            text,
  licence_no       text CHECK (licence_no ~ '^[0-9]{10}$'),   -- licence debited
  authorisation_id bigint REFERENCES authorisations(id),
  lc_no            text,
  scrip_no         text,                                      -- scrip used for duty
  voucher_no       text,
  grn_no           text,
  flags            text[] NOT NULL DEFAULT '{}',              -- e.g. 'not_in_erp', 'no_licence' (from the sheet's typed text)
  source           text NOT NULL DEFAULT 'app', source_ref text,
  created_by       text, created_at timestamptz NOT NULL DEFAULT now(),
  updated_by       text, updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (be_id, line_no)
);
CREATE INDEX IF NOT EXISTS be_lines_licence ON be_lines (licence_no);
CREATE INDEX IF NOT EXISTS be_lines_po ON be_lines (po_no);

-- ---------- Module 5: Shipping Bills (SHIPPING BILL, MASTER-ICEGATE-SB, SB VS CONTRACT) --------------
CREATE TABLE IF NOT EXISTS shipping_bills (
  id             bigserial PRIMARY KEY,
  company_code   text NOT NULL REFERENCES companies(code),
  iec            text NOT NULL DEFAULT '',
  sb_no          text NOT NULL CHECK (sb_no ~ '^[0-9]+$'),
  sb_date        date,
  leo_date       date,
  port_code      text REFERENCES m_ports(code),
  cha_id         bigint REFERENCES m_agencies(id),
  buyer_id       bigint REFERENCES m_parties(id),
  buyer_name     text NOT NULL DEFAULT '',
  consignee_name text NOT NULL DEFAULT '',
  country_code   text REFERENCES m_countries(code),
  fob_inr        numeric,
  fob_fc         numeric,
  currency       text NOT NULL DEFAULT 'USD',
  exchange_rate  numeric,
  igst_amount    numeric,
  scheme_codes   text[] NOT NULL DEFAULT '{}',   -- drawback / rodtep / aa / epcg flags on the SB
  contract_no    text,
  invoice_no     text,
  egm_no         text,
  egm_date       date,
  status         text NOT NULL DEFAULT 'Filed',
  status_on      date,
  query_text     text NOT NULL DEFAULT '',
  remarks        text NOT NULL DEFAULT '',
  record_status  text NOT NULL DEFAULT 'entered' CHECK (record_status IN ('entered', 'checked')),
  checked_by     text, checked_at timestamptz,
  source         text NOT NULL DEFAULT 'app', source_ref text,
  created_by     text, created_at timestamptz NOT NULL DEFAULT now(),
  updated_by     text, updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (sb_no, sb_date)
);
CREATE INDEX IF NOT EXISTS shipping_bills_no ON shipping_bills (sb_no);
CREATE INDEX IF NOT EXISTS shipping_bills_company ON shipping_bills (company_code, sb_date);

CREATE TABLE IF NOT EXISTS sb_lines (
  id               bigserial PRIMARY KEY,
  company_code     text NOT NULL REFERENCES companies(code),
  iec              text NOT NULL DEFAULT '',
  sb_id            bigint NOT NULL REFERENCES shipping_bills(id) ON DELETE CASCADE,
  line_no          int NOT NULL,
  item_id          bigint REFERENCES m_items(id),
  item_name        text NOT NULL DEFAULT '',
  hsn              text NOT NULL DEFAULT '',
  qty_doc          numeric, uom_doc text NOT NULL DEFAULT '',
  qty              numeric, uom text NOT NULL DEFAULT '',
  fob_inr          numeric, fob_fc numeric,
  licence_no       text CHECK (licence_no ~ '^[0-9]{10}$'),   -- licence whose EO this line meets
  authorisation_id bigint REFERENCES authorisations(id),
  drawback_sr_no   text,
  source           text NOT NULL DEFAULT 'app', source_ref text,
  created_by       text, created_at timestamptz NOT NULL DEFAULT now(),
  updated_by       text, updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (sb_id, line_no)
);
CREATE INDEX IF NOT EXISTS sb_lines_licence ON sb_lines (licence_no);

CREATE TABLE IF NOT EXISTS sb_rm_consumed (      -- per-RM columns of the sheet become lines
  id           bigserial PRIMARY KEY,
  company_code text NOT NULL REFERENCES companies(code),
  iec          text NOT NULL DEFAULT '',
  sb_id        bigint NOT NULL REFERENCES shipping_bills(id) ON DELETE CASCADE,
  sb_line_id   bigint REFERENCES sb_lines(id) ON DELETE CASCADE,
  item_id      bigint REFERENCES m_items(id),
  rm_name      text NOT NULL,
  qty          numeric, uom text NOT NULL DEFAULT '',
  source       text NOT NULL DEFAULT 'app', source_ref text,
  created_by   text, created_at timestamptz NOT NULL DEFAULT now(),
  updated_by   text, updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sb_containers (
  id           bigserial PRIMARY KEY,
  company_code text NOT NULL REFERENCES companies(code),
  iec          text NOT NULL DEFAULT '',
  sb_id        bigint NOT NULL REFERENCES shipping_bills(id) ON DELETE CASCADE,
  container_no text NOT NULL,
  seal_no      text NOT NULL DEFAULT '',
  size         text NOT NULL DEFAULT '',
  created_by   text, created_at timestamptz NOT NULL DEFAULT now(),
  updated_by   text, updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (sb_id, container_no)
);

-- ---------- Module 6: Benefits & Scrips (RODTEP VS SB, MEIS RECVD STATUS, SB drawback block) ----------
CREATE TABLE IF NOT EXISTS benefit_claims (
  id             bigserial PRIMARY KEY,
  company_code   text NOT NULL REFERENCES companies(code),
  iec            text NOT NULL DEFAULT '',
  sb_id          bigint REFERENCES shipping_bills(id),
  sb_no          text NOT NULL CHECK (sb_no ~ '^[0-9]+$'),
  benefit        text NOT NULL CHECK (benefit IN ('DRAWBACK', 'RODTEP', 'MEIS')),
  claimed_on     date,
  claim_amount   numeric,         -- calculated from M7 rates where possible
  sanctioned_on  date,
  sanctioned_amount numeric,
  credited_on    date,
  credited_amount numeric,
  status         text NOT NULL DEFAULT 'SB filed',
  status_on      date,
  remarks        text NOT NULL DEFAULT '',
  record_status  text NOT NULL DEFAULT 'entered' CHECK (record_status IN ('entered', 'checked')),
  checked_by     text, checked_at timestamptz,
  source         text NOT NULL DEFAULT 'app', source_ref text,
  created_by     text, created_at timestamptz NOT NULL DEFAULT now(),
  updated_by     text, updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (sb_no, benefit)
);

CREATE TABLE IF NOT EXISTS scrips (
  id            bigserial PRIMARY KEY,
  company_code  text NOT NULL REFERENCES companies(code),
  iec           text NOT NULL DEFAULT '',
  scrip_no      text NOT NULL,
  benefit       text NOT NULL CHECK (benefit IN ('RODTEP', 'MEIS')),
  claim_id      bigint REFERENCES benefit_claims(id),
  file_no       text NOT NULL DEFAULT '',
  issued_on     date,
  expires_on    date,
  fob_value     numeric,
  duty_credit   numeric,          -- face value
  status        text NOT NULL DEFAULT 'Scrip generated',
  record_status text NOT NULL DEFAULT 'entered' CHECK (record_status IN ('entered', 'checked')),
  checked_by    text, checked_at timestamptz,
  source        text NOT NULL DEFAULT 'app', source_ref text,
  created_by    text, created_at timestamptz NOT NULL DEFAULT now(),
  updated_by    text, updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (scrip_no)
);

-- An SB can feed several scrips and a scrip can cover several SBs.
CREATE TABLE IF NOT EXISTS scrip_sbs (
  scrip_id bigint NOT NULL REFERENCES scrips(id) ON DELETE CASCADE,
  sb_no    text NOT NULL,
  amount   numeric,
  PRIMARY KEY (scrip_id, sb_no)
);

CREATE TABLE IF NOT EXISTS scrip_utilisations (
  id           bigserial PRIMARY KEY,
  company_code text NOT NULL REFERENCES companies(code),
  iec          text NOT NULL DEFAULT '',
  scrip_id     bigint NOT NULL REFERENCES scrips(id) ON DELETE CASCADE,
  be_no        text CHECK (be_no ~ '^[0-9]+$'),
  be_id        bigint REFERENCES bills_of_entry(id),
  used_on      date,
  amount       numeric NOT NULL,
  source       text NOT NULL DEFAULT 'app', source_ref text,
  created_by   text, created_at timestamptz NOT NULL DEFAULT now(),
  updated_by   text, updated_at timestamptz NOT NULL DEFAULT now()
);

-- ---------- Module 7: Realisation (E-BRC, BRC STATUS) ------------------------------------------------
CREATE TABLE IF NOT EXISTS realisations (
  id              bigserial PRIMARY KEY,
  company_code    text NOT NULL REFERENCES companies(code),
  iec             text NOT NULL DEFAULT '',
  sb_id           bigint REFERENCES shipping_bills(id),
  sb_no           text NOT NULL CHECK (sb_no ~ '^[0-9]+$'),
  invoice_no      text,
  invoice_value   numeric,
  currency        text NOT NULL DEFAULT 'USD',
  due_on          date,            -- sb_date + brc_realisation_months unless set
  writeoff_amount numeric,
  writeoff_reason text NOT NULL DEFAULT '',
  writeoff_approved_by text, writeoff_approved_on date,
  status          text NOT NULL DEFAULT 'Invoiced',
  status_on       date,
  remarks         text NOT NULL DEFAULT '',
  record_status   text NOT NULL DEFAULT 'entered' CHECK (record_status IN ('entered', 'checked')),
  checked_by      text, checked_at timestamptz,
  source          text NOT NULL DEFAULT 'app', source_ref text,
  created_by      text, created_at timestamptz NOT NULL DEFAULT now(),
  updated_by      text, updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (sb_no, invoice_no)
);

CREATE TABLE IF NOT EXISTS realisation_receipts (   -- payments received (ERP export receipts)
  id             bigserial PRIMARY KEY,
  company_code   text NOT NULL REFERENCES companies(code),
  iec            text NOT NULL DEFAULT '',
  realisation_id bigint NOT NULL REFERENCES realisations(id) ON DELETE CASCADE,
  received_on    date,
  amount_fc      numeric, currency text NOT NULL DEFAULT 'USD',
  amount_inr     numeric,
  bank_id        bigint REFERENCES m_agencies(id),
  reference      text NOT NULL DEFAULT '',
  source         text NOT NULL DEFAULT 'app', source_ref text,
  created_by     text, created_at timestamptz NOT NULL DEFAULT now(),
  updated_by     text, updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ebrcs (
  id             bigserial PRIMARY KEY,
  company_code   text NOT NULL REFERENCES companies(code),
  iec            text NOT NULL DEFAULT '',
  ebrc_no        text NOT NULL,     -- bill id / e-BRC no
  realisation_id bigint REFERENCES realisations(id),
  sb_no          text CHECK (sb_no ~ '^[0-9]+$'),
  bank_id        bigint REFERENCES m_agencies(id),
  bank_name      text NOT NULL DEFAULT '',
  realised_on    date,
  value_fc       numeric, currency text NOT NULL DEFAULT 'USD',
  value_inr      numeric,
  source         text NOT NULL DEFAULT 'app', source_ref text,
  created_by     text, created_at timestamptz NOT NULL DEFAULT now(),
  updated_by     text, updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (ebrc_no)
);

-- ---------- Module 8: Compliance Register (NOTIFICATION, AEO, CE CERTIFICATE, closures) --------------
CREATE TABLE IF NOT EXISTS compliance_items (
  id               bigserial PRIMARY KEY,
  company_code     text NOT NULL REFERENCES companies(code),
  iec              text NOT NULL DEFAULT '',
  kind             text NOT NULL CHECK (kind IN ('DEFICIENCY', 'AEO', 'CE_CERTIFICATE', 'CLOSURE')),
  title            text NOT NULL DEFAULT '',
  arn              text,
  file_no          text NOT NULL DEFAULT '',
  licence_no       text CHECK (licence_no ~ '^[0-9]{10}$'),
  application_id   bigint REFERENCES dgft_applications(id),
  authorisation_id bigint REFERENCES authorisations(id),
  agency_id        bigint REFERENCES m_agencies(id),
  received_on      date,
  reply_due_on     date,
  replied_on       date,
  approved_by      text, approved_on date,
  valid_until      date,             -- AEO certificate validity
  invoice_no       text,             -- CE certificate fee invoice
  fee_amount       numeric,          -- restricted (Finance + Approver)
  fee_paid_on      date,
  status           text NOT NULL,
  status_on        date,
  details          text NOT NULL DEFAULT '',
  record_status    text NOT NULL DEFAULT 'entered' CHECK (record_status IN ('entered', 'checked')),
  checked_by       text, checked_at timestamptz,
  source           text NOT NULL DEFAULT 'app', source_ref text,
  created_by       text, created_at timestamptz NOT NULL DEFAULT now(),
  updated_by       text, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS compliance_items_kind ON compliance_items (company_code, kind, status);

CREATE TABLE IF NOT EXISTS compliance_points (     -- AEO: one row per deficiency point
  id           bigserial PRIMARY KEY,
  company_code text NOT NULL REFERENCES companies(code),
  iec          text NOT NULL DEFAULT '',
  item_id      bigint NOT NULL REFERENCES compliance_items(id) ON DELETE CASCADE,
  point_no     int NOT NULL,
  point        text NOT NULL,
  reply        text NOT NULL DEFAULT '',
  status       text NOT NULL DEFAULT 'Open' CHECK (status IN ('Open', 'Replied', 'Closed')),
  created_by   text, created_at timestamptz NOT NULL DEFAULT now(),
  updated_by   text, updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (item_id, point_no)
);

-- ---------- Module 9: Documents (one store; every file linked to its record) -------------------------
CREATE TABLE IF NOT EXISTS documents (
  id           bigserial PRIMARY KEY,
  company_code text NOT NULL REFERENCES companies(code),
  iec          text NOT NULL DEFAULT '',
  entity_table text NOT NULL,        -- e.g. 'authorisations', 'bills_of_entry'
  entity_id    bigint,
  key_kind     text CHECK (key_kind IN ('licence', 'arn', 'be', 'sb', 'scrip', 'letter', 'file')),
  key_value    text,
  doc_type     text NOT NULL,        -- matches m_status_lists.proof_doc_type where it is a proof
  title        text NOT NULL DEFAULT '',
  url          text,                 -- Drive / portal link
  file_name    text,
  mime_type    text,
  size_bytes   bigint,
  content      bytea,                -- uploaded file (small files; large ones stay as links)
  source       text NOT NULL DEFAULT 'app', source_ref text,
  created_by   text, created_at timestamptz NOT NULL DEFAULT now(),
  updated_by   text, updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (url IS NOT NULL OR content IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS documents_entity ON documents (entity_table, entity_id);
CREATE INDEX IF NOT EXISTS documents_key ON documents (key_kind, key_value);

-- ---------- Migration (Section 8): staging, per-tab checklist, exceptions ----------------------------
CREATE TABLE IF NOT EXISTS migration_runs (
  id          bigserial PRIMARY KEY,
  started_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  started_by  text NOT NULL DEFAULT 'system',
  ok          boolean,
  summary     jsonb
);

-- Section 4 checklist: all 26 tabs must show configured = true before the sheet is made read-only.
CREATE TABLE IF NOT EXISTS migration_tabs (
  tab_key        text PRIMARY KEY,      -- lib/tabs.ts key
  goes_to        text NOT NULL,         -- target master/module
  configured     boolean NOT NULL DEFAULT false,
  configured_by  text, configured_at timestamptz,
  last_run_id    bigint REFERENCES migration_runs(id),
  source_rows    int, loaded_rows int, exception_rows int,
  note           text NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS migration_exceptions (
  id         bigserial PRIMARY KEY,
  run_id     bigint NOT NULL REFERENCES migration_runs(id) ON DELETE CASCADE,
  tab_key    text NOT NULL,
  row_no     int,
  reason     text NOT NULL,
  data       jsonb,
  resolved   boolean NOT NULL DEFAULT false,
  resolved_by text, resolved_at timestamptz
);
CREATE INDEX IF NOT EXISTS migration_exceptions_tab ON migration_exceptions (run_id, tab_key);

-- ---------- Feeds (Section 7): run log + review list (fetched value never overwrites a checked one) --
CREATE TABLE IF NOT EXISTS feed_runs (
  id          bigserial PRIMARY KEY,
  feed        text NOT NULL,          -- 'erp', 'dgft', 'icegate', 'smartsheet', 'sheet'
  company_code text REFERENCES companies(code),
  started_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  ok          boolean,
  counts      jsonb NOT NULL DEFAULT '{}',
  error       text
);
CREATE INDEX IF NOT EXISTS feed_runs_feed ON feed_runs (feed, started_at DESC);

CREATE TABLE IF NOT EXISTS feed_review (
  id            bigserial PRIMARY KEY,
  feed          text NOT NULL,
  company_code  text REFERENCES companies(code),
  entity_table  text NOT NULL,
  entity_id     bigint,
  key_value     text NOT NULL,
  field         text NOT NULL,
  app_value     text,
  fetched_value text,
  found_at      timestamptz NOT NULL DEFAULT now(),
  decision      text CHECK (decision IN ('accepted', 'rejected')),
  decided_by    text, decided_at timestamptz
);
CREATE INDEX IF NOT EXISTS feed_review_open ON feed_review (decision, found_at DESC);

-- ---------- triggers ----------------------------------------------------------------------------------
SELECT exim_track(t) FROM unnest(ARRAY[
  'm_parties', 'm_items',
  'dgft_applications', 'dgft_application_fees',
  'authorisations', 'auth_export_lines', 'auth_import_lines', 'epcg_goods', 'epcg_eo_blocks',
  'invalidation_letters', 'invalidation_lines',
  'bills_of_entry', 'be_lines',
  'shipping_bills', 'sb_lines', 'sb_rm_consumed', 'sb_containers',
  'benefit_claims', 'scrips', 'scrip_utilisations',
  'realisations', 'realisation_receipts', 'ebrcs',
  'compliance_items', 'compliance_points',
  'documents'
]) AS t;
-- Shared masters and settings: audit only (no company).
SELECT exim_track(t, false) FROM unnest(ARRAY[
  'companies', 'm_countries', 'm_ports', 'm_agencies', 'm_schemes', 'm_rates', 'm_rules',
  'm_status_lists', 'm_uom_conversions', 'exim_user_roles', 'migration_tabs', 'feed_review'
]) AS t;
