-- DGFT and ICEGATE fetch (/fetch). Idempotent.
-- Nothing here may ever hold a portal password, OTP, DSC PIN or session cookie:
-- fetch_sessions records only whether a login is needed, and who to ask.

CREATE TABLE IF NOT EXISTS fetch_runs (
  id            bigserial PRIMARY KEY,
  portal        text NOT NULL,
  dataset       text NOT NULL,
  company_code  text NOT NULL REFERENCES companies(code),
  started_at    timestamptz NOT NULL DEFAULT now(),
  finished_at   timestamptz,
  ok            boolean,
  rows_received int NOT NULL DEFAULT 0,
  rows_new      int NOT NULL DEFAULT 0,
  rows_changed  int NOT NULL DEFAULT 0,
  rows_skipped  int NOT NULL DEFAULT 0,
  error         text,
  source        text NOT NULL CHECK (source IN ('collector', 'manual-upload', 'api', 'public-enquiry'))
);
-- 'api' (an official portal API, e.g. DGFT eBRC) and 'public-enquiry' (ICEGATE's no-login,
-- one-document lookup) were added after the table existed.
ALTER TABLE fetch_runs DROP CONSTRAINT IF EXISTS fetch_runs_source_check;
ALTER TABLE fetch_runs ADD CONSTRAINT fetch_runs_source_check CHECK (source IN ('collector', 'manual-upload', 'api', 'public-enquiry'));
CREATE INDEX IF NOT EXISTS fetch_runs_recent ON fetch_runs (dataset, company_code, finished_at DESC);

CREATE TABLE IF NOT EXISTS fetch_items (
  id            bigserial PRIMARY KEY,
  dataset       text NOT NULL,
  company_code  text NOT NULL REFERENCES companies(code),
  key           text NOT NULL,
  data          jsonb NOT NULL,
  first_seen    timestamptz NOT NULL DEFAULT now(),
  last_seen     timestamptz NOT NULL DEFAULT now(),
  last_changed  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (dataset, company_code, key)
);

-- field '(new)' marks the first time an item was seen.
CREATE TABLE IF NOT EXISTS fetch_item_changes (
  id          bigserial PRIMARY KEY,
  item_id     bigint NOT NULL REFERENCES fetch_items(id) ON DELETE CASCADE,
  run_id      bigint REFERENCES fetch_runs(id) ON DELETE SET NULL,
  changed_at  timestamptz NOT NULL DEFAULT now(),
  field       text NOT NULL,
  old         text,
  new         text
);
CREATE INDEX IF NOT EXISTS fetch_item_changes_item ON fetch_item_changes (item_id);
CREATE INDEX IF NOT EXISTS fetch_item_changes_recent ON fetch_item_changes (changed_at DESC);

CREATE TABLE IF NOT EXISTS fetch_sessions (
  portal             text NOT NULL,
  company_code       text NOT NULL REFERENCES companies(code),
  nominated_person   text NOT NULL DEFAULT '',
  nominated_contact  text NOT NULL DEFAULT '',
  state              text NOT NULL DEFAULT 'unknown' CHECK (state IN ('ok', 'login-needed', 'unknown')),
  state_since        timestamptz NOT NULL DEFAULT now(),
  note               text NOT NULL DEFAULT '',
  PRIMARY KEY (portal, company_code)
);
