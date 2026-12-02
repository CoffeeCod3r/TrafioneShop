/**
 * Probes the shops of seeds/shops.ts: robots.txt, sitemap, product URL pattern, 5 sample pages with a price.
 * Sets crawl_ok / crawl_rate / has_jsonld / sitemap_url / product_url_pattern in allowed_shops and prints the report
 * "shop | tier | crawl_rate | reason". Real network and real database: run it in GitHub Actions (workflow "Katalog").
 *
 *   npm run shops:probe                     all shops
 *   npm run shops:probe -- --only coffeedesk.com
 *   npm run shops:probe -- --dry-run        probe and print, save nothing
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

const { SHOP_SEEDS, validateSeeds } = await import("../seeds/shops.ts");
const { createHttp } = await import("../lib/crawl/http.ts");
const { probeShop, formatProbeReport } = await import("../lib/crawl/probe.ts");
const { appendStepSummary } = await import("../lib/crawl/summary.ts");
const { getRepos } = await import("../lib/services/db.ts");
type FetchLike = import("../lib/crawl/http.ts").FetchLike;

const problems = validateSeeds();
if (problems.length > 0) {
  console.error(`Lista sklepów ma błędy:\n- ${problems.join("\n- ")}`);
  process.exit(1);
}

const started = Date.now();
const repos = getRepos();
let run: { id: string } | null = null;
let shops: { id: string | null; domain: string; name: string; tier: string; sitemap: string | null; sitemap_url: string | null }[];
if (dryRun) {
  shops = SHOP_SEEDS.map((seed) => ({ id: null, domain: seed.domain, name: seed.name, tier: seed.tier, sitemap: seed.sitemap ?? null, sitemap_url: null }));
} else {
  await repos.crawl.syncShopSeeds(SHOP_SEEDS);
  const seedByDomain = new Map(SHOP_SEEDS.map((seed) => [seed.domain, seed]));
  // Only shops from the list are probed: older shops of allowed_shops keep working as they are.
  shops = (await repos.crawl.listShops())
    .filter((shop) => seedByDomain.has(shop.domain))
    .map((shop) => ({ id: shop.id, domain: shop.domain, name: shop.name, tier: shop.tier ?? "general", sitemap: seedByDomain.get(shop.domain)?.sitemap ?? null, sitemap_url: shop.sitemap_url ?? null }));
  run = await repos.crawl.createRun("probe");
}
if (only) shops = shops.filter((shop) => shop.domain === only);

const http = createHttp({
  fetch: globalThis.fetch as unknown as FetchLike,
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
});

const rows: { domain: string; tier: string; result: Awaited<ReturnType<typeof probeShop>> }[] = [];
const queue = [...shops];
await Promise.all(
  Array.from({ length: 4 }, async () => {
    for (let shop = queue.shift(); shop; shop = queue.shift()) {
      const result = await probeShop(shop, http);
      rows.push({ domain: shop.domain, tier: shop.tier, result });
      console.log(`${shop.domain}: ${result.crawl_ok ? "OK" : result.note}`);
      if (!dryRun && shop.id) {
        await repos.crawl.saveProbe(shop.id, {
          crawl_ok: result.crawl_ok,
          crawl_rate: result.crawl_rate,
          has_jsonld: result.has_jsonld,
          sitemap_url: result.sitemap_url,
          product_url_pattern: result.product_url_pattern,
          probe_note: result.note.slice(0, 200),
          last_probe_at: new Date().toISOString(),
          // A shop is offered (links, pool) only when it can really be read; one that fails keeps its old state.
          ...(result.crawl_ok ? { active: true } : {}),
          // The sitemap changed: start the crawl from the beginning.
          ...(result.sitemap_url !== shop.sitemap_url ? { crawl_cursor: null } : {}),
        });
      }
    }
  }),
);

rows.sort((a, b) => a.domain.localeCompare(b.domain));
const report = formatProbeReport(rows);
console.log(`\n${report}`);
appendStepSummary(`## Test sklepów (probe)\n\n${rows.map((row) => `- ${row.result.crawl_ok ? "✅" : "❌"} **${row.domain}** (${row.tier}, ${row.result.crawl_rate.toFixed(2)}): ${row.result.crawl_ok ? "OK" : row.result.note}`).join("\n")}\n\n${rows.filter((row) => row.result.crawl_ok).length} z ${rows.length} gotowych do crawlowania.`);
if (run) {
  await repos.crawl.finishRun(run.id, {
    status: "completed",
    minutes: Math.round(((Date.now() - started) / 60000) * 100) / 100,
    details: { shops: rows.length, ok: rows.filter((row) => row.result.crawl_ok).length, failed: rows.filter((row) => !row.result.crawl_ok).map((row) => `${row.domain}: ${row.result.note}`) },
  });
}
