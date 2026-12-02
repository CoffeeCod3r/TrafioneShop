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
 * The domains were written without network access: the first probe report is the real check, please read it.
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
const category = (domain: string, name: string, categories: string[]): ShopSeed => ({ domain, name, tier: "category", categories });
const niche = (domain: string, name: string, categories: string[]): ShopSeed => ({ domain, name, tier: "niche", categories });

export const SHOP_SEEDS: ShopSeed[] = [
  // --- 10 general shops ---
  general("empik.com", "Empik"),
  general("mediaexpert.pl", "Media Expert"),
  general("euro.com.pl", "RTV EURO AGD"),
  general("x-kom.pl", "x-kom"),
  general("morele.net", "Morele.net"),
  general("komputronik.pl", "Komputronik"),
  general("neonet.pl", "Neonet"),
  general("castorama.pl", "Castorama"),
  general("leroymerlin.pl", "Leroy Merlin"),
  general("ikea.com", "IKEA"),

  // --- kawa ---
  category("coffeedesk.com", "CoffeeDesk", ["kawa"]),
  category("tchibo.pl", "Tchibo", ["kawa", "dom"]),
  // --- herbata ---
  category("czajnikowy.pl", "Czajnikowy.pl", ["herbata"]),
  category("herbaciarnia.pl", "Herbaciarnia", ["herbata"]),
  // --- gotowanie ---
  category("tescoma.pl", "Tescoma", ["gotowanie"]),
  category("zelmer.pl", "Zelmer", ["gotowanie", "dom"]),
  category("kuchniaplus.pl", "Kuchnia Plus", ["gotowanie", "pieczenie"]),
  // --- gry (planszówki, wideo) ---
  category("rebel.pl", "Rebel.pl", ["gry", "planszówki"]),
  category("granna.pl", "Granna", ["gry", "planszówki"]),
  category("planszeo.pl", "Planszeo", ["gry", "planszówki"]),
  category("cdp.pl", "CDP.pl", ["gry"]),
  // --- książki ---
  category("swiatksiazki.pl", "Świat Książki", ["książki"]),
  category("taniaksiazka.pl", "TaniaKsiążka", ["książki"]),
  category("bonito.pl", "Bonito", ["książki"]),
  category("gandalf.com.pl", "Gandalf", ["książki", "komiksy"]),
  // --- anime / komiksy ---
  category("gildia.pl", "Gildia.pl", ["anime", "komiksy", "gry"]),
  category("egmont.pl", "Egmont", ["anime", "komiksy", "książki"]),
  // --- technologia ---
  category("oleole.pl", "OleOle!", ["technologia", "gadżety"]),
  category("electro.pl", "electro.pl", ["technologia", "smart-home"]),
  category("proline.pl", "Proline", ["technologia", "fotografia"]),
  // --- sport ---
  category("decathlon.pl", "Decathlon", ["sport", "turystyka", "rower", "bieganie"]),
  category("sportano.pl", "Sportano", ["sport", "fitness"]),
  category("martes-sport.pl", "Martes Sport", ["sport", "bieganie"]),
  category("4f.com.pl", "4F", ["sport", "moda"]),
  // --- motoryzacja ---
  category("motointegrator.pl", "Motointegrator", ["motoryzacja"]),
  category("norauto.pl", "Norauto", ["motoryzacja"]),
  category("autodoc.pl", "Autodoc", ["motoryzacja"]),
  // --- wędkarstwo ---
  category("super-wedkarz.pl", "Super Wędkarz", ["wędkarstwo"]),
  category("wedkarski.pl", "Wędkarski.pl", ["wędkarstwo"]),
  // --- dom ---
  category("dekoria.pl", "Dekoria", ["dom", "dekoracje"]),
  category("homla.pl", "Homla", ["dom", "dekoracje"]),
  category("jysk.pl", "JYSK", ["dom"]),
  category("westwing.pl", "Westwing", ["dom", "dekoracje"]),
  // --- rośliny / ogród ---
  category("swiatkwiatow.pl", "Świat Kwiatów", ["rośliny", "ogród"]),
  category("agrosimex.pl", "Agrosimex", ["rośliny", "ogród"]),
  // --- uroda ---
  category("notino.pl", "Notino", ["uroda", "perfumy", "pielęgnacja"]),
  category("douglas.pl", "Douglas", ["uroda", "perfumy"]),
  category("hebe.pl", "Hebe", ["uroda", "pielęgnacja"]),
  category("rossmann.pl", "Rossmann", ["uroda", "pielęgnacja"]),
  // --- zwierzęta ---
  category("zooplus.pl", "zooplus", ["zwierzęta", "psy", "koty"]),
  category("maxizoo.pl", "Maxi Zoo", ["zwierzęta", "psy", "koty"]),
  category("kakadu.pl", "Kakadu", ["zwierzęta", "psy", "koty"]),
  // --- rękodzieło / kreatywność ---
  category("kreatywnie.com", "Kreatywnie", ["rękodzieło", "kreatywność", "rysowanie"]),
  category("decoupage.pl", "Decoupage.pl", ["rękodzieło", "kreatywność"]),
  category("pasmanteria.pl", "Pasmanteria", ["rękodzieło"]),
  // --- muzyka ---
  category("muzyczny.pl", "Muzyczny.pl", ["muzyka"]),
  category("mgm.com.pl", "MGM Music", ["muzyka"]),
  // --- moda / biżuteria / zegarki (common gifts) ---
  category("apart.pl", "Apart", ["biżuteria", "zegarki"]),
  category("kruk.pl", "KRUK", ["biżuteria", "zegarki", "premium"]),
  category("eobuwie.com.pl", "eobuwie", ["moda"]),
  // --- biuro / planowanie ---
  category("papierniczy.pl", "Papierniczy.pl", ["biuro", "planowanie"]),

  // --- 10 niche shops ---
  niche("waneko.pl", "Waneko", ["anime", "komiksy"]),
  niche("kotori.pl", "Kotori", ["anime", "komiksy"]),
  niche("mangastore.pl", "Manga Store", ["anime", "komiksy"]),
  niche("sklepwedkarski.pl", "Sklep Wędkarski", ["wędkarstwo"]),
  niche("wedkarstwo.com.pl", "Wędkarstwo.com.pl", ["wędkarstwo"]),
  niche("hobbyland.pl", "Hobbyland", ["rękodzieło", "kreatywność"]),
  niche("gadzetomania.pl", "Gadżetomania", ["personalizacja", "humor", "gadżety"]),
  niche("prezentmarzen.pl", "Prezent Marzeń", ["podróże", "personalizacja"]),
  niche("mojedoniczki.pl", "Moje Doniczki", ["rośliny", "dekoracje"]),
  niche("zoologiczny.pl", "Zoologiczny", ["zwierzęta", "psy", "koty"]),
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
