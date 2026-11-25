#!/usr/bin/env node
// Daily collector: reads portal status from an already logged-in Chrome on the
// office PC and posts it to the EXIM Dashboard. Read-only. See README.md.
//
//   node --env-file=.env collect.mjs            fetch every dataset in EXIM_DATASETS
//   node --env-file=.env collect.mjs --check    only test the dashboard URL and API key
//   node --env-file=.env collect.mjs --dry-run  run, print, post nothing
//   node collect.mjs --probe                    record what the open portal pages look like (probe.mjs)

import { findTab, Page } from "./cdp.mjs";
import { loadConfig } from "./config.mjs";
import { DashboardClient } from "./dashboard-client.mjs";
import { runProbe } from "./probe.mjs";
import { scraperFor } from "./scrapers/index.mjs";

const args = new Set(process.argv.slice(2));
const dryRun = args.has("--dry-run");
const log = (...parts) => console.log(new Date().toISOString(), ...parts);

async function main() {
  // Needs only the browser, not the dashboard settings.
  if (args.has("--probe")) {
    const chromeUrl = (process.env.CHROME_DEBUG_URL || "http://127.0.0.1:9222").replace(/\/+$/, "");
    return runProbe(chromeUrl, log);
  }

  const config = loadConfig();
  const dashboard = new DashboardClient(config);

  if (args.has("--check")) {
    const { count } = await dashboard.alerts();
    log(`Dashboard reachable, API key accepted. ${count} open alert(s).`);
    return 0;
  }

  let failures = 0;
  const sessionOf = new Map();

  for (const dataset of config.datasets) {
    const scraper = scraperFor(dataset);
    const startedAt = new Date();
    let page = null;
    try {
      const tab = await findTab(config.chromeUrl, scraper.host).catch((err) => {
        sessionOf.set(scraper.portal, ["login-needed", "The office browser is not running with remote debugging."]);
        throw err;
      });
      if (!tab) {
        sessionOf.set(scraper.portal, ["login-needed", `No ${scraper.host} tab is open in the office browser.`]);
        throw new Error(`No ${scraper.host} tab open: the nominated person has to open the portal and log in.`);
      }
      page = await Page.attach(tab);
      const state = await scraper.sessionState(page);
      if (!sessionOf.has(scraper.portal) || state === "login-needed") {
        sessionOf.set(scraper.portal, [state, state === "login-needed" ? "The portal tab is on the login screen." : ""]);
      }
      if (state === "login-needed") throw new Error("The portal tab is on the login screen: login needed.");

      const rows = await scraper.collect(page, { fromDate: config.fromDate, company: config.company, expectIec: config.expectIec, log });
      if (dryRun) {
        log(`${dataset}: ${rows.length} rows (dry run, not posted)`);
      } else {
        const r = await dashboard.postRows(scraper.portal, dataset, rows, startedAt);
        // The dashboard marks the session ok itself when rows arrive.
        sessionOf.delete(scraper.portal);
        log(`${dataset}: ${r.rowsReceived} rows, ${r.rowsNew} new, ${r.rowsChanged} changed, ${r.rowsSkipped} skipped`);
      }
    } catch (err) {
      failures++;
      log(`${dataset}: FAILED: ${err.message}`);
      if (!dryRun) {
        await dashboard
          .reportFailure(scraper.portal, dataset, err, startedAt)
          .catch((e) => log(`${dataset}: could not report the failure: ${e.message}`));
      }
    } finally {
      page?.close();
    }
  }

  if (!dryRun) {
    for (const [portal, [state, note]] of sessionOf) {
      await dashboard
        .reportSession(portal, state, note)
        .catch((e) => log(`${portal}: could not report the session state: ${e.message}`));
    }
  }
  return failures ? 1 : 0;
}

// exitCode, not process.exit(): exiting while fetch sockets are still closing crashes Node on Windows.
main().then(
  (code) => {
    process.exitCode = code;
  },
  (err) => {
    console.error(err.message);
    process.exitCode = 2;
  },
);
