import { errorResponse, requirePermission } from "@/lib/v2/roles";
import { runMigration } from "@/lib/v2/migrate/run";

// Reads ~15,000 synced sheet rows and writes them in one transaction.
export const maxDuration = 300;

/**
 * Runs the sheet migration (Step 3). Admin only, or the scheduler key (x-api-key = SYNC_API_KEY)
 * for tools/migrate-v2.mjs. Answers with the per-tab counts.
 */
export async function POST(request: Request) {
  try {
    const key = process.env.SYNC_API_KEY;
    const byKey = !!key && request.headers.get("x-api-key") === key;
    const email = byKey ? "migration-cli" : (await requirePermission("runMigration")).email;
    const result = await runMigration(email);
    return Response.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
