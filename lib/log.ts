/**
 * Minimal server logger that only accepts flat, primitive fields.
 * Use it instead of console.* in API routes so request bodies, photos
 * and error objects (which may carry request data) can never be logged by accident.
 */
type SafeValue = string | number | boolean | null | undefined;

export function logEvent(event: string, fields: Record<string, SafeValue> = {}): void {
  const safe: Record<string, SafeValue> = {};
  for (const [key, value] of Object.entries(fields)) {
    // Truncate strings defensively: nothing long (like base64) should ever pass through.
    safe[key] = typeof value === "string" ? value.slice(0, 200) : value;
  }
  console.log(JSON.stringify({ event, ...safe }));
}

const SAFE_TOKEN = /^[A-Za-z0-9_.\[\]-]{1,100}$/;

/**
 * Error message that is safe to log: scrubbed of anything that looks like a key, token, id, e-mail address, URL
 * or long number, then cut to 200 characters. Messages of our own and of Stripe's API errors (which can echo a
 * key suffix, e.g. "Invalid API Key provided: rk_live_****abcd") pass through it; it is a safety net, not a licence
 * to put request data into error messages.
 */
export function scrubMessage(message: string): string {
  return message
    .replace(/https?:\/\/\S+/gi, "[url]")
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "[email]")
    .replace(/\b[A-Za-z]{2,6}_(live|test)_\S*/g, "[key]")
    .replace(/\b(whsec|sk-ant|re|sb|phc)_\S+/g, "[key]")
    .replace(/[A-Za-z0-9_*-]{24,}/g, "[redacted]")
    .replace(/\d[\d\s-]{6,}\d/g, "[number]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

/**
 * describeError plus the scrubbed message and, for Stripe API errors, Stripe's own type, code and param
 * (field name, e.g. "line_items[0]"). Never the request, response body, headers, keys or customer data.
 */
export function describeErrorDetails(error: unknown): {
  errorName: string;
  status?: number;
  code?: string;
  message?: string;
  stripeType?: string;
  stripeParam?: string;
} {
  const base = describeError(error);
  if (!error || typeof error !== "object") return base;
  const { message, type, param } = error as { message?: unknown; type?: unknown; param?: unknown };
  const isStripe = typeof type === "string" && type.startsWith("Stripe");
  return {
    ...base,
    message: typeof message === "string" && message ? scrubMessage(message) : undefined,
    stripeType: isStripe ? type.slice(0, 60) : undefined,
    stripeParam: isStripe && typeof param === "string" && SAFE_TOKEN.test(param) ? param : undefined,
  };
}

/** Error description without message bodies: type, HTTP status and machine code (e.g. Postgres 42501) only. */
export function describeError(error: unknown): { errorName: string; status?: number; code?: string } {
  if (error && typeof error === "object") {
    const name = (error as { name?: unknown }).name;
    const status = (error as { status?: unknown }).status;
    const code = (error as { code?: unknown }).code;
    return {
      errorName: typeof name === "string" ? name.slice(0, 50) : "UnknownError",
      status: typeof status === "number" ? status : undefined,
      code: typeof code === "string" && /^[A-Za-z0-9_.-]{1,40}$/.test(code) ? code : undefined,
    };
  }
  return { errorName: "UnknownError" };
}
