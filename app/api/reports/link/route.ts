import { NextResponse } from "next/server";
import { getSessionEmail } from "@/lib/queries";
import { cleanHttpsUrl, saveReportUrl } from "@/lib/reports";

/** Saves or clears the Power BI link of one report, from the /reports page. */
export async function POST(request: Request) {
  const form = await request.formData();
  const key = String(form.get("key") ?? "");
  const url = cleanHttpsUrl(String(form.get("url") ?? ""));
  const back = new URL("/reports", request.url);

  if (url === null || !(await saveReportUrl(key, url, await getSessionEmail()))) {
    back.searchParams.set("error", key);
    return NextResponse.redirect(back, 303);
  }
  back.searchParams.set(url ? "saved" : "cleared", key);
  return NextResponse.redirect(back, 303);
}
