import type { NextConfig } from "next";

// Fail the build/start when demo mode would reach production.
// (Same rule as lib/mode.ts, inlined so the config has no app imports.)
const mockMode = !["false", "0", "no", "off"].includes((process.env.MOCK_MODE ?? "true").trim().toLowerCase());
const productionDeploy =
  process.env.VERCEL_ENV === "production" || process.env.CONTEXT === "production";
if (productionDeploy && mockMode) {
  throw new Error(
    "MOCK_MODE=true is not allowed in production (VERCEL_ENV=production or Netlify CONTEXT=production). Set MOCK_MODE=false and configure all service keys.",
  );
}

const isDev = process.env.NODE_ENV !== "production";
function originOf(url: string | undefined): string {
  try {
    return new URL(url ?? "").origin;
  } catch {
    return "";
  }
}
const supabaseOrigin = originOf(process.env.NEXT_PUBLIC_SUPABASE_URL);
// posthog-js sends events to NEXT_PUBLIC_POSTHOG_HOST and loads its extra scripts from the matching assets host.
const posthogHostOrigin = originOf(process.env.NEXT_PUBLIC_POSTHOG_HOST);
const posthogOrigins = [
  ...new Set(
    [
      posthogHostOrigin,
      // Assets host of the configured region (us.i.posthog.com -> us-assets.i.posthog.com).
      posthogHostOrigin.replace(".i.posthog.com", "-assets.i.posthog.com"),
      "https://eu.i.posthog.com",
      "https://eu-assets.i.posthog.com",
    ].filter(Boolean),
  ),
].join(" ");

/**
 * Content Security Policy, enforced. CSP_ENFORCE=false sends it as Content-Security-Policy-Report-Only instead
 * (emergency switch, needs a new build).
 * script-src needs 'unsafe-inline': Next.js App Router puts inline bootstrap scripts into every page, and per-request
 * nonces would turn the static/PPR pages into dynamic ones (see SECURITY_AUDIT.md). No 'unsafe-eval' outside
 * `next dev` (React Refresh needs it).
 */
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com https://js.stripe.com ${posthogOrigins}${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' https: data: blob:",
  "font-src 'self' data:",
  `connect-src 'self' ${posthogOrigins} https://challenges.cloudflare.com https://api.stripe.com ${supabaseOrigin}${isDev ? " ws:" : ""}`.trim(),
  "frame-src https://challenges.cloudflare.com https://js.stripe.com https://checkout.stripe.com",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self' https://checkout.stripe.com",
  "frame-ancestors 'none'",
].join("; ");

const enforceCsp = !["false", "0", "no", "off"].includes((process.env.CSP_ENFORCE ?? "").trim().toLowerCase());
// upgrade-insecure-requests is ignored (and logged as an error) in a report-only policy.
const cspValue = enforceCsp && !isDev ? `${csp}; upgrade-insecure-requests` : csp;

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  // "allow-popups": windows we or Stripe open keep working; other sites cannot keep a handle on our window.
  { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
  {
    key: "Permissions-Policy",
    value: 'camera=(), microphone=(), geolocation=(), payment=(self "https://checkout.stripe.com")',
  },
  { key: enforceCsp ? "Content-Security-Policy" : "Content-Security-Policy-Report-Only", value: cspValue },
];

const noIndex = [{ key: "X-Robots-Tag", value: "noindex, nofollow" }];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Netlify's CONTEXT exists at BUILD time only (not in the function runtime), so the production flag is baked in
  // here and read by lib/mode.ts (isProductionDeploy).
  env: { DEPLOY_IS_PRODUCTION: productionDeploy ? "1" : "0" },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      { source: "/admin", headers: noIndex },
      { source: "/admin/:path*", headers: noIndex },
      { source: "/api/admin/:path*", headers: noIndex },
    ];
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
