# EXIM Dashboard: what it is and how it works

A simple explanation of the system, its idea and its architecture.

## 1. What is this system?

The EXIM Dashboard is **one website for all import and export records** of three companies:

- **Laser** (Laser Power & Infra Private Limited)
- **GMD** (G.M. Dalui & Sons)
- **Dailmer**

Before, this work lived in one big Google Sheet (the IMPORT/EXPORT sheet) with 26 tabs, plus the
ERP, the DGFT portal, the ICEGATE portal and many Power BI reports. People had to open each one
and match the numbers by hand.

The dashboard pulls all of that into one place, links the records together, and shows what is
pending or wrong.

## 2. The main idea (the concept)

Four ideas explain the whole system:

1. **Collect.** Data is copied from where it already lives (Google Sheet, ERP, portals) into one
   database. Nobody types the data again.
2. **Link.** Every record is tagged with its key numbers: **licence no, ARN (application no),
   BE no (bill of entry), SB no (shipping bill)**. Click any of these numbers and you see every
   record that carries it, from every tab.
3. **Separate by company.** Every record belongs to Laser, GMD or Dailmer. A switch in the header
   shows one company or all three together.
4. **Check and alert.** The system runs rules over the data and lists the problems: licences
   about to expire, bills with no PO, claims not received, payments still outstanding.

The dashboard **only reads**. It never files anything on DGFT or ICEGATE, and it never stores a
portal password or OTP.

## 3. The big picture

```
   WHERE THE DATA COMES FROM                THE SYSTEM                   WHAT PEOPLE SEE

 +---------------------------+
 | Google Sheet              |  Sync
 | IMPORT/EXPORT, 26 tabs    | ---------+
 +---------------------------+          |
                                        v
 +---------------------------+      +----------------+        +---------------------------+
 | ERP lists (8 lists)       | ---> |                |        | Overview                  |
 | Google Sheet / CSV link   |      |   Next.js app  |        | Alerts and linking        |
 +---------------------------+      |   (website +   | -----> | Claims pending            |
                                    |    API)        |        | Clearing expenses         |
 +---------------------------+      |                |        | ERP, payments, LC and BG  |
 | DGFT and ICEGATE portals  | ---> |        |       |        | DGFT and ICEGATE fetch    |
 | CSV upload by a person,   |      |        v       |        | Power BI reports          |
 | later the collector tool  |      |   PostgreSQL   |        | One page per sheet tab    |
 +---------------------------+      |   database     |        +---------------------------+
                                    +----------------+
 +---------------------------+              ^
 | People typing in the app  | -------------+
 | expenses, report links,   |
 | company corrections       |
 +---------------------------+
```

## 4. The parts of the system

### Part A: the website (Next.js)

One Next.js application does two jobs:

- **Pages** that people open in the browser (the screens).
- **API routes** (`/api/...`) that do the work: sync, upload, save, alerts.

It runs on port **3995**.

### Part B: the database (PostgreSQL)

One Postgres database holds everything. It runs in Docker on port **5545**. The tables are created
automatically the first time the app starts.

| Table group | What it keeps |
|---|---|
| `companies` | The three companies and their IEC numbers |
| `exim_records` | Every row of every sheet tab, with its licence / ARN / BE / SB number |
| `exim_tabs`, `sync_log` | When each tab was last synced and whether it worked |
| `company_overrides` | Company corrections made by hand (they survive the next sync) |
| `erp_feed_*` | The 8 ERP lists and where each one is read from |
| `fetch_*` | Data from DGFT and ICEGATE, the change history and the run log |
| `exim_expenses` | Clearing and forwarding costs typed into the dashboard |
| `exim_report_links`, `exim_settings` | The Power BI report links and settings |

### Part C: the login

- Every page needs a login (email and password, set in the server settings).
- Automatic jobs (a scheduler such as n8n) do not log in. They send a secret key in the
  `x-api-key` header instead.

### Part D: the portal collector (small helper tool)

A small Node program in `tools/portal-collector`, meant for the office PC. A person logs in to
DGFT or ICEGATE in Chrome as usual; the tool reads the status pages from that open browser and
sends the rows to the dashboard. It never types a password and never solves a CAPTCHA.

**Status: two of the six page readers (scrapers) work on the live portal: DGFT applications (the
last ten) and DGFT authorisations (all licences).** DGFT e-BRC has no list to read on the portal,
so it is fetched through DGFT's own e-BRC API (`tools/ebrc-api`, no browser needed). The three
ICEGATE readers wait for a logged-in ICEGATE session; for those, a person downloads the report
from the portal and uploads the CSV on the `/fetch` page.

## 5. How the data comes in

| Source | How it arrives | What happens |
|---|---|---|
| **Google Sheet** (26 tabs) | Press **Sync from sheet**, or a scheduler calls `POST /api/sync` | Each tab is read as CSV and replaces that tab's old rows. If a tab fails, its old rows stay. |
| **ERP** (8 lists: export contracts, export invoices, import POs, GRN, receipts, payments, LC, BG) | Paste a Google Sheet or CSV link on `/erp`, or upload a CSV | Each load replaces that list. A scheduler can call `POST /api/erp/sync` daily. |
| **DGFT and ICEGATE** (6 datasets: applications, authorisations, e-BRC, bills of entry, shipping bills, RoDTEP scrips) | Upload the report CSV on `/fetch` (later: the collector) | New rows are added, changes are logged field by field, and the data is compared with the sheet. |
| **People** | Forms in the dashboard | Expenses, Power BI links, nominated persons, company corrections. |

Some cleaning happens on the way in:

- Licence numbers are stored as ten digits, so `211002253` and `0211002253` are treated as the same.
- Empty filler rows are skipped.
- Columns about consultant bills are dropped and never stored.
- Anything that looks like a password, OTP or token is dropped.

## 6. The pages and what each one does

| Page | What it does |
|---|---|
| **Overview** (`/`) | Start page: sync button and the checklist of tabs with row counts. |
| **Sheet tab pages** (`/t/...`) | One page for each of the 26 tabs, in groups: Licences and applications, Imports, Exports, Realisation and incentives, Masters, Other. Every table has search, sort, filter on each column, paging and CSV export. |
| **Linked records** (`/link/...`) | Click a licence, ARN, BE or SB number and see every record with that number, plus its document links. |
| **Alerts and linking** (`/alerts`) | The problem list: bills of entry without PO / LC / licence, shipping bills with no contract, invalidation letters without PO, bills in ICEGATE but not in the register (and the reverse), licences expired or ending in 30 / 60 days, DGFT notifications not answered, BRC not realised. |
| **Claims pending** (`/claims`) | Export benefits still to be received: duty drawback, RoDTEP, MEIS and BRC, by financial year. |
| **Clearing expenses** (`/expenses`) | Freight, CHA, port, demurrage, insurance, duty and bank charges, recorded against a bill of entry or shipping bill. |
| **ERP, payments, LC and BG** (`/erp`) | The two chains: imports (PO → LC → bill of entry → GRN → payment) and exports (contract → invoice → shipping bill → receipt), with what is outstanding. Also LCs and BGs that are expiring. |
| **DGFT and ICEGATE fetch** (`/fetch`) | Upload portal reports, see what changed, compare with the sheet, see the run log and who must log in. |
| **Power BI reports** (`/reports`) | One list of the 14 Power BI reports with their links, plus licence documents. |
| **Companies and IEC** (`/settings`) | The three companies and their IEC numbers. |

## 7. How the code is arranged

```
EXIM Dashboard/
  app/            the pages and the API routes
  components/     shared screen parts: header and menu (shell), the data table, forms
  lib/            the logic: sync, linking rules, alerts, claims, expenses
    erp/          ERP feeds and the import / export chains
    fetch/        DGFT and ICEGATE datasets, upload and compare
  db/             the database tables (schema.sql and features/*.sql)
  docs/           the ERP data request and the portal fetch guide
  tools/          the portal collector for the office PC
  proxy.ts        the login check that runs before every page
```

Two files are worth knowing:

- `lib/tabs.ts` is the list of all sheet tabs. To add a new sheet tab, add one entry here.
- `components/data-table.tsx` is the one table used on every page.

## 8. Technology used

| Layer | Technology |
|---|---|
| Website and API | Next.js 16, React 19, TypeScript |
| Styling | Tailwind CSS 4 |
| Database | PostgreSQL 17 (in Docker) |
| Collector tool | Node 24, no extra packages |

## 9. Safety rules built into the system

- No DGFT or ICEGATE password, OTP, DSC PIN or session cookie is stored anywhere.
- The dashboard is read-only towards the portals. Filing and signing stay manual.
- No CAPTCHA is solved or bypassed by software.
- Consultant bills and rates are never stored.
- A failed sync or load never deletes the last good data.

## 10. What is built and what is still open

**Built:**

- Sheet sync for all 26 tabs, company switch, record linking
- Alerts, claims, clearing expenses, Power BI report list
- ERP pages and the import / export chains (ready to receive data)
- DGFT / ICEGATE receiving side: upload, change log, comparison, alerts API

**Still open:**

- The ERP team (Vikas) has to provide the 8 lists as a daily Google Sheet (`docs/erp-feed-request.md`).
- Collector scrapers: DGFT applications and authorisations work, and e-BRC comes through DGFT's
  API. Still open: the three ICEGATE scrapers (need an ICEGATE login) and licence details such
  as validity and export obligation (behind each licence's life-cycle page).
- No scheduler is set up yet for the daily sync or for sending alert mails / WhatsApp.
- GMD and Dailmer have no IEC saved yet.
- A nominated person per company and portal still has to be named.

## 11. The whole thing in five lines

1. Data is copied from the Google Sheet, the ERP and the portals into one database.
2. Every record is tagged with its company and its licence / ARN / BE / SB number.
3. Those numbers link the records, so one click shows the full story of a licence or shipment.
4. Rules run over the data and list what is pending, missing or expiring.
5. People see all of it on one website, per company, without storing any portal password.
