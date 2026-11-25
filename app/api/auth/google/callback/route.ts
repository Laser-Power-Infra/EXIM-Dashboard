import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { SESSION_COOKIE, createSession } from "@/lib/auth";
import { OAUTH_COOKIE, ensureGoogleUser, googleEmail, googleEnabled } from "@/lib/google-auth";
import { siteUrl } from "@/lib/site-url";

export const dynamic = "force-dynamic";

function same(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Google sends the person back here with a code; check the state, get the email, sign in. */
export async function GET(request: NextRequest) {
  const fail = (error: string) => {
    const back = siteUrl(request, "/login");
    back.searchParams.set("error", error);
    const res = NextResponse.redirect(back, 303);
    res.cookies.delete({ name: OAUTH_COOKIE, path: "/api/auth/google" });
    return res;
  };
  if (!googleEnabled()) return fail("google_off");

  const params = request.nextUrl.searchParams;
  const code = params.get("code");
  const state = params.get("state") ?? "";
  const saved = request.cookies.get(OAUTH_COOKIE)?.value ?? "";
  const bar = saved.indexOf("|");
  const savedState = bar > 0 ? saved.slice(0, bar) : "";
  const next = bar > 0 ? saved.slice(bar + 1) : "/";
  if (params.get("error") === "access_denied") return fail("google_cancel");
  if (!code || !savedState || !same(state, savedState)) return fail("google");

  let result;
  try {
    result = await googleEmail(request, code);
  } catch {
    return fail("google");
  }
  if (!result.ok) return fail(result.error === "google" ? "google" : `google_${result.error}`);
  await ensureGoogleUser(result.email, result.name);

  const dest = siteUrl(request, next.startsWith("/") && !next.startsWith("//") ? next : "/");
  const res = NextResponse.redirect(dest, 303);
  res.cookies.delete({ name: OAUTH_COOKIE, path: "/api/auth/google" });
  res.cookies.set(SESSION_COOKIE, createSession(result.email), {
    httpOnly: true,
    sameSite: "lax",
    secure: dest.protocol === "https:",
    path: "/",
    maxAge: 7 * 24 * 60 * 60,
  });
  return res;
}
