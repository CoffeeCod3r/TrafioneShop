import { poolCategoryForTags } from "../catalog/pool-category.ts";
import { ALLOWED_TAGS, tagsForProduct, type AllowedTag } from "../tags.ts";
import type { ProductUpsert } from "./normalize.ts";

/**
 * Which products of a shop's feed end up in the catalog. Shops sell far more than gifts (spare parts, cleaning
 * products, kids' items, 20 colour variants), so a feed is never imported whole: every product must pass the
 * global rules and the shop's own rules, get at least one quiz tag, and the shop gets a fixed quota spread over
 * its tags and prices. The commission plays no part in any of this (see /jak-zarabiamy).
 */
export type Curation = {
  /** Target number of this shop's products in the catalog (products already stored count towards it). */
  quota: number;
  /** Product name must match (e.g. only "zestaw|komplet" for an art-supplies shop). */
  include?: RegExp;
  /** Product name must not match (on top of GLOBAL_EXCLUDE). */
  exclude?: RegExp;
  /** Feed category must match / must not match. */
  includeCategory?: RegExp;
  excludeCategory?: RegExp;
  /** Tags every product of the shop gets (first in the list). */
  defaultTags?: AllowedTag[];
  /** Use only defaultTags (for shops whose names mislead the keyword rules). */
  onlyDefaultTags?: boolean;
  /** Recipients when the name says nothing (empty = fits anyone). */
  defaultRecipients?: string[];
  /** Allow products for children (otherwise they are dropped: the quiz has no child recipient). */
  allowKids?: boolean;
  minPrice?: number;
  maxPrice?: number;
};

/** The quiz budgets are 50–500 PLN and candidates start at 40% of the budget. */
export const GIFT_MIN_PRICE = 40;
export const GIFT_MAX_PRICE = 500;

/** Never gifts for our quiz, whatever the shop. */
export const GLOBAL_EXCLUDE =
  /komuni|chrzest|chrztu|chrzestn|narodzin|niemowl|noworod|ciąż|roczek|przedszkol|nauczyciel|wychowawc|erotycz|\bseks|\bsexy?\b|wibrator|znicz|nagrob|pogrzeb|suplement|kapsułk|tabletk|witamin|część zamienn|części zamienn|\bzapasow|uszczelk|odkamieniacz|wkład wymienn|próbk/i;

/** Products aimed at children (dropped unless the shop allows them). */
export const KIDS = /dla dzieci|dla dziecka|dziecięc|dla chłopca|dla dziewczynki|\b\d{1,2}\s*-?\s*\d{0,2}\s*lat\b|\b\d+\+|baby\b|bobas|maluch/i;

const MEN = ["dad", "boyfriend", "boss", "grandparent"];
const WOMEN = ["mom", "girlfriend", "friend", "grandparent"];

/** Recipients named in the text ("dla Taty", "męski"…). null = the text names nobody. */
export function recipientsFromText(text: string): string[] | null {
  if (/dla (taty|ojca|tatusia)/i.test(text)) return ["dad"];
  if (/dla (mamy|matki|mamusi)/i.test(text)) return ["mom"];
  if (/dla (babci|dziadka|dziadków)/i.test(text)) return ["grandparent"];
  if (/dla (niego|mężczyzn|męża|chłopaka|faceta|brata)|męsk|mankiet|spinki do koszuli|krawat|sygnet/i.test(text)) return MEN;
  if (/dla (niej|kobiet|żony|dziewczyny|przyjaciółki|siostry)|damsk/i.test(text)) return WOMEN;
  return null;
}

const LIFESTYLE_BY_TAG: Partial<Record<AllowedTag, string>> = {
  kawa: "homebody",
  herbata: "homebody",
  dom: "homebody",
  gotowanie: "homebody",
  pieczenie: "homebody",
  "słodycze": "homebody",
  relaks: "homebody",
  gry: "gamer",
  "planszówki": "gamer",
  "podróże": "traveler",
  kemping: "traveler",
  turystyka: "traveler",
  "góry": "traveler",
  sport: "athlete",
  rower: "athlete",
  bieganie: "athlete",
  fitness: "athlete",
  joga: "athlete",
  rysowanie: "artist",
  "kreatywność": "artist",
  "rękodzieło": "artist",
  fotografia: "artist",
  biuro: "workaholic",
  planowanie: "workaholic",
};
const PRACTICAL: AllowedTag[] = ["gotowanie", "narzędzia", "majsterkowanie", "biuro", "planowanie", "torby", "kemping"];
/** "dzieci" never goes on a catalog product (the quiz has no child recipient); "zabawki" only where kids are allowed. */
const KIDS_TAGS = new Set<string>(["dzieci", "zabawki"]);
const MAX_TAGS = 4;
const allowed = new Set<string>(ALLOWED_TAGS);

export type CuratedProduct = ProductUpsert & { tags: AllowedTag[] };

export type CurationStats = {
  candidates: number;
  rejectedPrice: number;
  rejectedRule: number;
  rejectedKids: number;
  rejectedNoTag: number;
  duplicates: number;
  kept: number;
  selected: number;
};

/** Tags, recipients, gift type and lifestyle for one product, or null when the product is not a gift for the quiz. */
export function enrichProduct(
  product: ProductUpsert,
  curation: Curation,
  stats?: CurationStats,
): CuratedProduct | null {
  const name = product.name;
  const category = product.category ?? "";
  const price = Number(product.price_pln);
  if (price < (curation.minPrice ?? GIFT_MIN_PRICE) || price > (curation.maxPrice ?? GIFT_MAX_PRICE)) {
    if (stats) stats.rejectedPrice++;
    return null;
  }
  if (
    GLOBAL_EXCLUDE.test(name) ||
    (curation.exclude && curation.exclude.test(name)) ||
    (curation.include && !curation.include.test(name)) ||
    (curation.excludeCategory && curation.excludeCategory.test(category)) ||
    (curation.includeCategory && !curation.includeCategory.test(category))
  ) {
    if (stats) stats.rejectedRule++;
    return null;
  }
  if (!curation.allowKids && KIDS.test(name)) {
    if (stats) stats.rejectedKids++;
    return null;
  }

  const found = curation.onlyDefaultTags
    ? []
    : [...tagsForProduct(category, name), ...tagsForProduct(null, name)].filter(
        (tag) => tag !== "dzieci" && (curation.allowKids || !KIDS_TAGS.has(tag)),
      );
  const tags = [...new Set<string>([...(curation.defaultTags ?? []), ...found])]
    .filter((tag): tag is AllowedTag => allowed.has(tag))
    .slice(0, MAX_TAGS);
  if (tags.length === 0) {
    if (stats) stats.rejectedNoTag++;
    return null;
  }

  const recipients = recipientsFromText(name) ?? curation.defaultRecipients ?? [];
  const giftType = tags.includes("humor") ? "funny" : tags.some((tag) => PRACTICAL.includes(tag)) ? "practical" : "thing";
  const lifestyles = [...new Set(tags.map((tag) => LIFESTYLE_BY_TAG[tag]).filter((value): value is string => !!value))];

  // Our category from the tags (the raw feed category is kept for reference): see lib/catalog/pool-category.ts.
  return {
    ...product,
    category: poolCategoryForTags(tags),
    crawl_category: product.category ?? null,
    tags,
    recipients,
    gift_types: [giftType],
    lifestyles,
  };
}

/** Name without colours, sizes and pack counts: colour/size variants of one product share it. */
export function variantKey(name: string): string {
  return name
    .toLowerCase()
    .replace(
      /\b(czarn|biał|szar|srebrn|złot|zielon|niebiesk|czerwon|brązow|różow|jasn|ciemn|beżow|żółt|grafitow|granatow|fioletow|pomarańczow|turkusow|kremow|antracyt|khaki|miętow|bordow)\S*/g,
      "",
    )
    .replace(/\b(xs|s|m|l|xl|xxl|\d+\s*(g|kg|ml|l|cm|mm|szt|tz|el))\b/g, "")
    .replace(/[^a-ząćęłńóśźż ]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .slice(0, 5)
    .join(" ");
}

/**
 * Picks up to `count` products spread over the shop's tags (round robin over the primary tag) and, inside each
 * tag, evenly over the price range, so a shop is not represented by its 40 cheapest items of one kind.
 * Deterministic: the same feed gives the same selection.
 */
export function spreadSelect(products: CuratedProduct[], count: number): CuratedProduct[] {
  if (count <= 0) return [];
  const groups = new Map<string, CuratedProduct[]>();
  for (const product of products) {
    const key = product.tags[0];
    const group = groups.get(key) ?? [];
    group.push(product);
    groups.set(key, group);
  }
  const queues = [...groups.values()]
    .sort((a, b) => b.length - a.length)
    .map((group) => evenlyOrdered(group.sort((a, b) => Number(a.price_pln) - Number(b.price_pln) || a.external_id.localeCompare(b.external_id))));

  const picked: CuratedProduct[] = [];
  for (let round = 0; picked.length < count; round++) {
    let any = false;
    for (const queue of queues) {
      if (round >= queue.length) continue;
      any = true;
      picked.push(queue[round]);
      if (picked.length >= count) break;
    }
    if (!any) break;
  }
  return picked;
}

/** Reorders a price-sorted list so that any prefix covers the whole range (middle, quarters, eighths…). */
function evenlyOrdered<T>(sorted: T[]): T[] {
  const order: T[] = [];
  const used = new Set<number>();
  for (let parts = 1; order.length < sorted.length; parts *= 2) {
    for (let k = 1; k < parts * 2; k += 2) {
      const index = Math.min(sorted.length - 1, Math.floor((k / (parts * 2)) * sorted.length));
      if (!used.has(index)) {
        used.add(index);
        order.push(sorted[index]);
      }
    }
    if (parts > sorted.length * 2) break;
  }
  for (let i = 0; i < sorted.length; i++) if (!used.has(i)) order.push(sorted[i]);
  return order;
}

/**
 * New products to add for one shop: enriched, de-duplicated (by external id and by variant name, also against the
 * names already stored) and spread-selected up to quota minus what is already stored.
 */
export function curateNewProducts(
  products: ProductUpsert[],
  curation: Curation,
  existing: { count: number; names: Iterable<string> },
): { selected: CuratedProduct[]; stats: CurationStats } {
  const stats: CurationStats = {
    candidates: products.length,
    rejectedPrice: 0,
    rejectedRule: 0,
    rejectedKids: 0,
    rejectedNoTag: 0,
    duplicates: 0,
    kept: 0,
    selected: 0,
  };
  const seenKeys = new Set<string>([...existing.names].map(variantKey));
  const kept: CuratedProduct[] = [];
  for (const product of products) {
    if (product.in_stock === false) continue;
    const enriched = enrichProduct(product, curation, stats);
    if (!enriched) continue;
    const key = variantKey(enriched.name);
    if (key && seenKeys.has(key)) {
      stats.duplicates++;
      continue;
    }
    if (key) seenKeys.add(key);
    kept.push(enriched);
  }
  stats.kept = kept.length;
  const selected = spreadSelect(kept, Math.max(0, curation.quota - existing.count));
  stats.selected = selected.length;
  return { selected, stats };
}
