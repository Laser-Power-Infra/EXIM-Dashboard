import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { SESSION_COOKIE, readSession } from "@/lib/auth";
import { siteUrl } from "@/lib/site-url";

const OPEN_PATHS = ["/login", "/api/login", "/signup", "/api/signup", "/api/logout"];

/**
 * Anyone may read: every page and every GET/HEAD API call is open. Changing anything (any other
 * API method) needs a login, or the scheduler key for n8n and cron.
 * The path is passed on as x-exim-path so the layout can show sign in and sign up bare.
 */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const headers = new Headers(request.headers);
  headers.set("x-exim-path", pathname);
  const pass = () => NextResponse.next({ request: { headers } });

  const reading = request.method === "GET" || request.method === "HEAD";
  if (OPEN_PATHS.includes(pathname) || !pathname.startsWith("/api/") || reading) return pass();

  // Schedulers (n8n, cron) call the API with the key instead of a login.
  const key = process.env.SYNC_API_KEY;
  if (key && request.headers.get("x-api-key") === key) return pass();

  if (readSession(request.cookies.get(SESSION_COOKIE)?.value)) return pass();

  // A plain HTML form posting here: send the person to sign in and back to the page they were on.
  if ((request.headers.get("accept") ?? "").includes("text/html")) {
    const login = siteUrl(request, "/login");
    let back = "";
    try {
      back = new URL(request.headers.get("referer") ?? "").pathname;
    } catch {}
    if (back && back !== "/" && back.startsWith("/") && !back.startsWith("//")) login.searchParams.set("next", back);
    return NextResponse.redirect(login, 303);
  }
  return NextResponse.json({ error: "Sign in to make changes." }, { status: 401 });
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
