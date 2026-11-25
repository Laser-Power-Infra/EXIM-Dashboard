import { NextResponse } from "next/server";
import { SESSION_COOKIE, createSession } from "@/lib/auth";
import { createUser } from "@/lib/users";
import { siteUrl } from "@/lib/site-url";

export async function POST(request: Request) {
  const form = await request.formData();
  const result = await createUser(
    String(form.get("email") ?? ""),
    String(form.get("name") ?? ""),
    String(form.get("password") ?? ""),
    String(form.get("confirm") ?? ""),
  );

  if (!result.ok) {
    const back = siteUrl(request, "/signup");
    back.searchParams.set("error", result.error);
    return NextResponse.redirect(back, 303);
  }

  // Signed in straight away.
  const dest = siteUrl(request, "/");
  const res = NextResponse.redirect(dest, 303);
  res.cookies.set(SESSION_COOKIE, createSession(result.email), {
    httpOnly: true,
    sameSite: "lax",
    secure: dest.protocol === "https:",
    path: "/",
    maxAge: 7 * 24 * 60 * 60,
  });
  return res;
}
