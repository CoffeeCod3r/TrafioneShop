/**
 * sitemap.xml reading: urlset and sitemap index, product URL pattern detection, child sitemap ordering.
 * Portable (no imports).
 */

export type SitemapEntry = { loc: string; lastmod: string | null };
export type ParsedSitemap = { kind: "index" | "urlset"; entries: SitemapEntry[] };

const decodeEntities = (value: string) =>
  value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .trim();

/** Reads <urlset> or <sitemapindex>. Tolerates namespaces, CDATA and missing lastmod. Never throws. */
export function parseSitemap(xml: string): ParsedSitemap {
  const kind = /<(?:\w+:)?sitemapindex[\s>]/i.test(xml) ? "index" : "urlset";
  const block = kind === "index" ? /<(?:\w+:)?sitemap[\s>][\s\S]*?<\/(?:\w+:)?sitemap>/gi : /<(?:\w+:)?url[\s>][\s\S]*?<\/(?:\w+:)?url>/gi;
  const entries: SitemapEntry[] = [];
  for (const match of xml.matchAll(block)) {
    const loc = /<(?:\w+:)?loc>([\s\S]*?)<\/(?:\w+:)?loc>/i.exec(match[0])?.[1];
    if (!loc) continue;
    const lastmod = /<(?:\w+:)?lastmod>([\s\S]*?)<\/(?:\w+:)?lastmod>/i.exec(match[0])?.[1];
    entries.push({ loc: decodeEntities(loc), lastmod: lastmod ? decodeEntities(lastmod) : null });
  }
  return { kind, entries };
}

const NON_PRODUCT_SITEMAP = /categor|kategori|blog|post|news|article|artykul|page|strony|cms|brand|marka|manufactur|image|obraz|video|tag|search|filter|store|sklepy|local/i;
const PRODUCT_SITEMAP = /product|produkt|item|offer|oferta|towar|artyku[lł]y-handl|goods|sku/i;

/** Child sitemaps of an index, product ones first (by name); the rest keeps its order. Obvious non-product ones are dropped. */
export function orderChildSitemaps(entries: readonly SitemapEntry[]): SitemapEntry[] {
  // "sitemap" itself contains "item": judge only the rest of the file name.
  const label = (entry: SitemapEntry) => entry.loc.replace(/sitemap/gi, "");
  const named = entries.filter((entry) => PRODUCT_SITEMAP.test(label(entry)));
  if (named.length > 0) return named;
  const rest = entries.filter((entry) => !NON_PRODUCT_SITEMAP.test(label(entry)));
  return rest.length > 0 ? rest : [...entries];
}

/** Pages that are never products, whatever the shop's URL scheme. */
const NON_PRODUCT_URL = /\/(?:blog|poradnik|poradniki|artykul|artykuly|aktualnosci|news|kontakt|regulamin|o-nas|o-firmie|polityka|kategoria|kategorie|category|categories|marki|producenci|wyszukiwarka|search|koszyk|cart|login|logowanie|rejestracja|konto|account|faq|pomoc|help|sklepy|punkty-odbioru|cms|content)(?:\/|$|\?)/i;

export const isLikelyNonProductUrl = (url: string): boolean => NON_PRODUCT_URL.test(url);

/** Typical product URL shapes, most specific first. Each is a candidate "product_url_pattern". */
const PATTERN_CANDIDATES: RegExp[] = [
  /\/(?:p|pd|prod|product|products|produkt|produkty|towar|item|oferta|artykul)\/[^/?#]+/i,
  /,p\d+(?:\.html?)?(?:[?#].*)?$/i,
  /[-_]p-?\d{3,}(?:\.html?)?(?:[?#].*)?$/i,
  /\/[^/?#]+-\d{4,}(?:\.html?)?\/?(?:[?#].*)?$/i,
  /\/\d{4,}[-_][^/?#]+(?:\.html?)?\/?$/i,
  /\/[^/?#]+\/\d{4,}\/?$/i,
  /\/[^/?#]{12,}\.html?$/i,
];

export type DetectedPattern = { pattern: string; share: number; sample: number };

/**
 * Finds the pattern that matches most of the sitemap's URLs. A shape counts when it covers at least 30 % of a
 * sample of up to 500 URLs; a sitemap that is clearly a product sitemap (by its name) falls back to "everything
 * that is not an obvious non-product page". Returns null when nothing fits.
 */
export function detectProductPattern(urls: readonly string[], sitemapUrl = ""): DetectedPattern | null {
  const sample = urls.filter((url) => !isLikelyNonProductUrl(url)).slice(0, 500);
  if (sample.length === 0) return null;
  let best: DetectedPattern | null = null;
  for (const candidate of PATTERN_CANDIDATES) {
    const hits = sample.filter((url) => candidate.test(url)).length;
    const share = hits / sample.length;
    if (share >= 0.3 && (!best || share > best.share + 0.05)) best = { pattern: candidate.source, share, sample: sample.length };
  }
  if (best) return best;
  if (PRODUCT_SITEMAP.test(sitemapUrl.replace(/sitemap/gi, ""))) return { pattern: "^https?://", share: 1, sample: sample.length };
  return null;
}

/** The address belongs to the shop's site (its domain or a subdomain, with or without www). */
export function isSameSite(url: string, domain: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
    const shop = domain.toLowerCase().replace(/^www\./, "");
    return host === shop || host.endsWith(`.${shop}`);
  } catch {
    return false;
  }
}

/** URLs of a sitemap that look like product pages (own pattern, never an obvious non-product page). */
export function filterProductUrls(urls: readonly string[], pattern: string | null, domain: string): string[] {
  const regex = pattern ? new RegExp(pattern, "i") : null;
  const host = domain.toLowerCase();
  return urls.filter((url) => {
    try {
      const parsed = new URL(url);
      const hostname = parsed.hostname.toLowerCase();
      if (hostname !== host && !hostname.endsWith(`.${host}`)) return false;
    } catch {
      return false;
    }
    return !isLikelyNonProductUrl(url) && (!regex || regex.test(url));
  });
}
