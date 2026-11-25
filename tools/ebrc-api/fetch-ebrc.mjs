// Fetches the IEC's eBRCs from DGFT's own eBRC API and posts them to the EXIM Dashboard
// (dataset dgft-ebrc). No browser and no portal login: it uses the API credential file
// downloaded from the portal (eBRC > API Credentials).
//
//   node --env-file=../portal-collector/.env fetch-ebrc.mjs             last 3 months
//   node --env-file=../portal-collector/.env fetch-ebrc.mjs 2025-01-01  from that date
//   ... --dry-run                                                       fetch, post nothing
//
// Needs EXIM_DASHBOARD_URL, EXIM_API_KEY, EXIM_COMPANY (same as the collector) and the
// credential file at ../../.secrets/dgft-ebrc-api.json or in DGFT_EBRC_CREDENTIALS.
// DGFT answers only from the public IP registered with the credentials.

import { loadCredentials, getAccessToken, fetchEbrc, explain403 } from "./dgft-api.mjs";
import { DashboardClient } from "../portal-collector/dashboard-client.mjs";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const fromArg = args.find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));
const log = (...a) => console.log(new Date().toISOString(), ...a);

const missing = ["EXIM_DASHBOARD_URL", "EXIM_API_KEY", "EXIM_COMPANY"].filter((k) => !process.env[k]);
if (missing.length && !dryRun) {
  console.error(`Missing environment variable(s): ${missing.join(", ")}.`);
  process.exit(2);
}

const creds = loadCredentials(process.env.DGFT_EBRC_CREDENTIALS ?? new URL("../../.secrets/dgft-ebrc-api.json", import.meta.url));
const dashboard = dryRun
  ? null
  : new DashboardClient({ dashboardUrl: process.env.EXIM_DASHBOARD_URL.replace(/\/+$/, ""), apiKey: process.env.EXIM_API_KEY, company: process.env.EXIM_COMPANY });

const day = 86_400_000;
const today = new Date(new Date().toDateString());
const start = fromArg ? new Date(`${fromArg}T00:00:00`) : new Date(today.getTime() - 92 * day);
const dmy = (s) => (/^\d{8}$/.test(String(s ?? "")) ? `${s.slice(0, 2)}/${s.slice(2, 4)}/${s.slice(4)}` : (s ?? ""));
const STATUS = { F: "Fresh", A: "Amended", C: "Cancelled" };

const startedAt = new Date();
const rows = new Map();
try {
  // The live API takes at most one month per call (the spec PDF says three): walk in 28-day steps.
  for (let from = start; from <= today; from = new Date(from.getTime() + 28 * day)) {
    const to = new Date(Math.min(from.getTime() + 27 * day, today.getTime()));
    const res = await fetchEbrc(creds, await getAccessToken(creds), from, to); // a token lasts 5 minutes: one per call
    const none = /Not Available/i.test(res.raw);
    const list = Array.isArray(res.body) ? res.body : null;
    if (!list && !none) {
      const why = explain403(res);
      throw new Error(`fetchEBRCDetails ${from.toDateString()} - ${to.toDateString()}: HTTP ${res.status} ${res.raw.slice(0, 300)}${why ? ` (likely: ${why})` : ""}`);
    }
    if (res.note) log(res.note);
    for (const r of list ?? []) {
      if (!r.eBRCNumber) continue;
      rows.set(r.eBRCNumber, {
        brc_no: r.eBRCNumber,
        brc_date: dmy(r.eBRCDate),
        status: STATUS[r.eBRCStatus] ?? r.eBRCStatus ?? "",
        sb_no: r.sbCumInvoiceNumber ?? "",
        sb_date: dmy(r.sbCumInvoiceDate),
        bill_id: r.billNo ?? "",
        realised_value: r.realisedValueFCC ?? "",
        currency: r.currencyCode ?? "",
        realisation_date: dmy(r.realizationDt),
        ...(r.brcUtilStatus ? { utilisation_status: r.brcUtilStatus } : {}),
        ...(r.gstInvoiceNo ? { "GST invoice no": r.gstInvoiceNo, "GST invoice date": dmy(r.gstInvoiceDate) } : {}),
      });
    }
    log(`${from.toLocaleDateString("en-CA")} .. ${to.toLocaleDateString("en-CA")}: ${list?.length ?? 0} eBRC(s)`);
    await new Promise((r) => setTimeout(r, 1000)); // go slowly
  }

  const all = [...rows.values()];
  if (dryRun) {
    log(`dry run: ${all.length} eBRC(s) fetched, nothing posted. First:`, JSON.stringify(all[0] ?? null));
  } else if (all.length === 0) {
    log("No eBRC in the period; nothing to post.");
  } else {
    const r = await dashboard.postRows("dgft", "dgft-ebrc", all, startedAt, "api");
    log(`dgft-ebrc: ${r.rowsReceived} rows, ${r.rowsNew} new, ${r.rowsChanged} changed, ${r.rowsSkipped} skipped`);
  }
} catch (err) {
  log("FAILED:", err.message);
  if (dashboard) await dashboard.reportFailure("dgft", "dgft-ebrc", err, startedAt, "api").catch((e) => log("could not report the failure:", e.message));
  process.exit(1);
}
