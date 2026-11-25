import { randomBytes } from "node:crypto";
import { db } from "./db";
import { signupAllowed } from "./users";
import { siteUrl } from "./site-url";

/**
 * "Sign in with Google" (OAuth 2.0 code flow, no library). On only when GOOGLE_CLIENT_ID and
 * GOOGLE_CLIENT_SECRET are set. Google accepts only https domains or localhost as the redirect,
 * so register <site>/api/auth/google/callback in the Google Cloud OAuth client, e.g.
 * https://exim.gmdalui.co.in/api/auth/google/callback. GOOGLE_REDIRECT_URI overrides the address
 * worked out from the request (useful behind a proxy). EXIM_SIGNUP_DOMAINS limits Google sign-in
 * to the same domains as /signup.
 */
export const OAUTH_COOKIE = "exim_oauth";

export function googleEnabled(): boolean {
  return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

/** Google never accepts a private address (192.168.x.x) as the return address; only https domains and localhost. */
const PUBLIC_REDIRECT = "https://exim.gmdalui.co.in/api/auth/google/callback";

function isPrivateHost(host: string): boolean {
  return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host);
}

export function redirectUri(request: Request): string {
  if (process.env.GOOGLE_REDIRECT_URI) return process.env.GOOGLE_REDIRECT_URI;
  const own = siteUrl(request, "/api/auth/google/callback");
  if (own.hostname === "localhost") return own.toString();
  // Through Cloudflare the app sees http and its own port; Google is registered with plain https.
  if (own.hostname === new URL(PUBLIC_REDIRECT).hostname) return PUBLIC_REDIRECT;
  return isPrivateHost(own.hostname) || own.protocol !== "https:" ? PUBLIC_REDIRECT : own.toString();
}

/**
 * Where sign-in has to start so the one-time cookie is on the same site Google returns to.
 * Null when the person is already there; otherwise e.g. https://exim.gmdalui.co.in.
 */
export function signInOrigin(request: Request): string | null {
  const target = new URL(redirectUri(request));
  return siteUrl(request, "/").hostname === target.hostname ? null : target.origin;
}

export function newState(): string {
  return randomBytes(24).toString("base64url");
}

export function authorizeUrl(request: Request, state: string): string {
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", process.env.GOOGLE_CLIENT_ID!);
  url.searchParams.set("redirect_uri", redirectUri(request));
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "openid email profile");
  url.searchParams.set("state", state);
  url.searchParams.set("prompt", "select_account");
  const domains = (process.env.EXIM_SIGNUP_DOMAINS ?? "").split(",").map((d) => d.trim()).filter(Boolean);
  if (domains.length === 1) url.searchParams.set("hd", domains[0].replace(/^@/, ""));
  return url.toString();
}

export type GoogleError = "google" | "unverified" | "domain";

/**
 * Swap the code for the ID token. The token comes straight from Google's token endpoint over
 * TLS, so (per OpenID Connect) its signature need not be checked again; the claims still are.
 */
export async function googleEmail(
  request: Request,
  code: string,
): Promise<{ ok: true; email: string; name: string } | { ok: false; error: GoogleError }> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: process.env.GOOGLE_CLIENT_ID!,
      client_secret: process.env.GOOGLE_CLIENT_SECRET!,
      redirect_uri: redirectUri(request),
      grant_type: "authorization_code",
    }),
    cache: "no-store",
  });
  if (!res.ok) return { ok: false, error: "google" };
  const { id_token } = (await res.json()) as { id_token?: string };
  const part = id_token?.split(".")[1];
  if (!part) return { ok: false, error: "google" };

  let claims: { aud?: string; iss?: string; exp?: number; email?: string; email_verified?: boolean; name?: string };
  try {
    claims = JSON.parse(Buffer.from(part, "base64url").toString());
  } catch {
    return { ok: false, error: "google" };
  }
  const issOk = claims.iss === "https://accounts.google.com" || claims.iss === "accounts.google.com";
  if (claims.aud !== process.env.GOOGLE_CLIENT_ID || !issOk || !claims.exp || claims.exp * 1000 < Date.now()) {
    return { ok: false, error: "google" };
  }
  const email = (claims.email ?? "").trim().toLowerCase();
  if (!email || claims.email_verified !== true) return { ok: false, error: "unverified" };
  if (!signupAllowed(email)) return { ok: false, error: "domain" };
  return { ok: true, email, name: (claims.name ?? "").slice(0, 120) };
}

/**
 * First Google sign-in makes the account (role: viewer until an admin gives one). The stored
 * hash is not a scrypt hash, so nobody can sign in to it with a password; an existing
 * password account keeps its password.
 */
export async function ensureGoogleUser(email: string, name: string): Promise<void> {
  const pool = await db();
  await pool.query(
    `INSERT INTO exim_users (email, name, password_hash) VALUES ($1, $2, 'google')
     ON CONFLICT (email) DO UPDATE SET name = CASE WHEN exim_users.name = '' THEN EXCLUDED.name ELSE exim_users.name END`,
    [email, name],
  );
}
