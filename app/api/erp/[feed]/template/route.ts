import { NextResponse } from "next/server";
import { toCsv } from "@/lib/csv";
import { feedByKey, feedHeader } from "@/lib/erp/feeds";

/** The feed's header row as a CSV file, to start the sheet from. */
export async function GET(_request: Request, { params }: { params: Promise<{ feed: string }> }) {
  const feed = feedByKey((await params).feed);
  if (!feed) return NextResponse.json({ error: "No such feed" }, { status: 404 });
  return new NextResponse(toCsv([feedHeader(feed)]) + "\r\n", {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="erp-${feed.key}-template.csv"`,
    },
  });
}
