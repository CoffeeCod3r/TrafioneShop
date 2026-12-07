/**
 * Our product category, worked out from the quiz tags of a product (no AI). The partner feeds carry hundreds of raw
 * shop categories ("Ubrania i akcesoria > Biżuteria > Naszyjniki", "136", ...), which broke the "top 5 from at least
 * 3 categories" rule and the pool_coverage view. Products store one of POOL_CATEGORY_CODES instead; the raw feed
 * category is kept in products.crawl_category for reference.
 * The commission plays no part here. Shared with Node scripts: relative imports with `.ts` extensions only.
 */
import type { AllowedTag } from "../tags.ts";

/** The same codes as POOL_CATEGORIES (lib/catalog-build/build.ts), kept here without its dependencies. */
export const POOL_CATEGORY_CODES = [
  "dom",
  "kuchnia",
  "kawa-herbata",
  "ksiazki",
  "gry",
  "technologia",
  "sport",
  "outdoor",
  "uroda",
  "hobby",
  "kreatywne",
  "muzyka-film",
  "inne",
] as const;
export type PoolCategory = (typeof POOL_CATEGORY_CODES)[number];

const BY_TAG: Record<AllowedTag, PoolCategory> = {
  kawa: "kawa-herbata",
  herbata: "kawa-herbata",
  gotowanie: "kuchnia",
  pieczenie: "kuchnia",
  wino: "kuchnia",
  piwo: "kuchnia",
  "słodycze": "kuchnia",
  gry: "gry",
  "planszówki": "gry",
  puzzle: "gry",
  "książki": "ksiazki",
  komiksy: "ksiazki",
  anime: "hobby",
  filmy: "muzyka-film",
  muzyka: "muzyka-film",
  technologia: "technologia",
  "gadżety": "technologia",
  fotografia: "technologia",
  "smart-home": "technologia",
  sport: "sport",
  bieganie: "sport",
  rower: "sport",
  fitness: "sport",
  joga: "sport",
  "góry": "outdoor",
  turystyka: "outdoor",
  kemping: "outdoor",
  "wędkarstwo": "outdoor",
  "podróże": "outdoor",
  dom: "dom",
  dekoracje: "dom",
  minimalizm: "dom",
  "ogród": "dom",
  "rośliny": "dom",
  majsterkowanie: "hobby",
  "narzędzia": "hobby",
  motoryzacja: "hobby",
  uroda: "uroda",
  "pielęgnacja": "uroda",
  perfumy: "uroda",
  "makijaż": "uroda",
  paznokcie: "uroda",
  zapachy: "dom",
  moda: "uroda",
  "biżuteria": "uroda",
  zegarki: "uroda",
  torby: "uroda",
  relaks: "dom",
  "świece": "dom",
  spa: "uroda",
  "zwierzęta": "inne",
  psy: "inne",
  koty: "inne",
  dzieci: "gry",
  zabawki: "gry",
  nauka: "ksiazki",
  "kreatywność": "kreatywne",
  rysowanie: "kreatywne",
  "rękodzieło": "kreatywne",
  biuro: "inne",
  planowanie: "inne",
  personalizacja: "inne",
  eko: "inne",
  humor: "inne",
  premium: "inne",
};

/** The category of the first tag that names a specific one ("inne" only when no tag does). */
export function poolCategoryForTags(tags: readonly string[]): PoolCategory {
  for (const tag of tags) {
    const category = BY_TAG[tag as AllowedTag];
    if (category && category !== "inne") return category;
  }
  return "inne";
}

export function isPoolCategory(value: string | null | undefined): value is PoolCategory {
  return (POOL_CATEGORY_CODES as readonly string[]).includes(value ?? "");
}
