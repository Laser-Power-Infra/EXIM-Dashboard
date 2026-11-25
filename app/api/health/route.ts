import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

/** Used by the deploy job and the master dashboard: 200 when the app and its database answer. */
export async function GET() {
  try {
    await (await db()).query("select 1");
    return Response.json({ status: "ok" });
  } catch (err) {
    return Response.json({ status: "error", error: err instanceof Error ? err.message : String(err) }, { status: 503 });
  }
}
