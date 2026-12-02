/**
 * Shop probe (npm run shops:probe): can this shop be crawled?
 *   1. robots.txt: when it forbids our agent, crawl_ok = false and the shop is skipped.
 *   2. sitemap: robots.txt "Sitemap:" lines, then /sitemap.xml, then the first product-looking child of a sitemap index.
 *   3. the product URL pattern of that sitemap,
 *   4. five sample product pages: JSON-LD Product / Offer (or meta tags) with a price.
 * crawl_ok = at least 4 of the 5 pages with a price. Fetching is injected (tests run on fixtures).
 */
import type { Http } from "./http.ts";
import { MAX_CRAWL_DELAY_SEC, ROBOTS_ALLOW_ALL, forbidsCrawling, parseCrawlRobots, requestIntervalMs, type CrawlRobots } from "./robots.ts";
import { detectProductPattern, filterProductUrls, isSameSite, orderChildSitemaps, parseSitemap } from "./sitemap.ts";
import { extractProduct } from "./parse.ts";

export const PROBE_SAMPLE_SIZE = 5;
export const PROBE_MIN_WITH_PRICE = 4;

export type ProbeShop = { domain: string; name: string; tier: string; sitemap?: string | null };

export type ProbeResult = {
  domain: string;
  crawl_ok: boolean;
  /** Share (0..1) of the sample pages with a usable price. */
  crawl_rate: number;
  has_jsonld: boolean;
  sitemap_url: string | null;
  product_url_pattern: string | null;
  /** Short reason in Polish for the report ("OK" when crawl_ok). */
  note: string;
};

const fail = (domain: string, note: string, extra: Partial<ProbeResult> = {}): ProbeResult => ({
  domain,
  crawl_ok: false,
  crawl_rate: 0,
  has_jsonld: false,
  sitemap_url: null,
  product_url_pattern: null,
  note,
  ...extra,
});

async function textOf(http: Http, url: string, kind: "robots" | "xml"): Promise<string | null> {
  try {
    const result = await http.get(url, kind);
    return result.status >= 200 && result.status < 300 && result.body ? result.body : null;
  } catch {
    return null;
  }
}

/** Evenly spread sample of the candidate URLs (not only the first ones, which are often the oldest). */
export function spreadSample<T>(items: readonly T[], count: number): T[] {
  if (items.length <= count) return [...items];
  return Array.from({ length: count }, (_, index) => items[Math.floor((index * items.length) / count)]);
}

export async function probeShop(shop: ProbeShop, http: Http): Promise<ProbeResult> {
  const domain = shop.domain;
  const origin = `https://${domain}`;

  const robotsText = await textOf(http, `${origin}/robots.txt`, "robots");
  const robots: CrawlRobots = robotsText ? parseCrawlRobots(robotsText) : ROBOTS_ALLOW_ALL;
  if (forbidsCrawling(robots)) return fail(domain, "robots.txt zabrania");
  if ((robots.crawlDelaySec ?? 0) > MAX_CRAWL_DELAY_SEC) return fail(domain, `Crawl-delay ${robots.crawlDelaySec} s jest za długi`);
  http.setInterval(domain, requestIntervalMs(robots));

  // Sitemap: the shop's own hint, robots.txt, then the default place.
  const sitemapCandidates = [...(shop.sitemap ? [shop.sitemap] : []), ...robots.sitemaps, `${origin}/sitemap.xml`];
  let sitemapUrl: string | null = null;
  let sitemapXml: string | null = null;
  for (const candidate of [...new Set(sitemapCandidates)].slice(0, 4)) {
    const xml = await textOf(http, candidate, "xml");
    if (xml && /<(?:\w+:)?(?:urlset|sitemapindex)[\s>]/i.test(xml)) {
      sitemapUrl = candidate;
      sitemapXml = xml;
      break;
    }
  }
  if (!sitemapUrl || !sitemapXml) return fail(domain, "brak sitemapy");

  // The URL list we detect the pattern on: the sitemap itself, or the first readable product child of an index.
  let parsed = parseSitemap(sitemapXml);
  let listUrl = sitemapUrl;
  if (parsed.kind === "index") {
    let found = false;
    for (const child of orderChildSitemaps(parsed.entries.filter((entry) => isSameSite(entry.loc, domain))).slice(0, 3)) {
      const xml = await textOf(http, child.loc, "xml");
      const childParsed = xml ? parseSitemap(xml) : null;
      if (childParsed && childParsed.kind === "urlset" && childParsed.entries.length > 0) {
        parsed = childParsed;
        listUrl = child.loc;
        found = true;
        break;
      }
    }
    if (!found) return fail(domain, "sitemap bez adresów produktów", { sitemap_url: sitemapUrl });
  }
  const urls = parsed.entries.map((entry) => entry.loc);
  const detected = detectProductPattern(urls, listUrl);
  if (!detected) return fail(domain, "nie rozpoznano adresów produktów", { sitemap_url: sitemapUrl });

  const candidates = filterProductUrls(urls, detected.pattern, domain).filter((url) => {
    try {
      const parsedUrl = new URL(url);
      return robots.isAllowed(`${parsedUrl.pathname}${parsedUrl.search}`);
    } catch {
      return false;
    }
  });
  if (candidates.length < PROBE_SAMPLE_SIZE) return fail(domain, `za mało adresów produktów (${candidates.length})`, { sitemap_url: sitemapUrl, product_url_pattern: detected.pattern });

  let withPrice = 0;
  let withJsonLd = 0;
  let blocked = false;
  for (const url of spreadSample(candidates, PROBE_SAMPLE_SIZE)) {
    try {
      const page = await http.get(url, "page");
      if (page.status === 429 || page.status === 403) {
        blocked = true;
        break;
      }
      if (page.status < 200 || page.status >= 300 || !page.body) continue;
      const product = extractProduct(page.body);
      if (product?.source === "jsonld") withJsonLd++;
      if (product && product.pricePln !== null && product.pricePln > 0) withPrice++;
    } catch {
      // An unreadable page counts as a page without a price.
    }
  }
  const rate = Math.round((withPrice / PROBE_SAMPLE_SIZE) * 1000) / 1000;
  const base = { crawl_rate: rate, has_jsonld: withJsonLd > 0, sitemap_url: sitemapUrl, product_url_pattern: detected.pattern };
  if (blocked) return fail(domain, "sklep blokuje (403/429)", base);
  if (withPrice < PROBE_MIN_WITH_PRICE) return fail(domain, `cena na ${withPrice} z ${PROBE_SAMPLE_SIZE} stron${withJsonLd === 0 ? ", brak JSON-LD" : ""}`, base);
  return { domain, crawl_ok: true, ...base, note: "OK" };
}

export function formatProbeReport(rows: { domain: string; tier: string; result: ProbeResult }[]): string {
  const lines = ["sklep | tier | crawl_rate | powód"];
  for (const { domain, tier, result } of rows) {
    lines.push(`${domain} | ${tier} | ${result.crawl_rate.toFixed(2)} | ${result.crawl_ok ? "OK" : result.note}`);
  }
  const ok = rows.filter((row) => row.result.crawl_ok).length;
  lines.push("", `Gotowe do crawlowania: ${ok} z ${rows.length} sklepów.`);
  return lines.join("\n");
}
