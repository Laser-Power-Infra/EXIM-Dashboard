import { randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { db } from "./db";
import { checkLogin } from "./auth";

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString("hex")}$${key.toString("hex")}`;
}

async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [algo, salt, hash] = stored.split("$");
  if (algo !== "scrypt" || !salt || !hash) return false;
  const want = Buffer.from(hash, "hex");
  const got = await scrypt(password, Buffer.from(salt, "hex"), want.length);
  return got.length === want.length && timingSafeEqual(got, want);
}

/**
 * EXIM_SIGNUP_DOMAINS is "laserpowerinfra.com,example.com". Set, only those email domains may
 * make an account; unset, anyone who can reach the site can.
 */
export function signupAllowed(email: string): boolean {
  const domains = (process.env.EXIM_SIGNUP_DOMAINS ?? "")
    .split(",")
    .map((d) => d.trim().toLowerCase().replace(/^@/, ""))
    .filter(Boolean);
  if (domains.length === 0) return true;
  return domains.includes(email.split("@")[1] ?? "");
}

export type SignupError = "invalid" | "short" | "mismatch" | "domain" | "exists";

export async function createUser(
  rawEmail: string,
  name: string,
  password: string,
  confirm: string,
): Promise<{ ok: true; email: string } | { ok: false; error: SignupError }> {
  const email = rawEmail.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, error: "invalid" };
  if (password.length < 8) return { ok: false, error: "short" };
  if (password !== confirm) return { ok: false, error: "mismatch" };
  if (!signupAllowed(email)) return { ok: false, error: "domain" };

  // An EXIM_USERS login already owns this email.
  const envUsers = (process.env.EXIM_USERS ?? "")
    .split(",")
    .map((p) => p.split(":")[0].trim().toLowerCase());
  if (envUsers.includes(email)) return { ok: false, error: "exists" };

  const pool = await db();
  const res = await pool.query(
    `INSERT INTO exim_users (email, name, password_hash) VALUES ($1, $2, $3)
     ON CONFLICT (email) DO NOTHING`,
    [email, name.trim().slice(0, 120), await hashPassword(password)],
  );
  if (res.rowCount === 0) return { ok: false, error: "exists" };
  return { ok: true, email };
}

/** True for an EXIM_USERS login or an account made on /signup. */
export async function verifyLogin(rawEmail: string, password: string): Promise<boolean> {
  if (checkLogin(rawEmail, password)) return true;
  const email = rawEmail.trim().toLowerCase();
  const pool = await db();
  const { rows } = await pool.query<{ password_hash: string }>(
    "SELECT password_hash FROM exim_users WHERE email = $1",
    [email],
  );
  return rows.length > 0 && verifyPassword(password, rows[0].password_hash);
}
