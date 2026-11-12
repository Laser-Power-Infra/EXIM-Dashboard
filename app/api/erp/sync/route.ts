import { NextResponse } from "next/server";
import { syncAllFeeds } from "@/lib/erp/store";

export const maxDuration = 300;

/** Reloads every feed that has a link. Called by a scheduler (x-api-key, checked in proxy.ts) or a session. */
export async function POST() {
  try {
    const results = await syncAllFeeds();
    return NextResponse.json({ ok: results.every((r) => r.ok), results });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "ERP sync failed" },
      { status: 500 },
    );
  }
}
