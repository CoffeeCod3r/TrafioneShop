import { getEnv } from "./lib/env.ts";
import { isMockMode, isRealService } from "./lib/mode.ts";

/**
 * Next.js calls this when a Server Component, route handler or Server Action throws: the one place where
 * server errors are sent to PostHog (personless, no user data). Never lets analytics break the request.
 */
export async function onRequestError(error: unknown, request: { path: string; method: string }) {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  try {
    const { getPostHogServer } = await import("./lib/analytics/server.ts");
    await getPostHogServer()?.captureExceptionImmediate(error, {
      properties: { $process_person_profile: false, request_method: request.method, request_path: request.path.split("?")[0] },
    });
  } catch {
    // Analytics must never fail the request.
  }
}

/** Runs once when the server starts: refuse to start with a bad configuration. */
export function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  try {
    getEnv();
  } catch (error) {
    console.error(`\n[startup] ${error instanceof Error ? error.message : "Invalid configuration"}\n`);
    throw error;
  }
  if (isMockMode()) {
    const real = (["db", "payments"] as const).filter(isRealService);
    console.warn(
      `[startup] MOCK_MODE=true – demo services are active${real.length ? `, except real: ${real.join(", ")} (REAL_*)` : " (no real AI, payments or database)"}.`,
    );
  }
  // PostHog Logs: fire-and-forget, never delays boot. Flushed in the background and at shutdown.
  void import("./lib/analytics/logs.ts")
    .then(({ emitPostHogLog }) => emitPostHogLog("info", "server started", { mock_mode: isMockMode() }))
    .catch(() => {});
}
