import { NextResponse } from "next/server";
import { OAUTH_COOKIE, authorizeUrl, googleEnabled, newState } from "@/lib/google-auth";
import { siteUrl } from "@/lib/site-url";

export const dynamic = "force-dynamic";

/** Starts "Sign in with Google": remembers a one-time state and where to go after, then sends the person to Google. */
export function GET(request: Request) {
  if (!googleEnabled()) {
    const back = siteUrl(request, "/login");
    back.searchParams.set("error", "google_off");
    return NextResponse.redirect(back, 303);
  }
  const raw = new URL(request.url).searchParams.get("next") ?? "/";
  const next = raw.startsWith("/") && !raw.startsWith("//") ? raw : "/";
  const state = newState();
  const res = NextResponse.redirect(authorizeUrl(request, state), 303);
  res.cookies.set(OAUTH_COOKIE, `${state}|${next}`, {
    httpOnly: true,
    sameSite: "lax",
    secure: siteUrl(request, "/").protocol === "https:",
    path: "/api/auth/google",
    maxAge: 10 * 60,
  });
  return res;
}
