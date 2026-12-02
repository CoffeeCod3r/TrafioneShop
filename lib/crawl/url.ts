/**
 * Address and name helpers of the crawler. normalizeProductUrl is the same normalization as lib/search/core.ts
 * normalizeUrl (so one address is one product whichever source found it). Portable (only a relative import).
 */
import { createHash } from "node:crypto";

import { normalizeForMatching } from "../tags.ts";

/** Comparable form of a URL: no hash, no trailing slash, no tracking params, lowercase host. */
export function normalizeProductUrl(value: string): string | null {
  try {
    const url = new URL(value);
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_|gclid|fbclid)/i.test(key)) url.searchParams.delete(key);
    }
    url.hostname = url.hostname.toLowerCase();
    return url.toString().replace(/\/$/, "");
  } catch {
    return null;
  }
}

/** Stable id of a product address (the same as lib/search/core.ts externalIdForUrl). */
export function externalIdFor(url: string): string {
  return createHash("sha256").update(normalizeProductUrl(url) ?? url).digest("hex").slice(0, 32);
}

/** Normalized product name: the second half of the (shop + name) duplicate key. */
export function nameKeyOf(name: string): string {
  return normalizeForMatching(name)
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .slice(0, 120);
}

export const hostWithoutWww = (hostname: string): string => hostname.toLowerCase().replace(/^www\./, "");
