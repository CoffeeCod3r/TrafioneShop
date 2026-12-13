import Anthropic from "@anthropic-ai/sdk";
import { Anthropic as PostHogAnthropic } from "@posthog/ai/anthropic";
import { PostHog } from "posthog-node";

import { getServiceEnv } from "@/lib/env";

let client: Anthropic | undefined;

/**
 * PostHog AI Observability client (anonymous: the app has no user ids). Null when the PostHog key is not set, in which
 * case the plain Anthropic client below is used and nothing is sent. Short-lived server handlers: send immediately.
 */
function getPostHog(): PostHog | null {
  const token = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  if (!token) {
    if (process.env.NODE_ENV !== "production") {
      console.warn(
        "NEXT_PUBLIC_POSTHOG_KEY variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once NEXT_PUBLIC_POSTHOG_KEY is configured",
      );
    }
    return null;
  }
  return new PostHog(token, {
    host: process.env.NEXT_PUBLIC_POSTHOG_HOST,
    flushAt: 1,
    flushInterval: 0,
    requestTimeout: 2000,
    fetchRetryCount: 0,
    // The photo of the person and the quiz answers go to the model: keep prompt/completion text out of PostHog.
    // Set to false to capture $ai_input / $ai_output_choices. https://posthog.com/docs/ai-observability/privacy-mode
    privacyMode: true,
  });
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
  const posthog = getPostHog();
  client = posthog ? new PostHogAnthropic({ ...options, posthog }) : new Anthropic(options);
  return client;
}
