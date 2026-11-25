import { NextResponse } from "next/server";
import { companyParam } from "@/lib/v2/rules/access";
import { getDashboard } from "@/lib/v2/rules/dashboard";

export const dynamic = "force-dynamic";

/** The company dashboard's figures as JSON: GET /api/v2/dashboard?company=LASER|GMD|DAILMER|ALL */
export async function GET(request: Request) {
  let company: string;
  try {
    company = await companyParam(request);
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 400 });
  }
  try {
    return NextResponse.json(await getDashboard(company));
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
