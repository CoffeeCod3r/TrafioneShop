/**
 * Tests of the paid/free web search without the API:
 *  - core (portable): shop flag web_search, rejection reasons, 10 products from the web, exclusion of the free picks,
 *    partial picks and dedications kept when fewer than 10 are verified;
 *  - app level (demo database, no network): top-up from the pool (6 web + 4 pool = ready, 3 web + 4 pool = refund with
 *    the found products kept), the pack credit coming back instead of a refund.
 *   npm run test:search   (runs with the "@/" alias loader and the react-server condition for `server-only`)
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.DEMO_DB_PATH = path.join(mkdtempSync(path.join(tmpdir(), "test-search-")), "demo-db.json");

const { runSearchJob, searchWebWithClaude, verifyWebPicks } = await import("../lib/search/core.ts");
type SearchAi = import("../lib/search/core.ts").SearchAi;
type SearchStore = import("../lib/search/core.ts").SearchStore;
type WebSearchOutput = import("../lib/search/core.ts").WebSearchOutput;
type AllowedShopRow = import("../lib/db.ts").AllowedShopRow;
type ResultRow = import("../lib/db.ts").ResultRow;
type RawWebPick = import("../lib/paid/schema.ts").RawWebPick;
type WebPick = import("../lib/paid/schema.ts").WebPick;

let failed = 0;
function check(ok: boolean, label: string) {
  console.log(`  ${ok ? "OK  " : "BŁĄD"}  ${label}`);
  if (!ok) failed++;
}

const shop = (domain: string, extra: Partial<AllowedShopRow> = {}): AllowedShopRow => ({
  id: domain,
  domain,
  name: domain,
  active: true,
  has_affiliate: false,
  deeplink_template: null,
  network: null,
  web_search: true,
  ...extra,
});
const SHOPS = [shop("good.pl"), shop("empik.com", { web_search: false }), shop("other.pl")];
const pick = (name: string, url: string, price = 50): RawWebPick => ({ name, price_pln: price, shop: "x", url, reason: "bo pasuje", category: "inne" });
const ANSWERS = { recipient: "mom", budget: 100, occasion: "christmas", interests: ["ogród", "rośliny", "gotowanie"], lifestyle: "homebody", giftType: "practical" };
const DEDICATIONS: [string, string, string] = ["Dedykacja pierwsza", "Dedykacja druga", "Dedykacja trzecia"];

console.log("Sklepy bez wyszukiwania AI (web_search=false)");
{
  let captured: { tools?: { name?: string; allowed_domains?: string[] }[] } = {};
  const client = {
    messages: {
      create: async (request: typeof captured) => {
        captured = request;
        return { model: "m", stop_reason: "end_turn", content: [], usage: { input_tokens: 10, output_tokens: 5 } };
      },
    },
  };
  await searchWebWithClaude(client as never, "m", {
    kind: "paid",
    answers: ANSWERS as never,
    profile: { styleProfile: "", tags: [], avoid: [] },
    allowedShops: SHOPS,
    freeProductNames: [],
    today: "2026-12-02",
    count: 10,
    maxSearches: 6,
    maxFetches: 15,
  });
  const search = captured.tools?.find((tool) => tool.name === "web_search");
  const fetchTool = captured.tools?.find((tool) => tool.name === "web_fetch");
  check(JSON.stringify(search?.allowed_domains) === JSON.stringify(["good.pl", "other.pl"]), "web_search nie dostaje empik.com");
  check(JSON.stringify(fetchTool?.allowed_domains) === JSON.stringify(["good.pl", "other.pl"]), "web_fetch nie dostaje empik.com");
  const saveTool = captured.tools?.find((tool) => tool.name === "save_web_picks") as { input_schema?: { required?: string[] } } | undefined;
  check(saveTool?.input_schema?.required?.includes("dedications") === true, "płatne zapisanie wyników wymaga dedykacji w tym samym wywołaniu");
}

console.log("\nPowody odrzucenia (verifyWebPicks)");
{
  const reasons: string[] = [];
  const fetchedPages = [{ url: "https://good.pl/a", retrievedAt: null }, { url: "https://good.pl/b", retrievedAt: null }, { url: "https://good.pl/c", retrievedAt: null }, { url: "https://good.pl/free", retrievedAt: null }];
  const verified = verifyWebPicks(
    [
      pick("Produkt A dobry", "https://good.pl/a"),
      pick("Produkt A dobry", "https://good.pl/b"), // same name
      pick("Drogi produkt", "https://good.pl/c", 500), // over budget
      pick("Zablokowany", "https://other.pl/z"), // fetch failed
      pick("Nieotwarty", "https://other.pl/n"), // never fetched
      pick("Obcy sklep", "https://evil.example/x"),
      pick("Bez TLS", "http://good.pl/h"),
      pick("Produkt A dobry", "https://good.pl/a"), // duplicate url
      pick("Inna nazwa niż w darmowym", "https://good.pl/free?utm_source=x"), // same link as a free pick
    ],
    {
      shops: SHOPS,
      fetchedPages,
      budget: 100,
      freeProductNames: [],
      freeProductUrls: new Set(["https://good.pl/free"]),
      onReject: (reason) => reasons.push(reason),
      failedFetches: new Map([["https://other.pl/z", "url_not_accessible"]]),
    },
  );
  check(verified.length === 1, `1 zweryfikowany (jest ${verified.length})`);
  check(verified[0]?.source === "web", "zweryfikowany produkt ma źródło 'web'");
  const expected = ["duplicate_name", "over_budget", "fetch_url_not_accessible", "not_fetched", "shop_not_allowed", "not_https", "duplicate_url", "same_as_free"];
  check(JSON.stringify(reasons) === JSON.stringify(expected), `powody: ${reasons.join(", ")}`);
}

// A fake search AI + store around one result; `webPicks` are the products the model "proposes" and "opens".
function fakeJob(options: { proposals: RawWebPick[]; free?: { name: string; urls: string[] }[]; dedications?: typeof DEDICATIONS | null }) {
  const updates: Partial<ResultRow>[] = [];
  const logs: { event: string; data?: Record<string, unknown> }[] = [];
  let dedicationCalls = 0;
  const result = { id: "r1", answers: ANSWERS, style_profile: "", tags: [], avoid: [], product_ids: [], budget_pln: 100 } as unknown as ResultRow;
  const store: SearchStore = {
    getResult: async () => result,
    listShops: async () => SHOPS,
    productRefs: async () => options.free ?? [],
    saveProducts: async (rows) => rows.map((row, index) => ({ id: `p${index}`, external_id: row.external_id })),
    updateResult: async (_id, patch) => void updates.push(patch),
    recordUsage: async () => {},
  };
  const output: WebSearchOutput = {
    picks: options.proposals,
    fetchedPages: options.proposals.map((proposal) => ({ url: proposal.url, retrievedAt: null })),
    summary: null,
    dedications: options.dedications === undefined ? DEDICATIONS : options.dedications,
    usage: [{ step: "web_search", model: "m", inputTokens: 1, outputTokens: 1 }],
    stopReason: "end_turn",
  };
  const ai: SearchAi = {
    webSearch: async () => output,
    writeDedications: async () => {
      dedicationCalls++;
      return { dedications: ["Dedykacja z osobnego wywołania", "Druga", "Trzecia dedykacja"], usage: [] };
    },
  };
  const run = () => runSearchJob({ store, ai, log: (event, data) => logs.push({ event, data }) }, { kind: "paid", resultId: "r1", purchaseId: "pu", count: 10, maxSearches: 6, maxFetches: 15 });
  return { run, updates, logs, dedicationCalls: () => dedicationCalls };
}
const tenProposals = Array.from({ length: 10 }, (_, index) => pick(`Produkt numer ${index + 1} z internetu`, `https://good.pl/p${index + 1}`));

console.log("\nPłatne wyszukiwanie: 10 z web");
{
  const job = fakeJob({ proposals: tenProposals });
  const outcome = await job.run();
  check(outcome.ok && outcome.products === 10, `10 zweryfikowanych: wynik gotowy (${JSON.stringify(outcome)})`);
  const ready = job.updates.find((update) => update.paid_status === "ready");
  const picks = (ready?.web_picks ?? []) as unknown as WebPick[];
  check(picks.length === 10 && picks.every((item) => item.source === "web"), "10 produktów ze źródłem 'web'");
  check(JSON.stringify(ready?.dedications) === JSON.stringify(DEDICATIONS) && job.dedicationCalls() === 0, "3 dedykacje z tego samego wywołania, bez osobnego zapytania");
}

console.log("\nPłatne wyszukiwanie: dedykacje bez wywołania zapisu");
{
  const job = fakeJob({ proposals: tenProposals, dedications: null });
  await job.run();
  const ready = job.updates.find((update) => update.paid_status === "ready");
  check(job.dedicationCalls() === 1 && Array.isArray(ready?.dedications) && ready.dedications.length === 3, "brak dedykacji w odpowiedzi: jedno osobne zapytanie, zawsze 3");
}

console.log("\nPłatne wyszukiwanie: powtórki z darmowych wyników są wykluczane");
{
  const free = [
    { name: "Darmowy produkt pierwszy", urls: ["https://good.pl/p1"] }, // same link as proposal 1
    { name: "Produkt numer 2 z internetu", urls: [] }, // same name as proposal 2
  ];
  const job = fakeJob({ proposals: tenProposals, free });
  const outcome = await job.run();
  check(!outcome.ok && outcome.reason === "too_few_verified_8", `10 propozycji − 2 powtórki = 8, za mało (${JSON.stringify(outcome)})`);
  const attempt = job.logs.find((entry) => entry.event === "search.attempt");
  check(String(attempt?.data?.rejected).includes("same_as_free:2"), `odrzucone jako same_as_free:2 (${attempt?.data?.rejected})`);
  const partial = job.updates.find((update) => update.web_picks)?.web_picks as unknown as WebPick[] | undefined;
  check(partial?.length === 8 && !partial.some((item) => item.url === "https://good.pl/p1" || item.title === "Produkt numer 2 z internetu"), "8 pozostałych zapisanych do uzupełnienia, bez powtórzonych");
}

console.log("\nPłatne wyszukiwanie: za mało produktów (próg to 10)");
{
  const job = fakeJob({ proposals: tenProposals.slice(0, 9) });
  const outcome = await job.run();
  check(!outcome.ok && outcome.reason === "too_few_verified_9", `9 to za mało (${JSON.stringify(outcome)})`);
  check(!job.updates.some((update) => update.paid_status === "ready"), "wynik nie jest 'ready'");
  check(job.updates.some((update) => Array.isArray(update.dedications) && update.dedications.length === 3), "dedykacje zapisane razem z częściowymi produktami");
  const tooFew = job.logs.find((entry) => entry.event === "search.too_few");
  check(tooFew?.data?.verified === 9 && tooFew?.data?.needed === 10 && tooFew?.data?.attempts === 2, `log search.too_few: ${JSON.stringify(tooFew?.data)}`);
}

// ---------------------------------------------------------------------------------------------------------------
// App level: demo database, the real top-up / refund / pack code.
// ---------------------------------------------------------------------------------------------------------------
const { getRepos } = await import("../lib/services/db.ts");
const { handleSearchFailure } = await import("../lib/search/job.ts");
const repos = getRepos();

const now = new Date();
const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();
const direct = (name: string, id: string, price: number, extra: { checked?: string; url?: string } = {}) => ({
  merchant: "Sklep z Pasją",
  external_id: id,
  name,
  description: null,
  price_pln: price,
  category: ["ogrod", "dom", "kuchnia", "hobby"][Number(id.replace(/\D/g, "")) % 4],
  tags: ["ogród", "rośliny"],
  image_url: null,
  affiliate_url: extra.url ?? `https://www.sklep-z-pasja.example/p/${id}`,
  url: extra.url ?? `https://www.sklep-z-pasja.example/p/${id}`,
  checked_at: extra.checked ?? now.toISOString(),
});

// Five free picks, four eligible pool products and the traps: the same link, the same name, a stale check, over budget.
const freeProducts = await repos.products.saveDirect(Array.from({ length: 5 }, (_, i) => direct(`Darmowy wynik numer ${i + 1}`, `free${i + 1}`, 60)));
await repos.products.saveDirect([
  direct("Pula jeden doniczka ceramiczna", "pool1", 80),
  direct("Pula dwa zestaw nasion", "pool2", 85),
  direct("Pula trzy narzędzia ogrodowe", "pool3", 90),
  direct("Pula cztery lampa solarna", "pool4", 95),
  direct("Inna nazwa ten sam link", "dupurl", 70, { url: freeProducts[0].url ?? undefined }),
  direct(freeProducts[1].name, "dupname", 70),
  direct("Pula nieświeża sprawdzona dawno", "stale", 75, { checked: daysAgo(10) }),
  direct("Pula za droga na budżet", "expensive", 120),
]);

const webPick = (index: number): WebPick => ({
  title: `Produkt z internetu numer ${index}`,
  url: `https://www.gadzetownia.example/internet/${index}`,
  outboundUrl: `https://www.gadzetownia.example/internet/${index}`,
  shopDomain: "gadzetownia.example",
  shopName: "Gadżetownia",
  pricePln: 50,
  imageUrl: null,
  reason: "bo pasuje",
  checkedAt: now.toISOString(),
  category: "dom",
  source: "web",
});

async function seedSearch(webCount: number, purchase: { offer: "single" | "pack10"; searchesLeft: number }) {
  const result = await repos.results.create({
    answers: ANSWERS as never,
    budget_pln: 100,
    recipient: "mom",
    tags: ["ogród", "rośliny"],
    avoid: [],
    product_ids: freeProducts.map((product) => product.id),
    paid_status: "searching",
    web_picks: Array.from({ length: webCount }, (_, i) => webPick(i + 1)) as never,
  } as never);
  const { purchase: row } = await repos.purchases.createIfNew({
    result_id: result.id,
    stripe_session_id: `demo_cs_${crypto.randomUUID()}`,
    payment_intent_id: null,
    amount_pln: purchase.offer === "single" ? 4.99 : 14.99,
    price_variant: 499,
    status: "paid",
    offer: purchase.offer,
    searches_total: purchase.offer === "single" ? 1 : 10,
    searches_left: purchase.searchesLeft,
    pack_code: purchase.offer === "pack10" ? `pack-${crypto.randomUUID().slice(0, 18)}` : null,
  } as never);
  return { resultId: result.id, purchaseId: row.id };
}
const job = (ids: { resultId: string; purchaseId: string }, reason: string) => handleSearchFailure({ kind: "paid", resultId: ids.resultId, purchaseId: ids.purchaseId, count: 10, maxSearches: 6, maxFetches: 15 }, reason);

console.log("\nUzupełnianie z puli: 6 z web + 4 z puli = 10 (gotowe)");
{
  const ids = await seedSearch(6, { offer: "single", searchesLeft: 0 });
  await job(ids, "too_few_verified_6");
  const result = await repos.results.getById(ids.resultId);
  const picks = (result?.web_picks ?? []) as unknown as WebPick[];
  const names = picks.map((item) => item.title);
  check(result?.paid_status === "ready" && picks.length === 10, `wynik gotowy z 10 produktami (status ${result?.paid_status}, ${picks.length})`);
  check(picks.filter((item) => item.source === "web").length === 6 && picks.filter((item) => item.source === "pool").length === 4, "źródła: 6 web + 4 pula");
  const poolNames = picks.filter((item) => item.source === "pool").map((item) => item.title).sort();
  check(poolNames.every((name) => name.startsWith("Pula ") && !/nieświeża|za droga/.test(name)), `z puli tylko świeże i w budżecie: ${poolNames.join(" | ")}`);
  check(!names.some((name) => name === freeProducts[1].name || name === "Inna nazwa ten sam link"), "bez powtórzeń z darmowych wyników (po id, linku i nazwie)");
  check(new Set(picks.map((item) => item.url)).size === 10, "10 różnych linków");
  check(Array.isArray(result?.dedications) && result.dedications.length === 3, "3 dedykacje");
  const purchase = await repos.purchases.getById(ids.purchaseId);
  check(purchase?.status === "paid", "zakup nie jest zwrócony");
}

console.log("\nUzupełnianie z puli: 3 z web + 4 z puli = 7 (zwrot, produkty widoczne)");
{
  const ids = await seedSearch(3, { offer: "single", searchesLeft: 0 });
  await job(ids, "too_few_verified_3");
  const result = await repos.results.getById(ids.resultId);
  const picks = (result?.web_picks ?? []) as unknown as WebPick[];
  const purchase = await repos.purchases.getById(ids.purchaseId);
  check(result?.paid_status === "refunded" && purchase?.status === "refunded", `zwrot: wynik ${result?.paid_status}, zakup ${purchase?.status}`);
  check(picks.length === 7, `znalezione produkty zostają widoczne (${picks.length} z 7)`);
  check(Array.isArray(result?.dedications) && result.dedications.length === 3, "3 dedykacje także przy zwrocie");
}

console.log("\nPakiet: wyszukiwanie z mniej niż 10 nie zużywa wyszukiwania");
{
  const ids = await seedSearch(3, { offer: "pack10", searchesLeft: 9 }); // one search of the pack was used for this run
  await job(ids, "too_few_verified_3");
  const result = await repos.results.getById(ids.resultId);
  const purchase = await repos.purchases.getById(ids.purchaseId);
  check(purchase?.searches_left === 10, `kredyt wrócił do pakietu (zostało ${purchase?.searches_left} z 10)`);
  check(purchase?.status === "paid", "pakiet nie jest zwracany pieniężnie");
  check(result?.paid_status === "none" && result.web_picks === null, "wynik wrócił do stanu 'none' (można szukać ponownie)");
  await job(ids, "too_few_verified_3");
  check((await repos.purchases.getById(ids.purchaseId))?.searches_left === 10, "powtórzone zgłoszenie błędu nie dolicza drugiego kredytu");
}

console.log("\nLinki partnerskie (deeplink)");
{
  const { toOutboundUrl, base64Url } = await import("../lib/search/core.ts");
  const page = "https://www.chocobox.pl/show/225";
  check(base64Url(page) === "aHR0cHM6Ly93d3cuY2hvY29ib3gucGwvc2hvdy8yMjU", "base64url bez dopełnienia, jak w linkach webePartners");
  check(toOutboundUrl(page, { has_affiliate: true, deeplink_template: "https://webep1.com/c/535/x?fid=f&r={url_b64}" }) === "https://webep1.com/c/535/x?fid=f&r=aHR0cHM6Ly93d3cuY2hvY29ib3gucGwvc2hvdy8yMjU", "webePartners: {url_b64}");
  check(toOutboundUrl(page, { has_affiliate: true, deeplink_template: "https://www.awin1.com/cread.php?awinmid=1&ued={url}" }).endsWith("ued=https%3A%2F%2Fwww.chocobox.pl%2Fshow%2F225"), "Awin: {url} zakodowany");
  check(toOutboundUrl(page, { has_affiliate: false, deeplink_template: "https://x/{url}" }) === page, "sklep bez partnerstwa: adres bez zmian");
}

console.log(failed === 0 ? "\nWszystkie testy przeszły." : `\nNiepowodzenia: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
