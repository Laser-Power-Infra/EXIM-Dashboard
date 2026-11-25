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
// Written and run on the live portal (16 Nov 2026): dgft-applications and
// dgft-authorisations.
//
// Written 17 Nov 2026 from GMD's logged-in ICEGATE dashboard: icegate-boe and icegate-sb
// (the "Job Status" widgets' Excel download).
//
// NOT written: dgft-ebrc (the portal has no list-all; see its stub) and icegate-rodtep,
// whose ledger has not been seen with scrips in it. Guessing them
// would produce a collector that looks finished and fetches nothing. Each stub
// throws NotConfirmedError; collect.mjs reports that to the dashboard as a failed
// run. `collect.mjs --probe` records what those pages look like so they can be written.

import { readdir, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { readXlsx } from "../xlsx.mjs";

export class NotConfirmedError extends Error {
  constructor(dataset, todo) {
    super(
      `${dataset}: page not confirmed yet. Open it in the logged-in browser and run "collect.mjs --probe". To do: ${todo}`,
    );
    this.name = "NotConfirmedError";
  }
}

const DGFT_HOST = "dgft.gov.in";
const ICEGATE_HOST = "foservices.icegate.gov.in";

/** The applicant dashboard: where DGFT lands after login, with the list of applications. */
const DGFT_DASHBOARD = "https://www.dgft.gov.in/CP/web?requestType=ApplicationRH&actionVal=checkLogin";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The ICEGATE 2.0 app routes by URL hash; its login screen is #/login. Logged in, the top
// bar carries a Logout entry (seen live on 17 Nov 2026, GMD's Role Dashboard).
const icegateSession = async (page) => {
  if (/#\/(login|registration)/.test(await page.location())) return "login-needed";
  const loggedIn = await page.evaluate(`[...document.querySelectorAll("button")].some((b) => b.innerText.trim() === "Logout")`);
  return loggedIn ? "ok" : "unknown";
};

const ICEGATE_DASHBOARD = "https://foservices.icegate.gov.in/#/role-dashboard/role-dashboardView";
/** Where Chrome saves the "Detailed Status" Excel: its default download folder. */
const DOWNLOAD_DIR = process.env.EXIM_DOWNLOAD_DIR || path.join(os.homedir(), "Downloads");

/** "2026-11-13 00:00:00.0" or "13.11.2026" -> "2026-11-13"; anything else unchanged. */
const isoDay = (v) => {
  const s = String(v ?? "").trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = /^(\d{2})[./-](\d{2})[./-](\d{4})$/.exec(s);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : s;
};

/**
 * Reads one "… - Job Status" widget of the ICEGATE Role Dashboard (seen live 17 Nov 2026).
 * Its "Detailed Status" link downloads an Excel of every document behind the counters
 * (for bills of entry: Tracking ID, Location Code, IEC, BE No, BE date, Status, Job No, …).
 * The collector cannot read downloads through the browser, so it clicks the link and reads
 * the file Chrome saves (<user id><suffix>.xlsx) from the download folder.
 */
async function icegateJobStatus(page, ctx, { panel, suffix, dataset }) {
  if (!(await page.evaluate(`!!document.querySelector("mat-expansion-panel-header")`))) {
    await page.goto(ICEGATE_DASHBOARD);
  }
  const findPanel = `[...document.querySelectorAll("mat-expansion-panel-header")].find((e) => e.innerText.replace(/\\s+/g, " ").trim().startsWith(${JSON.stringify(panel)}))`;
  if (!(await page.waitFor(`!!${findPanel}`, 30_000))) {
    throw new Error(`No "${panel}" widget on the ICEGATE dashboard. Add it with "Customize Dashboard", or run "collect.mjs --probe".`);
  }
  // Open the widget (it only draws its counters when expanded).
  await page.evaluate(`(() => { const h = ${findPanel}; if (h.getAttribute("aria-expanded") !== "true") h.click(); return true; })()`);
  const counters = `(() => { const p = ${findPanel}.closest("mat-expansion-panel"); return [...p.querySelectorAll(".setA")].map((e) => Number(e.innerText.trim()) || 0); })()`;
  await page.waitFor(`${counters}.length > 0`, 20_000);
  const counts = await page.evaluate(counters);
  const total = counts.reduce((a, b) => a + b, 0);
  if (!total) {
    ctx.log(`${dataset}: ICEGATE shows 0 documents under "${panel}" for this login`);
    return [];
  }

  const clickedAt = Date.now() - 2000;
  const clicked = await page.evaluate(`(() => {
    const a = [...${findPanel}.closest("mat-expansion-panel").querySelectorAll("a.download-excel, a")].find((x) => /detailed status/i.test(x.innerText));
    if (!a) return false;
    a.click();
    return true;
  })()`);
  if (!clicked) throw new Error(`No "Detailed Status" link in the "${panel}" widget.`);

  const pattern = new RegExp(`${suffix}( \\(\\d+\\))?\\.xlsx$`, "i");
  let file = null;
  for (const until = Date.now() + 90_000; !file && Date.now() < until; ) {
    await sleep(1000);
    const names = await readdir(DOWNLOAD_DIR).catch(() => []);
    const fresh = [];
    for (const name of names.filter((n) => pattern.test(n))) {
      const st = await stat(path.join(DOWNLOAD_DIR, name)).catch(() => null);
      if (st && st.mtimeMs >= clickedAt && st.size > 0) fresh.push([st.mtimeMs, name]);
    }
    fresh.sort((a, b) => b[0] - a[0]);
    if (fresh.length) file = path.join(DOWNLOAD_DIR, fresh[0][1]);
  }
  if (!file) {
    throw new Error(`ICEGATE's "${panel}" Excel did not arrive in ${DOWNLOAD_DIR} within 90 s. If Chrome saves downloads elsewhere, set EXIM_DOWNLOAD_DIR.`);
  }
  await sleep(500); // let Chrome finish writing
  const grid = await readXlsx(file);
  ctx.log(`${dataset}: read ${path.basename(file)} (${Math.max(0, grid.length - 1)} row(s); the dashboard counters add up to ${total})`);
  const [header = [], ...body] = grid;
  return body
    .filter((r) => r.some((c) => c !== ""))
    .map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ""]).filter(([h, v]) => h && v !== "null")));
}

/** Refuses rows of another IEC: the Excel names the IEC on every row. */
function checkIec(rows, ctx, dataset) {
  const digits = (s) => String(s ?? "").replace(/\D/g, "").replace(/^0+/, "");
  if (!ctx.expectIec) return;
  const other = rows.find((r) => r.IEC && digits(r.IEC) !== digits(ctx.expectIec));
  if (other) {
    throw new Error(`${dataset}: this ICEGATE login shows IEC ${other.IEC}, but ${ctx.company} is IEC ${ctx.expectIec}. Log in with ${ctx.company}'s own ICEGATE account.`);
  }
}

const icegateBoe = {
  dataset: "icegate-boe",
  portal: "icegate",
  host: ICEGATE_HOST,
  fields: ["be_no", "be_date", "port", "status", "assessable_value", "duty", "payment_status", "ooc_date", "pdf_link"],
  sessionState: icegateSession,

  async collect(page, ctx) {
    const rows = await icegateJobStatus(page, ctx, { panel: "Bill of Entry - Job Status", suffix: "BOE", dataset: "icegate-boe" });
    checkIec(rows, ctx, "icegate-boe");
    return rows
      .filter((r) => r["BE No"])
      .map(({ "BE No": be, "BE date": date, "Location Code": port, Status: status, IEC: _iec, "IEC Name": _name, "Control Number": _c, ...rest }) => ({
        be_no: be,
        be_date: isoDay(date),
        port,
        status,
        ...rest,
        "Tracking ID Date": isoDay(rest["Tracking ID Date"]),
        "Job Date": isoDay(rest["Job Date"]),
      }));
  },
};

/**
 * RoDTEP scrips. The dashboard's "eScrip - Credit Ledger" widget shows how many schemes the IEC
 * is registered for (#schemeCount; seen live 17 Nov 2026, GMD: 0, and no scrip service in its
 * menu). With 0 there is nothing to fetch, which is a finished run, not a failure. A ledger with
 * scrips has not been seen yet, so reading the scrips themselves is still to be written.
 */
const icegateRodtep = {
  dataset: "icegate-rodtep",
  portal: "icegate",
  host: ICEGATE_HOST,
  fields: ["scrip_no", "issue_date", "expiry_date", "amount", "balance", "status", "port", "sb_nos"],
  sessionState: icegateSession,

  async collect(page, ctx) {
    if (!(await page.evaluate(`!!document.querySelector("mat-expansion-panel-header")`))) await page.goto(ICEGATE_DASHBOARD);
    const findPanel = `[...document.querySelectorAll("mat-expansion-panel-header")].find((e) => /eScrip/i.test(e.innerText))`;
    if (!(await page.waitFor(`!!${findPanel}`, 30_000))) {
      throw new Error('No "eScrip - Credit Ledger" widget on the ICEGATE dashboard. Add it with "Customize Dashboard".');
    }
    await page.evaluate(`(() => { const h = ${findPanel}; if (h.getAttribute("aria-expanded") !== "true") h.click(); return true; })()`);
    const readCount = `(() => { const e = ${findPanel}.closest("mat-expansion-panel").querySelector("#schemeCount"); return e ? e.innerText.trim() : ""; })()`;
    await page.waitFor(`${readCount} !== ""`, 20_000);
    const count = Number(await page.evaluate(readCount));
    if (!Number.isFinite(count)) throw new Error("Could not read the eScrip ledger's scheme count on the ICEGATE dashboard.");
    if (count === 0) {
      ctx.log(`icegate-rodtep: ICEGATE shows 0 e-scrip schemes registered for this login, so there are no RoDTEP scrips to fetch`);
      return [];
    }
    throw new NotConfirmedError(
      "icegate-rodtep",
      `this login has ${count} e-scrip scheme(s) registered, but the scrip ledger page has not been seen with scrips yet. Open the eScrip ledger in this logged-in browser and run "collect.mjs --probe" so the scraper can be written from it.`,
    );
  },
};

// Same widget layout as the bill of entry one. Its Excel has not been seen with rows yet
// (GMD had none on 17 Nov 2026), so the columns are matched loosely.
const icegateSbLoggedIn = {
  dataset: "icegate-sb",
  portal: "icegate",
  host: ICEGATE_HOST,
  fields: ["sb_no", "sb_date", "port", "status", "leo_date", "egm_no", "egm_date", "query_raised", "query_replied", "pdf_link"],
  sessionState: icegateSession,

  async collect(page, ctx) {
    const rows = await icegateJobStatus(page, ctx, { panel: "Shipping Bill - Job Status", suffix: "SB", dataset: "icegate-sb" });
    checkIec(rows, ctx, "icegate-sb");
    const pick = (r, re) => Object.keys(r).find((k) => re.test(k));
    return rows
      .map((r) => {
        const no = pick(r, /^s\.?\s*b\.?\s*(no|number)/i);
        const date = pick(r, /^s\.?\s*b\.?\s*date/i);
        const port = pick(r, /location|port/i);
        if (!no || !r[no]) return null;
        const { IEC: _iec, "IEC Name": _name, "Control Number": _c, ...rest } = r;
        return { ...rest, sb_no: r[no], sb_date: isoDay(date ? r[date] : ""), port: port ? r[port] : "", status: r.Status ?? "" };
      })
      .filter(Boolean);
  },
};

// A logged-in DGFT page carries the Logout button (#Logout_btn) in its top bar.
// "renew": logged in, but DGFT shows its forced change-of-credentials screen (#chngpwd)
// and nothing else until the person has dealt with it.
const dgftState = (page) =>
  page.evaluate(`(() => {
    if (document.readyState !== "complete") return "unknown";
    if (!document.querySelector("#Logout_btn")) return "login-needed";
    return document.querySelector("#chngpwd") ? "renew" : "ok";
  })()`);

const dgftSession = async (page) => {
  const state = await dgftState(page);
  return state === "renew" ? "login-needed" : state;
};

/**
 * Opens the DGFT dashboard and makes sure the session is usable and belongs to the right
 * company: the dashboard shows the IEC it is logged in to ("0292005261 IE CODE"). Without this
 * a run for GMD in a browser logged in as Laser would file Laser's records under GMD.
 */
async function openDgftDashboard(page, ctx) {
  await page.goto(DGFT_DASHBOARD);
  await page.waitFor(`document.readyState === "complete"`);
  const state = await dgftState(page);
  if (state === "renew") throw new Error("DGFT asks for its login details to be renewed. The nominated person has to do that in the portal first.");
  if (state !== "ok") throw new Error("The DGFT session has ended: login needed.");

  const readIec = `(document.body.innerText.match(/(\\d{10})\\s*IE CODE/) || [])[1] || ""`;
  await page.waitFor(readIec, 20_000);
  const iec = await page.evaluate(readIec);
  const digits = (s) => String(s ?? "").replace(/\D/g, "").replace(/^0+/, "");
  if (ctx.expectIec && iec && digits(iec) !== digits(ctx.expectIec)) {
    throw new Error(`This browser is logged in to DGFT as IEC ${iec}, but ${ctx.company} is IEC ${ctx.expectIec}. Log in with ${ctx.company}'s account in ${ctx.company}'s own portal browser.`);
  }
  if (ctx.expectIec && !iec) throw new Error("Could not read which IEC the DGFT session belongs to, so nothing was fetched.");
  if (!ctx.expectIec && iec && !ctx.iecNoted) {
    ctx.iecNoted = true;
    ctx.log(`DGFT session is IEC ${iec}. ${ctx.company} has no IEC saved in the dashboard (Companies and IEC), so this could not be checked.`);
  }
}

const isApplicationsHeader = (header) =>
  header.some((h) => /(file|application|reference)\s*(no|number)|\barn\b/i.test(h));

/** Table rows as objects keyed by the portal's own headers; the Action column and filler rows are dropped. */
function rowsOf(grid) {
  const [header, ...body] = grid;
  return body
    .filter((r) => r.length === header.length && r.some((c) => c !== ""))
    .map((r) =>
      Object.fromEntries(header.map((h, i) => [h, r[i]]).filter(([h]) => h !== "" && !/^(action|s[rli]\.?\s*no\.?|#)$/i.test(h))),
    );
}

const dgftApplications = {
  dataset: "dgft-applications",
  portal: "dgft",
  host: DGFT_HOST,
  fields: ["arn", "file_no", "file_date", "scheme", "sub_scheme", "ra_office", "status", "deficiency", "deficiency_date", "licence_no"],
  sessionState: dgftSession,

  async collect(page, ctx) {
    await openDgftDashboard(page, ctx);

    // The list is filled in after the page loads.
    const tableReady = `[...document.querySelectorAll("table")].some((t) => t.rows.length > 1 && /(file|application|reference)\\s*(no|number)/i.test(t.rows[0].innerText))`;
    if (!(await page.waitFor(tableReady, 30_000))) {
      const seen = (await page.tables()).map((g) => `[${(g[0] ?? []).join(" | ")}]`).join(" ");
      throw new Error(`No applications table on the DGFT dashboard. Tables seen: ${seen || "none"}. Run "collect.mjs --probe" and check the page.`);
    }

    // Page through the list (it is a paged grid); stop when a page brings nothing new.
    const found = new Map();
    for (let pageNo = 1; pageNo <= 200; pageNo++) {
      const grid = (await page.tables()).find((g) => g.length > 1 && isApplicationsHeader(g[0]));
      const before = found.size;
      for (const row of grid ? rowsOf(grid) : []) {
        // DGFT identifies an application by its file number; the dashboard keys this dataset on "arn".
        const fileNo = row["File Number"] ?? "";
        const out = fileNo ? { arn: fileNo, ...row } : row;
        if ("Process" in out) {
          out.sub_scheme = out.Process;
          delete out.Process;
        }
        found.set(JSON.stringify(out), out);
      }
      if (found.size === before) break;
      if (!(await page.click("#homePageRequestList_next:not(.disabled) a, .paginate_button.next:not(.disabled)"))) break;
      await sleep(1500); // go slowly
    }
    ctx.log(`dgft-applications: read ${found.size} application(s) from the DGFT dashboard list ("My Last 10 Requests")`);
    if (!ctx.fromDate) return [...found.values()];

    // With a from-date: every application since then, from Track Application Status.
    const all = new Map([...found.values()].map((r) => [r.arn, r]));
    for (const row of await trackAllApplications(page, ctx)) all.set(row.arn, { ...all.get(row.arn), ...row });
    return [...all.values()];
  },
};

// Schemes swept by default: the ones this group files under. EXIM_DGFT_SCHEMES overrides
// (names as in the portal's "Type of scheme" list, separated by ";", or "all").
const DGFT_SCHEMES = [
  "Advance Authorisation (AA)",
  "Export Promotion Capital Goods (EPCG)",
  "Policy Relaxation Committee (PRC)",
  "Registration-cum Membership Certificate (RCMC)",
  "NORMS",
  "Import Management System",
  "Restricted Import",
  "Tariff Rate Quota (TRQ)",
  "Deemed Exports",
  "RoDTEP",
  "Scrip Management",
  "Status Holder Certificate",
  "Importer-Exporter Code(IEC)",
];

const ddmmyyyy = (d) => `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;

/**
 * Track Application Status (screen 90000600), seen live on 16 Nov 2026. It lists applications
 * only for one scheme + one sub scheme + a date range of at most 90 days, so this walks every
 * sub scheme of the wanted schemes, window by window. The result grid is #trackStatusDataTable
 * (Draft Number, File Number, File Date, Entity Name, Branch, RA Office, File Status); the page
 * also has Withdraw and Review buttons, which are never touched.
 */
async function trackAllApplications(page, ctx) {
  const openTracker = async () => {
    if (!(await page.openMenu("screenId=90000600&menuCode=90000638"))) throw new Error('No "Submitted Applications" link on the DGFT dashboard.');
    if (!(await page.waitFor(`!!document.querySelector("#application_process")`, 30_000))) throw new Error("Track Application Status did not open.");
    await sleep(1000);
  };
  await openTracker();

  const offered = await page.evaluate(`[...document.querySelector("#application_process").options].map((o) => o.text.trim()).slice(1)`);
  const asked = (process.env.EXIM_DGFT_SCHEMES || "").trim();
  const wanted = asked.toLowerCase() === "all" ? offered : asked ? asked.split(";").map((s) => s.trim()).filter(Boolean) : DGFT_SCHEMES;
  const schemes = wanted.filter((s) => offered.includes(s));
  const unknown = wanted.filter((s) => !offered.includes(s));
  if (unknown.length) ctx.log(`dgft-applications: not in the portal's scheme list, skipped: ${unknown.join("; ")}`);

  const windows = [];
  const today = new Date(new Date().toDateString());
  for (let from = new Date(`${ctx.fromDate}T00:00:00`); from <= today; from = new Date(from.getTime() + 90 * 86_400_000)) {
    windows.push([from, new Date(Math.min(from.getTime() + 89 * 86_400_000, today.getTime()))]);
  }

  // The page redraws itself after every search; a marker on the old Search button shows when the new one is in.
  const mark = `(() => { document.querySelector("#submitTrackSearch")?.setAttribute("data-seen", "1"); return true; })()`;
  const redrawn = `(() => { const b = document.querySelector("#submitTrackSearch"); return !!b && !b.hasAttribute("data-seen"); })()`;
  const subsReady = `document.querySelector("#application_sub_process")?.options.length > 1`;
  const readGrid = `[...(document.querySelector("#trackStatusDataTable")?.rows ?? [])].map((r) => [...r.cells].map((c) => c.innerText.trim()))`;

  const found = new Map();
  const skipped = [];
  let searches = 0;
  for (const scheme of schemes) {
    await page.setFilter("#application_process", scheme);
    if (!(await page.waitFor(subsReady, 20_000))) {
      ctx.log(`dgft-applications: ${scheme}: the portal offered no sub scheme, skipped`);
      continue;
    }
    const subs = await page.evaluate(`[...document.querySelector("#application_sub_process").options].map((o) => o.text.trim()).slice(1)`);
    let inScheme = 0;
    for (const sub of subs) {
      for (const [from, to] of windows) {
        if ((await dgftState(page)) !== "ok") throw new Error("The DGFT session ended during the applications sweep: login needed.");
        if (!(await page.evaluate(`!!document.querySelector("#application_process")`))) await openTracker();
        await page.setFilter("#application_process", scheme);
        if (!(await page.waitFor(`${subsReady} && [...document.querySelector("#application_sub_process").options].some((o) => o.text.trim() === ${JSON.stringify(sub)})`, 20_000))) break;
        await page.setFilter("#application_sub_process", sub);
        await page.setFilter("#from_date", ddmmyyyy(from));
        await page.setFilter("#to_date", ddmmyyyy(to));
        await page.evaluate(mark);
        await page.click("#submitTrackSearch");
        searches++;
        if (!(await page.waitFor(redrawn, 45_000))) {
          // Some sub schemes never answer (seen: EPCG / Transfer of authorisation). Leave that one, carry on.
          skipped.push(`${scheme} / ${sub}`);
          ctx.log(`dgft-applications: no answer for ${scheme} / ${sub} / ${ddmmyyyy(from)}; sub scheme skipped`);
          await page.goto(DGFT_DASHBOARD);
          await page.waitFor(`document.readyState === "complete" && !!document.querySelector("#Logout_btn")`, 30_000);
          await openTracker();
          break;
        }
        await sleep(1500); // let the grid draw, and go slowly

        for (let pageNo = 1; pageNo <= 100; pageNo++) {
          const before = found.size;
          for (const row of rowsOf(await page.evaluate(readGrid))) {
            const fileNo = row["File Number"];
            if (!fileNo) continue;
            delete row["Entity Name"];
            if (!found.has(fileNo)) inScheme++;
            found.set(fileNo, { arn: fileNo, ...row, Scheme: scheme, sub_scheme: sub });
          }
          if (found.size === before) break;
          if (!(await page.click("#trackStatusDataTable_next:not(.disabled) a"))) break;
          await sleep(800);
        }
      }
    }
    ctx.log(`dgft-applications: ${scheme}: ${inScheme} application(s) in ${subs.length} sub scheme(s)`);
  }
  ctx.log(`dgft-applications: sweep from ${ctx.fromDate}: ${found.size} application(s), ${searches} searches`);
  if (skipped.length) ctx.log(`dgft-applications: NOT covered, the portal gave no answer: ${skipped.join("; ")}`);
  return [...found.values()];
}

// My Authorisations (screen 90000699): a search box and one grid, #allAuthTable, that holds every
// authorisation of the IEC once Search is pressed with no filter. Seen live on 16 Nov 2026.
const dgftAuthorisations = {
  dataset: "dgft-authorisations",
  portal: "dgft",
  host: DGFT_HOST,
  fields: ["licence_no", "scheme", "issue_date", "file_no", "export_validity", "import_validity", "eo_value", "eo_fulfilled", "import_value", "import_utilised", "eo_extension", "invalidation", "closure_status"],
  sessionState: dgftSession,

  async collect(page, ctx) {
    await openDgftDashboard(page, ctx);

    if (!(await page.openMenu("screenId=90000699"))) throw new Error('No "My Authorisations" link on the DGFT dashboard.');
    if (!(await page.waitFor(`!!document.querySelector("#allAuthTable")`, 30_000))) {
      throw new Error('The "My Authorisations" page did not open.');
    }
    await sleep(1500);
    // Search with every filter empty lists all authorisations of the IEC.
    if (!(await page.click(`[onclick="fn_searchRates();"]`))) throw new Error("No Search button on My Authorisations.");
    // Before the answer arrives the grid already says "0 entries", so only real rows count as loaded.
    const loaded = `document.querySelectorAll("#allAuthTable tbody tr td").length > 1`;
    if (!(await page.waitFor(loaded, 45_000))) {
      ctx.log("dgft-authorisations: the portal listed no authorisation within 45 s");
      return [];
    }

    const readGrid = `[...document.querySelector("#allAuthTable").rows].map(r => [...r.cells].map(c => c.innerText.trim()))`;
    const found = new Map();
    for (let pageNo = 1; pageNo <= 200; pageNo++) {
      const before = found.size;
      for (const row of rowsOf(await page.evaluate(readGrid))) {
        delete row["View Life Cycle"];
        if (row["Authorisation Number"]) found.set(row["Authorisation Number"], row);
      }
      if (found.size === before) break;
      if (!(await page.click("#allAuthTable_next:not(.disabled) a"))) break;
      await sleep(1000);
    }
    const shown = await page.evaluate(`document.querySelector("#allAuthTable_info")?.innerText ?? ""`);
    ctx.log(`dgft-authorisations: read ${found.size} authorisation(s); the portal says "${shown}"`);
    return [...found.values()];
  },
};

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
  dgftApplications,
  dgftAuthorisations,
  stub(
    "dgft-ebrc",
    "dgft",
    DGFT_HOST,
    dgftSession,
    ["brc_no", "brc_date", "status", "sb_no", "sb_date", "port", "bill_id", "bank", "realised_value", "currency", "realisation_date", "utilisation_status"],
    "seen live 16 Nov 2026: eBRC > View / Cancel eBRC (Bills Repository, screen 90000542, grid #eBRCTable) has no list-all; its Search refuses to run without an e-BRC, shipping bill or authorisation number typed in. A scraper would have to type each number, which this collector does not do. e-BRCs are fetched through DGFT's API instead: tools/ebrc-api/fetch-ebrc.mjs.",
  ),
  icegateBoe,
  icegateSbLoggedIn,
  icegateRodtep,
];

export const PORTAL_HOSTS = [DGFT_HOST, ICEGATE_HOST];

export const scraperFor = (dataset) => SCRAPERS.find((s) => s.dataset === dataset);
