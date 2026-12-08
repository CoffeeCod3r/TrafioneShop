/**
 * Tests of the rule tagging, coverage and the widening of the free results (no network, no AI):
 *
 *   npm run test:rules
 */
export {};
const { tagsFromCategoryPath, splitCategoryPath } = await import("../lib/catalog/category-map.ts");
const { tagsFromName } = await import("../lib/catalog/name-keywords.ts");
const { tagCrawledProduct, buildTagReport, illustrationCategory } = await import("../lib/catalog/tag-rules.ts");
const { computeCoverageMatrix, proposeShops, formatCoverageReport, COVERAGE_MIN_CELL } = await import("../lib/catalog/coverage.ts");
type Source = import("../lib/services/db.ts").RuleTagSource;

let failures = 0;
function check(condition: boolean, text: string): void {
  console.log(`  ${condition ? "OK  " : "FAIL"}  ${text}`);
  if (!condition) failures++;
}
const section = (title: string) => console.log(`\n${title}`);

const NOW = "2026-12-03T02:00:00.000Z";
const product = (name: string, crawl_category: string | null = null, extra: Partial<Source> = {}): Source => ({
  id: name,
  name,
  description: null,
  category: null,
  price_pln: 80,
  merchant: "Sklep",
  tags: [],
  recipients: [],
  status: "active",
  tagged_at: null,
  crawl_category,
  shop_domain: "sklep.example",
  ...extra,
});

section("Category map: shop categories -> quiz tags");
{
  const coffee = tagsFromCategoryPath("Dom > Kuchnia > Ekspresy do kawy");
  check(coffee.tags.includes("kawa") && coffee.tags.includes("gotowanie"), "„ekspresy do kawy” -> kawa, gotowanie");
  const blocks = tagsFromCategoryPath("Zabawki > Klocki");
  check(blocks.tags.includes("zabawki") && blocks.tags.includes("dzieci") && blocks.kids, "„klocki” -> dzieci, zabawki (kids)");
  const manga = tagsFromCategoryPath("Książki > Mangi");
  check(manga.tags[0] === "anime" && manga.tags.includes("komiksy"), "„mangi” -> anime (the deepest segment decides, not „książki”)");
  check(tagsFromCategoryPath("Sport > Wędkarstwo > Kołowrotki").tags.includes("wędkarstwo"), "„wędkarstwo > kołowrotki” -> wędkarstwo");
  check(!tagsFromCategoryPath("Kawaii shop > Nowości").tags.includes("kawa"), "„kawaii” is anime, never „kawa” (no substring accident)");
  check(!tagsFromCategoryPath("Programy lojalnościowe").tags.length, "„programy” does not match „ramy”");
  check(tagsFromCategoryPath("Dom > Spacerowe").tags.every((tag) => tag !== "spa"), "short phrases (spa) match whole words only");
  check(tagsFromCategoryPath("Nieznana kategoria xyz").tags.length === 0, "an unknown category gives no tags");
  check(splitCategoryPath("A > B / C | D").length === 4, "breadcrumb separators > / | are split");
}

section("Name dictionary");
{
  check(tagsFromName("Wędka spinningowa Dragon 2,4 m").includes("wędkarstwo"), "„wędka spinningowa” -> wędkarstwo");
  check(tagsFromName("Kubek Naruto Uzumaki 350 ml").includes("anime"), "„Naruto” -> anime");
  check(tagsFromName("Doniczka ceramiczna biała").includes("rośliny"), "„doniczka” -> rośliny");
  check(tagsFromName("Zestaw do pieczenia: foremki").includes("pieczenie"), "„foremki” -> pieczenie");
  check(tagsFromName("Xyzzy qwerty").length === 0, "gibberish gives no tags");
}

section("Product tagging: interests, recipient, gender, age");
{
  const coffee = tagCrawledProduct(product("Ekspres ciśnieniowy De'Longhi", "Dom > Ekspresy do kawy"), NOW);
  check(coffee.patch.status === "active" && coffee.patch.tags.includes("kawa") && coffee.patch.category === "jedzenie", "coffee machine: active, tag kawa, illustration category 'jedzenie'");
  check(coffee.patch.tagged_at === NOW && (coffee.patch.rec_tags as { interests: string[] }).interests.includes("kawa"), "rec_tags are stored (the free algorithm reads them)");

  const toy = tagCrawledProduct(product("Klocki Super Zestaw 3+", "Zabawki > Klocki"), NOW);
  check(toy.patch.age_max === 12 && toy.patch.age_min === 3, "„3+” and kids category: age 3..12");

  const she = tagCrawledProduct(product("Szlafrok damski, dla niej", "Moda > Szlafroki"), NOW);
  check(she.patch.gender === "f", "„damski / dla niej” -> gender f");
  const he = tagCrawledProduct(product("Portfel męski skórzany", "Torby > Portfele"), NOW);
  check(he.patch.gender === "m", "„męski” -> gender m");

  const mom = tagCrawledProduct(product("Zestaw kosmetyków dla mamy", "Uroda > Pielęgnacja"), NOW);
  check(mom.patch.recipients.includes("mom"), "„dla mamy” -> recipient mom");

  const teen = tagCrawledProduct(product("Plecak dla nastolatka", "Torby > Plecaki"), NOW);
  check(teen.patch.age_min === 13 && teen.patch.age_max === 19, "„dla nastolatka” -> age 13..19");

  const none = tagCrawledProduct(product("Śruba M8 x 40", "Hurt > Łączniki systemowe"), NOW);
  check(none.patch.status === "pending" && none.patch.tags.length === 0 && none.unassignedCategory === "Łączniki systemowe", "no tag: status pending, the category is reported");
  check(none.patch.category === null, "no illustration category without a tag");

  const fromName = tagCrawledProduct(product("Wędka karpiowa 3,6 m", null), NOW);
  check(fromName.patch.tags.includes("wędkarstwo") && fromName.patch.status === "active", "no category at all: the name decides");

  check(illustrationCategory(["rośliny", "ogród"]) === "ogrod" && illustrationCategory(["humor"]) === "hobby", "illustration category: plants -> ogrod, the rest -> hobby");
  const again = tagCrawledProduct(product("Ekspres ciśnieniowy De'Longhi", "Dom > Ekspresy do kawy"), NOW);
  check(JSON.stringify(again) === JSON.stringify(coffee), "tagging is deterministic");
}

section("Tag report");
{
  const results = [
    tagCrawledProduct(product("Śruba A", "Hurt > Łączniki"), NOW),
    tagCrawledProduct(product("Śruba B", "Hurt > Łączniki"), NOW),
    tagCrawledProduct(product("Nakrętka", "Hurt > Nakrętki"), NOW),
    tagCrawledProduct(product("Kubek do kawy", "Kuchnia > Kubki do kawy"), NOW),
  ];
  const report = buildTagReport(results);
  check(report.total === 4 && report.tagged === 1 && report.pending === 3, "1 tagged, 3 pending");
  check(report.topUnassigned[0].category === "Łączniki" && report.topUnassigned[0].count === 2, "the most frequent unassigned category comes first");
}

section("Coverage: interest x budget x recipient");
{
  type Row = import("../lib/services/db.ts").CoverageProductRow;
  const now = Date.UTC(2026, 11, 3);
  const row = (index: number, shop: string, tags: string[], price: number, recipients: string[] = [], daysOld = 1, status = "active"): Row => ({
    id: String(index), name: "Produkt testowy", price_pln: price, tags, recipients, merchant: shop, shop_domain: `${shop}.pl`, status: status as Row["status"], network: "direct",
    category: "hobby", last_check_at: new Date(now - daysOld * 86_400_000).toISOString(),
  });
  const products: Row[] = [];
  for (let i = 0; i < 10; i++) products.push(row(i, `a${i % 3}`, ["kawa"], 30 + i));
  for (let i = 0; i < 4; i++) products.push(row(100 + i, "zywa", ["anime"], 60));
  products.push(row(200, "stary", ["kawa"], 30, [], 10));
  products.push(row(201, "zepsuty", ["kawa"], 30, [], 1, "broken"));
  const report = computeCoverageMatrix(products, ["kawa", "anime", "wędkarstwo"], now);
  const kawa = report.perInterest.find((r) => r.interest === "kawa")!;
  const anime = report.perInterest.find((r) => r.interest === "anime")!;
  check(kawa.shops.length === 3 && kawa.enoughShops, "kawa: 3 shops (the old and the broken product do not count)");
  check(report.cells.find((c) => c.interest === "kawa" && c.band === "do 50" && c.recipient === "dad")?.products === 10, "kawa, do 50, dad: 10 products (an empty recipient list fits everyone)");
  check(kawa.unhealthyCells === 14, "kawa: only the 'do 50' cells are healthy (>= 8): 14 weak cells of 21");
  check(report.cells.find((c) => c.interest === "anime" && c.band === "50-100" && c.recipient === "mom")?.products === 4 && !anime.enoughShops, "anime: 4 products in a cell is below 8, 1 shop is below 3");
  check(report.uncoveredInterests.includes("anime") && report.uncoveredInterests.includes("wędkarstwo") && !report.uncoveredInterests.includes("kawa"), "uncovered: anime and wędkarstwo");
  check(!report.totalOk && report.totalActive === 14, "total: 14 active products, below the 1500 target");
  const proposals = proposeShops(report, { anime: [{ domain: "a.pl", name: "A" }, { domain: "zywa.pl", name: "Known" }, { domain: "b.pl", name: "B" }], wędkarstwo: [{ domain: "w.pl", name: "W" }] }, new Set(["zywa.pl"]));
  check(proposals.some((p) => p.domain === "a.pl") && !proposals.some((p) => p.domain === "zywa.pl") && proposals.some((p) => p.domain === "w.pl"), "proposals skip shops we already have");
  const text = formatCoverageReport(report, proposals);
  check(text.includes("Propozycje sklepów") && text.includes("nic nie dopisano samo") && COVERAGE_MIN_CELL === 8, "the report only proposes");
}

section("Free results: never fewer than 5, widening, niche bonus");
{
  const score = await import("../lib/recommend/score.ts");
  type PoolRow = import("../lib/db.ts").RecommendPoolRow;
  let counter = 0;
  const poolRow = (interests: string[], price: number, extra: Partial<PoolRow> = {}): PoolRow => {
    counter++;
    return {
      id: `p${counter}`, name: `Produkt ${counter}`, price_pln: price, merchant: `sklep${counter}.pl`, category: `kat${counter}`, tags: [], network: "direct",
      status: "active", affiliate_url: "https://x.pl/p", recipients: [], gift_types: [], lifestyles: [],
      rec_tags: { interests, styles: [], recipients: [], occasions: [] }, age_min: null, age_max: null, gender: "any", tagged_at: "2026-12-01T00:00:00Z",
      clicks_30d: 0, ...extra,
    };
  };
  const answers = { recipient: "friend", budget: 100, occasion: "birthday", interests: ["kawa"], lifestyle: "homebody", giftType: "thing" } as import("../lib/quiz/schema.ts").QuizAnswers;
  const wanted = score.wantedFromQuiz(answers);
  check(wanted.related.includes("herbata") && !wanted.related.includes("kawa"), "related interests of kawa include herbata");

  // 2 products in the budget range, 1 below it (30 zł), 2 related (herbata), then unrelated ones.
  const rows = [
    poolRow(["kawa"], 60), poolRow(["kawa"], 90), poolRow(["kawa"], 30),
    poolRow(["herbata"], 70), poolRow(["herbata"], 80),
    poolRow(["wędkarstwo"], 75, { clicks_30d: 3 }), poolRow(["wędkarstwo"], 55, { clicks_30d: 1, clicks_recipient_30d: 5 }), poolRow(["wędkarstwo"], 10),
  ];
  const ranked = score.rankPool(rows, wanted, "seed");
  const levels = ranked.map((item) => item.level);
  check(levels.slice(0, 3).join() === "1,1,2", "levels 1,1 (budget range) then 2 (widened down) come first");
  check(ranked[3].level === 4 && ranked[4].level === 4, "then RELATED interests (level 4)");
  check(ranked[5].level === 5 && ranked[5].row.clicks_recipient_30d === 5, "then bestsellers of this recipient first (level 5)");
  check(ranked.at(-1)?.level === 6, "any price up to the budget is the last level (6)");
  const top = score.pickDiverse(ranked);
  check(top.length === 5 && top.filter((item) => item.level <= 2).length === 3, "5 picks: the 3 direct matches stay on top, the list is filled by widening");
  check(score.reasonFor(ranked[3], wanted).startsWith("Pomysł blisko"), "related pick gets an honest template reason");

  check(score.rankPool([poolRow(["kawa"], 100.01), poolRow(["kawa"], 400)], wanted, "o").length === 0, "above the budget: never ranked, at any level");

  // A thin pool still gives 5 whenever it holds 5 products.
  const thin = [poolRow(["kawa"], 90), poolRow(["wędkarstwo"], 20), poolRow(["wędkarstwo"], 5), poolRow(["sport"], 10), poolRow(["sport"], 40)];
  check(score.pickDiverse(score.rankPool(thin, wanted, "x")).length === 5, "a pool of 5 unrelated products still gives 5");

  // Niche bonus: same interest, same price: the niche shop ranks first.
  const general = poolRow(["kawa"], 70, { shop_tier: "general" });
  const niche = poolRow(["kawa"], 70, { shop_tier: "niche" });
  const withNiche = score.rankPool([general, niche], wanted, "n");
  check(withNiche[0].row.id === niche.id, "a niche shop that matches the interest ranks above a general one");
  const nicheOffTopic = poolRow(["wędkarstwo"], 70, { shop_tier: "niche" });
  const offTopic = score.scoreRow(nicheOffTopic, wanted, () => 0);
  const plain = score.scoreRow(poolRow(["wędkarstwo"], 70), wanted, () => 0);
  check(offTopic.score === plain.score, "no niche bonus without a matching interest");

  // Diversity: 1 per category, 2 per shop.
  const sameShop = Array.from({ length: 6 }, (_, i) => poolRow(["kawa"], 60 + i, { merchant: "jeden.pl", category: `c${i}` }));
  const topShop = score.pickDiverse(score.rankPool([...sameShop, ...rows], wanted, "d"));
  check(topShop.filter((item) => item.row.merchant === "jeden.pl").length <= 2, "at most 2 per shop");
}

console.log(failures === 0 ? "\nAll rule tests passed." : `\n${failures} rule test(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
