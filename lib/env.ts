import { z } from "zod";

import { parseFeedSources } from "./feeds/config.ts";
import { assertModeAllowed, isMockMode } from "./mode.ts";

/**
 * Server-side environment validation.
 * - MOCK_MODE=true (default): service keys are optional, demo implementations are used.
 * - MOCK_MODE=false: every service key is required.
 * Validation is lazy so `next build` and lint do not fail when env vars are absent;
 * instrumentation.ts calls getEnv() on server start to fail fast.
 */

const feedSources = z.string().transform((value, ctx) => {
  try {
    return parseFeedSources(value);
  } catch (error) {
    ctx.addIssue({ code: "custom", message: error instanceof Error ? error.message : "Invalid FEED_URLS" });
    return z.NEVER;
  }
});

const baseSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  NEXT_PUBLIC_SITE_URL: z.url().default("http://localhost:3000"),
  ANTHROPIC_MODEL: z.string().min(1).default("claude-haiku-5-5"),
  AI_MAX_TOKENS: z.coerce.number().int().positive().max(8192).default(1024),
  PAID_SEARCH_MAX_SEARCHES: z.coerce.number().int().positive().max(20).default(6),
  PAID_SEARCH_MAX_FETCHES: z.coerce.number().int().positive().max(30).default(15),
  NEXT_PUBLIC_POSTHOG_HOST: z.url().default("https://eu.i.posthog.com"),
  /** End of the pack promotion (ISO 8601, e.g. 2026-11-27T23:59:59+01:00). Empty = built-in default. */
  PROMO_ENDS_AT: z
    .string()
    .trim()
    .refine((value) => value === "" || !Number.isNaN(Date.parse(value)), "Expected an ISO 8601 date")
    .optional(),
  /** "web" (AI searches the shops) or "catalog" (AI picks from the partner catalog). */
  SOURCE_MODE: z.enum(["web", "catalog"]).default("catalog"),
  /**
   * Free result engine. algo (default): algorithm first (lib/recommend), AI only for a photo or a description the
   * dictionary does not understand. legacy: the earlier flow (warm path, profile + web search / catalog picks).
   */
  FREE_ENGINE: z.enum(["algo", "legacy"]).default("algo"),
  /**
   * Free path and the description: smart (default) = AI only when the dictionary does not understand a word of it;
   * always = every description goes to the AI path (ai_pick).
   */
  DESCRIPTION_AI_MODE: z.enum(["smart", "always"]).default("smart"),
  /** Daily AI spending cap (PLN, from ai_usage). When reached, free results use the catalog; paid searches go on. */
  DAILY_AI_BUDGET_PLN: z.coerce.number().positive().max(100_000).default(30),
  /** PLN per 1 USD, for AI costs in /admin. */
  USD_PLN_RATE: z.coerce.number().positive().max(100).default(4),
});

const serviceSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.url(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),

  ANTHROPIC_API_KEY: z.string().startsWith("sk-ant-"),

  // Standard (sk_) or restricted (rk_) secret key; test or live is told by "_test_" / "_live_".
  STRIPE_SECRET_KEY: z.string().regex(/^(sk|rk)_(live|test)_[A-Za-z0-9]+$/, "Expected a Stripe secret key"),
  STRIPE_WEBHOOK_SECRET: z.string().startsWith("whsec_"),

  NEXT_PUBLIC_TURNSTILE_SITE_KEY: z.string().min(1),
  TURNSTILE_SECRET_KEY: z.string().min(1),

  RESEND_API_KEY: z.string().startsWith("re_"),
  EMAIL_FROM: z.string().min(3),

  NEXT_PUBLIC_POSTHOG_KEY: z.string().min(1),

  CRON_SECRET: z.string().min(32),
  IP_HASH_SALT: z.string().min(32),
  EMAIL_TOKEN_SECRET: z.string().min(32),
  ADMIN_PASSWORD: z.string().min(12),
  /** Optional key for signing the admin session cookie (falls back to a key derived from ADMIN_PASSWORD). */
  ADMIN_SESSION_SECRET: z.string().min(32).optional(),
  /** Optional address for the admin login alert (10+ failed attempts in an hour). */
  ADMIN_ALERT_EMAIL: z.email().optional(),
  FEED_URLS: feedSources,
});

/** Demo defaults for secrets the app itself needs even without external services. */
const DEMO_DEFAULTS = {
  CRON_SECRET: "demo-cron-secret-demo-cron-secret",
  IP_HASH_SALT: "demo-ip-hash-salt-demo-ip-hash-salt",
  EMAIL_TOKEN_SECRET: "demo-email-token-secret-demo-email-token",
  ADMIN_PASSWORD: "demo-admin-pass",
  EMAIL_FROM: "Prezentoskop <demo@example.pl>",
};

export type ServiceEnv = z.infer<typeof serviceSchema>;
type BaseEnv = z.infer<typeof baseSchema>;

export type ServerEnv = BaseEnv &
  Partial<ServiceEnv> &
  Pick<ServiceEnv, "CRON_SECRET" | "IP_HASH_SALT" | "EMAIL_TOKEN_SECRET" | "ADMIN_PASSWORD" | "EMAIL_FROM"> & {
    mockMode: boolean;
  };

let cached: ServerEnv | undefined;

function formatIssues(error: z.ZodError): string {
  // Variable names only, never values.
  return error.issues.map((issue) => `- ${issue.path.join(".")}: ${issue.message}`).join("\n");
}

export function getEnv(): ServerEnv {
  if (typeof window !== "undefined") {
    throw new Error("lib/env.ts must not be imported in client code");
  }
  if (cached) return cached;

  assertModeAllowed();
  const mockMode = isMockMode();

  const base = baseSchema.safeParse(process.env);
  if (!base.success) throw new Error(`Invalid environment variables:\n${formatIssues(base.error)}`);

  if (mockMode) {
    // In demo mode service keys are optional; set ones are still validated.
    const partial = serviceSchema.partial().safeParse(
      Object.fromEntries(Object.entries(process.env).filter(([, value]) => value !== undefined && value !== "")),
    );
    if (!partial.success) throw new Error(`Invalid environment variables:\n${formatIssues(partial.error)}`);
    cached = { ...base.data, ...DEMO_DEFAULTS, ...partial.data, mockMode };
    return cached;
  }

  const services = serviceSchema.safeParse(process.env);
  if (!services.success) {
    throw new Error(`Invalid environment variables (MOCK_MODE=false requires all service keys):\n${formatIssues(services.error)}`);
  }
  cached = { ...base.data, ...services.data, mockMode };
  return cached;
}

/** Tests only: forget the parsed environment so a changed process.env is read again. */
export function resetEnvForTests(): void {
  cached = undefined;
}

/**
 * Selected service variables that must be set. Used by real implementations that may run
 * while MOCK_MODE=true (REAL_DB / REAL_PAYMENTS), where getServiceEnv() is not available.
 * Error messages name variables only, never values.
 */
export function requireEnv<K extends keyof ServiceEnv>(...keys: K[]): Pick<ServiceEnv, K> {
  const env = getEnv();
  const missing = keys.filter((key) => !env[key]);
  if (missing.length) throw new Error(`Missing environment variables: ${missing.join(", ")}`);
  return env as unknown as Pick<ServiceEnv, K>;
}

/** Full service configuration. Only for real (non-demo) service implementations. */
export function getServiceEnv(): BaseEnv & ServiceEnv {
  const env = getEnv();
  if (env.mockMode) throw new Error("Real service implementation used while MOCK_MODE=true");
  return env as BaseEnv & ServiceEnv;
}
