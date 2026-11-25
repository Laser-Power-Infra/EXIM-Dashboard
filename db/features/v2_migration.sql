-- =====================================================================================================
-- EXIM app v2, Step 3: sheet migration (lib/v2/migrate). Additions to v2_core.sql; idempotent.
-- =====================================================================================================

-- An exception is either a sheet row that was NOT loaded ('not_loaded': counts in
-- "sheet rows = app records + exceptions") or a row that WAS loaded but had a value blanked,
-- flagged or guessed ('warning': for Puja's review, not counted against the row total).
ALTER TABLE migration_exceptions ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'not_loaded';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'migration_exceptions_kind_check') THEN
    ALTER TABLE migration_exceptions ADD CONSTRAINT migration_exceptions_kind_check CHECK (kind IN ('not_loaded', 'warning'));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS migration_exceptions_reason ON migration_exceptions (run_id, reason);

-- Per-tab extra counts of the last run (rows merged into a record of another tab, warnings).
ALTER TABLE migration_tabs ADD COLUMN IF NOT EXISTS merged_rows  int;
ALTER TABLE migration_tabs ADD COLUMN IF NOT EXISTS warning_rows int;

-- m_rates had no source: MEIS rates loaded from the sheet are replaced on every run, rates
-- entered in the app are kept.
ALTER TABLE m_rates ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'app';
