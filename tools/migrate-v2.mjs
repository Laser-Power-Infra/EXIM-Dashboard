#!/usr/bin/env node
/**
 * Runs the v2 sheet migration (Step 3) through the running app and prints the per-tab counts.
 *
 *   SYNC_API_KEY=... node tools/migrate-v2.mjs [app url]
 *
 * The app URL defaults to EXIM_URL or http://localhost:3995. The migration reads the synced copy
 * of the sheet (exim_records) - run a sheet sync first if the sheet changed.
 */
const base = (process.argv[2] || process.env.EXIM_URL || "http://localhost:3995").replace(/\/+$/, "");
const key = process.env.SYNC_API_KEY;
if (!key) {
  console.error("Set SYNC_API_KEY (the app's scheduler key) first.");
  process.exit(2);
}

console.log(`Running the migration on ${base} ...`);
const res = await fetch(`${base}/api/v2/migration/run`, { method: "POST", headers: { "x-api-key": key } });
const body = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
if (!res.ok || body.error) {
  console.error(`Migration failed: ${body.error ?? res.status}`);
  process.exit(1);
}

const pad = (s, n) => String(s ?? "").padEnd(n);
const num = (s, n) => String(s ?? "").padStart(n);
console.log(`\nRun ${body.runId} finished in ${body.seconds}s\n`);
console.log(`${pad("#", 3)} ${pad("Sheet tab", 40)} ${num("source", 7)} ${num("loaded", 7)} ${num("except.", 7)} ${num("warn", 6)}  rows = loaded + exceptions`);
for (const t of body.tabs) {
  console.log(`${pad(t.no, 3)} ${pad(t.title, 40)} ${num(t.source, 7)} ${num(t.loaded, 7)} ${num(t.exceptions, 7)} ${num(t.warnings, 6)}  ${t.balanced ? "yes" : "NO"}`);
}
const tot = body.totals;
console.log(`${pad("", 3)} ${pad("Total", 40)} ${num(tot.source, 7)} ${num(tot.loaded, 7)} ${num(tot.exceptions, 7)} ${num(tot.warnings, 6)}`);
console.log(`\nAdvance licences: ${body.licences.aa} (Power BI: ${body.licences.powerBi}); EPCG: ${body.licences.epcg}`);
console.log(body.licences.explanation);
console.log("\nTop exception reasons:");
for (const r of body.topReasons.slice(0, 15)) console.log(`${num(r.rows, 6)}  ${pad(r.kind === "warning" ? "warning" : "not loaded", 10)} ${pad(r.tab, 17)} ${r.reason}`);
