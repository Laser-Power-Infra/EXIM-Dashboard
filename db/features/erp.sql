-- ERP, payments, LC and BG feeds. Idempotent: applied on every cold start by lib/db.ts.

-- One row per feed (lib/erp/feeds.ts): where it is read from and how the last load went.
CREATE TABLE IF NOT EXISTS erp_feed_sources (
  feed        text PRIMARY KEY,
  source_url  text,
  last_sync   timestamptz,
  ok          boolean NOT NULL DEFAULT false,
  error       text,
  -- A load that worked but had rows worth a second look (unknown company, unreadable dates).
  warning     text,
  row_count   int NOT NULL DEFAULT 0
);
ALTER TABLE erp_feed_sources ADD COLUMN IF NOT EXISTS warning text;

-- One row per feed row. "data" is an object keyed by the feed's own column names.
-- company_code NULL: the company text was not recognised; shown only under All companies.
CREATE TABLE IF NOT EXISTS erp_feed_rows (
  feed         text NOT NULL,
  row_no       int  NOT NULL,
  company_code text REFERENCES companies(code),
  contract_no  text,
  po_no        text,
  lc_no        text,
  be_no        text,
  sb_no        text,
  invoice_no   text,
  data         jsonb NOT NULL,
  PRIMARY KEY (feed, row_no)
);
CREATE INDEX IF NOT EXISTS erp_feed_rows_contract ON erp_feed_rows (contract_no) WHERE contract_no IS NOT NULL;
CREATE INDEX IF NOT EXISTS erp_feed_rows_po       ON erp_feed_rows (po_no)       WHERE po_no IS NOT NULL;
CREATE INDEX IF NOT EXISTS erp_feed_rows_lc       ON erp_feed_rows (lc_no)       WHERE lc_no IS NOT NULL;
CREATE INDEX IF NOT EXISTS erp_feed_rows_be       ON erp_feed_rows (be_no)       WHERE be_no IS NOT NULL;
CREATE INDEX IF NOT EXISTS erp_feed_rows_sb       ON erp_feed_rows (sb_no)       WHERE sb_no IS NOT NULL;
CREATE INDEX IF NOT EXISTS erp_feed_rows_invoice  ON erp_feed_rows (invoice_no)  WHERE invoice_no IS NOT NULL;
