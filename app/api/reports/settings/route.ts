import { NextResponse } from "next/server";
import { APPLICATION_FOLDER_KEY, saveSetting } from "@/lib/documents";
import { cleanHttpsUrl } from "@/lib/reports";

/** Saves or clears the link of the APPLICATION NUMBER Drive folder, from /reports/documents. */
export async function POST(request: Request) {
  const form = await request.formData();
  const url = cleanHttpsUrl(String(form.get("url") ?? ""));
  const back = new URL("/reports/documents", request.url);

  if (url === null) {
    back.searchParams.set("error", "1");
    return NextResponse.redirect(back, 303);
  }
  await saveSetting(APPLICATION_FOLDER_KEY, url);
  back.searchParams.set(url ? "saved" : "cleared", "1");
  return NextResponse.redirect(back, 303);
}
