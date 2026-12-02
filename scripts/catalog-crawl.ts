/**
 * Crawls the product pages of shops with crawl_ok (sitemap.xml + JSON-LD), ZERO AI, one request per second per domain,
 * at most 4 domains at once. Real network and real database: it runs in GitHub Actions (workflow "Katalog").
 *
 *   npm run catalog:crawl                      CRAWL_PER_SHOP (120) pages per shop, CRAWL_MAX_MINUTES (15) in total
 *   npm run catalog:crawl -- --only coffeedesk.com --limit 30
 *   npm run catalog:crawl -- --dry-run         list the shops that would be crawled, fetch nothing
 */
export {};
process.env.REAL_DB ??= "true";
process.env.NEXT_PUBLIC_SUPABASE_URL ||= process.env.SUPABASE_URL;

const args = process.argv.slice(2);
const flagValue = (name: string) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : args.find((arg) => arg.startsWith(`${name}=`))?.split("=")[1];
};
const dryRun = args.includes("--dry-run") || process.env.DRY_RUN === "1";
const only = flagValue("--only") ?? process.env.ONLY;
const positive = (value: string | undefined, fallback: number) => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
};

const { createHttp } = await import("../lib/crawl/http.ts");
const { DEFAULT_CRAWL_PER_SHOP, runCrawl } = await import("../lib/crawl/run.ts");
const { appendStepSummary, formatCrawlSummary } = await import("../lib/crawl/summary.ts");
const { getRepos } = await import("../lib/services/db.ts");
type FetchLike = import("../lib/crawl/http.ts").FetchLike;

const perShop = Math.floor(positive(flagValue("--limit") ?? process.env.LIMIT ?? process.env.CRAWL_PER_SHOP, DEFAULT_CRAWL_PER_SHOP));
const maxMinutes = positive(process.env.CRAWL_MAX_MINUTES, 15);
const repos = getRepos();
const shops = (await repos.crawl.listShops()).filter((shop) => shop.crawl_ok && shop.sitemap_url && (!only || shop.domain === only));
console.log(`Crawl: ${shops.length} sklepów, maks. ${perShop} stron na sklep, limit czasu ${maxMinutes} min.`);
if (dryRun) {
  for (const shop of shops) console.log(`- ${shop.domain} (${shop.tier ?? "general"}) kursor: ${shop.crawl_cursor ?? "początek"}`);
  process.exit(0);
}

const started = Date.now();
const run = await repos.crawl.createRun("crawl");
const http = createHttp({
  fetch: globalThis.fetch as unknown as FetchLike,
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
});
const summary = await runCrawl(
  shops.map((shop) => ({ id: shop.id, domain: shop.domain, name: shop.name, sitemap_url: shop.sitemap_url ?? null, product_url_pattern: shop.product_url_pattern ?? null, crawl_cursor: shop.crawl_cursor ?? null })),
  http,
  {
    loadKnown: (domain) => repos.crawl.loadKnown(domain),
    upsertProducts: (rows) => repos.crawl.upsertCrawled(rows),
    saveCursor: (shopId, cursor, crawledAt) => repos.crawl.saveCursor(shopId, cursor, crawledAt),
  },
  { perShop, deadlineMs: started + maxMinutes * 60_000, now: () => Date.now(), log: (message) => console.log(message) },
);
const minutes = Math.round(((Date.now() - started) / 60000) * 100) / 100;
console.log(`\nDodane: ${summary.added}, zaktualizowane: ${summary.updated}, odrzucone: ${summary.rejected}, zapytań: ${summary.requests}, minut: ${minutes}`);
if (summary.shopsWithErrors.length > 0) console.log(`Sklepy z błędami: ${summary.shopsWithErrors.map((shop) => `${shop.domain} (${shop.error})`).join(", ")}`);
appendStepSummary(formatCrawlSummary(summary, minutes));
await repos.crawl.finishRun(run.id, {
  status: summary.shopsWithErrors.length > 0 ? "partial" : "completed",
  added: summary.added,
  updated: summary.updated,
  rejected: summary.rejected,
  minutes,
  details: { shopsWithErrors: summary.shopsWithErrors, rejectedByReason: summary.rejectedByReason, skippedForTime: summary.skippedForTime, requests: summary.requests },
});
