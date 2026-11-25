import { BAND_LABELS, type Alert } from "./alerts";
import { pool, showDate, showDaysLeft, showNum, type Queryable } from "./common";
import { getDashboard, type Dashboard } from "./dashboard";

/** Section 6: weekly summary mail, every Monday, all three companies. */
export const WEEKLY_MAIL_TO = "puja.agarwal@laserpowerinfra.com";

export interface WeeklySummary {
  to: string;
  subject: string;
  html: string;
  text: string;
  generatedAt: string;
  companies: { code: string; name: string; overdue: number; due30: number; due60: number; action: number; pending: number; awaitingCheck: number }[];
}

/** Alerts listed per company in the mail (the dashboard has the full list). */
const MAIL_ALERTS = 25;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function siteBase(): string {
  return (process.env.PUBLIC_SITE_URL ?? process.env.SITE_URL ?? "").replace(/\/+$/, "");
}

const cell = "padding:4px 8px;border:1px solid #e2e8f0;font-size:13px;vertical-align:top";
const head = `${cell};background:#f1f5f9;text-align:left`;

function alertRowsHtml(alerts: Alert[], base: string): string {
  return alerts
    .map((a) => {
      const ref = base ? `<a href="${esc(base + a.link)}">${esc(a.ref)}</a>` : esc(a.ref);
      const colour = a.band === "overdue" ? "#b91c1c" : a.band === "30" ? "#b45309" : "#334155";
      return `<tr><td style="${cell};color:${colour}">${esc(a.due_on ? showDate(a.due_on) : "No date")}<br><small>${esc(showDaysLeft(a.days_left))}</small></td>` +
        `<td style="${cell}">${esc(a.subject)}</td><td style="${cell}">${ref}</td>` +
        `<td style="${cell}">${esc(a.title)}${a.detail ? `<br><small style="color:#64748b">${esc(a.detail)}</small>` : ""}</td></tr>`;
    })
    .join("");
}

function companyHtml(name: string, d: Dashboard, base: string): string {
  const c = d.alertCounts;
  const tile = (label: string, value: string, colour = "#0f172a") =>
    `<td style="padding:6px 12px;border:1px solid #e2e8f0"><div style="font-size:20px;font-weight:600;color:${colour}">${value}</div><div style="font-size:12px;color:#64748b">${esc(label)}</div></td>`;
  const listed = d.alerts.slice(0, MAIL_ALERTS);
  const benefits = d.benefits
    .map((b) => `<tr><td style="${cell}">${b.benefit === "DRAWBACK" ? "Duty drawback" : "RoDTEP"}</td>` +
      `<td style="${cell};text-align:right">${b.pending_to_claim}</td><td style="${cell};text-align:right">${b.claimed}</td>` +
      `<td style="${cell};text-align:right">${b.sanctioned} (₹${showNum(b.sanctioned_amount)})</td>` +
      `<td style="${cell};text-align:right">${b.credited} (₹${showNum(b.credited_amount)})</td></tr>`)
    .join("");
  const activeLicences = d.licences.filter((l) => !l.is_final);
  return `
  <h2 style="font-size:17px;margin:24px 0 8px">${esc(name)}</h2>
  <table style="border-collapse:collapse"><tr>
    ${tile("Overdue", String(c.overdue), c.overdue ? "#b91c1c" : "#94a3b8")}
    ${tile("Due in 30 days", String(c["30"]), c["30"] ? "#b45309" : "#94a3b8")}
    ${tile("Due in 31-60 days", String(c["60"]))}
    ${tile("To do now", String(c.action))}
    ${tile("Pending entry", String(d.pending.total))}
    ${tile("Awaiting check", String(d.awaitingCheckTotal))}
  </tr></table>
  ${listed.length
    ? `<h3 style="font-size:14px;margin:14px 0 6px">Due and overdue${d.alerts.length > listed.length ? ` (first ${listed.length} of ${d.alerts.length})` : ""}</h3>
       <table style="border-collapse:collapse;width:100%"><tr><th style="${head}">Due</th><th style="${head}">Subject</th><th style="${head}">Ref</th><th style="${head}">What</th></tr>${alertRowsHtml(listed, base)}</table>`
    : `<p style="font-size:13px;color:#64748b">Nothing overdue or due in the next 60 days.</p>`}
  <h3 style="font-size:14px;margin:14px 0 6px">Benefits</h3>
  <table style="border-collapse:collapse"><tr><th style="${head}">Benefit</th><th style="${head}">Pending to claim (SBs)</th><th style="${head}">Claimed</th><th style="${head}">Sanctioned</th><th style="${head}">Credited</th></tr>${benefits}</table>
  <p style="font-size:13px">Scrip balance ₹${showNum(d.scripBalance)} on ${d.scrips.length} scrip(s); ${d.scripsExpiringIn60} expiring in 60 days.
     BRC open: ${d.brc.open} (${d.brc.overdue} overdue${d.brc.due_amount_by_currency.length ? `; ${d.brc.due_amount_by_currency.map((x) => `${x.currency} ${showNum(x.amount)}`).join(", ")}` : ""}).</p>
  <p style="font-size:13px">Licences open: ${activeLicences.length} (${activeLicences.filter((l) => l.eo_complete).length} with export obligation met).
     ${d.uncheckedAlertCounts.overdue + d.uncheckedAlertCounts["30"] ? `<b>${d.uncheckedAlertCounts.overdue + d.uncheckedAlertCounts["30"]} more deadline(s) within 30 days are on records awaiting check.</b>` : ""}</p>`;
}

function companyText(name: string, d: Dashboard): string {
  const c = d.alertCounts;
  const lines = [
    `== ${name} ==`,
    `Overdue ${c.overdue} · due in 30 days ${c["30"]} · due in 31-60 days ${c["60"]} · to do now ${c.action}`,
    `Pending entry ${d.pending.total} · awaiting check ${d.awaitingCheckTotal}`,
    ...d.alerts.slice(0, MAIL_ALERTS).map(
      (a) => `- ${a.due_on ? showDate(a.due_on) : "No date"} (${a.band === "action" ? BAND_LABELS.action : showDaysLeft(a.days_left)}) ${a.subject} ${a.ref}: ${a.title}${a.detail ? ` (${a.detail})` : ""}`,
    ),
    ...d.benefits.map(
      (b) => `${b.benefit === "DRAWBACK" ? "Drawback" : "RoDTEP"}: pending to claim ${b.pending_to_claim}, claimed ${b.claimed}, sanctioned ${b.sanctioned} (Rs ${showNum(b.sanctioned_amount)}), credited ${b.credited} (Rs ${showNum(b.credited_amount)})`,
    ),
    `Scrip balance Rs ${showNum(d.scripBalance)}; ${d.scripsExpiringIn60} expiring in 60 days. BRC open ${d.brc.open}, overdue ${d.brc.overdue}.`,
  ];
  return lines.join("\n");
}

export async function buildWeeklySummary(q?: Queryable): Promise<WeeklySummary> {
  const c = await pool(q);
  const companies = (await c.query<{ code: string; name: string }>("SELECT code, name FROM companies ORDER BY sort, code")).rows;
  const dashboards = await Promise.all(companies.map((co) => getDashboard(co.code, c)));
  const base = siteBase();
  const today = (await c.query<{ d: string }>("SELECT to_char(v2_today(), 'YYYY-MM-DD') AS d")).rows[0].d;
  const total = (k: "overdue" | "30") => dashboards.reduce((s, d) => s + d.alertCounts[k], 0);
  const subject = `EXIM weekly summary ${showDate(today)}: ${total("overdue")} overdue, ${total("30")} due in 30 days`;

  const html = `<!doctype html><html><body style="font-family:Arial,Helvetica,sans-serif;color:#0f172a">
  <h1 style="font-size:19px;margin:0 0 4px">EXIM weekly summary</h1>
  <p style="font-size:13px;color:#64748b;margin:0">${esc(showDate(today))} · Laser, GMD and Dailmer · only checked records are counted.${base ? ` <a href="${esc(base)}/app">Open the dashboard</a>` : ""}</p>
  ${companies.map((co, i) => companyHtml(`${co.code} · ${co.name}`, dashboards[i], base)).join("")}
  <p style="font-size:12px;color:#94a3b8;margin-top:24px">Time limits come from M7 settings. Sent automatically every Monday.</p>
  </body></html>`;

  const text = [
    `EXIM weekly summary ${showDate(today)} (only checked records are counted)`,
    ...companies.map((co, i) => companyText(`${co.code} · ${co.name}`, dashboards[i])),
    base ? `Dashboard: ${base}/app` : "",
  ].filter(Boolean).join("\n\n");

  return {
    to: process.env.WEEKLY_MAIL_TO || WEEKLY_MAIL_TO,
    subject,
    html,
    text,
    generatedAt: new Date().toISOString(),
    companies: companies.map((co, i) => ({
      code: co.code,
      name: co.name,
      overdue: dashboards[i].alertCounts.overdue,
      due30: dashboards[i].alertCounts["30"],
      due60: dashboards[i].alertCounts["60"],
      action: dashboards[i].alertCounts.action,
      pending: dashboards[i].pending.total,
      awaitingCheck: dashboards[i].awaitingCheckTotal,
    })),
  };
}
