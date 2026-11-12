-- Idempotent: run on every cold start by lib/db.ts.

CREATE TABLE IF NOT EXISTS companies (
  code  text PRIMARY KEY,
  name  text NOT NULL,
  iec   text NOT NULL DEFAULT '',
  sort  int  NOT NULL DEFAULT 0
);

INSERT INTO companies (code, name, iec, sort) VALUES
  ('LASER',   'Laser Power & Infra Private Limited', '0292005261', 1),
  ('GMD',     'G.M. Dalui & Sons',                   '',           2),
  ('DAILMER', 'Dailmer',                             '',           3)
ON CONFLICT (code) DO NOTHING;

-- One row per sheet row. "data" is the row's cells in the tab's column order.
-- company_code NULL means shared master data, shown under every company.
CREATE TABLE IF NOT EXISTS exim_records (
  id           bigserial PRIMARY KEY,
  tab_key      text NOT NULL,
  row_no       int  NOT NULL,
  row_hash     text NOT NULL,
  company_code text REFERENCES companies(code),
  licence_no   text,
  arn          text,
  be_no        text,
  sb_no        text,
  data         jsonb NOT NULL,
  synced_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tab_key, row_no)
);
CREATE INDEX IF NOT EXISTS exim_records_licence ON exim_records (licence_no) WHERE licence_no IS NOT NULL;
CREATE INDEX IF NOT EXISTS exim_records_arn     ON exim_records (arn)        WHERE arn IS NOT NULL;
CREATE INDEX IF NOT EXISTS exim_records_be      ON exim_records (be_no)      WHERE be_no IS NOT NULL;
CREATE INDEX IF NOT EXISTS exim_records_sb      ON exim_records (sb_no)      WHERE sb_no IS NOT NULL;

-- What the last sync found for each tab: the connected checklist.
CREATE TABLE IF NOT EXISTS exim_tabs (
  tab_key    text PRIMARY KEY,
  columns    jsonb NOT NULL DEFAULT '[]',
  row_count  int   NOT NULL DEFAULT 0,
  last_sync  timestamptz,
  ok         boolean NOT NULL DEFAULT false,
  error      text
);

-- A company set by hand on a record. Keyed by the row's content, so it
-- survives a re-sync even when rows above it are inserted or removed.
CREATE TABLE IF NOT EXISTS company_overrides (
  tab_key      text NOT NULL,
  row_hash     text NOT NULL,
  company_code text NOT NULL REFERENCES companies(code),
  PRIMARY KEY (tab_key, row_hash)
);

CREATE TABLE IF NOT EXISTS sync_log (
  id          bigserial PRIMARY KEY,
  started_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  ok          boolean,
  triggered_by text,
  detail      jsonb
);
