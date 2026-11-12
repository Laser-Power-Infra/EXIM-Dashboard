// One scraper per dataset.
//
// A scraper is { dataset, portal, host, fields, sessionState(page), collect(page, ctx) }:
//   host                 the tab to attach to (a tab the nominated person logged in to)
//   sessionState(page)   "ok" | "login-needed" | "unknown", from what the page shows
//   collect(page, ctx)   returns rows as plain objects; ctx = { fromDate, company, log }
//
// Row field names are the dashboard's (lib/fetch/datasets.ts). Portal header
// spellings also work: the dashboard matches them loosely.
//
// collect() is NOT written yet for any dataset. The page addresses and
// selectors behind the login could not be seen without a logged-in session, and
// guessing them would produce a collector that looks finished and fetches
// nothing. Each stub throws NotConfirmedError; collect.mjs reports that to the
// dashboard as a failed run, so the gap stays visible in the run log.

export class NotConfirmedError extends Error {
  constructor(dataset, todo) {
    super(`${dataset}: selectors not confirmed — needs a logged-in session to finish. To do: ${todo}`);
    this.name = "NotConfirmedError";
  }
}

const DGFT_HOST = "dgft.gov.in";
const ICEGATE_HOST = "foservices.icegate.gov.in";

// Confirmed from the public site: the ICEGATE 2.0 app routes by URL hash and its
// login screen is #/login. Anything else is unconfirmed, so it is "unknown", not "ok".
const icegateSession = async (page) =>
  /#\/(login|registration)/.test(await page.location()) ? "login-needed" : "unknown";

// Not confirmed: how a logged-in DGFT page differs from the public home page.
const dgftSession = async () => "unknown";

const stub = (dataset, portal, host, sessionState, fields, todo) => ({
  dataset,
  portal,
  host,
  fields,
  sessionState,
  async collect() {
    throw new NotConfirmedError(dataset, todo);
  },
});

export const SCRAPERS = [
  stub(
    "dgft-applications",
    "dgft",
    DGFT_HOST,
    dgftSession,
    ["arn", "file_no", "file_date", "scheme", "sub_scheme", "ra_office", "status", "deficiency", "deficiency_date", "licence_no"],
    "open My Dashboard > submitted applications, page through the list, read ARN, file no and status; open each deficient application for its deficiency letter.",
  ),
  stub(
    "dgft-authorisations",
    "dgft",
    DGFT_HOST,
    dgftSession,
    ["licence_no", "scheme", "issue_date", "file_no", "export_validity", "import_validity", "eo_value", "eo_fulfilled", "import_value", "import_utilised", "eo_extension", "invalidation", "closure_status"],
    "read the Advance Authorisation and EPCG lists (issued authorisations, EO extension, invalidation, closure/EODC) and the licence ledger.",
  ),
  stub(
    "dgft-ebrc",
    "dgft",
    DGFT_HOST,
    dgftSession,
    ["brc_no", "brc_date", "status", "sb_no", "sb_date", "port", "bill_id", "bank", "realised_value", "currency", "realisation_date", "utilisation_status"],
    "open eBRC > View / Cancel eBRC, search by date range from ctx.fromDate, read the result grid.",
  ),
  stub(
    "icegate-boe",
    "icegate",
    ICEGATE_HOST,
    icegateSession,
    ["be_no", "be_date", "port", "status", "assessable_value", "duty", "payment_status", "ooc_date", "pdf_link"],
    "open the post-login bill of entry enquiry and e-copy download for the IEC, set the date range, read the grid and the PDF links.",
  ),
  stub(
    "icegate-sb",
    "icegate",
    ICEGATE_HOST,
    icegateSession,
    ["sb_no", "sb_date", "port", "status", "leo_date", "egm_no", "egm_date", "query_raised", "query_replied", "pdf_link"],
    "open the post-login shipping bill enquiry for the IEC, set the date range (backfill from 2025-01-03), read LEO, EGM, status and query columns and the PDF links.",
  ),
  stub(
    "icegate-rodtep",
    "icegate",
    ICEGATE_HOST,
    icegateSession,
    ["scrip_no", "issue_date", "expiry_date", "amount", "balance", "status", "port", "sb_nos"],
    "open the e-scrip (credit) ledger, read every RoDTEP scrip with issue and expiry dates, amount and balance.",
  ),
];

export const scraperFor = (dataset) => SCRAPERS.find((s) => s.dataset === dataset);
