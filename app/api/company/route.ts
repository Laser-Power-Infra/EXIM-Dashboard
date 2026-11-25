import { NextResponse } from "next/server";
import { siteUrl } from "@/lib/site-url";
import { db } from "@/lib/db";

/** Saves a company's name and IEC from the settings page. */
export async function POST(request: Request) {
  const form = await request.formData();
  const code = String(form.get("code") ?? "");
  const name = String(form.get("name") ?? "").trim();
  const iec = String(form.get("iec") ?? "").trim().toUpperCase();
  const back = siteUrl(request, "/settings");

  if (!name || (iec && !/^[A-Z0-9]{10}$/.test(iec))) {
    back.searchParams.set("error", code);
    return NextResponse.redirect(back, 303);
  }
  const pool = await db();
  await pool.query("UPDATE companies SET name = $2, iec = $3 WHERE code = $1", [code, name, iec]);
  back.searchParams.set("saved", code);
  return NextResponse.redirect(back, 303);
}
