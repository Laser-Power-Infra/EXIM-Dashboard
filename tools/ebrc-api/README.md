# e-BRC fetch through DGFT's own API

Fetches the IEC's e-BRCs from `apiservices.dgft.gov.in/genebrc` and posts them to the EXIM
Dashboard (dataset `dgft-ebrc`, source "Portal API"). No browser and no portal login.
Plain Node 24, no `npm install`.

It is read-only: it calls `getAccessToken` and `fetchEBRCDetails`. The API's push endpoint
(`pushIRMToGenEBRC`, which generates e-BRCs) is deliberately not in this code.

## Run

```
node --env-file=../portal-collector/.env fetch-ebrc.mjs              last 3 months
node --env-file=../portal-collector/.env fetch-ebrc.mjs 2025-01-01   from that date
node fetch-ebrc.mjs 2025-01-01 --dry-run                             fetch, post nothing
node try.mjs 2025-01-01                                              counts per month only
```

It uses the collector's settings (`EXIM_DASHBOARD_URL`, `EXIM_API_KEY`, `EXIM_COMPANY`). A daily
run without a date is enough; the dashboard adds new e-BRCs and logs changed ones.

## Credentials

The file downloaded from the portal (eBRC > API Management for Exporters > API Credentials),
saved as `.secrets/dgft-ebrc-api.json` in the project root (git-ignored), or its path in
`DGFT_EBRC_CREDENTIALS`. Never commit it, paste it in a chat or put its values in a log.

- The credentials are valid for one year and only one set is active at a time: generating a new
  file on the portal ends the old one.
- DGFT answers only from the public IP registered with the credentials. On 16 Nov 2026 this PC
  went out as 14.97.99.226 and was accepted. If the dashboard moves to another machine, register
  that IP on the portal first (it takes effect after 24 hours).

## What was learnt on the first run (16 Nov 2026)

The spec is public: "DGFT eBRC IEC Integration System Technical Specs v1.3" (the "API Help" card
on the eBRC page). Where the live API differs from it, or where it is vague:

- **Which DGFT certificate.** The one-time key (`secretVal`) is wrapped with DGFT's public
  certificate. The downloaded file has no `dgftpublicKey` entry; its `userpublicKey` holds a DGFT
  certificate ("DS DGFT 1", valid from 4 Nov 2026), and the server **rejected** keys wrapped with
  it. It accepted the previous DGFT certificate ("DS DIRECTORATE GENERAL OF FOREIGN TRADE 3",
  expired 6 Nov 2026), which was added to the credential file as `dgftpublicKey` and is used
  first. **When DGFT switches over, calls will fail with "Issue while verifying secretVal with
  DGFT key": delete the `dgftpublicKey` entry then.**
- **Key wrapping.** RSA-OAEP with SHA-256 for the label and SHA-1 inside MGF1 (Java's
  `OAEPWithSHA-256AndMGF1Padding`). Node's built-in OAEP cannot mix the two, so `dgft-api.mjs`
  builds the padding itself.
- **Date range.** One month per call at most, not three; some 31-day months are refused, so the
  fetch walks in 28-day steps. A token lasts five minutes: one per call.
- **"No data" is an error.** A period without e-BRCs answers HTTP 500 `{"ebrcData":"Not Available"}`.
- **Fields returned:** eBRCNumber, eBRCDate, eBRCStatus, billNo, sbCumInvoiceNumber,
  sbCumInvoiceDate, realisedValueFCC, currencyCode, realizationDt, plus GST invoice fields.
  **Not returned:** port, bank and utilisation status, so those dashboard columns stay empty.
