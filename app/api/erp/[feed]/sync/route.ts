import { NextResponse } from "next/server";
import { feedByKey } from "@/lib/erp/feeds";
import { syncFeed } from "@/lib/erp/store";

export const maxDuration = 120;

/** Reloads one feed from its saved link. */
export async function POST(_request: Request, { params }: { params: Promise<{ feed: string }> }) {
  const feed = feedByKey((await params).feed);
  if (!feed) return NextResponse.json({ error: "No such feed" }, { status: 404 });
  try {
    const result = await syncFeed(feed);
    return NextResponse.json(result, { status: result.ok ? 200 : 422 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Sync failed" },
      { status: 500 },
    );
  }
}
