// Settings come from environment variables only (use `node --env-file=.env collect.mjs`).
// There is deliberately no setting for a portal user name, password, OTP or DSC PIN.

export const DATASETS = [
  "dgft-applications",
  "dgft-authorisations",
  "dgft-ebrc",
  "icegate-boe",
  "icegate-sb",
  "icegate-rodtep",
];

export function loadConfig(env = process.env) {
  const missing = ["EXIM_DASHBOARD_URL", "EXIM_API_KEY", "EXIM_COMPANY"].filter((k) => !env[k]);
  if (missing.length) {
    throw new Error(`Missing environment variable(s): ${missing.join(", ")}. See README.md.`);
  }
  const wanted = (env.EXIM_DATASETS || DATASETS.join(","))
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const unknown = wanted.filter((d) => !DATASETS.includes(d));
  if (unknown.length) {
    throw new Error(`Unknown dataset(s) in EXIM_DATASETS: ${unknown.join(", ")}. Known: ${DATASETS.join(", ")}.`);
  }
  return {
    dashboardUrl: env.EXIM_DASHBOARD_URL.replace(/\/+$/, ""),
    apiKey: env.EXIM_API_KEY,
    /** Company code (LASER, GMD, DAILMER) or its IEC, as saved in the dashboard. */
    company: env.EXIM_COMPANY,
    /** Chrome started with --remote-debugging-port; local only. */
    chromeUrl: (env.CHROME_DEBUG_URL || "http://127.0.0.1:9222").replace(/\/+$/, ""),
    datasets: wanted,
    /** First day to fetch (YYYY-MM-DD). The shipping bill register needs backfill from 2025-01-03. */
    fromDate: env.EXIM_FROM_DATE || "",
    /** The company's IEC, when known: a DGFT session logged in to another IEC is refused. */
    expectIec: (env.EXIM_EXPECT_IEC || "").trim(),
  };
}
