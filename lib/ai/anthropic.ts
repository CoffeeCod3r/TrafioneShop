import Anthropic from "@anthropic-ai/sdk";
import { Anthropic as PostHogAnthropic } from "@posthog/ai/anthropic";
import { PostHog } from "posthog-node";

import { getServiceEnv } from "@/lib/env";

let client: Anthropic | undefined;
let posthog: PostHog | undefined;

/** Server-only PostHog client for AI Observability. Undefined (with a warning outside production) when the key is not set. */
function getPostHog(): PostHog | undefined {
  if (posthog) return posthog;
  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  if (!key) {
    if (process.env.NODE_ENV !== "production") {
      console.warn(
        "NEXT_PUBLIC_POSTHOG_KEY variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once NEXT_PUBLIC_POSTHOG_KEY is configured",
      );
    }
    return undefined;
  }
  posthog = new PostHog(key, {
    host: process.env.NEXT_PUBLIC_POSTHOG_HOST,
    // Route handlers are short-lived: send at once, never retry, and never wait long on PostHog.
    flushAt: 1,
    flushInterval: 0,
    requestTimeout: 2000,
    fetchRetryCount: 0,
    // The app promises that photos and quiz text never reach analytics (CLAUDE.md, privacy policy), so prompt and
    // completion content stays out of PostHog. Only model, tokens, cost and latency are captured.
    // To capture content, set this to false (https://posthog.com/docs/ai-observability/privacy-mode).
    privacyMode: true,
  });
  return posthog;
}

/** Sends buffered AI Observability events. Bounded and never throws, so a PostHog outage cannot fail an AI call. */
export async function flushAiObservability(): Promise<void> {
  await posthog?.flush().catch(() => {});
}

/** Server-only Anthropic client (real AI implementation only). Retries are handled by callers (one retry, then fallback). */
export function getAnthropic(): Anthropic {
  if (typeof window !== "undefined") throw new Error("Anthropic client is server-only");
  if (client) return client;
  const options = {
    apiKey: getServiceEnv().ANTHROPIC_API_KEY,
    maxRetries: 0,
    timeout: 15_000,
    // Never let the SDK log requests (they can contain the photo), even if ANTHROPIC_LOG is set.
    logLevel: "off" as const,
  };
  const ph = getPostHog();
  client = ph ? new PostHogAnthropic({ ...options, posthog: ph }) : new Anthropic(options);
  return client;
}
