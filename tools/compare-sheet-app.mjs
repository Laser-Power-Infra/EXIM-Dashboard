// Step 9: compares sheet totals with app totals, per licence and per financial year, and prints
// every mismatch. Read-only: it only calls GET /api/v2/acceptance of a running dashboard.
//
//   node tools/compare-sheet-app.mjs                       http://localhost:3000
//   node tools/compare-sheet-app.mjs https://exim.example  another address
//   node tools/compare-sheet-app.mjs --all                 print matching rows too
//   node tools/compare-sheet-app.mjs --json                the raw answer
//
// Exit code 0 when everything matches, 1 when anything differs, 2 when the API cannot be read.

const args = process.argv.slice(2);
const base = (args.find((a) => /^https?:\/\//.test(a)) ?? process.env.EXIM_DASHBOARD_URL ?? "http://localhost:3000").replace(/\/+$/, "");
const all = args.includes("--all");

const fmt = (n) => (typeof n === "number" ? n.toLocaleString("en-IN", { maximumFractionDigits: 3 }) : String(n ?? ""));
const pad = (s, n) => String(s).padEnd(n);
const lpad = (s, n) => String(s).padStart(n);

let report;
try {
  const res = await fetch(`${base}/api/v2/acceptance`, { signal: AbortSignal.timeout(180_000) });
  report = await res.json();
  if (!res.ok || !report.ok) throw new Error(report.error ?? `HTTP ${res.status}`);
} catch (err) {
  console.error(`Could not read ${base}/api/v2/acceptance: ${err.message}`);
  process.exit(2);
}
if (args.includes("--json")) {
  console.log(JSON.stringify(report, null, 2));
  process.exit(0);
}

console.log(`Go-live checks at ${report.generatedAt}: ${report.passed} of ${report.total} pass\n`);
for (const c of report.checks) {
  console.log(`${lpad(c.no, 2)}. ${c.pass === true ? "PASS" : c.pass === false ? "FAIL" : "BY HAND"}  ${c.title}\n      ${c.summary}`);
}

const lic = report.licenceTotals.filter((l) => all || !l.ok);
console.log(`\nTotals per licence: ${report.licenceTotals.length - report.licenceTotals.filter((l) => !l.ok).length} of ${report.licenceTotals.length} match`);
if (lic.length) {
  console.log(`${pad("Licence", 12)} ${lpad("FOB sheet", 16)} ${lpad("FOB app", 16)} ${lpad("CIF sheet", 16)} ${lpad("CIF app", 16)} ${lpad("Inv qty sheet", 14)} ${lpad("Inv qty app", 14)}  What differs`);
  for (const l of lic) {
    const what = [
      Math.abs(l.exportFobSheet - l.exportFobApp) > 1 && `FOB ${fmt(l.exportFobApp - l.exportFobSheet)}`,
      Math.abs(l.importCifSheet - l.importCifApp) > 1 && `CIF ${fmt(l.importCifApp - l.importCifSheet)}`,
      Math.abs(l.invQtySheet - l.invQtyApp) > 0.001 && `qty ${fmt(l.invQtyApp - l.invQtySheet)}`,
    ].filter(Boolean).join(", ") || "matches";
    console.log(`${pad(l.licence, 12)} ${lpad(fmt(l.exportFobSheet), 16)} ${lpad(fmt(l.exportFobApp), 16)} ${lpad(fmt(l.importCifSheet), 16)} ${lpad(fmt(l.importCifApp), 16)} ${lpad(fmt(l.invQtySheet), 14)} ${lpad(fmt(l.invQtyApp), 14)}  ${what}`);
  }
}

const yr = report.yearTotals.filter((y) => all || !y.ok);
console.log(`\nTotals per financial year: ${report.yearTotals.length - report.yearTotals.filter((y) => !y.ok).length} of ${report.yearTotals.length} match`);
if (yr.length) {
  console.log(`${pad("Year", 9)} ${pad("Figure", 20)} ${lpad("Sheet", 18)} ${lpad("App", 18)} ${lpad("App - sheet", 18)}`);
  for (const y of yr) console.log(`${pad(y.year, 9)} ${pad(y.metric, 20)} ${lpad(fmt(y.sheet), 18)} ${lpad(fmt(y.app), 18)} ${lpad(fmt(Math.round((y.app - y.sheet) * 100) / 100), 18)}`);
}

const bad = report.licenceTotals.some((l) => !l.ok) || report.yearTotals.some((y) => !y.ok);
process.exit(bad ? 1 : 0);
