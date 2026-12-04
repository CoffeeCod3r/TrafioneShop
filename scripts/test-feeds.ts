/**
 * Test of the curated feed import (no network, no database):
 *   npm run test:feeds
 * Parses the Nokaut and Awin fixtures, then runs runImport against an in-memory store and checks selection,
 * refresh of stored products and the per-shop stale check.
 */
import { readFileSync } from "node:fs";

const { webepartnersAdapter } = await import("../lib/feeds/webepartners.ts");
const { awinAdapter } = await import("../lib/feeds/awin.ts");
const { isAvailable } = await import("../lib/feeds/nokaut.ts");
const { enrichProduct, spreadSelect, variantKey, recipientsFromText } = await import("../lib/feeds/curation.ts");
const { runImport } = await import("../lib/feeds/import.ts");
const { SHOP_FEEDS, shopFeedSources } = await import("../lib/feeds/shops.ts");
type ProductUpsert = import("../lib/feeds/normalize.ts").ProductUpsert;
type ProductStore = import("../lib/feeds/store.ts").ProductStore;

let failures = 0;
function check(condition: boolean, text: string): void {
  console.log(`  ${condition ? "OK  " : "FAIL"}  ${text}`);
  if (!condition) failures++;
}

const nokaut = readFileSync("scripts/fixtures/sample-nokaut.xml", "utf8");

console.log("\nParser webePartners (Nokaut XML)");
const offers = webepartnersAdapter.parse(nokaut, { sourceUrl: "https://xml.weben1.com/xml/f1.xml" });
check(offers.length === 7, `7 ofert (jest ${offers.length})`);
check(offers[0].externalId === "999:101", "id = <merchant id>:<offer id>");
check(offers[0].productUrl === "https://shop.pl/101", "ProductUrl z <property>");
check(offers[0].url?.includes("pid=101&r=") === true, "link afiliacyjny z odkodowanym &amp;");
check(offers[3].inStock === false && offers[1].inStock === true, "dostępność: out_of_stock / liczba sztuk");
const webeh = webepartnersAdapter.parse('<offers><offer><id>7</id><name>X</name><url>https://click.webeh1.com/c/12223/6b04d6db23014f344ce72872?fid=a&amp;pid=7</url></offer></offers>', { sourceUrl: "x" });
check(webeh[0].externalId === "12223:7", "id także z linku click.webeh1.com");
check(isAvailable("") && isAvailable("in stock") && !isAvailable("0") && !isAvailable("backorder"), "isAvailable");

console.log("\nParser Awin (CSV)");
const csv = [
  "merchant_id,merchant_product_id,aw_product_id,product_name,search_price,currency,merchant_category,aw_image_url,aw_deep_link,merchant_deep_link,in_stock",
  '72395,3,370,"Kieliszki do wina 6 szt.",58.99,PLN,Kitchen > Glassware,https://images2.productserve.com/x.jpg,https://www.awin1.com/pclick.php?p=370,https://kadax.pl/k.html,1',
].join("\n");
const awin = awinAdapter.parse(csv, { sourceUrl: "https://productdata.awin.com/x" });
check(awin[0].externalId === "72395:3", "id = <merchant_id>:<merchant_product_id>");
check(awin[0].productUrl === "https://kadax.pl/k.html" && awin[0].imageUrl?.includes("productserve") === true, "strona sklepu i zdjęcie Awin");

console.log("\nReguły wyboru");
const base: ProductUpsert = {
  network: "webepartners",
  merchant: "Test",
  external_id: "1:1",
  name: "Zestaw do parzenia herbaty",
  description: null,
  price_pln: 120,
  category: "Herbata",
  tags: [],
  image_url: "https://img/x.jpg",
  affiliate_url: "https://webep1.com/c/1/x",
  in_stock: true,
};
check(enrichProduct({ ...base, price_pln: 19 }, { quota: 10 }) === null, "poniżej 40 zł odpada");
check(enrichProduct({ ...base, name: "Prezent na Komunię" }, { quota: 10 }) === null, "komunia odpada (globalnie)");
check(enrichProduct({ ...base, name: "Kubek dla dzieci 3+" }, { quota: 10 }) === null, "produkt dla dzieci odpada");
const lego = enrichProduct({ ...base, name: "Klocki LEGO 8+", category: "Klocki" }, { quota: 10, allowKids: true, defaultTags: ["zabawki"] });
check(lego !== null && !lego.tags.includes("dzieci" as never), "allowKids przepuszcza, ale bez tagu dzieci");
check(enrichProduct({ ...base, name: "Coś bez kategorii", category: null }, { quota: 10 }) === null, "bez tagu odpada");
const tea = enrichProduct(base, { quota: 10 });
check(tea?.tags[0] === "herbata" && tea.lifestyles?.includes("homebody") === true, "herbata → tag herbata, styl domator");
check(enrichProduct({ ...base, name: "Kubek dla Taty" }, { quota: 10, defaultTags: ["dom"] })?.recipients?.[0] === "dad", "„dla Taty” → dad");
check(JSON.stringify(recipientsFromText("Spinki do mankietów srebrne")) === JSON.stringify(["dad", "boyfriend", "boss", "grandparent"]), "spinki do mankietów → mężczyźni");
check(variantKey("Czajnik Fortel 400 ml grafitowy") === variantKey("Czajnik Fortel 400 ml czerwony"), "warianty kolorów mają ten sam klucz");
const many = Array.from({ length: 30 }, (_, i) => ({ ...tea!, external_id: `1:${i}`, price_pln: 40 + i * 10, tags: [i % 3 === 0 ? "kawa" : "herbata"] as NonNullable<typeof tea>["tags"] }));
const picked = spreadSelect(many, 6);
check(picked.length === 6 && picked.some((p) => p.tags[0] === "kawa") && picked.some((p) => p.tags[0] === "herbata"), "rozkład po tagach");
const prices = picked.filter((p) => p.tags[0] === "herbata").map((p) => Number(p.price_pln));
check(Math.max(...prices) - Math.min(...prices) > 100, "rozkład po cenach (nie same najtańsze)");

console.log("\nImport z kuratelą (sklep w pamięci)");
const db = new Map<string, Record<string, unknown>>();
db.set("999:106", { network: "webepartners", external_id: "999:106", name: "Czajnik żeliwny", in_stock: true, tags: ["herbata", "premium"], price_pln: 250 });
db.set("999:900", { network: "webepartners", external_id: "999:900", name: "Stary produkt", in_stock: true, tags: ["herbata"] });
db.set("888:1", { network: "webepartners", external_id: "888:1", name: "Inny sklep", in_stock: true, tags: ["kawa"] });
const store: ProductStore = {
  async upsertMany(rows) {
    for (const row of rows) db.set(row.external_id, { ...(db.get(row.external_id) ?? {}), ...row });
  },
  async listInStockExternalIds(network) {
    return [...db.values()].filter((r) => r.network === network && r.in_stock).map((r) => String(r.external_id));
  },
  async listInStockFeedProducts(network, prefix) {
    return [...db.values()]
      .filter((r) => r.network === network && r.in_stock && String(r.external_id).startsWith(prefix))
      .map((r) => ({ external_id: String(r.external_id), name: String(r.name) }));
  },
  async markOutOfStock(_network, ids) {
    for (const id of ids) db.get(id)!.in_stock = false;
  },
};
const stats = await runImport({
  sources: [{ network: "webepartners", url: "https://xml.weben1.com/xml/f1.xml", merchant: "Herbaciarnia", idPrefix: "999:", curation: { quota: 5 } }],
  store,
  loadFeed: async () => nokaut,
});
const feed = stats.feeds[0];
check(feed.status === "ok", "feed OK");
check(db.has("999:101") && !db.has("999:102"), "nowy produkt dodany, wariant koloru pominięty");
check(!db.has("999:103") && !db.has("999:105") && !db.has("999:107"), "uszczelka, za tani i komunia pominięte");
check(!db.has("999:104"), "niedostępny nie jest dodawany");
check(db.get("999:106")?.price_pln === 289 && JSON.stringify(db.get("999:106")?.tags) === JSON.stringify(["herbata", "premium"]), "zapisany: cena odświeżona, nasze tagi zostają");
check(db.get("999:106")?.merchant === "Herbaciarnia" && db.get("999:101")?.url === "https://shop.pl/101", "nazwa sklepu z konfiguracji, url strony sklepu");
check(db.get("999:900")?.in_stock === false, "zniknął z feedu → niedostępny");
check(db.get("888:1")?.in_stock === true, "produkty innego sklepu nietknięte");
check((db.get("999:101")?.tags as string[])[0] === "herbata", "nowy produkt ma tag herbata");

const dry = await runImport({
  sources: [{ network: "webepartners", url: "x", merchant: "Herbaciarnia", idPrefix: "999:", curation: { quota: 50 } }],
  store: { ...store, async upsertMany() { throw new Error("write in dry run"); }, async markOutOfStock() { throw new Error("write in dry run"); } },
  loadFeed: async () => nokaut,
  dryRun: true,
});
check(dry.feeds[0].status === "ok", "dry run nic nie zapisuje");

console.log("\nLista sklepów");
const names = new Set(SHOP_FEEDS.map((s) => s.merchant));
check(names.size === SHOP_FEEDS.length, "nazwy sklepów są unikalne");
check(new Set(SHOP_FEEDS.map((s) => `${s.network}:${s.merchantId}`)).size === SHOP_FEEDS.length, "id sklepów są unikalne");
const total = SHOP_FEEDS.reduce((sum, s) => sum + s.curation.quota, 0);
const target = Math.max(total, 5000);
check(SHOP_FEEDS.every((s) => s.curation.quota <= target * 0.15), `żaden sklep > 15% katalogu docelowego (${target})`);
const noKey = shopFeedSources({});
check(noKey.sources.every((s) => s.network !== "awin") && noKey.skipped.some((s) => s.includes("Kadax")), "bez AWIN_API_KEY Awin pominięty");
const withKey = shopFeedSources({ awinApiKey: "TESTKEY", only: "kadax" });
check(withKey.sources.length === 1 && withKey.sources[0].url.includes("/fid/91244/"), "URL Awin budowany z klucza i fid");

console.log("\nNasza kategoria zamiast kategorii z feedu");
{
  const { poolCategoryForTags, isPoolCategory } = await import("../lib/catalog/pool-category.ts");
  const necklace = enrichProduct({ ...base, name: "Naszyjnik srebrny serce", category: "Ubrania i akcesoria &gt; Biżuteria &gt; Naszyjniki" }, { quota: 10, defaultTags: ["biżuteria"] });
  check(necklace?.category === "uroda" && necklace.crawl_category === "Ubrania i akcesoria &gt; Biżuteria &gt; Naszyjniki", "kategoria z tagów (uroda), surowa kategoria zachowana w crawl_category");
  check(isPoolCategory(enrichProduct(base, { quota: 10 })?.category), "zawsze jedna z naszych kategorii");
  check(poolCategoryForTags(["personalizacja", "kawa"]) === "kawa-herbata" && poolCategoryForTags(["humor"]) === "inne", "pierwszy konkretny tag wygrywa, inaczej „inne”");
}

console.log(failures === 0 ? "\nWszystko OK" : `\nBłędy: ${failures}`);
process.exitCode = failures === 0 ? 0 : 1;
