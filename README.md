# EXIM Dashboard

One dashboard for the import and export records of Laser, GMD (G.M. Dalui & Sons) and Dailmer,
with a company switch in the header. The data comes from the IMPORT/EXPORT Google Sheet (Laser
Drive); every tab of the sheet is imported.

## Run it

```
# DATABASE_URL: the server Postgres (database exim), see .env.example
cp .env.example .env.local  # then set EXIM_USERS and SESSION_SECRET
npm install
npm run dev                 # http://localhost:3995
```

Sign in, then press **Sync from sheet** on the Overview page. The tables are created on first use.

A scheduler can sync without a login: `POST /api/sync` with header `x-api-key: <SYNC_API_KEY>`.
The same header works on every `/api/*` route.

## How it is put together

| Path | What it holds |
|---|---|
| `lib/tabs.ts` | The list of sheet tabs: gid, header row, which columns carry the licence no, ARN, BE no and SB no, which column names the company, which columns are statuses. Add a sheet tab here. |
| `lib/sync.ts` | Reads each tab as CSV (the sheet must stay "anyone with the link can view") and replaces that tab's rows in `exim_records`. A tab that fails keeps its previous rows. |
| `db/schema.sql` | Core tables. Applied on first use; every statement is idempotent. |
| `db/features/*.sql` | Tables of the feature pages, applied after `schema.sql` in name order. Idempotent too. |
| `lib/records.ts` | `loadTab(tabKey, company)`: a synced tab as records with `get("COLUMN NAME")`. |
| `lib/queries.ts` | Companies, the current company (header switch, a cookie), counts. |
| `components/shell.tsx` | Header, company switch and menu. Every page renders inside `<Shell active="...">`. |
| `components/data-table.tsx` | The one table: search, sort on every column, a filter under every column (dropdown for status columns and columns with few values), paging, CSV export. |

## Rules the data follows

- Every record has a company. It is read from the row where the tab has a company column
  (`ENTITY NAME`, `EXPORTER NAME`, `FIRMS NAME`), otherwise it is LASER. It can be changed per
  record in any table; the change survives later syncs.
- Master tabs (item master, MEIS rates, country codes) are shared and show under every company.
- Licence numbers are stored as ten digits, so `211002253` and `0211002253` link together.
  Clicking a licence no, ARN, BE no or SB no opens every record that carries it.
- Columns naming consultant bills (Shanti, Sethia, Mandholia) are dropped at import and never stored.
- Passwords and OTPs of DGFT or ICEGATE are never stored in code, the database or the sheet.
