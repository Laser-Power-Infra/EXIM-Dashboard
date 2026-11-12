# Portal collector

Runs on the office PC, next to a Chrome window in which the nominated person has logged in to
DGFT or ICEGATE. It reads status pages from that open browser and posts the rows to the EXIM
Dashboard (`/fetch`). It is read-only and it never files anything.

Plain Node 24, no `npm install`: it uses only Node's built-in `fetch` and `WebSocket`.

## What it must never do

- It has no setting for a portal user name, password, OTP or DSC PIN, and must never get one.
- It never types into a page and never solves or bypasses a CAPTCHA. A person logs in; the
  collector only reads what that session can already see.
- `cdp.mjs` allows two browser commands only (`Runtime.evaluate`, `Page.navigate`) and refuses any
  page script that mentions cookies, browser storage, password fields or input values. Keep it so.
- Nothing is filed, submitted or signed. Anything needing the digital signature stays manual.

## Status: what works and what does not

| Part | State |
|---|---|
| `dashboard-client.mjs`: post rows, report session state, report a failed run | Works. Tested against the dashboard. |
| `collect.mjs --check` | Works. Confirms the dashboard URL and API key. |
| `cdp.mjs`: attach to an open tab, read tables, same-site navigation | Written, not yet run against a real portal tab. |
| Session check for ICEGATE | Only the login screen (`#/login`) is recognised. Everything else is reported as `unknown`. |
| Session check for DGFT | Not written: reports `unknown`. |
| `scrapers/index.mjs`: the six `collect()` functions | **Not written.** Each throws "selectors not confirmed — needs a logged-in session to finish" and the run is logged as failed in the dashboard. |

The scrapers are stubs on purpose. The pages behind the login could not be seen while building
this, and guessed selectors would look finished and fetch nothing. Until they are written, use
**Upload a report** on the dashboard's `/fetch` page (download the report by hand, upload the CSV).
Do not schedule the collector yet: every scheduled run would log six failed runs and raise alerts.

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

To finish, with a logged-in session open, for each dataset:

1. Note the page address and the steps to reach the list (see `docs/portal-fetch.md`).
2. Check whether the list is an HTML table (use `page.tables()`), a paged grid, or a download.
3. Handle paging and the date range (`ctx.fromDate`; shipping bills need backfill from 2025-01-03).
4. Read PDF links for bills of entry and shipping bills into `pdf_link`.
5. Add a `sessionState` that recognises the logged-in page, so the dashboard shows "Session working"
   rather than "not reported".
6. Go slowly (a pause between pages) and stop at the first sign of a CAPTCHA or a logged-out page.
