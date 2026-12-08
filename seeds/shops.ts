/**
 * Polish shops the catalog crawler may read (npm run shops:seed copies this list into allowed_shops, npm run shops:probe
 * then checks each one). EASY TO EDIT: add, remove or move a line, run `npm run shops:seed` (or wait for the next
 * Sunday probe). Nothing here is trusted blindly: the probe sets crawl_ok only for a shop whose robots.txt allows
 * crawling, that has a sitemap and whose sample product pages carry a price in JSON-LD / meta tags.
 *
 *   tier "general"   a broad shop (everything for everyone)
 *   tier "category"  a specialist for 1-3 quiz interests (the main source of "trafione" gifts)
 *   tier "niche"     a small fandom / craft / experience shop (gets a bonus in the ranking when its interest matches)
 *
 * `categories` are quiz interests (ALLOWED_TAGS from lib/tags.ts). `sitemap` is optional: set it when the shop's
 * sitemap is not listed in robots.txt and not at /sitemap.xml.
 * The first list (71 domains, written without network access) was probed on 2026-12-02: 17 passed. Shops that block our
 * bot (403/429, 503), do not answer, redirect to another site or have no sitemap with product pages were removed;
 * shops of allowed_shops that already existed and some well-known ones were added and are checked by the next probe.
 * A shop that fails the probe stays in allowed_shops but is never crawled, so a wrong guess costs nothing.
 * Shared with Node scripts: relative imports with `.ts` extensions only.
 */
import { isAllowedTag } from "../lib/tags.ts";

export type ShopTier = "general" | "category" | "niche";

export type ShopSeed = {
  domain: string;
  name: string;
  tier: ShopTier;
  categories: string[];
  sitemap?: string;
};

const general = (domain: string, name: string): ShopSeed => ({ domain, name, tier: "general", categories: [] });
const category = (domain: string, name: string, categories: string[], sitemap?: string): ShopSeed => ({ domain, name, tier: "category", categories, ...(sitemap ? { sitemap } : {}) });
const niche = (domain: string, name: string, categories: string[]): ShopSeed => ({ domain, name, tier: "niche", categories });

export const SHOP_SEEDS: ShopSeed[] = [
  // --- general shops (probe 2026-12-02: these four answer; Empik, Media Expert, Euro RTV AGD, Komputronik, Castorama and
  //     Leroy Merlin block our bot or have no usable sitemap and are not listed) ---
  general("x-kom.pl", "x-kom"),
  general("morele.net", "Morele.net"),
  general("neonet.pl", "Neonet"),
  general("ikea.com", "IKEA"),

  // --- kawa ---
  category("coffeedesk.pl", "CoffeeDesk", ["kawa"]),
  category("tchibo.pl", "Tchibo", ["kawa", "dom"]),
  category("storycoffee.pl", "Story Coffee", ["kawa"]),
  category("konesso.pl", "Konesso", ["kawa", "herbata"]),
  // --- herbata ---
  category("czajnikowy.com.pl", "Czajnikowy.pl", ["herbata", "kawa"], "https://www.czajnikowy.com.pl/sitemap_index.xml"),
  category("tea-shop.pl", "Tea Shop", ["herbata"]),
  // --- gotowanie ---
  category("tescoma.pl", "Tescoma", ["gotowanie"]),
  // --- gry (planszówki, wideo, puzzle) ---
  category("rebel.pl", "Rebel.pl", ["gry", "planszówki"]),
  category("planszomania.pl", "Planszomania", ["gry", "planszówki"]),
  category("trefl.com", "Trefl", ["puzzle", "gry"]),
  // --- książki ---
  category("taniaksiazka.pl", "TaniaKsiążka", ["książki"]),
  category("gandalf.com.pl", "Gandalf", ["książki", "komiksy"]),
  category("bookbook.pl", "BookBook", ["książki"]),
  category("matras.pl", "Matras", ["książki"]),
  category("ksiegarnia.pwn.pl", "Księgarnia PWN", ["książki", "nauka"]),
  // --- anime / komiksy ---
  category("gildia.pl", "Gildia.pl", ["anime", "komiksy", "gry"]),
  // --- technologia ---
  category("proline.pl", "Proline", ["technologia", "fotografia"]),
  category("sferis.pl", "Sferis", ["technologia", "gadżety"]),
  category("ezebra.pl", "eZebra", ["technologia", "gadżety"]),
  category("mi-home.pl", "Mi Home", ["technologia", "smart-home"]),
  // --- sport, góry, turystyka ---
  category("sportano.pl", "Sportano", ["sport", "fitness"]),
  category("intersport.pl", "Intersport", ["sport", "bieganie", "rower"]),
  category("skalnik.pl", "Skalnik", ["góry", "turystyka", "kemping"]),
  category("8a.pl", "8a.pl", ["góry", "turystyka", "sport"]),
  // --- motoryzacja ---
  category("inter-cars.pl", "Inter Cars", ["motoryzacja"]),
  category("oponeo.pl", "Oponeo", ["motoryzacja"]),
  // --- wędkarstwo ---
  category("jaxon.pl", "Jaxon", ["wędkarstwo"]),
  category("mikado.com.pl", "Mikado", ["wędkarstwo"]),
  // --- dom ---
  category("westwing.pl", "Westwing", ["dom", "dekoracje"]),
  category("agata.pl", "Agata", ["dom", "dekoracje"]),
  category("homeandyou.com", "Home&You", ["dom", "dekoracje"]),
  category("bonami.pl", "Bonami", ["dom", "dekoracje"]),
  // --- rośliny / ogród ---
  category("plantico.pl", "Plantico", ["rośliny", "ogród"]),
  // --- uroda ---
  category("rossmann.pl", "Rossmann", ["uroda", "pielęgnacja"]),
  category("e-glamour.pl", "e-Glamour", ["uroda", "perfumy"]),
  category("inglot.pl", "Inglot", ["uroda"]),
  category("iperfumy.pl", "iPerfumy", ["perfumy", "uroda"]),
  // --- zwierzęta ---
  category("maxizoo.pl", "Maxi Zoo", ["zwierzęta", "psy", "koty"]),
  category("zoo-karma.pl", "Zoo-Karma", ["zwierzęta", "psy", "koty"]),
  // --- rękodzieło / kreatywność ---
  category("sklepplastyczny.pl", "Sklep Plastyczny", ["rysowanie", "kreatywność"]),
  // --- moda / biżuteria / zegarki (common gifts) ---
  category("apart.pl", "Apart", ["biżuteria", "zegarki"]),
  category("wkruk.pl", "W.KRUK", ["biżuteria", "zegarki", "premium"]),
  category("wittchen.com", "Wittchen", ["torby", "moda", "premium"]),
  category("modivo.pl", "Modivo", ["moda", "torby"]),
  category("reserved.com", "Reserved", ["moda"]),
  // --- moda alternatywna: streetwear, vintage, gotycka biżuteria ---
  category("sklep.sizeer.com", "Sizeer", ["moda"]),
  niche("srodowiskomiejskie.pl", "Środowisko Miejskie", ["moda"]),
  niche("prosto.pl", "Prosto", ["moda"]),
  niche("restyle.pl", "Restyle", ["biżuteria", "moda"]),
  niche("fajneciuchy24.pl", "Fajne Ciuchy 24 (second hand / vintage)", ["moda"]),

  // --- niche shops ---
  niche("mangastore.pl", "Manga Store", ["anime", "komiksy"]),
  niche("sklepwedkarski.pl", "Sklep Wędkarski", ["wędkarstwo"]),
  niche("modelarnia.pl", "Modelarnia", ["kreatywność", "majsterkowanie"]),
  niche("wloczkowo.pl", "Włóczkowo", ["rękodzieło", "kreatywność"]),
  niche("wyjatkowyprezent.pl", "Wyjątkowy Prezent", ["personalizacja", "humor"]),
];

/** The ~16 quiz interests the coverage report (npm run coverage:report) watches: each needs >= 3 shops. */
export const CORE_INTERESTS = [
  "kawa",
  "herbata",
  "gotowanie",
  "gry",
  "książki",
  "anime",
  "technologia",
  "sport",
  "motoryzacja",
  "wędkarstwo",
  "dom",
  "rośliny",
  "uroda",
  "zwierzęta",
  "rękodzieło",
  "muzyka",
] as const;

/** Candidates for interests the coverage report finds uncovered. The report only PROPOSES them; nothing adds them. */
export const SHOP_CANDIDATES: Record<string, { domain: string; name: string }[]> = {
  kawa: [{ domain: "kawa.pl", name: "Kawa.pl" }, { domain: "dobrakawa.pl", name: "Dobra Kawa" }],
  herbata: [{ domain: "herbata.pl", name: "Herbata.pl" }, { domain: "tea-shop.pl", name: "Tea Shop" }],
  gotowanie: [{ domain: "ambiente.pl", name: "Ambiente" }, { domain: "kuchenneakcesoria.pl", name: "Kuchenne akcesoria" }],
  gry: [{ domain: "gry-planszowe.pl", name: "Gry planszowe" }, { domain: "ultima.com.pl", name: "Ultima" }],
  książki: [{ domain: "matras.pl", name: "Matras" }, { domain: "ksiegarnia.pwn.pl", name: "Księgarnia PWN" }],
  anime: [{ domain: "animeshop.pl", name: "Anime Shop" }, { domain: "otaku.pl", name: "Otaku.pl" }],
  technologia: [{ domain: "sferis.pl", name: "Sferis" }, { domain: "mi-home.pl", name: "Mi Home" }],
  sport: [{ domain: "intersport.pl", name: "Intersport" }, { domain: "skalnik.pl", name: "Skalnik" }],
  motoryzacja: [{ domain: "inter-cars.pl", name: "Inter Cars" }, { domain: "oponeo.pl", name: "Oponeo" }],
  wędkarstwo: [{ domain: "jaxon.pl", name: "Jaxon" }, { domain: "mikado.com.pl", name: "Mikado" }],
  dom: [{ domain: "agata.pl", name: "Agata" }, { domain: "bonami.pl", name: "Bonami" }],
  rośliny: [{ domain: "plantico.pl", name: "Plantico" }, { domain: "ogrodniczy.pl", name: "Ogrodniczy.pl" }],
  uroda: [{ domain: "e-glamour.pl", name: "e-Glamour" }, { domain: "iperfumy.pl", name: "iPerfumy" }],
  zwierzęta: [{ domain: "kocham-zwierzaki.pl", name: "Kocham Zwierzaki" }, { domain: "zoo-karma.pl", name: "Zoo-Karma" }],
  rękodzieło: [{ domain: "craftymoly.pl", name: "Crafty Moly" }, { domain: "artykulyplastyczne.pl", name: "Artykuły plastyczne" }],
  muzyka: [{ domain: "thomann.de", name: "Thomann" }, { domain: "sklepmuzyczny.pl", name: "Sklep muzyczny" }],
};

/** Children's shops for weak age cells of coverage:report. Proposals only: not probed, not part of the shop list. */
export const CHILD_SHOP_CANDIDATES: { domain: string; name: string; note: string }[] = [
  { domain: "smyk.com", name: "Smyk", note: "zabawki, niemowlęta, wszystkie grupy wieku" },
  { domain: "lego.com", name: "LEGO", note: "klocki, w tym DUPLO" },
  { domain: "empik.com", name: "Empik Kids", note: "książki i zabawki; dziś blokuje pobieranie stron, realnie tylko przez feed partnerski" },
  { domain: "tuliko.pl", name: "Tuliko", note: "zabawki i prezenty dla najmłodszych" },
  { domain: "natuli.pl", name: "Natuli", note: "księgarnia dziecięca" },
  { domain: "czytam.pl", name: "Czytam.pl", note: "księgarnia z działem dziecięcym" },
  { domain: "mamissima.pl", name: "Mamissima", note: "niemowlęta 0–2" },
];

/** Problems with the list itself (used by the test): duplicates, unknown interests, bad domains. */
export function validateSeeds(seeds: readonly ShopSeed[] = SHOP_SEEDS): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const seed of seeds) {
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(seed.domain)) problems.push(`bad domain: ${seed.domain}`);
    if (seed.domain !== seed.domain.toLowerCase()) problems.push(`domain must be lowercase: ${seed.domain}`);
    if (seen.has(seed.domain)) problems.push(`duplicate: ${seed.domain}`);
    seen.add(seed.domain);
    for (const interest of seed.categories) if (!isAllowedTag(interest)) problems.push(`${seed.domain}: unknown interest "${interest}"`);
    if (seed.tier !== "general" && seed.categories.length === 0) problems.push(`${seed.domain}: ${seed.tier} shop needs categories`);
  }
  return problems;
}
