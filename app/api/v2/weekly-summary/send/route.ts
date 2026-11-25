import { NextResponse } from "next/server";
import { isSchedulerOrAdmin } from "@/lib/v2/rules/access";
import { buildWeeklySummary } from "@/lib/v2/rules/weekly";

export const dynamic = "force-dynamic";

/**
 * Sends the weekly summary. The office notification service (notification-service) only delivers
 * Telegram and WhatsApp, not email, so the app hands the mail to a mail webhook when one is set:
 *   WEEKLY_MAIL_WEBHOOK_URL   e.g. an n8n Webhook node followed by a Gmail/SMTP node
 *   WEEKLY_MAIL_WEBHOOK_KEY   optional, sent as header x-api-key
 *   WEEKLY_MAIL_TO            optional, default puja.agarwal@laserpowerinfra.com
 * The webhook receives JSON { to, subject, html, text }. Without the webhook this answers 501 and
 * the scheduler should GET /api/v2/weekly-summary every Monday 09:00 IST and send the mail itself.
 */
export async function POST(request: Request) {
  if (!(await isSchedulerOrAdmin(request))) {
    return NextResponse.json({ error: "Send the scheduler key (x-api-key) or sign in as an admin." }, { status: 401 });
  }
  const hook = process.env.WEEKLY_MAIL_WEBHOOK_URL;
  if (!hook) {
    return NextResponse.json(
      {
        error:
          "Email sending is not set up. The notification service only sends Telegram and WhatsApp. " +
          "Either set WEEKLY_MAIL_WEBHOOK_URL (a mail webhook, e.g. n8n) or let the scheduler GET " +
          "/api/v2/weekly-summary every Monday 09:00 IST and mail the html to the `to` address.",
      },
      { status: 501 },
    );
  }
  try {
    const summary = await buildWeeklySummary();
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (process.env.WEEKLY_MAIL_WEBHOOK_KEY) headers["x-api-key"] = process.env.WEEKLY_MAIL_WEBHOOK_KEY;
    const res = await fetch(hook, {
      method: "POST",
      headers,
      body: JSON.stringify({ to: summary.to, subject: summary.subject, html: summary.html, text: summary.text }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) {
      const body = (await res.text().catch(() => "")).slice(0, 300);
      return NextResponse.json({ error: `Mail webhook answered ${res.status}${body ? `: ${body}` : ""}` }, { status: 502 });
    }
    return NextResponse.json({ ok: true, to: summary.to, subject: summary.subject, companies: summary.companies });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
