import {
  ADMIN_SESSION_SECONDS,
  adminSessionCookie,
  checkAdminPassword,
  createAdminSession,
  isAdminPasswordTooShort,
  isSameOriginRequest,
  MIN_PRODUCTION_ADMIN_PASSWORD,
} from "@/lib/admin/auth";
import { getEnv } from "@/lib/env";
import { logEvent } from "@/lib/log";
import { isProductionDeploy } from "@/lib/mode";
import { minuteWindowStart } from "@/lib/rate-limit";
import { getClientIp, hashIp } from "@/lib/request";
import { getCaptcha } from "@/lib/services/captcha";
import { getRepos } from "@/lib/services/db";
import { getEmail } from "@/lib/services/email";

/**
 * Brute-force guard of the /admin login (rows in `rate_limits`, IPs only as salted hashes):
 * - per IP: max 5 FAILED attempts per fixed 15-minute window, then 429 until the window ends (a correct password
 *   included); a successful login clears the IP's counter;
 * - global: max 30 failed attempts per hour from all IPs together, then the login is locked for everyone for 1 h;
 * - every failed attempt answers after at least 1 s; Turnstile is verified before the password;
 * - 10+ failed attempts in an hour: one alert e-mail per hour to ADMIN_ALERT_EMAIL.
 */
export const ADMIN_LOGIN_LIMITS = {
  perIp: 5,
  perIpWindowMinutes: 15,
  global: 30,
  globalWindowMinutes: 60,
  lockMinutes: 60,
  alertThreshold: 10,
  failureDelayMs: 1000,
} as const;

const KEY_IP = "admin_login_fail:ip:";
const KEY_GLOBAL = "admin_login_fail:global";
const KEY_LOCK = "admin_login_lock";
const KEY_ALERT = "admin_login_alert";

export const TOO_MANY_ATTEMPTS = "Za dużo prób, spróbuj za 15 minut";
export const GLOBAL_LOCK_MESSAGE = "Logowanie jest chwilowo zablokowane po zbyt wielu nieudanych próbach. Spróbuj za godzinę.";

export type AdminLoginOptions = {
  /** Clock (tests). */
  now?: () => Date;
  /** Minimum answer time of a failed attempt (tests may shorten it). */
  failureDelayMs?: number;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function handleAdminLogin(request: Request, options: AdminLoginOptions = {}): Promise<Response> {
  const startedAt = Date.now();
  const now = options.now ?? (() => new Date());
  const delayMs = options.failureDelayMs ?? ADMIN_LOGIN_LIMITS.failureDelayMs;

  /** Failed attempts (any reason) answer no sooner than `delayMs` after the request arrived. */
  const fail = async (status: number, error: string, headers?: Record<string, string>) => {
    const wait = delayMs - (Date.now() - startedAt);
    if (wait > 0) await sleep(wait);
    return Response.json({ error }, { status, headers });
  };

  if (!isSameOriginRequest(request)) return fail(403, "Forbidden");

  const env = getEnv();
  const ipHash = hashIp(getClientIp(request), env.IP_HASH_SALT);
  const repo = getRepos().rateLimits;
  const at = now();
  const ipKey = `${KEY_IP}${ipHash}`;
  const ipWindow = minuteWindowStart(ADMIN_LOGIN_LIMITS.perIpWindowMinutes, at);
  const globalWindow = minuteWindowStart(ADMIN_LOGIN_LIMITS.globalWindowMinutes, at);

  // 1. Locks, before anything else: a correct password does not lift them.
  const lockedAt = await repo.latestWindowStart(KEY_LOCK);
  if (lockedAt && at.getTime() - Date.parse(lockedAt) < ADMIN_LOGIN_LIMITS.lockMinutes * 60_000) {
    return fail(429, GLOBAL_LOCK_MESSAGE, { "retry-after": String(ADMIN_LOGIN_LIMITS.lockMinutes * 60) });
  }
  if ((await repo.peek(ipKey, ipWindow)) >= ADMIN_LOGIN_LIMITS.perIp) {
    return fail(429, TOO_MANY_ATTEMPTS, { "retry-after": String(ADMIN_LOGIN_LIMITS.perIpWindowMinutes * 60) });
  }

  // 2. Body and Turnstile, verified BEFORE the password.
  const body = (await request.json().catch(() => null)) as { password?: unknown; turnstileToken?: unknown } | null;
  const token = typeof body?.turnstileToken === "string" && body.turnstileToken.length <= 4096 ? body.turnstileToken : "";
  if (!token) return fail(400, "Brak weryfikacji Turnstile. Odśwież stronę i spróbuj ponownie.");
  if (!(await getCaptcha().verify({ token, ip: getClientIp(request), action: "admin_login" }))) {
    return fail(400, "Weryfikacja Turnstile nie powiodła się. Odśwież stronę i spróbuj ponownie.");
  }

  // 3. A too short password is refused in production (the panel stays closed until it is changed).
  if (isAdminPasswordTooShort(env.ADMIN_PASSWORD, isProductionDeploy())) {
    logEvent("admin_login_weak_password", { min_length: MIN_PRODUCTION_ADMIN_PASSWORD });
    return fail(503, "Logowanie jest wyłączone: hasło administratora jest za krótkie (ustaw co najmniej 24 znaki).");
  }

  // 4. The password (SHA-256 of both values compared with timingSafeEqual).
  const password = typeof body?.password === "string" && body.password.length <= 200 ? body.password : "";
  if (password && checkAdminPassword(password)) {
    await repo.reset(ipKey);
    return new Response(null, {
      status: 204,
      headers: { "set-cookie": adminSessionCookie(createAdminSession(), ADMIN_SESSION_SECONDS) },
    });
  }

  // 5. Failed attempt: count it (never the typed password), lock / alert when thresholds are reached.
  await repo.consume(ipKey, ipWindow, Number.MAX_SAFE_INTEGER);
  await repo.consume(KEY_GLOBAL, globalWindow, Number.MAX_SAFE_INTEGER);
  const globalCount = await repo.peek(KEY_GLOBAL, globalWindow);
  logEvent("admin_login_failed", { ip_hash: ipHash, at: at.toISOString(), global_count: globalCount });

  if (globalCount >= ADMIN_LOGIN_LIMITS.global) {
    // The lock row's window_start is the moment of locking (to the minute); it holds for lockMinutes from then.
    const lockStart = minuteWindowStart(1, at);
    if (await repo.consume(KEY_LOCK, lockStart, 1)) logEvent("admin_login_locked", { at: lockStart });
  }
  if (globalCount >= ADMIN_LOGIN_LIMITS.alertThreshold && (await repo.consume(KEY_ALERT, globalWindow, 1))) {
    await sendAlert(globalCount, at);
  }

  return fail(401, "Nieprawidłowe hasło.");
}

/** One e-mail per hourly window; never throws (a failed alert must not change the login answer). */
async function sendAlert(count: number, at: Date): Promise<void> {
  const to = getEnv().ADMIN_ALERT_EMAIL;
  if (!to) {
    logEvent("admin_login_alert_skipped", { reason: "no_ADMIN_ALERT_EMAIL", count });
    return;
  }
  try {
    await getEmail().send({
      to,
      subject: `Prezentoskop: ${count} nieudanych prób logowania do /admin w ciągu godziny`,
      text: [
        `W bieżącej godzinie (od ${minuteWindowStart(ADMIN_LOGIN_LIMITS.globalWindowMinutes, at)}) było już ${count} nieudanych prób logowania do panelu /admin.`,
        `Po ${ADMIN_LOGIN_LIMITS.global} próbach logowanie zostanie zablokowane dla wszystkich na godzinę.`,
        "Szczegóły (hash IP, czas) są w logach serwera jako zdarzenia admin_login_failed.",
        "Jeśli to nie Ty, rozważ zmianę ADMIN_PASSWORD (unieważnia wszystkie sesje).",
      ].join("\n\n"),
    });
    logEvent("admin_login_alert_sent", { count });
  } catch {
    logEvent("admin_login_alert_failed", { count });
  }
}
