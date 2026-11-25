import { NextResponse } from "next/server";
import { SESSION_COOKIE, createSession } from "@/lib/auth";
import { verifyLogin } from "@/lib/users";
import { siteUrl } from "@/lib/site-url";

export async function POST(request: Request) {
  const form = await request.formData();
  const email = String(form.get("email") ?? "");
  const password = String(form.get("password") ?? "");
  const next = String(form.get("next") ?? "/");
  // Only ever redirect inside this site.
  const target = next.startsWith("/") && !next.startsWith("//") ? next : "/";

  if (!(await verifyLogin(email, password))) {
    const back = siteUrl(request, "/login");
    back.searchParams.set("error", "1");
    if (target !== "/") back.searchParams.set("next", target);
    return NextResponse.redirect(back, 303);
  }

  const dest = siteUrl(request, target);
  const res = NextResponse.redirect(dest, 303);
  res.cookies.set(SESSION_COOKIE, createSession(email), {
    httpOnly: true,
    sameSite: "lax",
    secure: dest.protocol === "https:",
    path: "/",
    maxAge: 7 * 24 * 60 * 60,
  });
  return res;
}
