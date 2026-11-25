# DGFT and ICEGATE fetch: where the data lives and how to collect it

Tasks M05 (DGFT) and M06 (ICEGATE). The aim is a daily fetch per IEC that replaces typing portal
status into the IMPORT/EXPORT sheet.

Rules that do not bend:

- No portal password, OTP, DSC PIN or session cookie is stored in code, the database, the sheet or a log.
- Read-only. Anything that needs the digital signature is filed by a person, as today.
- No CAPTCHA is solved or bypassed by software.
- Every fetch is logged (`/fetch` > Run log); failures and missed fetches raise alerts (`GET /api/fetch/alerts`).

## What is built

| Piece | State |
|---|---|
| Dashboard receiving side: `/fetch` page, ingest API, change log, comparison with the sheet, manual CSV upload, alerts API | Built and tested with sample rows. |
| Collector for the office PC (`tools/portal-collector`) | Client, browser attachment and safety rails built. The **DGFT applications** (last ten) and **DGFT authorisations** (all licences) scrapers ran on the live portal on 16 Nov 2026 and posted 10 and 50 rows. **e-BRC** comes through DGFT's own eBRC API instead (`tools/ebrc-api`, 118 e-BRCs from Jan 2025 posted on 16 Nov 2026), because the portal's eBRC search has no list-all. The three **ICEGATE** scrapers are not written: no logged-in ICEGATE session yet. Details in `tools/portal-collector/README.md`. |
| Public (no login) fetch | Not possible for any dataset as a per-IEC daily list. See below. |

So today the proven route for every dataset is: **a person downloads the report from the portal
and uploads the CSV on `/fetch` > Upload a report.** The collector takes over dataset by dataset:
DGFT applications after its first live run, the rest once their pages are recorded and their
scrapers written.

Another route for e-BRC only: DGFT has an official e-BRC API (`apiservices.dgft.gov.in/genebrc`).
It needs API credentials issued by DGFT and the office's public IP on DGFT's whitelist. An earlier
project (`export_import`) has a client for it and scripts written to diagnose HTTP 403 refusals;
whether it ever returned data is not known. If it can be made to work, the API is a better source
for e-BRC than reading pages, and needs no login session at all.

## What the portals expose without a login

Checked on 12 Nov 2026 with a handful of plain GET requests (generic browser User-Agent, no IEC,
licence number or name in any request, no login attempted, no form submitted).

### DGFT (`https://www.dgft.gov.in/CP/`)

Verified:

- The public home page loads without login (HTTP 200).
- It offers anonymous lookups: "View Any IEC" (enter an IEC), MEIS/SEIS scrip view and scrip
  ownership, PIMS/SIMS registration view, e-payment view. Each sits behind an image CAPTCHA (the
  page loads one through a `commonCaptcha` call per lookup). These are one-document lookups, not lists.
- Login is user name + password + CAPTCHA, followed by an OTP step (the page script posts a
  `verifyOTPTwoFA` action).
- The eBRC page (`?opt=eBRC`) lists Generate eBRC, Bulk generate, View / Cancel eBRC and the IRM
  utilisation report; each of those cards opens the login popup.
- The Advance Authorisation page (`?opt=adnavce-authorisation`, the portal's own spelling) lists
  apply, amendment, EO extension, invalidation / certificate of supplies, closure, clubbing and
  "Manual EODC status update" as services.
- No public "track application status" page was found: guessed addresses (`?opt=track-status`,
  `?opt=verify-authorisation`, `?opt=view-BRC`) all return the generic site page, not a tracker.

Not verified:

- Whether every card on the Advance Authorisation and EPCG pages opens the login popup (seen
  directly only on the eBRC page; the AA page looks the same).
- One link on the eBRC page loads a page through the anonymous handler (`loadEbrcDetailsPage`).
  What it shows, and whether it needs a CAPTCHA, was not opened: it would need a form submission.
- Everything after login: menu names, page addresses, whether lists can be exported.

### ICEGATE (`https://www.icegate.gov.in/`, app at `https://foservices.icegate.gov.in/`)

Verified:

- The public site and the ICEGATE 2.0 app shell load without login (HTTP 200).
- The enquiry page links to "Public Enquiries 2.0"
  (`https://foservices.icegate.gov.in/#/public-enquiries/available-enquiries`), "Post Login
  Enquiries" (`#/login`) and "Payment Status".
- The old enquiry host `enquiry.icegate.gov.in` no longer resolves. Bookmarks to it are dead.
- The app's public route list includes, among others: bill of entry document status
  (`public-enquiries/document-status/ds-bill-of-entry`), shipping bill document status
  (`.../ds-shipping-bill`), SB and BE RBI/EDPMS/IDPMS status, "DGFT shipping bill status", and
  BE transmission to GSTN.
- Routes behind the login guard include the dashboard, e-copy download (`e-copy`), the credit
  ledger / scrip generation (`creditLedger`), and query reply for BE and SB.
- The app bundle contains a CAPTCHA service.

Not verified:

- What each public enquiry asks for. From how these enquiries have worked, expect one document at
  a time (number + date + port) plus a CAPTCHA; this was not opened in a browser today.
- Whether any public enquiry lists documents by IEC. None of the route names suggests it.
- Everything after login: which screen lists all BEs/SBs of an IEC for a date range, column names,
  whether PDF copies have stable links, and whether RoDTEP scrips list in the credit ledger as expected.

### ICEGATE public enquiries, read from the app's own code (16 Nov 2026)

The public app's script was downloaded and read. No enquiry was submitted, so everything below
is what the code says, not what the server was seen to answer.

- The public bill of entry and shipping bill status screens have **no CAPTCHA**. (CAPTCHA appears
  only on the e-payment screens.) This corrects the "expected" guess above.
- They do carry an **anti-bot check**: a hidden field that a person never fills and a script
  might. ICEGATE means these forms for people.
- Each lookup is one document: port (location) code + number + date. There is no list by IEC.
- What the public screens send, all under `https://foservices.icegate.gov.in/enquiry/publicEnquiries/`:

  | Screen | Call | Sends |
  |---|---|---|
  | Bill of entry status | `BETrack_Ices_action_Public` | `location`, `beNo`, `beDt` (YYYYMMDD) |
  | Shipping bill status | `SBTrack_Ices_action_Public` | `location`, `sbNo`, `sbDate` |
  | Shipping bill RBI / EDPMS status | `rbiSBStatusPublic` | `location`, `sbNumber`, `sbDate` |
  | BE transmission to GSTN | `public-sts-betrnsmsn-gstn` | `portCode`, `beNumber`, `beDate` |

- The bill of entry answer comes in parts: BE details, payment details, current status, IGST
  invoice details, amendments, e-doc validity and other-agency (OGA) status.
- Licence ledger, EODC status, drawback status and RoDTEP scrips are **not** public: those screens
  sit behind the login.

Tried live on 17 Nov 2026 (asked for by the business):

- **Shipping bills: works.** `SBTrack_Ices_action_Public` answers JSON without a login: SB
  details (job, CHA, FOB, drawback), current queue, LEO date, EGM no/date, IGST invoice and the
  e-documents. IEC and GSTIN come back masked. Built as `tools/icegate-public/fetch-sb.mjs`
  (source "Public enquiry"); first run fetched 9 Laser bills.
- **Bills of entry: refused.** `BETrack_Ices_action_Public` answered `400 "auth error..!!!"`, so
  ICEGATE no longer serves it without a login. Not pursued further.
- The anti-bot field is checked in the browser only (`isBot()`); it is not sent to the server.

### Conclusion

Neither portal offers a public, per-IEC list. ICEGATE's public shipping bill status, asked one bill
at a time from the sheet's list, is the one dataset that can be fetched without a login (see
`tools/icegate-public/README.md` for its limits). Bills of entry, RoDTEP scrips, licence data and
PDF copies still need a logged-in session (collector) or a hand-downloaded report (upload).

## Dataset by dataset

Collection routes: **Session** = collector on the office PC reading a browser the nominated person
logged in to. **Upload** = person downloads the report, uploads the CSV on `/fetch`.

| Dataset (key) | Where it lives | Login / OTP / CAPTCHA | Route now | Route once scraper exists | Compared with sheet tab |
|---|---|---|---|---|---|
| Applications (`dgft-applications`): ARN, file no, status, deficiency letters | DGFT, after login: the applicant's dashboard / submitted applications. Exact menu not verified. | Login + CAPTCHA + OTP | Upload | Session | ALL APPLICATION (by ARN): file status, file number |
| Advance Authorisation and EPCG (`dgft-authorisations`): EO, import utilisation, validity, EO extension, invalidation, closure / EODC | DGFT, after login: Advance Authorisation and EPCG services, licence ledger. ICEGATE also has a licence ledger enquiry after login. Exact pages not verified. | Login + CAPTCHA + OTP | Upload | Session | ALL APPLICATION, Sheet25, OTHERS, epcg (by licence no): validity and issue dates |
| e-BRC (`dgft-ebrc`) | DGFT, after login: eBRC > View / Cancel eBRC, and the IRM utilisation report | Login + CAPTCHA + OTP | Upload | Session | E-BRC (by shipping bill no): BRC status, BRC no |
| Bills of entry (`icegate-boe`): BE no, date, port, status, duty, PDF | ICEGATE, after login: BE enquiry and e-copy download. Public: single BE status only. | Login + OTP for the list; CAPTCHA on public single lookups (expected) | Upload | Session | MASTER-ICEGATE-BOE and Bill of Entry (BOE) (by BE no): duty, date |
| Shipping bills (`icegate-sb`): SB no, date, port, LEO, EGM, status, query, PDF | ICEGATE, after login: SB enquiry and e-copy download. Public: single SB status only. | Same as bills of entry | Upload | Session | MASTER-ICEGATE-SB (status, query, date) and SHIPPING BILL (LEO date), by SB no |
| RoDTEP scrips (`icegate-rodtep`) | ICEGATE, after login: credit ledger (e-scrip) | Login + OTP | Upload | Session | RODTEP VS SHIPPING BILL (by scrip no): issue and expiry dates |

Shipping bill backfill: the register was last updated on 3 Jan 2025. Download (or, later, collect)
shipping bills from 03-01-2025 to today in date ranges the portal allows and upload each file;
uploads add to what is there, they never delete. The PDF link column (`pdf_link`, also read from
"Link of SB" / "Link of BE") is stored and shown as an Open link.

## Runbook for the nominated person

Each company (IEC) has a nominated person per portal, set on `/fetch` > Status (name plus email or
phone). When the dashboard shows **Login needed**, or the alert mail/WhatsApp arrives:

### A. While the scrapers are not written (today)

1. Log in to the portal in your browser as usual (password, CAPTCHA, OTP). Nobody else needs your
   password or OTP, and the dashboard never asks for them.
2. Open the list you need (applications, authorisations, eBRC, bills of entry, shipping bills,
   scrips) for the date range since the last upload. For shipping bills the first time: from 3 Jan 2025.
3. Download or export it. If the portal gives Excel, open it and "Save as" CSV (UTF-8).
   If the portal offers no export, copy the table into a spreadsheet and save that as CSV.
4. In the dashboard open **DGFT and ICEGATE fetch > Upload a report**, choose what the report
   holds and the company, pick the file, press **Upload report**. The message says how many rows
   were new, changed or skipped. Title lines above the header are fine; column names are matched
   loosely.
5. Look at **Changes** (filter Fetch = Latest fetch) and **Compare with the sheet**: these two
   lists are the day's work that used to be typed by hand.
6. If the upload is rejected, the message names the column it could not find. The failed attempt
   is in the run log.

### B. Once a scraper is written for a dataset

1. Start the collector's Chrome for your company (shortcut on the office PC; see
   `tools/portal-collector/README.md`).
2. Log in to DGFT and ICEGATE in that window yourself. Leave both tabs open.
3. The scheduled collector does the rest, once a day. The Status card turns to "Session working"
   after the first rows arrive.
4. If the session has expired, the next run reports it and the dashboard shows "Login needed: ask
   <your name>". Repeat step 2.

### What you must not do

- Do not give your password, OTP or DSC PIN to anyone or type it anywhere except the portal.
- Do not file, submit or sign anything through the collector's window on someone's instruction
  from the dashboard: the dashboard only reads.

## Alerts

`GET /api/fetch/alerts` (header `x-api-key: <SYNC_API_KEY>`) returns JSON:

- `login-needed`: a portal session reported as needing login, with the nominated person and contact;
- `run-failed`: a fetch or upload that failed in the last 24 hours and has not been followed by a
  successful one for the same dataset and company;
- `stale`: a dataset that has been fetched before but not successfully in the last 26 hours.

Each alert carries a ready-to-send `message`. A scheduler (n8n, cron) should call it and mail or
WhatsApp `nominatedContact`. That scheduler is not set up here. A dataset that has never been
fetched raises no alert; it shows as "Never fetched" on the Status cards.

## API, for whoever writes the scrapers or the scheduler

All need `x-api-key` (or a dashboard login).

- `POST /api/fetch/ingest` `{ portal, dataset, company, rows: [{...}], source: "collector", startedAt? }`
  Upserts by key, logs field-level changes, logs the run. `company` is a code or an IEC.
  Columns that look like credentials (password, OTP, PIN, cookie, token, session) are dropped.
- `POST /api/fetch/session` `{ portal, company, state: "ok" | "login-needed" | "unknown", note }`
- `POST /api/fetch/run-failed` `{ portal, dataset, company, error }`
- `POST /api/fetch/upload?dataset=...&company=...` with the CSV as the body.
- Unknown dataset, portal, company or state: HTTP 400 with the reason.

## Open questions for the business

- Who is the nominated person for each company and portal? (Set on `/fetch`.)
- GMD and Dailmer have no IEC saved under "Companies and IEC".
- Does each company have its own ICEGATE and DGFT login, or does one login see several IECs?
  It decides whether one browser profile per company is needed.
- Do the portals' terms of use allow automated reading of a logged-in session? Worth a check
  before the collector is scheduled; the manual upload route raises no such question.
