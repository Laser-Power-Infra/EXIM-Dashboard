# Portal collector

Runs on the office PC, next to a Chrome window in which the nominated person has logged in to
DGFT or ICEGATE. It reads status pages from that open browser and posts the rows to the EXIM
Dashboard (`/fetch`). It is read-only and it never files anything.

Plain Node 24, no `npm install`: it uses only Node's built-in `fetch` and `WebSocket`.

## What it must never do

- It has no setting for a portal user name, password, OTP or DSC PIN, and must never get one.
- It never types a login, free text or a CAPTCHA answer into a page. A person logs in; the
  collector only reads what that session can already see. The one exception is a search filter:
  `page.setFilter()` can put a date into a date box or pick a listed drop-down option, and refuses
  anything that looks like a user name, password, OTP, PIN or CAPTCHA field.
- `cdp.mjs` allows two browser commands only (`Runtime.evaluate`, `Page.navigate`) and refuses any
  page script that mentions cookies, browser storage, password fields or input values. Keep it so.
- It clicks only to page through a list. `page.click()` refuses form fields, form buttons and any
  label that looks like submit, pay, sign, save, cancel or log out.
- It keeps no copy of the session. (An earlier experiment saved the browser session to a file and
  replayed it; that is exactly what this tool must not do.)
- Nothing is filed, submitted or signed. Anything needing the digital signature stays manual.

## Status: what works and what does not

| Part | State |
|---|---|
| `dashboard-client.mjs`: post rows, report session state, report a failed run | Works. Tested against the dashboard. |
| `collect.mjs --check` | Works. Confirms the dashboard URL and API key. |
| `cdp.mjs`: attach to an open tab, read tables, same-site navigation, paging clicks, portal menu links | Works on the live DGFT portal. |
| Session check for DGFT | Works live: a logged-in page carries the Logout button. Also notices DGFT's forced "renew your login details" screen. |
| Session check for ICEGATE | Only the login screen (`#/login`) is recognised. Everything else is reported as `unknown`. |
| `dgft-applications` scraper | **Works.** Run live on 16 Nov 2026: 10 rows posted (the dashboard's "My Last 10 Requests"). |
| `dgft-authorisations` scraper | **Works.** Run live on 16 Nov 2026: all 50 authorisations of the IEC posted. |
| `dgft-ebrc` | **Works, but not through this collector.** The portal page has no list (see below), so e-BRCs come from DGFT's own API: `tools/ebrc-api/fetch-ebrc.mjs`. Run on 16 Nov 2026: 118 e-BRCs from Jan 2025 posted. Leave `dgft-ebrc` out of `EXIM_DATASETS`. |
| `icegate-sb` without login | **Works, but not through this collector**: ICEGATE's public shipping bill status, one bill at a time, `tools/icegate-public/fetch-sb.mjs`. Run on 17 Nov 2026: 9 bills posted. No PDF links (those need the login). |
| `icegate-boe`, `icegate-sb`, `icegate-rodtep` scrapers | **Not written.** Nobody has logged in to ICEGATE in the collector's Chrome yet. Each throws "page not confirmed yet" and the run is logged as failed in the dashboard. |
| `collect.mjs --probe` | Works. Records what the open portal pages look like, which is what the ICEGATE three need. |

Until a dataset's scraper is written, use **Upload a report** on the dashboard's `/fetch` page
for it (download the report by hand, upload the CSV).

Schedule only what is written: set `EXIM_DATASETS=dgft-applications,dgft-authorisations`. Left at
its default, every run would log four failed runs and raise alerts.

### What the DGFT pages showed (16 Nov 2026)

DGFT pages cannot be opened by address: only the dashboard address works, every other page is
loaded by the portal's own menu links (`menuAct('…screenId=…')`), which is what `page.openMenu()` follows.

- **`dgft-applications`** reads "My Last 10 Requests" on the dashboard (`#homePageRequestList`):
  File Number, File Date, RA Office, Scheme, Process, File Status, Payment Status. The file number
  is sent as the `arn`. Only the last ten applications are there, so a plain run is quick but
  misses a change on an older application.
- **All applications** (`EXIM_FROM_DATE=2025-01-01` set): the scraper also sweeps "Track
  Application Status" (screen 90000600, grid `#trackStatusDataTable`). That page lists
  applications only for one scheme + one sub scheme + at most 90 days, so the sweep runs one
  search per sub scheme per 90-day window: about 64 searches and 3 minutes per window for the 13
  default schemes (`DGFT_SCHEMES` in `scrapers/index.mjs`; override with `EXIM_DGFT_SCHEMES`,
  names separated by `;`, or `all` for all 42). Run the sweep weekly or with a recent from-date,
  not from 2025 every day. For this the collector sets search filters (`page.setFilter`: a date
  or a listed drop-down option only); it still types no free text and never touches the page's
  Withdraw or Review buttons.
- **`dgft-authorisations`** opens My Authorisations (screen 90000699), presses Search with every
  filter empty and pages through `#allAuthTable`: File Number, Authorisation Number,
  Authorisation Type, Original IEC, Current IEC, Authorisation Date, Port Of Registration,
  Current Status, Issuing Office. **Not on this list:** import validity, export obligation period
  and values, EO extension, invalidation, EODC. Those sit behind each licence's "View Life Cycle"
  link and are not read yet.
- **`dgft-ebrc`**: eBRC > View / Cancel eBRC (Bills Repository, screen 90000542, grid `#eBRCTable`)
  has no "show all". Its Search answers "Please provide either e-BRC Number, Shipping bill Number
  or Authorisation Number". Reading it would mean typing each shipping bill number into the page,
  which this collector does not do. e-BRCs are fetched through DGFT's own eBRC API instead:
  see `tools/ebrc-api/README.md`.

## Recording a page for a scraper that is not written (`--probe`)

1. Start the collector's Chrome and log in (see Daily use below).
2. Open the page that holds the list: for example the bill of entry list in ICEGATE, with a
   date range chosen and the results showing.
3. Run `node collect.mjs --probe`. It needs no `.env`.
4. It writes one file per open DGFT / ICEGATE tab to `probe-output/`: the page address, headings,
   every table's column names with two sample rows, and the links and buttons.
5. Repeat for each list (authorisations, eBRC, bills of entry, shipping bills, scrips).

The probe clicks nothing and does not read form fields, cookies or storage. The files hold real
licence and bill numbers, so keep them on the PC; they are git-ignored.

## Set up

1. Install Node 24 on the office PC.
2. Copy this folder to the PC and create `.env` in it:

   ```
   EXIM_DASHBOARD_URL=http://<dashboard host>:3995
   EXIM_API_KEY=<the server's SYNC_API_KEY>
   EXIM_COMPANY=LASER
   # optional
   CHROME_DEBUG_URL=http://127.0.0.1:9222
   EXIM_DATASETS=icegate-boe,icegate-sb
   EXIM_FROM_DATE=2025-01-03
   ```

   `EXIM_COMPANY` is a company code (LASER, GMD, DAILMER) or that company's IEC as saved under
   "Companies and IEC". One run serves one IEC.
3. Test the connection: `node --env-file=.env collect.mjs --check`

## Starting it from the dashboard

When the dashboard runs on the same PC as the portal browser, `/fetch` has a **Fetch from the
portal** box per company with two buttons:

- **Open portal browser** starts that company's own Chrome (LASER port 9222, GMD 9223, DAILMER
  9224; profile `C:\exim-chrome\<COMPANY>`). The first tab says which company the window is for.
  A person logs in to DGFT there.
- **Start scraping** runs this collector for that company (`dgft-applications`,
  `dgft-authorisations`), then the e-BRC API fetch if `.secrets/dgft-ebrc-api.<COMPANY>.json`
  exists (LASER also uses the older `dgft-ebrc-api.json`). "Full" also sweeps every application
  since the chosen date. Progress and the log show in the box.

The collector refuses to fetch when the DGFT session's IEC is not the company's IEC saved under
"Companies and IEC", so a GMD run in a browser logged in as Laser stores nothing. Save each
company's IEC to get that protection. The code is `lib/fetch/collector-run.ts` and
`app/api/fetch/collect/route.ts`.

## Daily use

1. The nominated person starts the collector's Chrome (a separate profile per IEC, so the three
   logins do not sign each other out):

   ```
   "C:\Program Files\Google\Chrome\Application\chrome.exe" --remote-debugging-port=9222 --user-data-dir=C:\exim-chrome\LASER
   ```

   Chrome refuses remote debugging on the default profile, so `--user-data-dir` is required. Chrome
   opens the port on this PC only (127.0.0.1); do not forward it: whoever can reach it can drive that browser.
2. In that window they open DGFT (`https://www.dgft.gov.in/CP/`) and ICEGATE
   (`https://foservices.icegate.gov.in/#/login`) and log in themselves, with password, CAPTCHA and OTP.
3. Run `node --env-file=.env collect.mjs` (later: Windows Task Scheduler, once a day).
4. If the dashboard shows "Login needed", repeat step 2. Portal sessions time out; how long each
   lasts is not measured yet.

`--dry-run` runs everything and posts nothing.

Exit code: 0 all datasets fetched, 1 at least one failed (already reported to the dashboard),
2 bad configuration.

## Writing a scraper

In `scrapers/index.mjs`, replace a stub's `collect` with a function that returns rows:

```js
async collect(page, ctx) {
  await page.goto("...");               // same site only
  const [grid] = await page.tables();   // string[][], first row = headers
  const [header, ...body] = grid;
  return body.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i]])));
}
```

Rows may use the portal's own column headers: the dashboard matches them loosely to its field
names (listed per stub in `fields`, defined in `lib/fetch/datasets.ts`). The row must carry the
dataset's key (`arn`, `licence_no`, `brc_no`, `be_no`, `sb_no`, `scrip_no`).

`dgftApplications` in `scrapers/index.mjs` is the worked example: wait for the grid, read it,
click the grid's Next with `page.click()`, stop when a page brings nothing new.

To finish, with a logged-in session open, for each dataset:

1. Record the page with `--probe` (above): it gives the address, the column names and the paging buttons.
2. Check whether the list is an HTML table (use `page.tables()`), a paged grid, or a download.
3. Handle paging and the date range (`ctx.fromDate`; shipping bills need backfill from 2025-01-03).
4. Read PDF links for bills of entry and shipping bills into `pdf_link`.
5. Add a `sessionState` that recognises the logged-in page, so the dashboard shows "Session working"
   rather than "not reported".
6. Go slowly (a pause between pages) and stop at the first sign of a CAPTCHA or a logged-out page.
