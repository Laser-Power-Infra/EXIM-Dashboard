// Records what the open portal pages look like, so a scraper can be written
// from the real page instead of a guess. Read-only: it lists headings, table
// headers with two sample rows, and the links and buttons on the page. It does
// not read form fields, cookies or storage, and it clicks nothing.
//
//   node collect.mjs --probe
//
// Open the page you want recorded (for example the bill of entry list) in the
// logged-in browser first. One file per open portal tab is written to probe-output/.

import { mkdir, writeFile } from "node:fs/promises";
import { listTabs, Page } from "./cdp.mjs";
import { PORTAL_HOSTS } from "./scrapers/index.mjs";

export const SNAPSHOT = `(() => {
  const text = (el) => (el.innerText || el.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 120);
  const tables = [...document.querySelectorAll("table")]
    .map((t) => {
      const rows = [...t.rows].map((r) => [...r.cells].map(text));
      return { id: t.id, className: t.className, rowCount: rows.length, header: rows[0] || [], sample: rows.slice(1, 3) };
    })
    .filter((t) => t.rowCount > 0);
  const grids = [...document.querySelectorAll("mat-table, [role=grid], [role=table], .ag-root, .p-datatable")].map((g) => ({
    tag: g.tagName.toLowerCase(),
    className: g.className,
    headers: [...g.querySelectorAll("[role=columnheader], mat-header-cell, th")].map(text),
    rowCount: g.querySelectorAll("[role=row], mat-row, tr").length,
  }));
  const clickables = [...document.querySelectorAll("a, button, [onclick], [role=button], [role=tab], [routerlink]")]
    .map((el) => ({
      tag: el.tagName.toLowerCase(),
      text: text(el),
      id: el.id,
      className: String(el.className).slice(0, 80),
      href: el.getAttribute("href") || "",
      onclick: (el.getAttribute("onclick") || "").slice(0, 200),
      route: el.getAttribute("routerlink") || "",
    }))
    .filter((c) => c.text || c.onclick)
    .slice(0, 500);
  const headings = [...document.querySelectorAll("h1, h2, h3, h4, h5, h6, legend, .card-header, mat-card-title")]
    .map(text)
    .filter(Boolean)
    .slice(0, 100);
  const frames = [...document.querySelectorAll("iframe")].map((f) => f.getAttribute("src") || "");
  return { url: location.href, title: document.title, headings, tables, grids, clickables, frames };
})()`;

/** Session identifiers sometimes ride in addresses; they have no place in a file. */
const scrub = (value) =>
  typeof value === "string"
    ? value.replace(/((?:_csrf|csrf|token|sid|jsessionid|auth)[a-z_]*=)[^&'"\s)]*/gi, "$1…")
    : Array.isArray(value)
      ? value.map(scrub)
      : value && typeof value === "object"
        ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, scrub(v)]))
        : value;

export async function runProbe(chromeUrl, log) {
  const tabs = (await listTabs(chromeUrl)).filter((t) => {
    try {
      return PORTAL_HOSTS.some((h) => new URL(t.url).hostname.endsWith(h));
    } catch {
      return false;
    }
  });
  if (!tabs.length) {
    log(`No DGFT or ICEGATE tab is open in the browser at ${chromeUrl}. Open the page to record, then run again.`);
    return 1;
  }

  const dir = new URL("./probe-output/", import.meta.url);
  await mkdir(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");

  for (const [i, tab] of tabs.entries()) {
    const page = await Page.attach(tab);
    try {
      const snap = scrub(await page.evaluate(SNAPSHOT));
      const host = new URL(tab.url).hostname.replace(/^www\./, "");
      const file = new URL(`${host}-${stamp}-${i + 1}.json`, dir);
      await writeFile(file, JSON.stringify(snap, null, 2));
      log(`${snap.url}`);
      log(`  ${snap.tables.length} table(s), ${snap.grids.length} grid(s), ${snap.clickables.length} link(s)/button(s) -> probe-output/${host}-${stamp}-${i + 1}.json`);
      for (const t of snap.tables) log(`  table (${t.rowCount} rows): ${t.header.join(" | ")}`);
    } finally {
      page.close();
    }
  }
  return 0;
}
