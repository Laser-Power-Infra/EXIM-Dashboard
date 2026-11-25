// Shipping bill status from ICEGATE's PUBLIC enquiry (no login), posted to the EXIM Dashboard
// as dataset icegate-sb, source "public-enquiry".
//
//   node --env-file=../portal-collector/.env fetch-sb.mjs              bills of the last 60 days
//   node --env-file=../portal-collector/.env fetch-sb.mjs 2026-09-01   bills dated from that day
//   ... --all        also re-check bills whose EGM is already on record
//   ... --limit 50   at most this many lookups this run (default 150)
//   ... --dry-run    look up, print, post nothing (still needs the dashboard for the list)
//
// ICEGATE's public lookup answers ONE bill at a time (port + SB number + SB date) and has no list
// by IEC, so the list of bills comes from the dashboard (the company's own sheet).
//
// Rules this script keeps, and must keep:
// - Only the company's own bills, only the public shipping bill status call, read-only.
// - One lookup at a time with a pause between them (EXIM_ICEGATE_DELAY_MS, at least 3 s).
// - It stops at the first sign that ICEGATE does not want the traffic: HTTP 401/403/429,
//   "auth error", a CAPTCHA, or an HTML page instead of JSON. It never retries around that.
// - No login, cookie, token or CAPTCHA answer is ever sent.

import { DashboardClient } from "../portal-collector/dashboard-client.mjs";

const ENQUIRY = "https://foservices.icegate.gov.in/enquiry/publicEnquiries/SBTrack_Ices_action_Public";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const all = args.includes("--all");
const fromArg = args.find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));
const limitAt = args.indexOf("--limit");
const limit = limitAt >= 0 ? Number(args[limitAt + 1]) : 150;
const delayMs = Math.max(3000, Number(process.env.EXIM_ICEGATE_DELAY_MS) || 5000);
const log = (...a) => console.log(new Date().toISOString(), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const missing = ["EXIM_DASHBOARD_URL", "EXIM_API_KEY", "EXIM_COMPANY"].filter((k) => !process.env[k]);
if (missing.length) {
  console.error(`Missing environment variable(s): ${missing.join(", ")}.`);
  process.exit(2);
}
if (!Number.isInteger(limit) || limit < 1) {
  console.error("--limit needs a whole number above 0.");
  process.exit(2);
}

const dashboard = new DashboardClient({
  dashboardUrl: process.env.EXIM_DASHBOARD_URL.replace(/\/+$/, ""),
  apiKey: process.env.EXIM_API_KEY,
  company: process.env.EXIM_COMPANY,
});

/** ICEGATE does not want this traffic (or no longer allows it): stop the whole run. */
class Refused extends Error {}

// ---- reading ICEGATE's answer ----------------------------------------------------------

const NA = /^(n\.?a\.?|null|-)?$/i;
const val = (v) => (v === null || v === undefined || NA.test(String(v).trim()) ? "" : String(v).trim());
/** "28 OCT 2026 12:10" -> "28 OCT 2026"; "2026-10-28 00:00:00.0" -> "2026-10-28". */
const day = (v) => {
  const s = val(v);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : s.replace(/\s+\d{1,2}:\d{2}(:\d{2})?$/, "");
};
const first = (list) => (Array.isArray(list) && list.length ? list[0] : {});

function toRow(target, a) {
  const sb = first(a.sbDetailsModel);
  const st = first(a.currentStatusModel);
  const egm = first(a.egmStatusModel);
  const inv = Array.isArray(a.igstInvoiceDetailsModel) ? a.igstInvoiceDetailsModel : [];
  const edocs = Array.isArray(a.edocModel) ? a.edocModel : [];
  const dbkQueries = Array.isArray(a.drawbackQueryDetailsModel) ? a.drawbackQueryDetailsModel.length : 0;
  return {
    sb_no: target.key,
    sb_date: target.date,
    port: target.port,
    // "HIST" queue = the bill has gone through; currStatus is usually blank then.
    status: [val(st.currQueue), val(st.currStatus)].filter(Boolean).join(" / "),
    leo_date: day(st.leoDate),
    egm_no: val(egm.egmNo),
    egm_date: day(egm.egmDate),
    "EGM filed": val(st.egmFiled),
    "Warehouse": val(st.wareNm),
    "Exam date": day(st.examDate),
    "Job no": val(sb.jobNo),
    "Job date": day(sb.jobDate),
    "CHA no": val(sb.chaNo),
    "Port of discharge": val(sb.portOfDischarge),
    "Packages": val(sb.totalPackage),
    "Gross weight": val(sb.grossWeight),
    "FOB (INR)": val(sb.fob),
    "Drawback (INR)": val(sb.drawback),
    "Invoice no": inv.map((i) => val(i.invoiceNo)).filter(Boolean).join(", "),
    "Invoice date": inv.map((i) => day(i.invoiceDate)).filter(Boolean).join(", "),
    "Drawback queries": String(dbkQueries),
    "e-documents": edocs.map((d) => `${val(d.docDescription)} (${val(d.validity) === "Y" ? "valid" : "not valid"})`).join("; "),
  };
}

async function lookup(target) {
  const body = { location: target.port, sbNo: target.key, sbDate: target.date.replaceAll("-", "") };
  let res;
  try {
    res = await fetch(ENQUIRY, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    });
  } catch (err) {
    return { error: `not reachable: ${err.cause?.message ?? err.message}` };
  }
  const text = await res.text();
  if ([401, 403, 429].includes(res.status)) throw new Refused(`ICEGATE answered HTTP ${res.status}: ${text.slice(0, 200)}`);
  if (/captcha/i.test(text)) throw new Refused("ICEGATE asked for a CAPTCHA.");
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Refused(`ICEGATE answered with a page instead of data (HTTP ${res.status}): ${text.slice(0, 200)}`);
  }
  const message = [json?.message, ...(Array.isArray(json?.errors) ? json.errors : [])].filter(Boolean).join("; ");
  if (/auth/i.test(message)) throw new Refused(`ICEGATE refused the public lookup: ${message}`);
  if (!res.ok || !json?.sbDetailsModel) return { error: message || `HTTP ${res.status}, no shipping bill in the answer` };
  return { row: toRow(target, json) };
}

// ---- run ----------------------------------------------------------------------------------

const startedAt = new Date();
const from = fromArg ?? new Date(Date.now() - 60 * 86_400_000).toISOString().slice(0, 10);
const rows = [];
const notFound = [];
let stoppedBy = null;

try {
  const list = await dashboard.targets("icegate-sb", from, all);
  const targets = list.targets.slice(0, limit);
  log(
    `${list.targets.length} shipping bill(s) dated from ${from} to look up` +
      (list.skippedDone ? `, ${list.skippedDone} skipped (EGM already on record; --all re-checks them)` : "") +
      (list.noPort ? `, ${list.noPort} without a usable port code in the sheet` : "") +
      (list.targets.length > limit ? `; this run does the newest ${limit} (--limit)` : ""),
  );

  if (!targets.length) {
    log(
      `icegate-sb: nothing to look up from ${from}: every bill in the sheet for that period already has its EGM, ` +
        "or the sheet has no shipping bill with a valid port code. Add new bills to the sheet (SB No., SB Date, Location).",
    );
  }

  for (const [i, t] of targets.entries()) {
    if (i > 0) await sleep(delayMs); // one at a time, slowly
    try {
      const r = await lookup(t);
      if (r.row) {
        rows.push(r.row);
        log(`${i + 1}/${targets.length} SB ${t.key} ${t.date} ${t.port}: ${r.row.status || "-"}, LEO ${r.row.leo_date || "-"}, EGM ${r.row.egm_no || "-"}`);
      } else {
        notFound.push(`${t.key} (${r.error})`);
        log(`${i + 1}/${targets.length} SB ${t.key} ${t.date} ${t.port}: ${r.error}`);
      }
    } catch (err) {
      if (!(err instanceof Refused)) throw err;
      stoppedBy = err.message;
      log(`STOPPED after ${i} lookup(s): ${err.message}`);
      break;
    }
  }

  if (dryRun) {
    log(`dry run: ${rows.length} bill(s) read, nothing posted. First:`, JSON.stringify(rows[0] ?? null));
  } else if (rows.length) {
    const r = await dashboard.postRows("icegate", "icegate-sb", rows, startedAt, "public-enquiry");
    log(`icegate-sb: ${r.rowsReceived} rows, ${r.rowsNew} new, ${r.rowsChanged} changed, ${r.rowsSkipped} skipped`);
  }
  if (notFound.length) log(`Not answered for ${notFound.length} bill(s) (check number, date and port in the sheet): ${notFound.join("; ")}`);

  if (stoppedBy) {
    if (!dryRun) await dashboard.reportFailure("icegate", "icegate-sb", `Public lookup stopped: ${stoppedBy}`, startedAt, "public-enquiry").catch((e) => log("could not report the failure:", e.message));
    process.exit(1);
  }
} catch (err) {
  log("FAILED:", err.message);
  if (!dryRun) await dashboard.reportFailure("icegate", "icegate-sb", err, startedAt, "public-enquiry").catch((e) => log("could not report the failure:", e.message));
  process.exit(1);
}
