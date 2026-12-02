/**
 * Tests of the crawl-based catalog, on saved fixtures only (no network, no AI, no real database):
 *
 *   npm run test:crawl
 *
 * parser (JSON-LD, AggregateOffer, meta fallback, rejections), robots (Disallow, Crawl-delay, Sitemap), sitemaps
 * (urlset, index, pattern), cursor, deduplication, the crawler (resume, 403/429 stop), the shop probe, the shop list.
 */
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const tempDir = mkdtempSync(path.join(tmpdir(), "crawl-test-"));
process.env.DEMO_DB_PATH = path.join(tempDir, "db.json");
process.env.REAL_DB = "false";
process.env.MOCK_MODE = "true";

const { parseProductPage, parsePrice, extractProduct } = await import("../lib/crawl/parse.ts");
const { parseCrawlRobots, forbidsCrawling, requestIntervalMs, CRAWL_USER_AGENT } = await import("../lib/crawl/robots.ts");
const { parseSitemap, orderChildSitemaps, detectProductPattern, filterProductUrls } = await import("../lib/crawl/sitemap.ts");
const { parseCursor, serializeCursor, advanceCursor } = await import("../lib/crawl/cursor.ts");
const { crawlShop, runCrawl } = await import("../lib/crawl/run.ts");
const { probeShop } = await import("../lib/crawl/probe.ts");
const { createHttp } = await import("../lib/crawl/http.ts");
const { restrictedKind } = await import("../lib/crawl/filters.ts");
const { externalIdFor, nameKeyOf, normalizeProductUrl } = await import("../lib/crawl/url.ts");
const { SHOP_SEEDS, CORE_INTERESTS, validateSeeds } = await import("../seeds/shops.ts");
const { getRepos } = await import("../lib/services/db.ts");
type Http = import("../lib/crawl/http.ts").Http;
type CrawlShop = import("../lib/crawl/run.ts").CrawlShop;

let failures = 0;
function check(condition: boolean, text: string): void {
  console.log(`  ${condition ? "OK  " : "FAIL"}  ${text}`);
  if (!condition) failures++;
}
const section = (title: string) => console.log(`\n${title}`);
const fixture = (name: string) => readFileSync(path.join(import.meta.dirname, "fixtures", "crawl", name), "utf8");

// ---------------------------------------------------------------------------
section("Parser: 6 saved product pages");
{
  const offer = parseProductPage(fixture("product-offer.html"));
  check(offer.ok && offer.product.pricePln === 899 && offer.product.currency === "PLN", "Offer: price 899 PLN");
  check(offer.ok && offer.product.brand === "De'Longhi" && offer.product.source === "jsonld", "Offer: brand and JSON-LD source");
  check(offer.ok && offer.product.categoryPath === "Ekspresy do kawy > Ekspresy automatyczne", "BreadcrumbList: path without home and without the product itself");
  check(offer.ok && !offer.product.description?.includes("<p>") && (offer.product.description?.length ?? 0) <= 300, "description: tags stripped, max 300 characters");
  check(offer.ok && offer.product.imageUrl === "https://img.example.pl/magnifica.jpg", "image address is read by the parser");

  const expensive = parseProductPage(fixture("product-aggregate.html"));
  check(!expensive.ok && expensive.reason === "too_expensive" && expensive.product?.pricePln === 1299, "AggregateOffer in @graph: lowPrice '1 299,00' = 1299 -> over 1000 zł rejected");

  const aggregate = parseProductPage(fixture("product-aggregate-cheap.html"));
  check(aggregate.ok && aggregate.product.pricePln === 79.9, "AggregateOffer: lowPrice 79.9, in stock through one offer");
  check(aggregate.ok && aggregate.product.categoryPath === "Sport > Joga i pilates", "breadcrumbs in a top-level array");

  const noPrice = parseProductPage(fixture("product-no-price.html"));
  check(!noPrice.ok && noPrice.reason === "no_price", "Product without offers: rejected (no_price)");

  const meta = parseProductPage(fixture("product-meta-only.html"));
  check(meta.ok && meta.product.pricePln === 149.9 && meta.product.source === "meta", "no JSON-LD: price 149,90 from product:price:amount");
  check(meta.ok && meta.product.available && meta.product.name.startsWith("Gra planszowa Catan"), "meta: name from og:title, in stock");

  const soldOut = parseProductPage(fixture("product-out-of-stock.html"));
  check(!soldOut.ok && soldOut.reason === "unavailable", "OutOfStock: rejected (unavailable)");
}

section("Parser: rejection rules and price formats");
{
  const page = (offer: string, extra = "") =>
    `<html lang="pl"><script type="application/ld+json">{"@type":"Product","name":"Produkt testowy ${extra}","offers":${offer}}</script></html>`;
  const eur = parseProductPage(page('{"@type":"Offer","price":"20","priceCurrency":"EUR","availability":"InStock"}'));
  check(!eur.ok && eur.reason === "currency", "EUR is rejected");
  const noCurrencyPl = parseProductPage(page('{"@type":"Offer","price":"20","availability":"InStock"}'));
  check(noCurrencyPl.ok, "no currency on a Polish page (lang=pl) is read as PLN");
  const noCurrencyOther = parseProductPage(page('{"@type":"Offer","price":"20"}').replace('lang="pl"', 'lang="en"'));
  check(!noCurrencyOther.ok && noCurrencyOther.reason === "currency", "no currency on a non-Polish page is rejected");
  check(parseProductPage(page('{"@type":"Offer","price":"1000.00","priceCurrency":"PLN"}')).ok, "exactly 1000 zł is kept");
  const over = parseProductPage(page('{"@type":"Offer","price":"1000.01","priceCurrency":"PLN"}'));
  check(!over.ok && over.reason === "too_expensive", "1000.01 zł is rejected");
  check(!parseProductPage("<html>nothing</html>").ok, "a page without product data is rejected");
  check(extractProduct('<script type="application/ld+json">{broken json</script><meta property="og:type" content="product"><meta property="og:title" content="X produkt"><meta property="product:price:amount" content="10">') !== null, "broken JSON-LD falls back to meta");
  const prices: [unknown, number | null][] = [["1 299,00", 1299], ["1.299,00", 1299], ["1,299.00", 1299], ["299.5", 299.5], ["49,90 zł", 49.9], [12, 12], ["", null], ["gratis", null]];
  check(prices.every(([input, expected]) => parsePrice(input) === expected), "price formats: 1 299,00 | 1.299,00 | 1,299.00 | 299.5 | 49,90 zł");

  const kinds: [string, string | null, string | null][] = [
    ["Whisky Single Malt 0,7 l", null, "alcohol"],
    ["Wino czerwone Merlot", "Alkohole > Wina", "alcohol"],
    ["Kieliszki do wina 6 szt.", "Dom > Szkło", null],
    ["Korkociąg kelnerski", "Akcesoria do wina", null],
    ["Papierosy elektroniczne Vape Pro", null, "tobacco"],
    ["Wiatrówka 4,5 mm", "Broń", "weapon"],
    ["Pistolet do kleju na gorąco", "Narzędzia", null],
    ["Wibrator", "Erotyka", "adult"],
    ["Ekspres do kawy", "AGD", null],
    ["Szampon do włosów", "Uroda", null],
  ];
  check(kinds.every(([name, category, expected]) => restrictedKind(name, category) === expected), "adult / alcohol / tobacco / weapon filter (and glasses, pistol glue gun, shampoo stay)");
  const bad = parseProductPage(page('{"@type":"Offer","price":"59","priceCurrency":"PLN","availability":"InStock"}', "Whisky 0,7 l"));
  check(!bad.ok && bad.reason === "restricted", "alcohol product page is rejected as restricted");
}

// ---------------------------------------------------------------------------
section("robots.txt: Disallow, Crawl-delay, Sitemap");
{
  const allow = parseCrawlRobots(fixture("robots-allow.txt"));
  check(allow.isAllowed("/produkt/x-1") && !allow.isAllowed("/koszyk") && allow.isAllowed("/koszyk/pomoc"), "Disallow with an Allow exception");
  check(!allow.isAllowed("/lista?sort=cena"), "wildcard rule /*?sort=");
  check(allow.crawlDelaySec === 2 && requestIntervalMs(allow) === 2000, "Crawl-delay 2 s -> 2000 ms between requests");
  check(allow.sitemaps.length === 2 && allow.sitemaps[0].endsWith("sitemap_index.xml"), "Sitemap lines");
  check(!forbidsCrawling(allow), "a normal robots.txt does not forbid crawling");
  const closed = parseCrawlRobots(fixture("robots-disallow.txt"));
  check(forbidsCrawling(closed) && closed.crawlDelaySec === 10, "Disallow: / for PrezentoskopBot forbids crawling (Crawl-delay 10)");
  check(requestIntervalMs(parseCrawlRobots("User-agent: *\nDisallow:")) === 1000, "no Crawl-delay: 1 request per second");
  check(CRAWL_USER_AGENT === "PrezentoskopBot (+https://prezentoskop.pl/kontakt)", "honest User-Agent");
}

section("Sitemaps: urlset, index, product pattern");
{
  const urlset = parseSitemap(fixture("sitemap-urlset.xml"));
  check(urlset.kind === "urlset" && urlset.entries.length === 10, "urlset with 10 addresses (CDATA decoded)");
  check(urlset.entries[0].lastmod === "2026-11-30", "lastmod is read");
  const index = parseSitemap(fixture("sitemap-index.xml"));
  const ordered = orderChildSitemaps(index.entries);
  check(index.kind === "index" && index.entries.length === 4, "sitemap index with 4 children");
  check(ordered.length === 2 && ordered.every((entry) => entry.loc.includes("products")), "product sitemaps first, categories and blog dropped");
  const urls = urlset.entries.map((entry) => entry.loc);
  const detected = detectProductPattern(urls, "https://sklep-kawowy.example/sitemap.xml");
  check(detected !== null && detected.share >= 0.7, "pattern detected on /produkt/<slug>-<id>");
  const products = filterProductUrls(urls, detected?.pattern ?? null, "sklep-kawowy.example");
  check(products.length === 7 && !products.some((url) => /blog|kategoria|kontakt/.test(url)), "blog, category and contact pages are not products");
  check(filterProductUrls(["https://obcy.example/produkt/a-1001"], detected?.pattern ?? null, "sklep-kawowy.example").length === 0, "another domain is never crawled");
  check(detectProductPattern(["https://a.pl/", "https://a.pl/o-nas"], "x.xml") === null, "no pattern when nothing looks like a product");
}

section("Cursor");
{
  check(parseCursor(null).child === 0 && parseCursor("garbage").offset === 0, "no or damaged cursor = start");
  const first = advanceCursor(parseCursor(null), 120, 300, 2);
  check(first.cursor.offset === 120 && !first.wrapped, "120 pages handled: offset 120");
  const nextChild = advanceCursor(first.cursor, 180, 300, 2);
  check(nextChild.cursor.child === 1 && nextChild.cursor.offset === 0 && !nextChild.wrapped, "sitemap used up: next child");
  const wrapped = advanceCursor(nextChild.cursor, 300, 300, 2);
  check(wrapped.wrapped && wrapped.cursor.child === 0 && wrapped.cursor.pass === 1, "last child used up: back to the start, pass 1");
  check(parseCursor(serializeCursor(wrapped.cursor)).pass === 1, "cursor survives serialization");
}

section("URLs and duplicates");
{
  const a = "https://Sklep.example/produkt/x-1?utm_source=a#top";
  const b = "https://sklep.example/produkt/x-1/";
  check(normalizeProductUrl(a) === normalizeProductUrl(b) && externalIdFor(a) === externalIdFor(b), "tracking parameters, hash, host case and trailing slash do not make a new product");
  check(nameKeyOf("Kubek „Kawa” – 300 ml!") === nameKeyOf("kubek kawa 300 ML"), "name key ignores case, quotes and punctuation");
}

// ---------------------------------------------------------------------------
// A fake Http over the fixtures: no network. Counts requests per URL.
const HOST = "https://sklep-kawowy.example";
const pages: Record<string, string> = {
  [`${HOST}/robots.txt`]: fixture("robots-allow.txt"),
  [`${HOST}/sitemap.xml`]: fixture("sitemap-urlset.xml"),
  [`${HOST}/produkt/ekspres-magnifica-s-1001`]: fixture("product-offer.html"),
  [`${HOST}/produkt/klocki-technic-rajdowka-1002`]: fixture("product-aggregate.html"),
  [`${HOST}/produkt/mata-do-jogi-premium-1003`]: fixture("product-aggregate-cheap.html"),
  [`${HOST}/produkt/zestaw-herbat-swiata-1004`]: fixture("product-no-price.html"),
  [`${HOST}/produkt/gra-catan-1005`]: fixture("product-meta-only.html"),
  [`${HOST}/produkt/swieca-sojowa-1006`]: fixture("product-out-of-stock.html"),
};
function fakeHttp(overrides: Record<string, number | string> = {}): Http & { fetchedPages: string[] } {
  const fetchedPages: string[] = [];
  let requests = 0;
  return {
    fetchedPages,
    get requests() {
      return requests;
    },
    setInterval: () => undefined,
    async get(url, kind) {
      requests++;
      const key = normalizeProductUrl(url) ?? url;
      const override = overrides[key];
      if (kind === "page") fetchedPages.push(key);
      if (typeof override === "number") return { status: override, finalUrl: url, contentType: "text/html", body: "", offSite: false };
      const body = typeof override === "string" ? override : pages[key];
      if (body === undefined) return { status: 404, finalUrl: url, contentType: "text/html", body: "", offSite: false };
      return { status: 200, finalUrl: url, contentType: "text/html", body, offSite: false };
    },
  };
}
function memoryStore() {
  const products = new Map<string, import("../lib/crawl/run.ts").CrawledProduct>();
  const cursors = new Map<string, string | null>();
  return {
    products,
    cursors,
    store: {
      loadKnown: async () => ({ externalIds: new Set(products.keys()), nameKeys: new Set([...products.values()].map((p) => p.name_key)) }),
      upsertProducts: async (rows: import("../lib/crawl/run.ts").CrawledProduct[]) => {
        for (const row of rows) products.set(row.external_id, row);
      },
      saveCursor: async (id: string, cursor: string | null) => {
        cursors.set(id, cursor);
      },
    },
  };
}
const shop = (patch: Partial<CrawlShop> = {}): CrawlShop => ({
  id: "shop-1",
  domain: "sklep-kawowy.example",
  name: "Sklep Kawowy",
  sitemap_url: `${HOST}/sitemap.xml`,
  product_url_pattern: detectProductPattern(parseSitemap(fixture("sitemap-urlset.xml")).entries.map((e) => e.loc), "")?.pattern ?? null,
  crawl_cursor: null,
  ...patch,
});
const options = { perShop: 120, deadlineMs: null, now: () => Date.UTC(2026, 11, 3, 2, 0, 0) };

section("Crawler: fixtures end to end");
{
  const http = fakeHttp();
  const { store, products } = memoryStore();
  const report = await crawlShop(shop(), http, store, options);
  check(report.error === null, "no error");
  check(products.size === 3, `3 products kept (Offer, cheap AggregateOffer, meta-only) - got ${products.size}`);
  check(report.rejected.too_expensive === 1 && report.rejected.no_price === 1 && report.rejected.unavailable === 1, "rejected: 1 over 1000 zł, 1 without price, 1 unavailable");
  check(report.rejected.duplicate === 1, "the same address with other tracking parameters is a duplicate");
  check(!http.fetchedPages.some((url) => /blog|kategoria|kontakt/.test(url)), "blog, category and contact pages are never fetched");
  const row = [...products.values()].find((p) => p.name.includes("Magnifica"));
  check(row?.shop_domain === "sklep-kawowy.example" && row.source === "crawl" && row.crawl_category === "Ekspresy do kawy > Ekspresy automatyczne", "saved row: shop, source crawl, breadcrumb");
  check(row !== undefined && !("image_url" in row), "no shop photo is stored");
  const again = memoryStore();
  const second = await crawlShop(shop({ crawl_cursor: report.cursor }), fakeHttp(), again.store, options);
  check(second.fetched > 0 && again.products.size === 3, "after a full pass the cursor wrapped and the next run starts over");
  check(parseCursor(report.cursor).pass === 1, "cursor pass counter grew after a full pass");
}

section("Crawler: resumes from the cursor");
{
  const { store, products, cursors } = memoryStore();
  const http1 = fakeHttp();
  const first = await crawlShop(shop(), http1, store, { ...options, perShop: 2 });
  check(first.fetched === 2 && parseCursor(first.cursor).offset > 0, "run 1: 2 pages, cursor saved");
  check(cursors.get("shop-1") === first.cursor, "cursor stored through the store");
  const http2 = fakeHttp();
  const second = await crawlShop(shop({ crawl_cursor: first.cursor }), http2, store, { ...options, perShop: 2 });
  check(second.fetched === 2 && http1.fetchedPages.every((url) => !http2.fetchedPages.includes(url)), "run 2 continues with other pages, not from the start");
  const http3 = fakeHttp();
  await crawlShop(shop({ crawl_cursor: second.cursor }), http3, store, { ...options, perShop: 5 });
  const all = new Set([...http1.fetchedPages, ...http2.fetchedPages, ...http3.fetchedPages]);
  check(all.size >= 6 && products.size === 3, "three runs together read every product page once");
}

section("Crawler: politeness and stops");
{
  const blocked = fakeHttp({ [`${HOST}/produkt/klocki-technic-rajdowka-1002`]: 429 });
  const { store, products } = memoryStore();
  const report = await crawlShop(shop(), blocked, store, options);
  check(report.error === "blocked", "429 stops the shop for this run");
  check(products.size === 1 && !blocked.fetchedPages.some((url) => url.includes("1003")), "nothing after the blocked page was fetched; earlier products were saved");
  check(parseCursor(report.cursor).offset === 1, "cursor stays on the blocked page (offset 1)");
  const forbidden = fakeHttp({ [`${HOST}/produkt/ekspres-magnifica-s-1001`]: 403 });
  check((await crawlShop(shop(), forbidden, memoryStore().store, options)).error === "blocked", "403 stops the shop too");
  const closed = fakeHttp({ [`${HOST}/robots.txt`]: fixture("robots-disallow.txt") });
  const closedReport = await crawlShop(shop(), closed, memoryStore().store, options);
  check(closedReport.error === "robots_disallow" && closed.fetchedPages.length === 0, "robots.txt Disallow: no page is fetched");
  const slow = fakeHttp({ [`${HOST}/robots.txt`]: "User-agent: *\nCrawl-delay: 90\n" });
  check((await crawlShop(shop(), slow, memoryStore().store, options)).error === "crawl_delay_too_long", "a Crawl-delay of 90 s leaves the shop alone");
  const noSitemap = await crawlShop(shop({ sitemap_url: null }), fakeHttp(), memoryStore().store, options);
  check(noSitemap.error === "no_sitemap", "no sitemap: nothing to do");
  const timeUp = await crawlShop(shop(), fakeHttp(), memoryStore().store, { ...options, deadlineMs: 0 });
  check(timeUp.fetched === 0, "past the deadline no page is fetched");

  const indexHttp = fakeHttp({
    [`${HOST}/sitemap.xml`]: fixture("sitemap-index.xml"),
    [`${HOST}/sitemap-products-1.xml`]: fixture("sitemap-urlset.xml"),
    [`${HOST}/sitemap-products-2.xml`]: '<urlset><url><loc>https://sklep-kawowy.example/produkt/dodatkowy-2001</loc></url></urlset>',
    [`${HOST}/produkt/dodatkowy-2001`]: fixture("product-meta-only.html").replaceAll("Catan", "Dodatek"),
  });
  const indexed = memoryStore();
  const indexedReport = await crawlShop(shop(), indexHttp, indexed.store, options);
  check(indexedReport.error === null && indexed.products.size === 4, `sitemap index: both product sitemaps are read (4 products) - got ${indexed.products.size}`);
  check(!indexHttp.fetchedPages.some((url) => url.includes("categories")), "category and blog sitemaps of the index are not read");

  const foreign = fakeHttp({
    [`${HOST}/sitemap.xml`]: '<sitemapindex><sitemap><loc>https://obcy.example/sitemap-products.xml</loc></sitemap></sitemapindex>',
    "https://obcy.example/sitemap-products.xml": fixture("sitemap-urlset.xml"),
  });
  const foreignReport = await crawlShop(shop(), foreign, memoryStore().store, options);
  check(foreignReport.error === "empty_sitemap" && foreign.fetchedPages.length === 0, "a child sitemap on another site is never followed");

  const summary = await runCrawl([shop(), shop({ id: "shop-2", domain: "drugi.example", sitemap_url: null })], fakeHttp(), memoryStore().store, options);
  check(summary.shops.length === 2 && summary.shopsWithErrors.some((s) => s.domain === "drugi.example"), "runCrawl reports shops with errors (the second has no sitemap on the fake server)");
  check(summary.added === 3 && summary.rejected >= 4, "runCrawl totals: added and rejected");
}

section("HTTP layer: User-Agent, 1 request per second per domain, 8 s timeout");
{
  let clock = 0;
  const sleeps: number[] = [];
  const seen: { url: string; ua: string; at: number }[] = [];
  const http = createHttp({
    fetch: async (url, init) => {
      seen.push({ url, ua: init.headers["user-agent"], at: clock });
      return new Response("<html></html>", { status: 200, headers: { "content-type": "text/html" } });
    },
    now: () => clock,
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
  });
  await http.get("https://a.example/1", "page");
  await http.get("https://a.example/2", "page");
  await http.get("https://b.example/1", "page");
  check(seen.every((request) => request.ua === CRAWL_USER_AGENT), "every request sends the PrezentoskopBot User-Agent");
  check(seen[1].at - seen[0].at >= 1000 && seen[2].at - seen[1].at === 0, "second request to a.example waits 1 s; another domain does not wait");
  http.setInterval("a.example", 3000);
  await http.get("https://a.example/3", "page");
  check(seen[3].at - seen[1].at >= 3000, "a Crawl-delay of 3 s is respected");
  await http.get("https://www.a.example/4", "page");
  check(seen[4].at - seen[3].at >= 3000, "www.a.example and a.example are one site: same lane, same interval");
  let blockedLocal = false;
  try {
    await http.get("http://127.0.0.1/x", "page");
  } catch {
    blockedLocal = true;
  }
  check(blockedLocal, "local and non-https addresses are refused (SSRF guard)");
  const redirecting = createHttp({
    fetch: async () => new Response(null, { status: 301, headers: { location: "https://inny.example/x" } }),
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
  });
  check((await redirecting.get("https://a.example/1", "page")).offSite, "a redirect to another site is not followed");
}

section("Probe");
{
  const probeHttp = (overrides: Record<string, number | string> = {}) => {
    const http = fakeHttp({
      [`${HOST}/sitemap_index.xml`]: fixture("sitemap-index.xml"),
      [`${HOST}/sitemap-products-1.xml`]: fixture("sitemap-urlset.xml"),
      [`${HOST}/produkt/klocki-technic-rajdowka-1002`]: fixture("product-offer.html"),
      [`${HOST}/produkt/zestaw-herbat-swiata-1004`]: fixture("product-offer.html"),
      [`${HOST}/produkt/swieca-sojowa-1006`]: fixture("product-aggregate-cheap.html"),
      ...overrides,
    });
    return http;
  };
  const ok = await probeShop({ domain: "sklep-kawowy.example", name: "Sklep", tier: "category" }, probeHttp());
  check(ok.crawl_ok && ok.crawl_rate >= 0.8 && ok.has_jsonld, `shop with prices on >= 4 of 5 sample pages: crawl_ok (rate ${ok.crawl_rate})`);
  check(ok.sitemap_url === `${HOST}/sitemap_index.xml` && ok.product_url_pattern !== null, "sitemap found through robots.txt 'Sitemap:' and a product pattern detected");
  const poor = await probeShop(
    { domain: "sklep-kawowy.example", name: "Sklep", tier: "category" },
    probeHttp({ [`${HOST}/produkt/ekspres-magnifica-s-1001`]: fixture("product-no-price.html"), [`${HOST}/produkt/klocki-technic-rajdowka-1002`]: fixture("product-no-price.html") }),
  );
  check(!poor.crawl_ok && poor.crawl_rate < 0.8, "3 of 5 pages with a price: not crawlable");
  const closed = await probeShop({ domain: "sklep-kawowy.example", name: "Sklep", tier: "category" }, probeHttp({ [`${HOST}/robots.txt`]: fixture("robots-disallow.txt") }));
  check(!closed.crawl_ok && /robots/.test(closed.note), "robots.txt Disallow: crawl_ok = false, shop skipped");
  const none = await probeShop({ domain: "sklep-kawowy.example", name: "Sklep", tier: "category" }, fakeHttp({ [`${HOST}/robots.txt`]: "User-agent: *\n", [`${HOST}/sitemap.xml`]: 404 }));
  check(!none.crawl_ok && /sitemap/.test(none.note), "no sitemap anywhere: crawl_ok = false with a reason");
}

section("Shop list (seeds/shops.ts)");
{
  check(validateSeeds().length === 0, `list is valid (${validateSeeds().join("; ") || "no problems"})`);
  // The list was cut to what the 2026-12-02 probe could read; coverage per interest is the job of npm run coverage:report.
  check(SHOP_SEEDS.length >= 30 && SHOP_SEEDS.length <= 100, `between 30 and 100 shops (${SHOP_SEEDS.length})`);
  check(SHOP_SEEDS[0].tier === "general", "the first shop is a general one (the demo test below relies on it)");
  const perInterest = CORE_INTERESTS.map((interest) => [interest, SHOP_SEEDS.filter((s) => s.categories.includes(interest)).length] as const);
  check(perInterest.filter(([, count]) => count === 0).length <= 3, `at most 3 core interests without any shop (${perInterest.map(([i, c]) => `${i}:${c}`).join(" ")})`);
  check(CORE_INTERESTS.length === 16, "16 core interests");
}

section("Demo database implementation of the crawl repository");
{
  const repos = getRepos();
  const sync = await repos.crawl.syncShopSeeds(SHOP_SEEDS.slice(0, 5));
  check(sync.inserted > 0, "seeds are copied into allowed_shops");
  const again = await repos.crawl.syncShopSeeds(SHOP_SEEDS.slice(0, 5));
  check(again.inserted === 0 && again.updated === 5, "a second sync inserts nothing");
  const shops = await repos.crawl.listShops();
  const first = shops.find((s) => s.domain === SHOP_SEEDS[0].domain);
  check(first !== undefined && first.active === false && first.tier === "general", "new shops start inactive");
  await repos.crawl.saveProbe(first!.id, { crawl_ok: true, crawl_rate: 1, has_jsonld: true, sitemap_url: `${HOST}/sitemap.xml`, product_url_pattern: null, probe_note: "OK", last_probe_at: new Date().toISOString(), active: true });
  const { store } = memoryStore();
  void store;
  const row = {
    shop_domain: first!.domain, merchant: first!.name, external_id: externalIdFor("https://empik.com/p/1"), name: "Kubek", name_key: "kubek", description: null,
    price_pln: 25, url: "https://empik.com/p/1", brand: null, crawl_category: "Dom > Kubki", checked_at: new Date().toISOString(), source: "crawl" as const,
  };
  await repos.crawl.upsertCrawled([row]);
  await repos.crawl.upsertCrawled([{ ...row, price_pln: 27 }]);
  const known = await repos.crawl.loadKnown(first!.domain);
  check(known.externalIds.size === 1 && known.nameKeys.has("kubek"), "crawled product upserted once (same address)");
  const toTag = await repos.crawl.listForRuleTagging({ all: false });
  check(toTag.length === 1 && toTag[0].price_pln === 27, "the update changed the price, no duplicate row");
}

console.log(failures === 0 ? "\nAll crawl tests passed." : `\n${failures} crawl test(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
