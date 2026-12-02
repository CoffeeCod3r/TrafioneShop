/**
 * Polite HTTP for the crawler: own honest User-Agent, one request at a time per domain with a minimum gap,
 * 8 s timeout (covering the body), size cap, up to 3 redirects inside the same site, gzip sitemaps.
 * `fetch` is injected so tests run on saved fixtures. Node-only (zlib).
 */
import { gunzipSync } from "node:zlib";

import { BlockedUrlError, isFetchableUrl } from "../net-guard.ts";
import { CRAWL_USER_AGENT } from "./robots.ts";
import { hostWithoutWww } from "./url.ts";

export const CRAWL_TIMEOUT_MS = 8_000;
export const CRAWL_MAX_BYTES = 1_500_000;
export const SITEMAP_MAX_BYTES = 20_000_000;
const MAX_REDIRECTS = 3;

export type FetchLike = (url: string, init: { headers: Record<string, string>; redirect: "manual"; signal: AbortSignal }) => Promise<Response>;

export type HttpResult = {
  status: number;
  finalUrl: string;
  contentType: string;
  /** Text body (empty for error answers and non-text content). */
  body: string;
  /** A redirect led to another site and was not followed. */
  offSite: boolean;
};

export type HttpKind = "page" | "xml" | "robots";

export type Http = {
  get(url: string, kind: HttpKind): Promise<HttpResult>;
  /** Minimum gap between two requests to this host (ms). */
  setInterval(host: string, ms: number): void;
  /** Requests sent so far (all hosts). */
  readonly requests: number;
};

export type HttpOptions = {
  fetch: FetchLike;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  defaultIntervalMs?: number;
  /** Tests only: allow http and local hosts. */
  allowLocalHosts?: boolean;
};

async function readCapped(response: Response, maxBytes: number): Promise<Uint8Array> {
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
    if (total >= maxBytes) {
      await reader.cancel().catch(() => undefined);
      break;
    }
  }
  const bytes = new Uint8Array(Math.min(total, maxBytes));
  let offset = 0;
  for (const chunk of chunks) {
    const slice = chunk.subarray(0, Math.max(0, bytes.length - offset));
    bytes.set(slice, offset);
    offset += slice.byteLength;
  }
  return bytes;
}

export function createHttp(options: HttpOptions): Http {
  const defaultInterval = options.defaultIntervalMs ?? 1000;
  const intervals = new Map<string, number>();
  const lanes = new Map<string, Promise<void>>();
  const lastStart = new Map<string, number>();
  let requests = 0;

  /** Waits for this host's turn: the requests of one host queue up and start at least `interval` apart. */
  function waitForTurn(rawHost: string): Promise<void> {
    // example.pl and www.example.pl are one site: one lane, one interval (never 2 requests per second to a shop).
    const host = hostWithoutWww(rawHost);
    const turn = (lanes.get(host) ?? Promise.resolve()).then(async () => {
      const wait = (lastStart.get(host) ?? Number.NEGATIVE_INFINITY) + (intervals.get(host) ?? defaultInterval) - options.now();
      if (wait > 0) await options.sleep(wait);
      lastStart.set(host, options.now());
    });
    lanes.set(host, turn);
    return turn;
  }

  async function once(url: string, kind: HttpKind): Promise<{ response: Response; body: string }> {
    if (!isFetchableUrl(url, options.allowLocalHosts)) throw new BlockedUrlError();
    await waitForTurn(new URL(url).hostname.toLowerCase());
    requests++;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CRAWL_TIMEOUT_MS);
    try {
      const response = await options.fetch(url, {
        headers: {
          "user-agent": CRAWL_USER_AGENT,
          accept: kind === "page" ? "text/html,application/xhtml+xml" : "application/xml,text/xml,text/plain,*/*;q=0.5",
          "accept-language": "pl-PL,pl;q=0.9",
        },
        redirect: "manual",
        signal: controller.signal,
      });
      const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
      const readable = response.status >= 200 && response.status < 300;
      if (!readable) {
        await response.body?.cancel().catch(() => undefined);
        return { response, body: "" };
      }
      if (kind === "page" && !contentType.includes("html")) {
        await response.body?.cancel().catch(() => undefined);
        return { response, body: "" };
      }
      let bytes = await readCapped(response, kind === "xml" ? SITEMAP_MAX_BYTES : kind === "robots" ? 300_000 : CRAWL_MAX_BYTES);
      // A .xml.gz sitemap arrives as raw gzip (a gzip Content-Encoding is already undone by fetch).
      if (kind === "xml" && bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = new Uint8Array(gunzipSync(bytes, { maxOutputLength: 60_000_000 }));
      return { response, body: new TextDecoder("utf-8", { fatal: false }).decode(bytes) };
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async get(url, kind) {
      let current = url;
      for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        const { response, body } = await once(current, kind);
        if (response.status >= 300 && response.status < 400) {
          const location = response.headers.get("location");
          if (!location) return { status: response.status, finalUrl: current, contentType: "", body: "", offSite: false };
          const next = new URL(location, current);
          // Only inside the same site (example.pl <-> www.example.pl).
          if (hostWithoutWww(next.hostname) !== hostWithoutWww(new URL(current).hostname)) {
            return { status: response.status, finalUrl: current, contentType: "", body: "", offSite: true };
          }
          current = next.toString();
          continue;
        }
        return { status: response.status, finalUrl: current, contentType: response.headers.get("content-type") ?? "", body, offSite: false };
      }
      return { status: 429, finalUrl: current, contentType: "", body: "", offSite: false };
    },
    setInterval(host, ms) {
      intervals.set(hostWithoutWww(host), ms);
    },
    get requests() {
      return requests;
    },
  };
}
