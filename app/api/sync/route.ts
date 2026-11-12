import { NextResponse } from "next/server";
import { getSessionEmail } from "@/lib/queries";
import { syncAll } from "@/lib/sync";

// Reads 26 tabs from Google; allow it time.
export const maxDuration = 300;

/** Called by the Sync button (session) or a scheduler (x-api-key, checked in proxy.ts). */
export async function POST() {
  try {
    const email = await getSessionEmail();
    const results = await syncAll(email ?? "scheduler");
    return NextResponse.json({ ok: results.every((r) => r.ok), results });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Sync failed" },
      { status: 500 },
    );
  }
}
