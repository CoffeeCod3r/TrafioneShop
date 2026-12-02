/**
 * The crawler (npm run catalog:crawl): for each shop with crawl_ok, product URLs from its sitemap, a polite fetch of
 * each page, JSON-LD / meta parsing, keep-or-reject rules, deduplication, upsert. ZERO AI. Progress is kept in the
 * shop's crawl_cursor, so the next run continues where this one stopped.
 * All I/O is injected (http, store, clock): the tests run it on saved fixtures. Node-only (through http.ts).
 */
import type { Http } from "./http.ts";
import { type CrawlCursor, advanceCursor, parseCursor, serializeCursor } from "./cursor.ts";
import type { RejectReason } from "./filters.ts";
import { parseProductPage } from "./parse.ts";
import { ROBOTS_ALLOW_ALL, MAX_CRAWL_DELAY_SEC, forbidsCrawling, parseCrawlRobots, requestIntervalMs, type CrawlRobots } from "./robots.ts";
import { filterProductUrls, isSameSite, orderChildSitemaps, parseSitemap } from "./sitemap.ts";
import { externalIdFor, nameKeyOf, normalizeProductUrl } from "./url.ts";

export const DEFAULT_CRAWL_PER_SHOP = 120;
export const MAX_PARALLEL_DOMAINS = 4;
/** Consecutive failed requests (timeouts, 5xx) after which the shop is left for this run. */
const MAX_CONSECUTIVE_ERRORS = 4;
const SUPPORTED_CRAWL_SOURCE = "crawl" as const;

export type CrawlShop = {
  id: string;
  domain: string;
  name: string;
  sitemap_url: string | null;
  product_url_pattern: string | null;
  crawl_cursor: string | null;
};

/** A product ready for the products table (network direct, source crawl, no shop photo). */
export type CrawledProduct = {
  shop_domain: string;
  merchant: string;
  external_id: string;
  name: string;
  name_key: string;
  description: string | null;
  price_pln: number;
  url: string;
  brand: string | null;
  crawl_category: string | null;
  checked_at: string;
  source: typeof SUPPORTED_CRAWL_SOURCE;
};

export type KnownProducts = { externalIds: Set<string>; nameKeys: Set<string> };

export type CrawlStore = {
  loadKnown(domain: string): Promise<KnownProducts>;
  /** Upserts by (network direct, external_id); fields the crawl does not own (tags, rec_tags, category) stay as they are. */
  upsertProducts(rows: CrawledProduct[]): Promise<void>;
  saveCursor(shopId: string, cursor: string | null, crawledAt: string): Promise<void>;
};

export type ShopReport = {
  domain: string;
  /** Pages requested (each one costs a request). */
  fetched: number;
  added: number;
  updated: number;
  rejected: Partial<Record<RejectReason, number>>;
  /** Why the shop was left early (blocked, robots, no_sitemap, ...); null when it ran normally. */
  error: string | null;
  cursor: string | null;
};

export type CrawlOptions = {
  perShop: number;
  /** The run stops starting new shops, and stops inside a shop, after this moment (ms since epoch). */
  deadlineMs: number | null;
  parallel?: number;
  now: () => number;
  log?: (message: string) => void;
};

const bump = (report: ShopReport, reason: RejectReason) => {
  report.rejected[reason] = (report.rejected[reason] ?? 0) + 1;
};

async function loadRobots(http: Http, origin: string): Promise<CrawlRobots> {
  try {
    const result = await http.get(`${origin}/robots.txt`, "robots");
    return result.status >= 200 && result.status < 300 && result.body ? parseCrawlRobots(result.body) : ROBOTS_ALLOW_ALL;
  } catch {
    return ROBOTS_ALLOW_ALL;
  }
}

/** Crawls one shop: up to `perShop` product pages, continuing from the shop's cursor. Never throws. */
export async function crawlShop(shop: CrawlShop, http: Http, store: CrawlStore, options: CrawlOptions): Promise<ShopReport> {
  const report: ShopReport = { domain: shop.domain, fetched: 0, added: 0, updated: 0, rejected: {}, error: null, cursor: shop.crawl_cursor };
  const origin = `https://${shop.domain}`;
  const outOfTime = () => options.deadlineMs !== null && options.now() >= options.deadlineMs;
  try {
    if (!shop.sitemap_url) return { ...report, error: "no_sitemap" };
    const robots = await loadRobots(http, origin);
    if (forbidsCrawling(robots)) return { ...report, error: "robots_disallow" };
    if ((robots.crawlDelaySec ?? 0) > MAX_CRAWL_DELAY_SEC) return { ...report, error: "crawl_delay_too_long" };
    http.setInterval(shop.domain, requestIntervalMs(robots));

    const root = await http.get(shop.sitemap_url, "xml");
    if (root.status === 429 || root.status === 403) return { ...report, error: "blocked" };
    if (root.status < 200 || root.status >= 300 || !root.body) return { ...report, error: `sitemap_http_${root.status}` };
    const parsedRoot = parseSitemap(root.body);
    // Child sitemaps of another site are never followed.
    const children = parsedRoot.kind === "index" ? orderChildSitemaps(parsedRoot.entries.filter((entry) => isSameSite(entry.loc, shop.domain))).map((entry) => entry.loc) : [shop.sitemap_url];
    if (children.length === 0) return { ...report, error: "empty_sitemap" };

    const known = await store.loadKnown(shop.domain);
    const batch: CrawledProduct[] = [];
    const seenIds = new Set<string>();
    const seenNames = new Set<string>();
    let cursor: CrawlCursor = parseCursor(shop.crawl_cursor);
    if (cursor.child >= children.length) cursor = { ...cursor, child: 0, offset: 0 };
    let budget = options.perShop;
    let consecutiveErrors = 0;
    let stop = false;

    while (budget > 0 && !stop && !outOfTime()) {
      const childUrl = children[cursor.child];
      let urls: string[];
      if (parsedRoot.kind === "urlset") {
        urls = parsedRoot.entries.map((entry) => entry.loc);
      } else {
        const child = await http.get(childUrl, "xml");
        if (child.status === 429 || child.status === 403) {
          report.error = "blocked";
          break;
        }
        const parsed = child.status >= 200 && child.status < 300 && child.body ? parseSitemap(child.body) : null;
        // A child that cannot be read is skipped (the cursor moves on), a nested index is not followed.
        urls = parsed && parsed.kind === "urlset" ? parsed.entries.map((entry) => entry.loc) : [];
      }
      const candidates = new Set(filterProductUrls(urls, shop.product_url_pattern, shop.domain));
      let consumed = 0;
      for (let index = cursor.offset; index < urls.length; index++) {
        if (budget <= 0 || outOfTime()) break;
        const url = urls[index];
        if (!candidates.has(url)) {
          consumed++;
          continue;
        }
        const path = (() => {
          try {
            const parsed = new URL(url);
            return `${parsed.pathname}${parsed.search}`;
          } catch {
            return "/";
          }
        })();
        if (!robots.isAllowed(path)) {
          bump(report, "robots");
          consumed++;
          continue;
        }
        let page;
        try {
          page = await http.get(url, "page");
        } catch {
          // Timeout or a refused address: counts as an error, the URL is retried by a later pass.
          budget--;
          report.fetched++;
          if (++consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
            report.error = "too_many_errors";
            stop = true;
            break;
          }
          consumed++;
          continue;
        }
        budget--;
        report.fetched++;
        if (page.status === 429 || page.status === 403) {
          // The shop does not want more: stop here and continue from this very page next run.
          report.error = "blocked";
          stop = true;
          break;
        }
        consumed++;
        if (page.status >= 500) {
          if (++consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
            report.error = "too_many_errors";
            stop = true;
            break;
          }
          continue;
        }
        consecutiveErrors = 0;
        if (page.status === 404 || page.status === 410) {
          bump(report, "gone");
          continue;
        }
        if (page.status < 200 || page.status >= 300 || page.offSite || !page.body) {
          bump(report, page.status >= 200 && page.status < 300 ? "not_html" : "gone");
          continue;
        }
        const outcome = parseProductPage(page.body);
        if (!outcome.ok) {
          bump(report, outcome.reason);
          continue;
        }
        const normalized = normalizeProductUrl(page.finalUrl) ?? page.finalUrl;
        const product = outcome.product;
        const externalId = externalIdFor(normalized);
        const nameKey = nameKeyOf(product.name);
        // One address is one product; one name in one shop is one product (colour and size variants are not repeated).
        const sameAddress = seenIds.has(externalId);
        const sameName = nameKey !== "" && (seenNames.has(nameKey) || (known.nameKeys.has(nameKey) && !known.externalIds.has(externalId)));
        if (sameAddress || sameName) {
          bump(report, "duplicate");
          continue;
        }
        seenIds.add(externalId);
        seenNames.add(nameKey);
        if (known.externalIds.has(externalId)) report.updated++;
        else report.added++;
        batch.push({
          shop_domain: shop.domain,
          merchant: shop.name,
          external_id: externalId,
          name: product.name,
          name_key: nameKey,
          description: product.description,
          price_pln: Math.round((product.pricePln ?? 0) * 100) / 100,
          url: normalized,
          brand: product.brand,
          crawl_category: product.categoryPath,
          checked_at: new Date(options.now()).toISOString(),
          source: SUPPORTED_CRAWL_SOURCE,
        });
      }

      if (report.error === "blocked" || stop) {
        // Stay on the page that was refused: only what was really handled is skipped.
        cursor = advanceCursor(cursor, consumed, urls.length, children.length).cursor;
        break;
      }
      const moved = advanceCursor(cursor, consumed, urls.length, children.length);
      cursor = moved.cursor;
      // The whole sitemap was read: this run ends here (a shop is never read twice in one run).
      if (moved.wrapped) break;
    }

    if (batch.length > 0) await store.upsertProducts(batch);
    report.cursor = serializeCursor(cursor);
    await store.saveCursor(shop.id, report.cursor, new Date(options.now()).toISOString());
    return report;
  } catch (error) {
    report.error = `error:${error instanceof Error ? error.name : "unknown"}`;
    return report;
  }
}

export type CrawlSummary = {
  shops: ShopReport[];
  added: number;
  updated: number;
  rejected: number;
  rejectedByReason: Partial<Record<RejectReason, number>>;
  shopsWithErrors: { domain: string; error: string }[];
  skippedForTime: string[];
  requests: number;
};

/** Crawls the shops, at most `parallel` (4) at a time, until the deadline. Shops not reached are listed. */
export async function runCrawl(shops: CrawlShop[], http: Http, store: CrawlStore, options: CrawlOptions): Promise<CrawlSummary> {
  const reports: ShopReport[] = [];
  const skippedForTime: string[] = [];
  const queue = [...shops];
  const worker = async () => {
    for (;;) {
      const shop = queue.shift();
      if (!shop) return;
      if (options.deadlineMs !== null && options.now() >= options.deadlineMs) {
        skippedForTime.push(shop.domain);
        continue;
      }
      const report = await crawlShop(shop, http, store, options);
      reports.push(report);
      options.log?.(
        `${report.domain}: +${report.added} ~${report.updated} odrzucone ${Object.values(report.rejected).reduce((sum, n) => sum + (n ?? 0), 0)}${report.error ? ` | ${report.error}` : ""}`,
      );
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(options.parallel ?? MAX_PARALLEL_DOMAINS, MAX_PARALLEL_DOMAINS)) }, worker));

  const rejectedByReason: Partial<Record<RejectReason, number>> = {};
  for (const report of reports) {
    for (const [reason, count] of Object.entries(report.rejected)) rejectedByReason[reason as RejectReason] = (rejectedByReason[reason as RejectReason] ?? 0) + (count ?? 0);
  }
  return {
    shops: reports,
    added: reports.reduce((sum, report) => sum + report.added, 0),
    updated: reports.reduce((sum, report) => sum + report.updated, 0),
    rejected: Object.values(rejectedByReason).reduce((sum, n) => sum + (n ?? 0), 0),
    rejectedByReason,
    shopsWithErrors: reports.filter((report) => report.error).map((report) => ({ domain: report.domain, error: report.error as string })),
    skippedForTime,
    requests: http.requests,
  };
}
