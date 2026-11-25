# EXIM app v2: go-live test plan (Section 8 acceptance checks)

The sheet stays live until every check passes. Each check is computed live on **/acceptance**
(same data: `GET /api/v2/acceptance`). `node tools/compare-sheet-app.mjs [dashboard URL]` prints every
licence and year whose sheet and app totals differ (exit code 1 when anything differs).

Before starting: the sheet sync (`/api/sync`) has run today, the migration (Step 3) has run, and the
feeds are scheduled (see "Scheduler" at the end).

| # | Check | How it is computed | How to test | Pass when |
|---|---|---|---|---|
| 1 | All 26 tabs "Configured" with row counts | `migration_tabs.configured` for the 26 tabs of the Section 4 checklist | Tick each tab on /migration after reviewing its counts; reload /acceptance | 26 of 26 configured, each with source / loaded / exception counts |
| 2 | Sheet rows = app records + exceptions, per tab | Sheet rows = rows in the last sheet sync (`exim_tabs.row_count`); app records = `migration_tabs.loaded_rows`; exceptions = `migration_exceptions` of the tab's last run | Re-run the sheet sync, then the migration; open check 2; for any tab with a difference, open its exceptions on /migration | Difference 0 on every tab |
| 3 | Totals per licence: export FOB, import CIF, invalidation qty | Sheet: EXPORT DETAILS `FOB INR`, IMPORT DETAILS `VALUE CIF INR`, INV LETTER `QTY` summed per licence. App: export obligation lines `fob_inr`, import lines `cif_value`, invalidation lines qty as on the letter | `node tools/compare-sheet-app.mjs`; for each listed licence open the licence (Linked records) and the sheet rows and find the missing/extra line | Every licence within ₹1 and 0.001 qty |
| 4 | Totals per year: BE count + duty, SB count + FOB, drawback, RoDTEP, BRC realised | Financial years (Apr–Mar). Sheet: MASTER-ICEGATE-BOE (one value per BE), SHIPPING BILL + MASTER-ICEGATE-SB (per SB), RODTEP VS SB, E-BRC. App: bills_of_entry, shipping_bills, benefit_claims, ebrcs | Same tool, "Totals per financial year"; for a count difference, filter the module list by year and compare BE/SB numbers with the sheet | Every year × figure equal (counts exact, amounts within ₹1) |
| 5 | 44 advance licences (same as Power BI EXIM) | Count of authorisations with type AA | Compare with the Power BI EXIM report's licence count on the same day | 44 |
| 6 | 10 random records per module checked by the checker | /acceptance → "Random records": 10 records picked at random per module (and Documents), stored in `acceptance_samples` | Checker clicks "Pick 10 at random", opens each record, compares every field with the source document (licence copy, BE/SB PDF, e-BRC, letter), ticks "Matches source" or "Differs" with a note | Every module: 10 samples (or all records if fewer), all "Matches" |
| 7 | Company switch shows LASER, GMD, DAILMER; GMD and Dailmer IECs entered | `companies` rows and their IEC | Open the company switch; enter the missing IEC in M1 Company and IEC | 3 companies, each with a 10-character IEC |
| 8 | Consultant fees hidden from a Viewer | (a) role rule: Viewer lacks `seeFees`; (b) the server reads /m/applications, /m/compliance, /m/realisation and a record with a consultant bill / CE fee / write-off with a Viewer session and looks for every restricted field label | Enter one consultant bill and one CE fee first. Then also by hand: sign in as a Viewer-only login, open the same pages, export CSV, check the dashboard | No fee or write-off field on any page or export for the Viewer. Set `EXIM_INTERNAL_URL` (e.g. `http://127.0.0.1:3000`) so the server can probe itself |
| 9 | DGFT and ICEGATE fetch ran 3 days with logs and no silent overwrite | Per portal: 3 days in a row with a good fetch (`fetch_runs`) and a good mapping run (`feed_runs`); no audit-log UPDATE by a `feed:*` user on a module record that was already checked | Let the collector + `POST /api/v2/feeds/portal/run` run daily. Day 2: mark one fetched record checked and change its value on the portal side (or upload a report with a different value) → the difference must appear on /feeds → Review list, the record unchanged; accept it and see the audit log entry with your name | 3-day streak for DGFT and ICEGATE (every IEC with an active session), 0 overwrites |
| 10 | ERP feed refreshes on its own twice a day for 3 days | Days with 2+ good ERP runs (`feed_runs` feed `erp`), 3 days in a row | Scheduler calls `POST /api/v2/feeds/erp/run` at 08:00 and 14:00 IST; break one tab's link on purpose once → run is logged Failed, alert listed, last good rows still shown on /erp | 3 consecutive days with 2+ OK runs |
| 11 | App listed on the master portal (7777), URL and logins shared with Puja | One read-only `GET http://192.168.1.190:7777/api/services`, looking for "EXIM" | Add the app on the master portal; send Puja the URL and her login | EXIM listed (automatic) and Puja confirms she can sign in (by hand) |

## Feed tests (Steps 7 and 8)

- **ERP mapping** (tested 25 Nov 2026 on the local DB inside a rolled-back transaction, with sample CSVs for
  9 tabs): item master 2 inserted, app-named item → review; party master 2 inserted; GRN + import PO filled
  PO, GRN, LC and licence on a BE line; export invoice set contract and invoice on the SB; domestic PO filled
  invalidation qty supplied (45) and its PO; 2 export receipts added to the realisation; import payments set
  the BE payment status to the latest ("LC retirement", 05-Nov-2026). Second run: everything unchanged.
  After an app edit of an ERP item and a check of the SB: both differences went to the review list,
  nothing overwritten. A file without the expected columns was refused and the old rows kept.
- **Portal mapping** (same way, from the 211 fetched items on the local DB): 30 applications, 50
  authorisations, 118 e-BRCs, 4 BEs, 9 SBs inserted with source "portal"; a re-run changed nothing; a checked
  licence with a different fetched issue date stayed unchanged and raised one review row (not raised twice,
  not raised again after Reject); an unchecked SB was updated; Accept wrote the value with the checker's
  name in the audit log. GMD runs were logged as failed with "login needed".
- **Smartsheet** (mocked answer): rows stored in `smartsheet_rows`, LC row and BG row loaded into the v1 LC
  and BG lists; without the token the run answers "not configured" and reads nothing.

## Scheduler (n8n or cron), all with header `x-api-key: <SYNC_API_KEY>`

| When (IST) | Call |
|---|---|
| 08:00 and 14:00 | `POST /api/v2/feeds/erp/run` |
| 08:30 | `POST /api/v2/feeds/smartsheet/run` |
| 09:00 (after the collector's morning fetch) | `POST /api/v2/feeds/portal/run` |
| 09:15 and 14:15 | `GET /api/v2/feeds/status` → send each entry of `alerts` (login-needed goes to `alertPerson` / `alertEmail` of that IEC) |

A run answers HTTP 200 when OK and 502 (503 for Smartsheet not configured) with `error` when not, so the
scheduler can alert on the status code too.
