import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { getCompanies } from "@/lib/queries";
import { FetchInputError } from "./ingest";

// Starts the portal collector from the dashboard ("Start scraping" on /fetch).
// This only works when the dashboard runs on the same PC as the collector's
// Chrome, because Chrome's debugging port is local to that PC. No portal
// password, OTP or cookie passes through here: a person logs in in the Chrome
// window, and the collector reads what that session shows.

/** One Chrome profile and debugging port per company, so the three logins do not sign each other out. */
const BROWSER_PORT: Record<string, number> = { LASER: 9222, GMD: 9223, DAILMER: 9224 };
const PORTAL_URLS = ["https://www.dgft.gov.in/CP/", "https://foservices.icegate.gov.in/#/login"];
/** The datasets whose scrapers are written. */
const DEFAULT_DATASETS = "dgft-applications,dgft-authorisations,icegate-boe,icegate-sb,icegate-rodtep";
const LOG_LINES = 300;
/** First shipping bill date the ICEGATE lookup covers when no from-date is given. */
const ICEGATE_FROM = process.env.EXIM_ICEGATE_FROM || "2025-01-01";

const TOOLS = path.join(/* turbopackIgnore: true */ process.cwd(), "tools");
const SECRETS = path.join(/* turbopackIgnore: true */ process.cwd(), ".secrets");

export interface CollectorRun {
  running: boolean;
  startedAt: string | null;
  finishedAt: string | null;
  /** 0 all fetched, 1 something failed, 2 could not start. Null while running or before the first run. */
  exitCode: number | null;
  log: string[];
}

// Kept on globalThis so a dev-server reload does not lose a run in progress.
const store = globalThis as unknown as { __eximCollectorRuns?: Map<string, CollectorRun> };
const runs = (store.__eximCollectorRuns ??= new Map<string, CollectorRun>());

const idle = (): CollectorRun => ({ running: false, startedAt: null, finishedAt: null, exitCode: null, log: [] });

async function companyOf(raw: unknown) {
  const code = String(raw ?? "").toUpperCase();
  const company = (await getCompanies()).find((c) => c.code === code);
  if (!company) throw new FetchInputError(`Unknown company "${String(raw ?? "")}".`);
  if (!BROWSER_PORT[code]) throw new FetchInputError(`No portal browser is set up for ${code}.`);
  return company;
}

const chromeUrl = (code: string) => `http://127.0.0.1:${BROWSER_PORT[code]}`;
const profileDir = (code: string) => path.join(process.env.EXIM_CHROME_PROFILES || "C:\\exim-chrome", code);

function chromePath(): string {
  const candidates = [
    process.env.EXIM_CHROME_PATH,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  ].filter((p): p is string => !!p);
  const found = candidates.find((p) => existsSync(p));
  if (!found) throw new FetchInputError("Chrome was not found on this PC. Set EXIM_CHROME_PATH.");
  return found;
}

export interface BrowserState {
  open: boolean;
  /** A tab of that portal is open. Whether it is logged in is only known when a run reads it. */
  dgftTab: boolean;
  icegateTab: boolean;
}

async function browserState(code: string): Promise<BrowserState> {
  try {
    const res = await fetch(`${chromeUrl(code)}/json/list`, { signal: AbortSignal.timeout(1500) });
    const tabs = ((await res.json()) as { type: string; url: string }[]).filter((t) => t.type === "page");
    const on = (host: string) =>
      tabs.some((t) => {
        try {
          return new URL(t.url).hostname.endsWith(host);
        } catch {
          return false;
        }
      });
    return { open: true, dgftTab: on("dgft.gov.in"), icegateTab: on("foservices.icegate.gov.in") };
  } catch {
    return { open: false, dgftTab: false, icegateTab: false };
  }
}

export async function collectorStatus(rawCompany: unknown) {
  const company = await companyOf(rawCompany);
  return { company: company.code, browser: await browserState(company.code), run: runs.get(company.code) ?? idle() };
}

/** Opens that company's own Chrome window on the two portals, for the person to log in. */
export async function openPortalBrowser(rawCompany: unknown) {
  const company = await companyOf(rawCompany);
  const state = await browserState(company.code);
  if (!state.open) {
    // The windows of the three companies look alike: the first tab says whose this one is.
    const label =
      "data:text/html," +
      encodeURIComponent(
        `<title>${company.code} portal browser</title><body style="font:20px system-ui;margin:15vh auto;max-width:34em;line-height:1.5">` +
          `<h1 style="font-size:44px;margin:0">${company.code}</h1><p>${company.name}${company.iec ? ` · IEC ${company.iec}` : ""}</p>` +
          `<p>This Chrome window is only for <b>${company.code}</b>. Log in to DGFT and ICEGATE in the other tabs with ${company.code}'s own account, ` +
          `then press <b>Start scraping</b> in the EXIM Dashboard. Keep this window open while it runs.</p>`,
      );
    spawn(
      chromePath(),
      [`--remote-debugging-port=${BROWSER_PORT[company.code]}`, `--user-data-dir=${profileDir(company.code)}`, label, ...PORTAL_URLS],
      { detached: true, stdio: "ignore" },
    ).unref();
  }
  return { company: company.code, alreadyOpen: state.open };
}

/** The node process that runs one tool script, its output appended to the run's log. */
function runTool(run: CollectorRun, script: string, args: string[], env: Record<string, string>): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [script, ...args], {
      cwd: path.dirname(script),
      env: { ...process.env, ...env },
      windowsHide: true,
    });
    const add = (chunk: Buffer) => {
      for (const line of chunk.toString("utf8").split(/\r?\n/)) {
        if (line.trim()) run.log.push(line);
      }
      if (run.log.length > LOG_LINES) run.log.splice(0, run.log.length - LOG_LINES);
    };
    child.stdout.on("data", add);
    child.stderr.on("data", add);
    child.on("error", (err) => {
      run.log.push(`Could not start: ${err.message}`);
      resolve(2);
    });
    child.on("close", (code) => resolve(code ?? 1));
  });
}

/**
 * Starts a fetch for one company: the DGFT browser collector (when its browser is open), then the
 * ICEGATE public shipping bill lookup, then the e-BRC API fetch when that company has API
 * credentials saved. A failure in one step never stops the next. Returns at once; poll collectorStatus for progress.
 * `fromDate` (YYYY-MM-DD) makes the applications fetch sweep every application since then.
 */
export async function startCollector(rawCompany: unknown, origin: string, rawFromDate: unknown) {
  const company = await companyOf(rawCompany);
  const fromDate = String(rawFromDate ?? "");
  if (fromDate && !/^\d{4}-\d{2}-\d{2}$/.test(fromDate)) throw new FetchInputError("The from-date must be YYYY-MM-DD.");
  const apiKey = process.env.SYNC_API_KEY;
  if (!apiKey) throw new FetchInputError("SYNC_API_KEY is not set on the server, so the collector cannot post its rows.");
  if (runs.get(company.code)?.running) throw new FetchInputError(`A fetch for ${company.code} is already running.`);
  // A closed browser only rules out the DGFT part; the e-BRC API and ICEGATE public lookup still run.
  const browserOpen = (await browserState(company.code)).open;

  const run: CollectorRun = { running: true, startedAt: new Date().toISOString(), finishedAt: null, exitCode: null, log: [] };
  runs.set(company.code, run);

  const env = {
    EXIM_DASHBOARD_URL: origin,
    EXIM_API_KEY: apiKey,
    EXIM_COMPANY: company.code,
    EXIM_EXPECT_IEC: company.iec ?? "",
    CHROME_DEBUG_URL: chromeUrl(company.code),
    EXIM_DATASETS: process.env.EXIM_COLLECT_DATASETS || DEFAULT_DATASETS,
    EXIM_FROM_DATE: fromDate,
  };
  // LASER's file predates the per-company names.
  const credentials = [`dgft-ebrc-api.${company.code}.json`, ...(company.code === "LASER" ? ["dgft-ebrc-api.json"] : [])]
    .map((name) => path.join(SECRETS, name))
    .find((file) => existsSync(file));

  // Each step runs whatever happened in the one before: a failed DGFT fetch must not stop ICEGATE.
  void (async () => {
    let code = 0;
    if (browserOpen) {
      run.log.push("DGFT: fetching through the portal browser");
      code = await runTool(run, path.join(TOOLS, "portal-collector", "collect.mjs"), [], env);
      if (code !== 0) run.log.push("DGFT: had a problem (see above); carrying on with the other sources");
    } else {
      run.log.push(`DGFT: skipped, the portal browser for ${company.code} is not open`);
      code = 1;
    }
    // Not just the script's default 60 days: bills with their EGM on record are skipped anyway,
    // so the long window only costs time on the first run and catches every open bill after that.
    const icegateFrom = fromDate || ICEGATE_FROM;
    run.log.push(`ICEGATE: shipping bill status through the public enquiry, bills dated from ${icegateFrom}`);
    const icegate = await runTool(run, path.join(TOOLS, "icegate-public", "fetch-sb.mjs"), [icegateFrom], env);
    code = Math.max(code, icegate);
    if (credentials) {
      run.log.push("e-BRC: fetching through the DGFT API");
      const ebrc = await runTool(run, path.join(TOOLS, "ebrc-api", "fetch-ebrc.mjs"), fromDate ? [fromDate] : [], {
        ...env,
        DGFT_EBRC_CREDENTIALS: credentials,
      });
      code = Math.max(code, ebrc);
    } else {
      run.log.push(`e-BRC: skipped, no API credentials saved for ${company.code}`);
    }
    run.exitCode = code;
    run.finishedAt = new Date().toISOString();
    run.running = false;
  })();

  return { company: company.code, started: true };
}
