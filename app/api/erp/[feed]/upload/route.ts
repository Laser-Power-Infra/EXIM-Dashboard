import { NextResponse } from "next/server";
import { feedByKey } from "@/lib/erp/feeds";
import { MAX_BYTES } from "@/lib/erp/source";
import { uploadFeed } from "@/lib/erp/store";

/**
 * A manual load: the request body is the CSV itself, for example
 *   curl -H "x-api-key: ..." --data-binary @grn.csv https://host/api/erp/grn/upload
 * It replaces the feed's rows, exactly as a sync from the link does.
 */
export async function POST(request: Request, { params }: { params: Promise<{ feed: string }> }) {
  const feed = feedByKey((await params).feed);
  if (!feed) return NextResponse.json({ error: "No such feed" }, { status: 404 });
  try {
    if (Number(request.headers.get("content-length") ?? 0) > MAX_BYTES) {
      return NextResponse.json({ error: "The file is larger than 25 MB." }, { status: 413 });
    }
    const text = await request.text();
    if (text.length > MAX_BYTES) {
      return NextResponse.json({ error: "The file is larger than 25 MB." }, { status: 413 });
    }
    const result = await uploadFeed(feed, text);
    return NextResponse.json(result, { status: result.ok ? 200 : 422 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Upload failed" },
      { status: 500 },
    );
  }
}
