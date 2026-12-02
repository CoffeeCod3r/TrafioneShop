/**
 * Tests of the paid search of the database (no web search, no network, demo database):
 *   10 DIFFERENT products without repeats of the free 5, from >= 5 shops, all checked within 3 days, in budget;
 *   sold-out / dead links replaced before showing; fewer than 10 -> refund (single) or the credit back (pack);
 *   dedications: one call without tools, templates on error or when the daily AI budget is used up.
 *   npm run test:paid
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.DEMO_DB_PATH = path.join(mkdtempSync(path.join(tmpdir(), "test-paid-db-")), "demo-db.json");
process.env.MOCK_MODE = "true";

const { runPaidDbSearch, selectPaidPicks, deepWanted, PAID_COUNT } = await import("../lib/search/db-search.ts");
const { dedicationTemplates } = await import("../lib/search/dedication-templates.ts");
const { writeDedicationsWithClaude, parseDedicationsText } = await import("../lib/search/core.ts");
const { dispatchSearch, handleSearchFailure } = await import("../lib/search/job.ts");
const { getRepos } = await import("../lib/services/db.ts");
const { tagCrawledProduct } = await import("../lib/catalog/tag-rules.ts");
const { externalIdFor, nameKeyOf } = await import("../lib/crawl/url.ts");
type SearchJob = import("../lib/search/core.ts").SearchJob;
type WebPick = import("../lib/paid/schema.ts").WebPick;
type Scored = import("../lib/recommend/score.ts").Scored;
type CheckOutcome = import("../lib/catalog-check/check.ts").CheckOutcome;

let failed = 0;
function check(ok: boolean, label: string) {
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${label}`);
  if (!ok) failed++;
}
const section = (title: string) => console.log(`\n${title}`);

const repos = getRepos();
const NOW = Date.now();
const iso = (daysAgo: number) => new Date(NOW - daysAgo * 86_400_000).toISOString();

// --- a crawled catalog: shops s1..s12, each with products of several categories --------------------------------
const SHOPS = Array.from({ length: 12 }, (_, i) => `s${i + 1}`);
await repos.crawl.syncShopSeeds(SHOPS.map((shop, i) => ({ domain: `${shop}.example`, name: `Sklep ${i + 1}`, tier: i % 4 === 0 ? ("niche" as const) : ("category" as const), categories: ["kawa"] })));
for (const shop of await repos.crawl.listShops()) {
  if (shop.domain.endsWith(".example")) {
    await repos.crawl.saveProbe(shop.id, { crawl_ok: true, crawl_rate: 1, has_jsonld: true, sitemap_url: null, product_url_pattern: null, probe_note: "OK", last_probe_at: iso(0), active: true });
  }
}
const CATEGORIES = [
  ["Kawa i herbata > Kawa ziarnista", "Kawa ziarnista"],
  ["Kawa i herbata > Herbaty", "Herbata liściasta"],
  ["Kuchnia > Garnki", "Garnek"],
  ["Dom > Dekoracje", "Wazon"],
  ["Sport > Fitness", "Mata do ćwiczeń"],
  ["Książki > Kryminały", "Kryminał"],
  ["Anime > Figurki anime", "Figurka anime"],
];
let counter = 0;
async function addProduct(shop: string, categoryIndex: number, price: number, extra: { daysAgo?: number; name?: string } = {}) {
  counter++;
  const [category, label] = CATEGORIES[categoryIndex];
  const name = extra.name ?? `${label} ${shop} numer ${counter}`;
  const url = `https://${shop}.example/produkt/${counter}`;
  await repos.crawl.upsertCrawled([
    { shop_domain: `${shop}.example`, merchant: `Sklep ${shop.slice(1)}`, external_id: externalIdFor(url), name, name_key: nameKeyOf(name), description: null, price_pln: price, url, brand: null, crawl_category: category, checked_at: iso(extra.daysAgo ?? 0.5), source: "crawl" },
  ]);
  return url;
}
for (const shop of SHOPS) for (let c = 0; c < CATEGORIES.length; c++) await addProduct(shop, c, 45 + ((counter * 7) % 50));
async function tagAll() {
  const list = await repos.crawl.listForRuleTagging({ all: true });
  await repos.crawl.saveRuleTags(list.map((product) => tagCrawledProduct(product, iso(0)).patch));
}
await tagAll();

const ANSWERS = { recipient: "friend", budget: 100, occasion: "birthday", interests: ["kawa", "gotowanie", "herbata"], lifestyle: "homebody", giftType: "thing" };
async function seedResult(freeCount: number, extra: Record<string, unknown> = {}, offer: "single" | "pack10" = "single") {
  const all = await repos.crawl.listForCoverage();
  const free = all.filter((p) => p.tags.includes("kawa")).slice(0, freeCount).map((p) => p.id);
  const result = await repos.results.create({
    answers: ANSWERS as never, budget_pln: 100, recipient: "friend", tags: ["kawa", "gotowanie", "herbata"], avoid: [], product_ids: free, paid_status: "searching", ...extra,
  } as never);
  const { purchase } = await repos.purchases.createIfNew({
    result_id: result.id, stripe_session_id: `demo_cs_${crypto.randomUUID()}`, payment_intent_id: null, amount_pln: offer === "single" ? 4.99 : 14.99, price_variant: 499,
    status: "paid", offer, searches_total: offer === "single" ? 1 : 10, searches_left: offer === "single" ? 1 : 9, pack_code: offer === "pack10" ? `pack-${crypto.randomUUID().slice(0, 18)}` : null,
  } as never);
  const job: SearchJob = { kind: "paid", resultId: result.id, purchaseId: purchase.id, count: 10, maxSearches: 6, maxFetches: 15 };
  return { job, free, resultId: result.id, purchaseId: purchase.id };
}
const okLink = async (): Promise<CheckOutcome> => ({ kind: "ok", price: null, availability: "in_stock", source: "jsonld", finalUrl: "https://x" });
const picksOf = async (resultId: string) => ((await repos.results.getById(resultId))?.web_picks ?? []) as unknown as WebPick[];

section("The search: 10 different products, 5+ shops, fresh, in budget");
{
  const { job, free, resultId } = await seedResult(5);
  const calls: string[] = [];
  const outcome = await runPaidDbSearch(job, { checkLink: async (url) => (calls.push(url), okLink()), budgetExceeded: async () => false });
  const result = await repos.results.getById(resultId);
  const picks = await picksOf(resultId);
  check(outcome.ok && result?.paid_status === "ready", "the search succeeds and the result is ready");
  check(picks.length === PAID_COUNT && new Set(picks.map((pick) => pick.url)).size === PAID_COUNT, "10 different products");
  check(new Set(picks.map((pick) => pick.shopDomain)).size >= 5, `from at least 5 shops (${new Set(picks.map((p) => p.shopDomain)).size})`);
  const freeProducts = await repos.products.getByIds(free);
  const freeUrls = new Set(freeProducts.map((product) => product.url));
  check(picks.every((pick) => !freeUrls.has(pick.url)), "no repeat of the 5 free picks");
  check(picks.every((pick) => pick.pricePln <= 100 && pick.source === "pool"), "all inside the budget, source pool (data only)");
  check(picks.every((pick) => NOW - Date.parse(pick.checkedAt) < 3 * 86_400_000), "every product was checked within 3 days");
  check(calls.length >= 10 && calls.length <= 14, `a quick GET of the links before showing (${calls.length} requests)`);
  check(Array.isArray(result?.dedications) && (result?.dedications as string[]).length === 3, "3 dedications");
  check(picks.slice(0, 5).some((pick) => /kawa|garnek/i.test(pick.title)), "the best matches (kawa, gotowanie) come first");
  const perShop = new Map<string, number>();
  for (const pick of picks) perShop.set(pick.shopDomain, (perShop.get(pick.shopDomain) ?? 0) + 1);
  check(Math.max(...perShop.values()) <= 3, "at most 3 per shop");
}

section("Dead and sold-out links are replaced");
{
  const { job, resultId } = await seedResult(5);
  const bad = new Set<string>();
  const outcome = await runPaidDbSearch(job, {
    checkLink: async (url): Promise<CheckOutcome> => {
      // The first three links asked about are dead: gone, sold out, over budget.
      if (bad.size < 3) {
        bad.add(url);
        return bad.size === 1 ? { kind: "gone", reason: "http_404" } : bad.size === 2 ? { kind: "sold_out" } : { kind: "ok", price: 150, availability: "in_stock", source: "jsonld", finalUrl: url };
      }
      return okLink();
    },
    budgetExceeded: async () => false,
  });
  const picks = await picksOf(resultId);
  check(outcome.ok && picks.length === PAID_COUNT, "still 10 products after replacing 3");
  check(picks.every((pick) => !bad.has(pick.url)), "none of the 3 bad links is shown");
  const soldOut = [...bad][1];
  const products = await repos.products.getByIds((await repos.crawl.listForCoverage()).map((p) => p.id));
  check(products.find((p) => p.url === soldOut)?.status === "out_of_stock", "a sold-out product is marked out_of_stock in the pool");
  check(products.find((p) => p.url === [...bad][0])?.failed_checks === 1, "a dead link gets a failed check");
}

section("Timeouts and blocks do not remove a product");
{
  const { job, resultId } = await seedResult(5);
  const outcome = await runPaidDbSearch(job, { checkLink: async () => ({ kind: "error", reason: "timeout" }), budgetExceeded: async () => false });
  check(outcome.ok && (await picksOf(resultId)).length === PAID_COUNT, "a product that only timed out is kept (it was checked within 3 days)");
}

section("Stale checks, enough shops, enough products");
{
  // A separate catalog: 3 fresh products of s1 and stale ones everywhere.
  const { job, resultId } = await seedResult(5);
  // Make all but 6 products stale.
  const all = await repos.products.getByIds((await repos.crawl.listForCoverage()).map((p) => p.id));
  // Only s1 and s2 products stay fresh (6 + 6 = 12, but from 2 shops).
  for (const product of all) {
    const fresh = product.shop_domain === "s1.example" || product.shop_domain === "s2.example";
    if (!fresh) await repos.catalog.applyCheck(product.id, { failed_checks: 0, last_check_at: iso(6), last_check_result: "ok", checked_at: iso(6) });
  }
  const outcome = await runPaidDbSearch(job, { checkLink: okLink, budgetExceeded: async () => false });
  check(!outcome.ok && /^too_few_(products|shops)_/.test(outcome.reason), `products from only 2 shops: no result (${outcome.ok ? "ok" : outcome.reason})`);
  const found = await picksOf(resultId);
  check(found.length > 0 && found.every((pick) => ["s1.example", "s2.example"].includes(pick.shopDomain)), "products older than 3 days are never offered");
  check((await repos.results.getById(resultId))?.paid_status === "searching", "the result waits for the refund handler");
  // Single search: refund keeps the found products visible.
  await handleSearchFailure(job, outcome.ok ? "" : outcome.reason);
  const refunded = await repos.results.getById(resultId);
  check(refunded?.paid_status === "refunded" && ((refunded.web_picks as unknown[]) ?? []).length === found.length, "single search: full refund, the found products stay visible for free");
  const purchase = await repos.purchases.getById(job.purchaseId!);
  check(purchase?.status === "refunded", "the purchase is marked refunded");

  // Pack: the credit goes back instead.
  const pack = await seedResult(5, {}, "pack10");
  const packOutcome = await runPaidDbSearch(pack.job, { checkLink: okLink, budgetExceeded: async () => false });
  await handleSearchFailure(pack.job, packOutcome.ok ? "" : packOutcome.reason);
  const packPurchase = await repos.purchases.getById(pack.purchaseId);
  check(!packOutcome.ok && packPurchase?.searches_left === 10 && packPurchase.status === "paid", "pack: the credit comes back (10 of 10), no money refund");
  check((await repos.results.getById(pack.resultId))?.paid_status === "none", "pack: the result can be searched again");

  // Restore freshness for the following tests.
  for (const product of all) await repos.catalog.applyCheck(product.id, { failed_checks: 0, last_check_at: iso(0.2), last_check_result: "ok", checked_at: iso(0.2) });
}

section("Description and photo tags");
{
  const wanted = deepWanted({ ...ANSWERS, description: "kocha anime, nie lubi kawy" } as never, ["sport"], []);
  check(wanted.interests.includes("anime") && wanted.interests.includes("sport"), "description (dictionary) and stored photo tags become interests");
  check(wanted.avoid.includes("kawa") && !wanted.interests.includes("kawa"), "a negated interest is avoided");
  const { job, resultId } = await seedResult(5, { answers: { ...ANSWERS, interests: ["dom", "sport", "książki"], description: "kocha anime" }, tags: ["dom", "sport", "książki"] });
  const outcome = await runPaidDbSearch(job, { checkLink: okLink, budgetExceeded: async () => false });
  const picks = await picksOf(resultId);
  check(outcome.ok && picks.some((pick) => /anime/i.test(pick.title)), "an anime description brings anime products into the 10");
}

section("Choosing 10 from 5+ shops (pure)");
{
  const item = (id: string, shop: string, category: string) => ({ row: { id, merchant: shop, category } }) as unknown as Scored;
  // The 6 best are all from shop a; the 5 shops must still be there.
  const ranked = [
    ...Array.from({ length: 6 }, (_, i) => item(`a${i}`, "a", `c${i}`)),
    item("b1", "b", "x1"), item("c1", "c", "x2"), item("d1", "d", "x3"), item("e1", "e", "x4"), item("b2", "b", "x5"), item("c2", "c", "x6"), item("d2", "d", "x7"),
  ];
  const picks = selectPaidPicks(ranked);
  check(picks.length === 10, "10 picks");
  check(new Set(picks.map((p) => p.row.merchant)).size >= 5, "at least 5 shops although the top of the list is one shop");
  check(picks.filter((p) => p.row.merchant === "a").length <= 3, "at most 3 from one shop");
  check(selectPaidPicks(ranked.slice(0, 3)).length === 3, "a short list gives what there is");
  check(selectPaidPicks(ranked, 10, 5, [ranked[0]]).includes(ranked[0]), "pinned (verified) picks are kept");
}

section("Dedications: one call, no tools, 400 tokens; templates on error or budget");
{
  const requests: Record<string, unknown>[] = [];
  const client = {
    messages: {
      create: async (request: Record<string, unknown>) => {
        requests.push(request);
        return { model: "m", content: [{ type: "text", text: '```json\n["Pierwsza dedykacja dla Ciebie","Druga dedykacja z humorem","Trzecia krótka"]\n```' }], usage: { input_tokens: 50, output_tokens: 30 } };
      },
    },
  };
  const out = await writeDedicationsWithClaude(client as never, "m", ANSWERS as never, { styleProfile: "x", tags: [], avoid: [] });
  check(out.dedications.length === 3 && requests.length === 1, "3 dedications from one call");
  check(requests[0].max_tokens === 400 && !("tools" in requests[0]) && !("tool_choice" in requests[0]), "max_tokens 400 and no tools");
  const failing = { messages: { create: async () => ({ model: "m", content: [{ type: "text", text: "nie wiem" }], usage: { input_tokens: 5, output_tokens: 5 } }) } };
  let threw = false;
  try {
    await writeDedicationsWithClaude(failing as never, "m", ANSWERS as never, { styleProfile: "", tags: [], avoid: [] });
  } catch {
    threw = true;
  }
  check(threw, "an unusable answer throws (the caller uses templates), no second call");
  check(parseDedicationsText('{"dedications":["Jeden dwa trzy","Cztery pięć","Sześć siedem osiem"]}')?.length === 3 && parseDedicationsText("[1,2]") === null, "answer formats: array, object, garbage");

  const { job, resultId } = await seedResult(5);
  await runPaidDbSearch(job, { checkLink: okLink, budgetExceeded: async () => true });
  const dedications = (await repos.results.getById(resultId))?.dedications as string[];
  check(JSON.stringify(dedications) === JSON.stringify(dedicationTemplates({ occasion: "birthday" })), "daily AI budget used up: templates");
  check(["christmas", "st_nicholas", "birthday", "other", "unknown"].every((occasion) => dedicationTemplates({ occasion } as never).length === 3), "templates for every occasion");
}

section("Routing: PAID_WEB_SEARCH=false uses the database, no web search");
{
  process.env.PAID_WEB_SEARCH = "false";
  const { job, resultId } = await seedResult(5);
  await dispatchSearch(job);
  const result = await repos.results.getById(resultId);
  const picks = await picksOf(resultId);
  check(result?.paid_status === "ready" && picks.length === PAID_COUNT && picks.every((pick) => pick.source === "pool"), "dispatchSearch(paid) -> 10 products from the pool, ready");
}

console.log(failed === 0 ? "\nAll paid-search tests passed." : `\n${failed} paid-search test(s) FAILED.`);
process.exit(failed === 0 ? 0 : 1);
