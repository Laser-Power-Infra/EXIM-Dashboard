# ICEGATE public shipping bill lookup (no login)

`fetch-sb.mjs` asks ICEGATE's **public** shipping bill status enquiry about each of the company's
recent shipping bills, one at a time, and posts the answers to the dashboard as dataset
`icegate-sb` (source "Public enquiry" on `/fetch`). No browser, no login, no `npm install` (Node 24).

```
cd tools/icegate-public
node --env-file=../portal-collector/.env fetch-sb.mjs              # bills of the last 60 days
node --env-file=../portal-collector/.env fetch-sb.mjs 2026-09-01   # bills dated from that day
... --all          also re-check bills whose EGM is already on record
... --limit 50     at most 50 lookups this run (default 150)
... --dry-run      look up and print, post nothing
```

Uses the collector's `.env` (`EXIM_DASHBOARD_URL`, `EXIM_API_KEY`, `EXIM_COMPANY`). Optional
`EXIM_ICEGATE_DELAY_MS` = pause between lookups (default 5000, never below 3000).

## How it works

1. `GET /api/fetch/targets?dataset=icegate-sb&company=…&from=…` lists the company's shipping bills
   (number, date, port) from the sheet: the `icegate-sb` tab ("SB No.", "SB Date", "Location"),
   then the register `shipping-bill` ("SHIPPING BILL DATE", "PORT OF LDG. CODE"). Bills whose EGM
   is already stored are left out: nothing changes on them any more.
2. For each one: `POST https://foservices.icegate.gov.in/enquiry/publicEnquiries/SBTrack_Ices_action_Public`
   with `{ location, sbNo, sbDate: "YYYYMMDD" }`, the same call ICEGATE's public screen makes.
3. All answers go to `/api/fetch/ingest` in one post; the dashboard logs what changed.

Fields stored: status (queue / status), LEO date, EGM no and date, EGM filed, warehouse, exam date,
job no and date, CHA no, port of discharge, packages, gross weight, FOB, drawback, invoice no and
date, number of drawback queries, e-documents and their validity. ICEGATE masks the IEC and GSTIN
in the public answer, so those are not stored. **No PDF link**: copies need the login.

First live run, 17 Nov 2026: 9 Laser shipping bills since 1 Sep 2026, all answered, all posted.

## Limits (read before scheduling)

- **Shipping bills only.** The public bill of entry enquiry (`BETrack_Ices_action_Public`)
  answered `400 "auth error..!!!"` on 17 Nov 2026: ICEGATE no longer serves it without a login.
  Bills of entry, RoDTEP scrips, licence ledger and PDF copies still need the login
  (collector or Upload a report).
- **Only bills already in the sheet.** A bill nobody entered is never asked about; finding new
  bills needs the logged-in list or the CHA's report.
- **The port code must be right.** A wrong port or date gets "no shipping bill in the answer";
  the run lists those bills at the end so the sheet can be corrected.
- **ICEGATE built this screen for people.** Its page has a hidden anti-bot field; the script does
  not touch it (it calls the same service directly), goes slowly and stops for good at HTTP
  401/403/429, "auth error", a CAPTCHA or an HTML answer. Do not shorten the pause, run it in
  parallel or add retries around a refusal. Once a day is plenty. If ICEGATE starts refusing,
  the run is logged as failed on `/fetch` and the answer is the login route, not a workaround.
- ICEGATE may change or close this service without notice (the BE one already closed).
