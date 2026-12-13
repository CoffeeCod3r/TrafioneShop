import { SeverityNumber, type Logger } from "@opentelemetry/api-logs";
import { OTLPLogExporter } from "@opentelemetry/exporter-logs-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { BatchLogRecordProcessor, LoggerProvider } from "@opentelemetry/sdk-logs";

/**
 * Server-only PostHog Logs exporter. A dedicated logger: only lines emitted through `phLog` leave the app.
 * The app's existing loggers (lib/log.ts, console) are NOT exported. To route one into PostHog too, call
 * `phLog(...)` next to it (or from inside that logger's output function).
 * Never put secrets, request bodies or user data (emails, photos, quiz text) in a line or its attributes.
 */

type Level = "info" | "warn" | "error";
type Attributes = Record<string, string | number | boolean>;

const SEVERITY: Record<Level, SeverityNumber> = {
  info: SeverityNumber.INFO,
  warn: SeverityNumber.WARN,
  error: SeverityNumber.ERROR,
};

let provider: LoggerProvider | undefined;
let logger: Logger | undefined;
let initialised = false;

/** Built lazily from the LoggerProvider (not the global `logs` API). Undefined when PostHog is not configured. */
function getLogger(): Logger | undefined {
  if (initialised) return logger;
  initialised = true;
  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  const host = process.env.NEXT_PUBLIC_POSTHOG_HOST?.replace(/\/+$/, "");
  const missing = !key ? "NEXT_PUBLIC_POSTHOG_KEY" : !host ? "NEXT_PUBLIC_POSTHOG_HOST" : undefined;
  if (missing) {
    if (process.env.NODE_ENV !== "production") {
      console.warn(
        `${missing} variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once ${missing} is configured`,
      );
    }
    return undefined;
  }
  try {
    provider = new LoggerProvider({
      resource: resourceFromAttributes({ "service.name": "trafioneshop" }),
      processors: [
        new BatchLogRecordProcessor({
          exporter: new OTLPLogExporter({
            url: `${host}/i/v1/logs`,
            headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
            timeoutMillis: 3000,
          }),
        }),
      ],
    });
    logger = provider.getLogger("trafioneshop-posthog");
  } catch {
    logger = undefined;
  }
  return logger;
}

/** Emits one line to PostHog Logs. Never throws and never waits on delivery. */
export function phLog(level: Level, body: string, attributes: Attributes = {}): void {
  try {
    getLogger()?.emit({ body, severityNumber: SEVERITY[level], severityText: level.toUpperCase(), attributes });
  } catch {
    // Logging must never fail the app's own work.
  }
}

/** Sends buffered lines. Bounded (3 s) and never throws. Call from `after()` in short-lived handlers or at shutdown. */
export async function flushPostHogLogs(): Promise<void> {
  if (!provider) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      provider.forceFlush(),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, 3000);
      }),
    ]);
  } catch {
    // Ignore: PostHog being down must not affect the app.
  } finally {
    if (timer) clearTimeout(timer);
  }
}
