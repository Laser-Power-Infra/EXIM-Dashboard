import { NextResponse } from "next/server";
import { siteUrl } from "@/lib/site-url";
import { SESSION_COOKIE } from "@/lib/auth";

export async function POST(request: Request) {
  const res = NextResponse.redirect(siteUrl(request, "/login"), 303);
  res.cookies.delete(SESSION_COOKIE);
  return res;
}
