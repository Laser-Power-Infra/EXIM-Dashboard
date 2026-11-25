import { requireSchedulerOrAdmin, runError } from "@/lib/v2/feeds/common";
import { setErpTabLink } from "@/lib/v2/feeds/erp";

/** Saves or clears one ERP tab's link: { tab, url }. Admin (or the scheduler key). */
export async function POST(request: Request) {
  try {
    await requireSchedulerOrAdmin(request);
    const body = (await request.json().catch(() => ({}))) as { tab?: unknown; url?: unknown };
    if (typeof body.tab !== "string") return Response.json({ ok: false, error: "tab is required." }, { status: 400 });
    const url = typeof body.url === "string" && body.url.trim() ? body.url.trim() : null;
    if (url && !/^https:\/\//i.test(url)) return Response.json({ ok: false, error: "The link must start with https://." }, { status: 400 });
    await setErpTabLink(body.tab, url);
    return Response.json({ ok: true });
  } catch (err) {
    return runError(err);
  }
}
