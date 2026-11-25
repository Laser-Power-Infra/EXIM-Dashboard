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

## HTTP 403 from fetchEBRCDetails: review of 25 Nov 2026

The request construction was reviewed against the spec (v1.3) without calling the live API.
Calls go to an AWS API Gateway in front of DGFT's code; a gateway 403 comes back before DGFT
looks at the encryption at all, so the order to check is:

1. **x-api-key header on the data call.** `getAccessToken` sent it, `fetchEBRCDetails` did not.
   A gateway method with "API key required" answers a bare `403 {"message":"Forbidden"}`
   without it. **Fixed:** every call now sends `x-api-key` (as the spec lists for all endpoints).
2. **Public IP not whitelisted.** The credentials answer only from the registered public IP
   (14.97.99.226 on 16 Nov 2026). A different office line, a VPN or the server's IP gives the same
   bare 403. A new IP takes 24 hours after registering it on the portal.
3. **Wrong URL / stage / method.** `403 {"message":"Missing Authentication Token"}` means the path
   does not exist on the gateway (typo, missing stage, GET instead of POST). BASE is
   `https://apiservices.dgft.gov.in/genebrc`.
4. **Token.** One `accessToken` lives 5 minutes; the fetch gets a new one per call.
5. **Signature / encryption** (normally 400/500 with a DGFT message, not 403): signature is
   RSA-SHA256 over the base64 payload *text*, sent base64 (not hex); data is
   base64(IV 12 + salt 32 + AES-256-GCM ciphertext + tag 16) with a PBKDF2-SHA256 (65536) key;
   secretVal is the 32-character one-time key wrapped with DGFT's certificate (OAEP SHA-256 / MGF1 SHA-1).
6. **DGFT certificate rotation.** The older DGFT certificate (`dgftpublicKey`) expired on 6 Nov 2026.
   **Fixed:** when DGFT answers "Issue while verifying secretVal…", the call is retried once with the
   certificate in `userpublicKey`, and the log says to drop `dgftpublicKey` when that one worked.

`explain403(res)` in `dgft-api.mjs` turns a 403 answer into the likely cause above, and
`fetch-ebrc.mjs` adds it to the failure it reports to the dashboard (`/fetch` run log and alerts).
