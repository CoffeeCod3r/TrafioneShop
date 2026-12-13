import { SeverityNumber } from "@opentelemetry/api-logs";
import { OTLPLogExporter } from "@opentelemetry/exporter-logs-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { BatchLogRecordProcessor, LoggerProvider } from "@opentelemetry/sdk-logs";
import { after } from "next/server";

/**
 * PostHog Logs (OpenTelemetry). Server-only. This is a DEDICATED logger: only lines written through
 * `emitPostHogLog` are exported. The app's own loggers (`lib/log.ts`, console) are not connected to it.
 * No secrets, request bodies or user data belong in these lines.
 */

const SERVICE_NAME = "prezentoskop";

let provider: LoggerProvider | null | undefined;

function getLoggerProvider(): LoggerProvider | null {
  if (provider !== undefined) return provider;
  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  const host = process.env.NEXT_PUBLIC_POSTHOG_HOST;
  const missing = !key ? "NEXT_PUBLIC_POSTHOG_KEY" : !host ? "NEXT_PUBLIC_POSTHOG_HOST" : null;
  if (missing || !key || !host) {
    if (process.env.NODE_ENV !== "production") {
      console.warn(
        `${missing} variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once ${missing} is configured`,
      );
    }
    provider = null;
    return provider;
  }
  // Batched in the background; nothing here waits on delivery.
  provider = new LoggerProvider({
    resource: resourceFromAttributes({ "service.name": SERVICE_NAME }),
    processors: [
      new BatchLogRecordProcessor({
        exporter: new OTLPLogExporter({
          url: `${host.replace(/\/+$/, "")}/i/v1/logs`,
          headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
          timeoutMillis: 3000,
        }),
      }),
    ],
  });
  process.once("SIGTERM", () => void shutdownPostHogLogs());
  return provider;
}

type LogAttributes = Record<string, string | number | boolean>;

/**
 * Emits one line to PostHog Logs and returns immediately. Inside a request, delivery is flushed after the
 * response is sent (`after`), so the handler never waits on PostHog. Never throws.
 */
export function emitPostHogLog(
  severity: "info" | "warn" | "error",
  body: string,
  attributes: LogAttributes = {},
  options: { flushAfterResponse?: boolean } = {},
): void {
  try {
    const loggerProvider = getLoggerProvider();
    if (!loggerProvider) return;
    loggerProvider.getLogger(SERVICE_NAME).emit({
      body,
      severityNumber: severity === "error" ? SeverityNumber.ERROR : severity === "warn" ? SeverityNumber.WARN : SeverityNumber.INFO,
      severityText: severity.toUpperCase(),
      attributes,
    });
    if (options.flushAfterResponse) {
      after(async () => {
        await loggerProvider.forceFlush().catch(() => {});
      });
    }
  } catch {
    // Logging must never fail the request.
  }
}

/** Flushes pending lines at shutdown, with a bounded wait. */
export async function shutdownPostHogLogs(): Promise<void> {
  if (!provider) return;
  await Promise.race([provider.shutdown().catch(() => {}), new Promise((resolve) => setTimeout(resolve, 3000))]);
}
