-- Clearing expenses (M09): forwarding and clearing costs captured against a
-- bill of entry (imports) or a shipping bill (exports). Idempotent.

CREATE TABLE IF NOT EXISTS exim_expenses (
  id           bigserial PRIMARY KEY,
  company_code text NOT NULL REFERENCES companies(code),
  doc_kind     text NOT NULL CHECK (doc_kind IN ('BE', 'SB')),
  -- Normalised like exim_records.be_no / sb_no, so the two join on equality.
  doc_no       text NOT NULL,
  expense_type text NOT NULL,
  vendor       text NOT NULL DEFAULT '',
  invoice_no   text NOT NULL DEFAULT '',
  invoice_date date,
  amount       numeric(16,2) NOT NULL CHECK (amount > 0),
  paid         boolean NOT NULL DEFAULT false,
  paid_date    date,
  remarks      text NOT NULL DEFAULT '',
  created_by   text NOT NULL DEFAULT '',
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS exim_expenses_doc     ON exim_expenses (doc_kind, doc_no);
CREATE INDEX IF NOT EXISTS exim_expenses_company ON exim_expenses (company_code);
