/**
 * Tests of the web search core without the API: shop flag web_search, rejection reasons, partial paid picks.
 *   npm run test:search
 */
import {
  runSearchJob,
  searchWebWithClaude,
  verifyWebPicks,
  type SearchAi,
  type SearchStore,
  type WebSearchOutput,
} from "../lib/search/core.ts";
import type { AllowedShopRow, ResultRow } from "../lib/db.ts";
import type { RawWebPick } from "../lib/paid/schema.ts";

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
    answers: { recipient: "mom", budget: 100, occasion: "christmas", interests: ["ogród", "rośliny", "gotowanie"], lifestyle: "homebody", giftType: "practical" },
    profile: { styleProfile: "", tags: [], avoid: [] },
    allowedShops: SHOPS,
    freeProductNames: [],
    today: "2026-12-02",
    count: 10,
    maxSearches: 5,
    maxFetches: 5,
  });
  const search = captured.tools?.find((tool) => tool.name === "web_search");
  const fetchTool = captured.tools?.find((tool) => tool.name === "web_fetch");
  check(JSON.stringify(search?.allowed_domains) === JSON.stringify(["good.pl", "other.pl"]), "web_search nie dostaje empik.com");
  check(JSON.stringify(fetchTool?.allowed_domains) === JSON.stringify(["good.pl", "other.pl"]), "web_fetch nie dostaje empik.com");
}

console.log("\nPowody odrzucenia (verifyWebPicks)");
{
  const reasons: string[] = [];
  const fetchedPages = [{ url: "https://good.pl/a", retrievedAt: null }, { url: "https://good.pl/b", retrievedAt: null }, { url: "https://good.pl/c", retrievedAt: null }];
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
    ],
    {
      shops: SHOPS,
      fetchedPages,
      budget: 100,
      freeProductNames: [],
      onReject: (reason) => reasons.push(reason),
      failedFetches: new Map([["https://other.pl/z", "url_not_accessible"]]),
    },
  );
  check(verified.length === 1, `1 zweryfikowany (jest ${verified.length})`);
  const expected = ["duplicate_name", "over_budget", "fetch_url_not_accessible", "not_fetched", "shop_not_allowed", "not_https", "duplicate_url"];
  check(JSON.stringify(reasons) === JSON.stringify(expected), `powody: ${reasons.join(", ")}`);
}

console.log("\nPłatne wyszukiwanie: za mało produktów");
{
  const updates: { id: string; patch: Partial<ResultRow> }[] = [];
  const result = {
    id: "r1",
    answers: { recipient: "mom", budget: 100, occasion: "christmas", interests: ["ogród", "rośliny", "gotowanie"], lifestyle: "homebody", giftType: "practical" },
    style_profile: "",
    tags: [],
    avoid: [],
    product_ids: [],
    budget_pln: 100,
  } as unknown as ResultRow;
  const store: SearchStore = {
    getResult: async () => result,
    listShops: async () => SHOPS,
    productNames: async () => [],
    saveProducts: async (rows) => rows.map((row, index) => ({ id: `p${index}`, external_id: row.external_id })),
    updateResult: async (id, patch) => void updates.push({ id, patch }),
    recordUsage: async () => {},
  };
  const output: WebSearchOutput = {
    picks: [pick("Pierwszy produkt", "https://good.pl/1"), pick("Drugi produkt", "https://good.pl/2")],
    fetchedPages: [{ url: "https://good.pl/1", retrievedAt: null }, { url: "https://good.pl/2", retrievedAt: null }],
    summary: null,
    usage: [{ step: "web_search", model: "m", inputTokens: 1, outputTokens: 1 }],
    stopReason: "end_turn",
  };
  const ai: SearchAi = { webSearch: async () => output, writeDedications: async () => ({ dedications: ["a".repeat(6), "b".repeat(6), "c".repeat(6)], usage: [] }) };
  const logs: { event: string; data?: Record<string, unknown> }[] = [];
  const outcome = await runSearchJob({ store, ai, log: (event, data) => logs.push({ event, data }) }, { kind: "paid", resultId: "r1", purchaseId: "pu", count: 10, maxSearches: 5, maxFetches: 5 });
  check(!outcome.ok && outcome.reason === "too_few_verified_2", `paid: too_few_verified_2 (${JSON.stringify(outcome)})`);
  const saved = updates.find((update) => update.patch.web_picks)?.patch.web_picks as unknown[] | undefined;
  check(Array.isArray(saved) && saved.length === 2, "paid: 2 zweryfikowane zapisane w web_picks (do uzupełnienia)");
  check(!updates.some((update) => update.patch.paid_status === "ready"), "paid: wynik nie jest 'ready'");
  const tooFew = logs.find((entry) => entry.event === "search.too_few");
  check(tooFew?.data?.verified === 2 && tooFew?.data?.needed === 5 && tooFew?.data?.candidates === 4 && tooFew?.data?.attempts === 2 && tooFew?.data?.rejected === "duplicate_url:2", `log search.too_few: ${JSON.stringify(tooFew?.data)}`);

  updates.length = 0;
  const free = await runSearchJob({ store, ai, log: () => {} }, { kind: "free", resultId: "r1", count: 5, maxSearches: 4, maxFetches: 6 });
  check(!free.ok, "free: 2 z 5 to nadal porażka (uzupełnia katalog)");
  check(updates.every((update) => !update.patch.web_picks), "free: nie zapisuje web_picks");
}

console.log(failed === 0 ? "\nWszystkie testy przeszły." : `\nNiepowodzenia: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
