-- =====================================================================================================
-- EXIM app v2, Steps 7–9: feeds (ERP, DGFT/ICEGATE, Smartsheet) and go-live checks.
-- Uses feed_runs / feed_review from v2_core.sql. Idempotent: applied on every start (after v2_core.sql).
-- No portal password, OTP or token is ever stored here.
-- =====================================================================================================

-- Smartsheet "LC & BG Requirement": every row as read, kept as the raw copy. When the columns fit
-- the v1 LC / BG lists (lib/erp/feeds.ts), the rows are also loaded into erp_feed_rows ('lc', 'bg').
CREATE TABLE IF NOT EXISTS smartsheet_rows (
  sheet_id     text   NOT NULL,
  row_id       text   NOT NULL,
  row_no       int    NOT NULL,
  company_code text REFERENCES companies(code),
  kind         text CHECK (kind IN ('LC', 'BG')),
  data         jsonb  NOT NULL,
  modified_at  timestamptz,
  synced_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (sheet_id, row_id)
);
CREATE INDEX IF NOT EXISTS smartsheet_rows_company ON smartsheet_rows (company_code, kind);

-- Go-live check 6: 10 random records per module, picked once and ticked by the checker
-- against the source document.
CREATE TABLE IF NOT EXISTS acceptance_samples (
  module       text   NOT NULL,          -- applications, authorisations, … (lib/v2/acceptance.ts)
  entity_table text   NOT NULL,
  entity_id    bigint NOT NULL,
  picked_by    text   NOT NULL DEFAULT 'system',
  picked_at    timestamptz NOT NULL DEFAULT now(),
  result       text CHECK (result IN ('match', 'mismatch')),
  note         text NOT NULL DEFAULT '',
  checked_by   text,
  checked_at   timestamptz,
  PRIMARY KEY (entity_table, entity_id)
);
CREATE INDEX IF NOT EXISTS acceptance_samples_module ON acceptance_samples (module);

-- A review row is raised once per record + field + fetched value.
CREATE INDEX IF NOT EXISTS feed_review_entity ON feed_review (entity_table, entity_id, field) WHERE decision IS NULL;
CREATE INDEX IF NOT EXISTS feed_runs_company ON feed_runs (feed, company_code, started_at DESC);
