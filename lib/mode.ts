/**
 * Demo mode switch. MOCK_MODE defaults to true: every external service (AI, payments,
 * database, captcha, email) uses its demo implementation.
 * Shared with Node scripts: keep this file dependency-free.
 */

export function parseBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value.trim() === "") return fallback;
  const normalized = value.trim().toLowerCase();
  if (["true", "1", "yes", "on"].includes(normalized)) return true;
  if (["false", "0", "no", "off"].includes(normalized)) return false;
  throw new Error(`Invalid boolean value for MOCK_MODE: "${value}"`);
}

export function isMockMode(): boolean {
  return parseBool(process.env.MOCK_MODE, true);
}

/** Services that can run for real while MOCK_MODE=true (everything else stays demo). */
export type OverridableService = "db" | "payments";

/**
 * True when the real implementation of a service should be used.
 * MOCK_MODE=false: always real. MOCK_MODE=true: demo, unless REAL_DB=true / REAL_PAYMENTS=true.
 * MOCK_MODE=true is still refused in production, so an override can never reach production.
 */
export function isRealService(service: OverridableService): boolean {
  if (!isMockMode()) return true;
  return parseBool(process.env[`REAL_${service.toUpperCase()}`], false);
}

/**
 * Where the free results come from:
 * - "web": the AI searches trusted Polish shops (lib/search), products are saved to the catalog;
 * - "catalog" (default since the affiliate networks accepted the site): the free result comes from our catalog.
 * With FREE_ENGINE=algo (the default) the free result never uses the web search either way; SOURCE_MODE only steers
 * the legacy engine and the label of older results.
 */
export type SourceMode = "web" | "catalog";

export function getSourceMode(): SourceMode {
  const value = (process.env.SOURCE_MODE ?? "").trim().toLowerCase();
  if (value === "") return "catalog";
  if (value === "web" || value === "catalog") return value;
  throw new Error(`Invalid SOURCE_MODE: "${value}" (expected "web" or "catalog")`);
}

export const MOCK_MODE_IN_PRODUCTION_ERROR =
  "MOCK_MODE=true is not allowed in production (VERCEL_ENV=production or Netlify CONTEXT=production). Set MOCK_MODE=false and configure all service keys.";

/** Production deployment on Vercel or Netlify. Same rule is inlined in next.config.ts. */
export function isProductionDeploy(): boolean {
  // DEPLOY_IS_PRODUCTION is baked in by next.config.ts at build time: Netlify's CONTEXT is not set in the runtime.
  return (
    process.env.VERCEL_ENV === "production" ||
    process.env.CONTEXT === "production" ||
    process.env.DEPLOY_IS_PRODUCTION === "1"
  );
}

/**
 * Is this traffic a test? Results, purchases, clicks and AI usage written now get is_test = true, and the /admin
 * statistics leave them out. True with MOCK_MODE, outside the production deployment (local runs, Deploy Previews,
 * branch deploys), with a Stripe test key, or when a script sets TEST_RUN=1.
 */
export function isTestTraffic(): boolean {
  if (isMockMode()) return true;
  if (process.env.TEST_RUN === "1") return true;
  if (!isProductionDeploy()) return true;
  return (process.env.STRIPE_SECRET_KEY ?? "").includes("_test_");
}

/** Throws when demo mode would run on the production deployment. */
export function assertModeAllowed(): void {
  if (isProductionDeploy() && isMockMode()) {
    throw new Error(MOCK_MODE_IN_PRODUCTION_ERROR);
  }
}

/**
 * PAID_WEB_SEARCH (default TRUE until the database is full): does the paid search use the AI web search
 * (lib/search/core.ts)? When false it is a deeper search of our own checked product database
 * (lib/search/db-search.ts), with no web search at all. The default stays true so that merging the catalog crawler
 * does not change the live paid search before the crawl has filled the database; set PAID_WEB_SEARCH=false (Netlify)
 * after the first crawl and `npm run eval:paid`. Server only.
 */
export function isPaidWebSearchEnabled(): boolean {
  return parseBool(process.env.PAID_WEB_SEARCH, true);
}
