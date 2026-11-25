import { healthResponse } from "@/lib/health";

export const dynamic = "force-dynamic";

/** GET /health — same as /api/health; this is the path the master dashboard checks. */
export function GET() {
  return healthResponse();
}
