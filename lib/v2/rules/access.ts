import { timingSafeEqual } from "node:crypto";
import { currentUser } from "@/lib/v2/roles";
import { getCompanies } from "@/lib/queries";
import { ALL } from "./common";

/** Scheduler key (x-api-key = SYNC_API_KEY) or a signed-in admin. */
export async function isSchedulerOrAdmin(request: Request): Promise<boolean> {
  const key = process.env.SYNC_API_KEY;
  const sent = request.headers.get("x-api-key");
  if (key && sent) {
    const a = Buffer.from(key);
    const b = Buffer.from(sent);
    if (a.length === b.length && timingSafeEqual(a, b)) return true;
  }
  const user = await currentUser();
  return !!user.email && user.roles.includes("admin");
}

/** ?company=LASER|GMD|DAILMER|ALL (default ALL). Throws on an unknown code. */
export async function companyParam(request: Request): Promise<string> {
  const asked = (new URL(request.url).searchParams.get("company") ?? ALL).trim().toUpperCase();
  if (asked === ALL || asked === "") return ALL;
  const companies = await getCompanies();
  const found = companies.find((c) => c.code.toUpperCase() === asked);
  if (!found) throw new Error(`Unknown company. Use ${[...companies.map((c) => c.code), ALL].join(", ")}.`);
  return found.code;
}
