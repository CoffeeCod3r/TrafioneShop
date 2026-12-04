/**
 * Tests of the /admin login brute-force guard (demo database in a temp file, demo captcha, demo e-mail; no network):
 *   npm run test:admin-login
 * Per-IP limit (6th failed attempt -> 429, a correct password stays blocked until the window ends, success clears
 * the counter), global limit and 1 h lock, Turnstile before the password (missing -> 400), 1 s minimum answer,
 * proxy: /api/admin without a session -> 401, an old session after an ADMIN_PASSWORD change -> 401,
 * noindex / robots.txt / sitemap, the production password-length rule.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.DEMO_DB_PATH = path.join(mkdtempSync(path.join(tmpdir(), "test-admin-login-")), "demo-db.json");
process.env.MOCK_MODE = "true";
process.env.ADMIN_PASSWORD = "correct-horse-battery-staple-42";
process.env.ADMIN_ALERT_EMAIL = "alert@example.com";
delete process.env.ADMIN_SESSION_SECRET;

const { handleAdminLogin, ADMIN_LOGIN_LIMITS, TOO_MANY_ATTEMPTS, GLOBAL_LOCK_MESSAGE } = await import("../lib/admin/login.ts");
const { ADMIN_COOKIE, createAdminSession, isAdminPasswordTooShort, isValidAdminSession, adminSessionCookie } = await import(
  "../lib/admin/auth.ts"
);
const { resetEnvForTests } = await import("../lib/env.ts");
const { proxy } = await import("../proxy.ts");
const { NextRequest } = await import("next/server");
const robots = (await import("../app/robots.ts")).default;
const sitemap = (await import("../app/sitemap.ts")).default;

let failed = 0;
function check(ok: boolean, label: string) {
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${label}`);
  if (!ok) failed++;
}

const ORIGIN = "http://localhost:3000";
const PASSWORD = process.env.ADMIN_PASSWORD;
// A fixed clock in the middle of a 15-minute window, so the test never crosses a window boundary.
let clock = new Date("2026-12-05T10:05:00.000Z");
const opts = { now: () => clock, failureDelayMs: 0 };

function loginRequest(ip: string, body: Record<string, unknown>): Request {
  return new Request(`${ORIGIN}/api/admin/login`, {
    method: "POST",
    headers: { origin: ORIGIN, "content-type": "application/json", "x-real-ip": ip },
    body: JSON.stringify(body),
  });
}
/** `token: null` sends no Turnstile token at all. */
const attempt = (ip: string, password: string, token: string | null = "demo", options = opts) =>
  handleAdminLogin(loginRequest(ip, token === null ? { password } : { password, turnstileToken: token }), options);

// Capture log lines (to check what admin_login_failed contains) and the demo e-mail.
const logged: string[] = [];
const originalLog = console.log;
function captureLogs<T>(fn: () => Promise<T>): Promise<T> {
  console.log = (...args: unknown[]) => logged.push(args.map(String).join(" "));
  return fn().finally(() => {
    console.log = originalLog;
  });
}

console.log("Limit per IP");
{
  const ip = "203.0.113.10";
  const statuses: number[] = [];
  await captureLogs(async () => {
    for (let i = 0; i < ADMIN_LOGIN_LIMITS.perIp; i++) statuses.push((await attempt(ip, "zle-haslo")).status);
  });
  check(statuses.every((status) => status === 401), `5 błędnych prób → 401 (${statuses.join(", ")})`);
  const sixth = await attempt(ip, "zle-haslo");
  const sixthBody = (await sixth.json()) as { error?: string };
  check(sixth.status === 429, `6. błędna próba z tego samego IP → 429 (${sixth.status})`);
  check(sixthBody.error === TOO_MANY_ATTEMPTS, `komunikat „${TOO_MANY_ATTEMPTS}”`);
  const correctBlocked = await attempt(ip, PASSWORD);
  check(correctBlocked.status === 429, `poprawne hasło po blokadzie → nadal 429 (${correctBlocked.status})`);
  clock = new Date("2026-12-05T10:14:59.000Z");
  check((await attempt(ip, PASSWORD)).status === 429, "…także tuż przed końcem okna 15 min");
  const otherIp = await attempt("203.0.113.11", PASSWORD);
  check(otherIp.status === 204, `inne IP z poprawnym hasłem → 204 (${otherIp.status})`);
  clock = new Date("2026-12-05T10:15:00.000Z");
  const nextWindow = await attempt(ip, PASSWORD);
  check(nextWindow.status === 204, `po końcu okna poprawne hasło → 204 (${nextWindow.status})`);
  const cookie = nextWindow.headers.get("set-cookie") ?? "";
  check(
    cookie.includes("HttpOnly") && cookie.includes("Secure") && cookie.includes("SameSite=Strict") && cookie.includes("Max-Age=43200"),
    "cookie sesji: HttpOnly, Secure, SameSite=Strict, 12 h",
  );

  const failedLines = logged.filter((line) => line.includes('"admin_login_failed"'));
  check(failedLines.length === 5, `każda nieudana próba → wpis admin_login_failed (${failedLines.length})`);
  check(
    failedLines.every((line) => line.includes('"ip_hash"') && line.includes('"at"') && !line.includes("zle-haslo") && !line.includes(ip)),
    "wpis ma hash IP i czas, bez wpisanego hasła i bez surowego IP",
  );
}

console.log("\nUdane logowanie zeruje licznik");
{
  const ip = "203.0.113.20";
  for (let i = 0; i < 4; i++) await attempt(ip, "zle-haslo");
  check((await attempt(ip, PASSWORD)).status === 204, "po 4 błędach poprawne hasło → 204");
  const statuses: number[] = [];
  for (let i = 0; i < 5; i++) statuses.push((await attempt(ip, "zle-haslo")).status);
  check(statuses.every((status) => status === 401), `po udanym logowaniu znów 5 prób → 401 (${statuses.join(", ")})`);
  check((await attempt(ip, "zle-haslo")).status === 429, "6. → 429");
}

console.log("\nTurnstile przed hasłem");
{
  const ip = "203.0.113.30";
  const missing = await attempt(ip, PASSWORD, null);
  check(missing.status === 400, `brak tokenu Turnstile → 400 (${missing.status}), nawet z poprawnym hasłem`);
  const empty = await attempt(ip, "zle-haslo", "");
  check(empty.status === 400, `pusty token Turnstile → 400 (${empty.status})`);
  const noOrigin = await handleAdminLogin(
    new Request(`${ORIGIN}/api/admin/login`, { method: "POST", body: JSON.stringify({ password: PASSWORD, turnstileToken: "demo" }) }),
    opts,
  );
  check(noOrigin.status === 403, `bez Origin → 403 (${noOrigin.status})`);
}

console.log("\nOpóźnienie nieudanej próby");
{
  const started = Date.now();
  const response = await attempt("203.0.113.40", "zle-haslo", "demo", { now: () => clock, failureDelayMs: ADMIN_LOGIN_LIMITS.failureDelayMs });
  const elapsed = Date.now() - started;
  check(response.status === 401 && elapsed >= 990, `nieudana próba odpowiada po ≥ 1 s (${elapsed} ms)`);
  const startedMissing = Date.now();
  await attempt("203.0.113.40", PASSWORD, null, { now: () => clock, failureDelayMs: ADMIN_LOGIN_LIMITS.failureDelayMs });
  check(Date.now() - startedMissing >= 990, "odrzucenie bez Turnstile też po ≥ 1 s");
}

console.log("\nLimit globalny i alert");
{
  // A new hour, so the earlier failures do not count. 30 failures from 30 IPs (one each, below the per-IP limit).
  clock = new Date("2026-12-05T12:10:00.000Z");
  const statuses: number[] = [];
  await captureLogs(async () => {
    for (let i = 0; i < ADMIN_LOGIN_LIMITS.global; i++) statuses.push((await attempt(`198.51.100.${i + 1}`, "zle-haslo")).status);
  });
  check(statuses.every((status) => status === 401), "30 błędnych prób z różnych IP → 401");
  const alerts = logged.filter((line) => line.includes("[DEMO EMAIL]") || line.includes("To: alert@example.com"));
  const alertSent = logged.filter((line) => line.includes('"admin_login_alert_sent"'));
  check(alertSent.length === 1 && alerts.length >= 1, `przy 10+ próbach jeden e-mail na okno (wysłano: ${alertSent.length})`);
  const locked = await attempt("192.0.2.200", PASSWORD);
  const lockedBody = (await locked.json()) as { error?: string };
  check(locked.status === 429 && lockedBody.error === GLOBAL_LOCK_MESSAGE, `po 30 próbach nowe IP z poprawnym hasłem → 429 (${locked.status})`);
  clock = new Date("2026-12-05T13:05:00.000Z");
  check((await attempt("192.0.2.201", PASSWORD)).status === 429, "blokada trwa godzinę (także w następnym oknie godzinowym)");
  clock = new Date("2026-12-05T13:10:00.000Z");
  check((await attempt("192.0.2.202", PASSWORD)).status === 204, "po godzinie od blokady poprawne hasło → 204");
}

console.log("\nSesja i proxy");
{
  const adminRequest = (cookie?: string) =>
    new NextRequest(`${ORIGIN}/api/admin/check-links`, { headers: cookie ? { cookie: `${ADMIN_COOKIE}=${cookie}` } : {} });
  check(proxy(adminRequest()).status === 401, "/api/admin bez sesji → 401");
  const session = createAdminSession();
  check(proxy(adminRequest(session)).status === 200, "/api/admin z ważną sesją → przepuszczone");
  process.env.ADMIN_PASSWORD = "another-very-long-admin-password-2026";
  resetEnvForTests();
  check(!isValidAdminSession(session), "stara sesja po zmianie ADMIN_PASSWORD → nieważna");
  check(proxy(adminRequest(session)).status === 401, "stara sesja po zmianie hasła → 401");
  process.env.ADMIN_SESSION_SECRET = "s".repeat(40);
  resetEnvForTests();
  const withSecret = createAdminSession();
  process.env.ADMIN_PASSWORD = "yet-another-very-long-admin-password-99";
  resetEnvForTests();
  check(!isValidAdminSession(withSecret), "z ADMIN_SESSION_SECRET zmiana hasła też unieważnia sesje");
  check(adminSessionCookie("x", 10).includes("; Secure"), "cookie zawsze Secure");
  const page = proxy(new NextRequest(`${ORIGIN}/admin`));
  check((page.headers.get("x-robots-tag") ?? "").includes("noindex"), "/admin: X-Robots-Tag noindex");
}

console.log("\nrobots.txt, sitemap, hasło na produkcji");
{
  const rules = robots().rules;
  const disallow = (Array.isArray(rules) ? rules : [rules]).flatMap((rule) => rule.disallow ?? []);
  check(disallow.includes("/admin") && disallow.includes("/api"), "robots.txt wyklucza /admin i /api");
  check(!sitemap().some((entry) => entry.url.includes("/admin")), "sitemap nie zawiera /admin");
  check(isAdminPasswordTooShort("a".repeat(23), true), "produkcja: hasło < 24 znaki → logowanie odmówione");
  check(!isAdminPasswordTooShort("a".repeat(24), true), "produkcja: hasło 24 znaki → dozwolone");
  check(!isAdminPasswordTooShort("a".repeat(12), false), "poza produkcją krótkie hasło dozwolone");
}

console.log(failed === 0 ? "\nWszystkie testy przeszły." : `\nNiepowodzenia: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
