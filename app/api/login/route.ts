import { NextResponse } from "next/server";
import { SESSION_COOKIE, checkLogin, createSession } from "@/lib/auth";

export async function POST(request: Request) {
  const form = await request.formData();
  const email = String(form.get("email") ?? "");
  const password = String(form.get("password") ?? "");
  const next = String(form.get("next") ?? "/");
  // Only ever redirect inside this site.
  const target = next.startsWith("/") && !next.startsWith("//") ? next : "/";

  if (!checkLogin(email, password)) {
    const back = new URL("/login", request.url);
    back.searchParams.set("error", "1");
    if (target !== "/") back.searchParams.set("next", target);
    return NextResponse.redirect(back, 303);
  }

  const res = NextResponse.redirect(new URL(target, request.url), 303);
  res.cookies.set(SESSION_COOKIE, createSession(email), {
    httpOnly: true,
    sameSite: "lax",
    secure: new URL(request.url).protocol === "https:",
    path: "/",
    maxAge: 7 * 24 * 60 * 60,
  });
  return res;
}
