import { healthResponse } from "@/lib/health";

export const dynamic = "force-dynamic";

/** GET /api/health — used by the deploy job. */
export function GET() {
  return healthResponse();
}
