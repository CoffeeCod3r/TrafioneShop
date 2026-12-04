import { createHash, createHmac, timingSafeEqual } from "node:crypto";

import { getEnv } from "@/lib/env";

export const ADMIN_COOKIE = "admin_session";
export const ADMIN_SESSION_SECONDS = 12 * 60 * 60;

/**
 * Session value "<expiresAt>.<hmac>". The HMAC key always includes the SHA-256 of ADMIN_PASSWORD (plus
 * ADMIN_SESSION_SECRET when set), so changing the password invalidates every existing session.
 */
function sessionKey(): string {
  const env = getEnv();
  const passwordHash = createHash("sha256").update(env.ADMIN_PASSWORD).digest("hex");
  return `admin-session:${env.ADMIN_SESSION_SECRET ?? ""}:${passwordHash}`;
}

function sign(expiresAt: number): string {
  return createHmac("sha256", sessionKey()).update(String(expiresAt)).digest("base64url");
}

/** Compares the SHA-256 digests of both values with crypto.timingSafeEqual (equal lengths, no timing leak). */
export function safeEqual(a: string, b: string): boolean {
  const left = createHash("sha256").update(a).digest();
  const right = createHash("sha256").update(b).digest();
  return timingSafeEqual(left, right);
}

export function checkAdminPassword(password: string): boolean {
  return safeEqual(password, getEnv().ADMIN_PASSWORD);
}

/** Minimum ADMIN_PASSWORD length accepted in production (shorter: login refused, warning logged). */
export const MIN_PRODUCTION_ADMIN_PASSWORD = 24;

export function isAdminPasswordTooShort(password: string, production: boolean): boolean {
  return production && password.length < MIN_PRODUCTION_ADMIN_PASSWORD;
}

export function createAdminSession(): string {
  const expiresAt = Math.floor(Date.now() / 1000) + ADMIN_SESSION_SECONDS;
  return `${expiresAt}.${sign(expiresAt)}`;
}

export function isValidAdminSession(value: string | undefined): boolean {
  if (!value) return false;
  if (value.length > 200) return false;
  const [expires, signature, extra] = value.split(".");
  const expiresAt = Number(expires);
  const now = Date.now() / 1000;
  // Never accept a session that claims to live longer than one session length.
  if (extra !== undefined || !Number.isInteger(expiresAt) || !signature || expiresAt < now || expiresAt > now + ADMIN_SESSION_SECONDS + 60) {
    return false;
  }
  return safeEqual(signature, sign(expiresAt));
}

/** The admin session cookie: httpOnly, Secure, SameSite=Strict (browsers accept Secure on http://localhost too). */
export function adminSessionCookie(value: string, maxAge: number): string {
  return `${ADMIN_COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
}

/**
 * CSRF guard for state-changing admin requests: the Origin header must be this site's origin.
 * Browsers always send Origin on POST/DELETE fetches; a missing one is refused.
 */
export function isSameOriginRequest(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  const allowed = new Set([new URL(request.url).origin]);
  const site = process.env.NEXT_PUBLIC_SITE_URL;
  if (site) {
    try {
      allowed.add(new URL(site).origin);
    } catch {
      // Ignore a malformed NEXT_PUBLIC_SITE_URL here; lib/env.ts reports it.
    }
  }
  return allowed.has(origin);
}
