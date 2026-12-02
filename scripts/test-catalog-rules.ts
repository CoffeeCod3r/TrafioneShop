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
    id: String(index), price_pln: price, tags, recipients, merchant: shop, shop_domain: `${shop}.pl`, status: status as Row["status"], network: "direct",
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

console.log(failures === 0 ? "\nAll rule tests passed." : `\n${failures} rule test(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
