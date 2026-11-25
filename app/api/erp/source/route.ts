import { NextResponse } from "next/server";
import { siteUrl } from "@/lib/site-url";
import { feedByKey } from "@/lib/erp/feeds";
import { FeedError } from "@/lib/erp/parse";
import { csvUrl } from "@/lib/erp/source";
import { setFeedSource, syncFeed } from "@/lib/erp/store";

export const maxDuration = 120;

/** Saves or clears a feed's link from its card on /erp, then goes back there. */
export async function POST(request: Request) {
  const form = await request.formData();
  const feed = feedByKey(String(form.get("feed") ?? ""));
  const back = siteUrl(request, "/erp");
  if (!feed) {
    back.searchParams.set("error", "unknown");
    back.searchParams.set("why", "That feed does not exist.");
    return NextResponse.redirect(back, 303);
  }
  back.hash = feed.key;

  if (form.get("intent") === "clear") {
    await setFeedSource(feed, null);
    back.searchParams.set("cleared", feed.key);
    return NextResponse.redirect(back, 303);
  }

  const source = String(form.get("source_url") ?? "").trim();
  try {
    if (!source) throw new FeedError("Paste a link first.");
    csvUrl(source); // refuses anything that is not a public https link
  } catch (err) {
    back.searchParams.set("error", feed.key);
    back.searchParams.set("why", err instanceof FeedError ? err.message : "The link could not be saved.");
    return NextResponse.redirect(back, 303);
  }
  await setFeedSource(feed, source);
  // Load straight away: whether the link works is the first thing anyone wants to know.
  await syncFeed(feed);
  back.searchParams.set("saved", feed.key);
  return NextResponse.redirect(back, 303);
}
