import { createHmac, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE = "exim_session";
export const COMPANY_COOKIE = "exim_company";

const secret = () => {
  const s = process.env.SESSION_SECRET;
  if (!s) throw new Error("SESSION_SECRET is not set");
  return s;
};

const sign = (value: string) => createHmac("sha256", secret()).update(value).digest("hex");

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** EXIM_USERS is "email:password,email:password". */
export function checkLogin(email: string, password: string): boolean {
  const wanted = email.trim().toLowerCase();
  for (const pair of (process.env.EXIM_USERS ?? "").split(",")) {
    const at = pair.indexOf(":");
    if (at < 1) continue;
    const user = pair.slice(0, at).trim().toLowerCase();
    if (user === wanted && safeEqual(pair.slice(at + 1), password)) return true;
  }
  return false;
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export function createSession(email: string): string {
  const body = `${email.trim().toLowerCase()}|${Date.now() + WEEK_MS}`;
  return `${Buffer.from(body).toString("base64url")}.${sign(body)}`;
}

/** The signed-in email, or null when the cookie is missing, forged or expired. */
export function readSession(token: string | undefined): string | null {
  if (!token) return null;
  const dot = token.lastIndexOf(".");
  if (dot < 1) return null;
  const body = Buffer.from(token.slice(0, dot), "base64url").toString();
  if (!safeEqual(sign(body), token.slice(dot + 1))) return null;
  const [email, expires] = body.split("|");
  return Number(expires) > Date.now() ? email : null;
}
