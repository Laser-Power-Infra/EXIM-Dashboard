import { db } from "@/lib/db";

/**
 * Health for the deploy job and the master dashboard (http://192.168.1.190:7777).
 * 200 when the app and its database answer, 503 otherwise. `lastSync` (the last successful sheet
 * sync) is shown by the master dashboard next to the service.
 */
export async function healthResponse(): Promise<Response> {
  const started = Date.now();
  try {
    const { rows } = await (await db()).query<{ last: Date | null }>(
      "select max(finished_at) as last from sync_log where ok",
    );
    return Response.json(
      {
        status: "ok",
        service: "exim-dashboard",
        database: "ok",
        lastSync: rows[0]?.last ? new Date(rows[0].last).toISOString() : null,
        uptimeSeconds: Math.round(process.uptime()),
        responseMs: Date.now() - started,
        time: new Date().toISOString(),
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (err) {
    return Response.json(
      {
        status: "error",
        service: "exim-dashboard",
        database: "down",
        error: err instanceof Error ? err.message : String(err),
        time: new Date().toISOString(),
      },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }
}
