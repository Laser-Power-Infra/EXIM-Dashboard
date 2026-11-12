-- Power BI report register and licence document settings (feature: reports).

CREATE TABLE IF NOT EXISTS exim_report_links (
  key        text PRIMARY KEY,
  name       text NOT NULL,
  covers     text NOT NULL DEFAULT '',
  area       text NOT NULL DEFAULT 'All',
  url        text NOT NULL DEFAULT '',
  sort       integer NOT NULL DEFAULT 0,
  updated_by text,
  updated_at timestamptz
);

-- The Power BI links are pasted in by a person on /reports; they start empty.
INSERT INTO exim_report_links (key, name, covers, area, sort) VALUES
  ('daily-report-bi', 'Daily Report Bi', 'The hub report that links to all the other reports', 'All', 10),
  ('exim', 'EXIM', 'Advance licences, exports and imports tracking', 'Licences and applications', 20),
  ('export-shipment-tracking', 'EXPORT SHIPMENT TRACKING', 'Export shipments and where each one stands', 'Exports', 30),
  ('erp-export-invoice-vs-shiping-bill', 'ERP EXPORT INVOICE VS SHIPING BILL', 'ERP export invoices matched against shipping bills', 'Exports', 40),
  ('purchase-history', 'PURCHASE HISTORY', 'Purchase orders (POs) and goods receipt notes (GRNs)', 'Imports', 50),
  ('laser-grn-tracking-del-schedule', 'LASER GRN TRACKING DEL SCHEDULE', 'Laser GRNs against the delivery schedule', 'Imports', 60),
  ('lc-vs-grn', 'LC VS GRN', 'Letters of credit matched against GRNs', 'ERP / payments / LC and BG', 70),
  ('advance-payment-tracking', 'ADVANCE PAYMENT TRACKING', 'Advance payments made and their adjustment', 'ERP / payments / LC and BG', 80),
  ('all-company-payment-tracking', 'ALL COMPANY PAYMENT TRACKING (LIVE ERP)', 'Payments of all companies, live from the ERP', 'ERP / payments / LC and BG', 90),
  ('laser-account-ledger', 'LASER ACCOUNT LEDGER LIVE ERP (P)', 'Laser account ledgers, live from the ERP', 'ERP / payments / LC and BG', 100),
  ('debtors-creditors-bi', 'DEBTORS & CREDITORS BI (P)', 'Debtors and creditors outstanding', 'ERP / payments / LC and BG', 110),
  ('laser-creditors-new', 'LASER CREDITORS NEW', 'Laser creditors outstanding', 'ERP / payments / LC and BG', 120),
  ('freight-bill-passing-bi', 'FREIGHT BILL PASSING BI', 'Freight bills received and passed for payment', 'Clearing expenses', 130),
  ('freight-history-record', 'FREIGHT HISTORY RECORD', 'History of freight paid on past shipments', 'Clearing expenses', 140)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS exim_settings (
  key   text PRIMARY KEY,
  value text NOT NULL DEFAULT ''
);

INSERT INTO exim_settings (key, value) VALUES ('application_folder_url', '')
ON CONFLICT (key) DO NOTHING;
