/**
 * Rule tagging of crawled products (npm run catalog:tag:rules), ZERO AI:
 *   1. the shop's breadcrumb path through the category map (lib/catalog/category-map.ts),
 *   2. words of the product name (lib/catalog/name-keywords.ts and the quiz description dictionary),
 *   3. recipient, gender and age from phrases ("dla niej", "męski", "dziecięcy", "3+"),
 *   4. styles and occasions from lib/recommend/rules.ts.
 * A product with no interest tag becomes status "pending" (it waits for a new map entry) and its category is listed
 * in the report. Shared with Node scripts: relative imports with `.ts` extensions only.
 */
import type { RuleTagPatch, RuleTagSource } from "../services/db.ts";
import { parseAgeMarks } from "../recommend/age.ts";
import { parseDescription } from "../recommend/keywords.ts";
import { ruleTags } from "../recommend/rules.ts";
import { mergeRecTags, type RecTags } from "../recommend/taxonomy.ts";
import { isAllowedTag, normalizeForMatching, type AllowedTag } from "../tags.ts";
import { splitCategoryPath, tagsFromCategoryPath } from "./category-map.ts";
import { tagsFromName } from "./name-keywords.ts";

/** products.category is the illustration category (lib/illustrations.ts): the first matching interest decides. */
const ILLUSTRATION_BY_TAG: Partial<Record<AllowedTag, string>> = {
  kawa: "jedzenie", herbata: "jedzenie", słodycze: "jedzenie", wino: "jedzenie", piwo: "jedzenie",
  gotowanie: "kuchnia", pieczenie: "kuchnia",
  dom: "dom", dekoracje: "dom", minimalizm: "dom", świece: "dom", spa: "dom", relaks: "dom",
  ogród: "ogrod", rośliny: "ogrod",
  książki: "ksiazki", komiksy: "ksiazki", nauka: "ksiazki",
  gry: "gry", planszówki: "gry", puzzle: "gry", zabawki: "gry", dzieci: "gry", anime: "gry",
  technologia: "elektronika", gadżety: "elektronika", "smart-home": "elektronika", fotografia: "elektronika", muzyka: "elektronika", filmy: "elektronika",
  sport: "sport", bieganie: "sport", rower: "sport", fitness: "sport", joga: "sport", góry: "sport", wędkarstwo: "sport", kemping: "sport", turystyka: "sport",
  moda: "moda", biżuteria: "moda", zegarki: "moda", torby: "moda",
  uroda: "uroda", pielęgnacja: "uroda", perfumy: "uroda",
  podróże: "podroze",
};

export function illustrationCategory(interests: readonly string[]): string {
  for (const tag of interests) {
    const category = ILLUSTRATION_BY_TAG[tag as AllowedTag];
    if (category) return category;
  }
  return "hobby";
}

const RECIPIENT_PHRASES: { pattern: RegExp; recipient: "dad" | "mom" | "girlfriend" | "boyfriend" | "friend" | "boss" | "grandparent" }[] = [
  { pattern: /dla (?:mamy|mamusi|mamie)\b/, recipient: "mom" },
  { pattern: /dla (?:taty|tatusia|tacie)\b/, recipient: "dad" },
  { pattern: /dla (?:dziewczyny|zony|ukochanej|narzeczonej)\b/, recipient: "girlfriend" },
  { pattern: /dla (?:chlopaka|meza|ukochanego|narzeczonego)\b/, recipient: "boyfriend" },
  { pattern: /dla (?:przyjaciolki|przyjaciela|kolezanki|kolegi)\b/, recipient: "friend" },
  { pattern: /dla (?:szefa|szefowej|kierownika)\b/, recipient: "boss" },
  { pattern: /dla (?:babci|dziadka|seniora|seniorki|emeryta)\b/, recipient: "grandparent" },
];

export type TagResult = { patch: RuleTagPatch; interests: string[]; unassignedCategory: string | null };

/** Age range from the name and the category ("3+", "od 6 lat", "6-8 lat", "PEGI 12", "dla niemowląt"); null = unknown. */
function ageFrom(source: string, text: string, kids: boolean): { min: number | null; max: number | null } {
  const marks = parseAgeMarks(source);
  let min = marks.min;
  let max: number | null = marks.max ?? (kids ? 12 : null);
  // "3+" on a toy: from 3 years, for children. "12+" and more says nothing about an upper age.
  if (min !== null && min <= 10) max ??= 12;
  if (/dla (?:dzieci|dziecka|maluchow|przedszkolak)|dzieciec|przedszkoln/.test(text)) max = marks.max ?? 12;
  if (marks.infant) max = marks.max ?? 3;
  if (/dla nastolatk|mlodziezow/.test(text)) {
    min = Math.max(min ?? 0, 13);
    max = 19;
  }
  return { min, max };
}

/** Tags one crawled product. Pure: the same input gives the same output. */
export function tagCrawledProduct(product: RuleTagSource, nowIso: string): TagResult {
  const path = product.crawl_category ?? product.category;
  const fromCategory = tagsFromCategoryPath(path);
  const text = ` ${normalizeForMatching(`${product.name} ${path ?? ""}`)} `;

  const fromName = tagsFromName(product.name);
  const fromDictionary = parseDescription(product.name).interests.filter(isAllowedTag);
  // The description is only a last resort (shops write marketing text there).
  const fromText = fromCategory.tags.length + fromName.length + fromDictionary.length === 0 && product.description ? tagsFromName(product.description, 2) : [];
  const catalogTags = [...new Set<AllowedTag>([...fromCategory.tags, ...fromName, ...fromDictionary, ...fromText])].slice(0, 6);

  const recipients = [
    ...new Set([
      ...fromCategory.recipients,
      ...RECIPIENT_PHRASES.filter((entry) => entry.pattern.test(text)).map((entry) => entry.recipient),
    ]),
  ];
  const kids = fromCategory.kids || /dla (?:dzieci|dziecka|niemowlat|maluchow)|dzieciec|niemowlec/.test(text);
  const age = ageFrom(`${product.name} | ${path ?? ""}`, text, kids);

  const rules = ruleTags({
    name: product.name,
    category: path,
    tags: catalogTags,
    recipients,
    gift_types: [],
    lifestyles: [],
  });
  const recTags: RecTags = mergeRecTags(rules.tags, { recipients: rules.tags.recipients, interests: [], styles: [], occasions: [] });
  const interests = [...new Set<string>([...catalogTags, ...recTags.interests])].filter(isAllowedTag).slice(0, 8);
  const ageMax = age.max ?? rules.ageMax;
  const tagged = interests.length > 0;

  return {
    interests,
    unassignedCategory: tagged ? null : (splitCategoryPath(path).at(-1) ?? null),
    patch: {
      id: product.id,
      tags: tagged ? interests.slice(0, 6) : [],
      recipients,
      category: tagged ? illustrationCategory(interests) : null,
      rec_tags: { ...recTags, interests } as RuleTagPatch["rec_tags"],
      age_min: age.min,
      age_max: ageMax,
      gender: rules.gender,
      status: tagged ? "active" : "pending",
      tagged_at: nowIso,
    },
  };
}

export type TagReport = {
  total: number;
  tagged: number;
  pending: number;
  /** Most frequent shop categories of the products that got no interest tag: candidates for a category-map line. */
  topUnassigned: { category: string; count: number }[];
  byInterest: { interest: string; count: number }[];
};

export function buildTagReport(results: readonly TagResult[], top = 20): TagReport {
  const unassigned = new Map<string, number>();
  const byInterest = new Map<string, number>();
  for (const result of results) {
    if (result.unassignedCategory) unassigned.set(result.unassignedCategory, (unassigned.get(result.unassignedCategory) ?? 0) + 1);
    for (const interest of result.interests) byInterest.set(interest, (byInterest.get(interest) ?? 0) + 1);
  }
  const sort = <T extends [string, number]>(entries: Iterable<T>) => [...entries].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return {
    total: results.length,
    tagged: results.filter((result) => result.interests.length > 0).length,
    pending: results.filter((result) => result.interests.length === 0).length,
    topUnassigned: sort(unassigned.entries()).slice(0, top).map(([category, count]) => ({ category, count })),
    byInterest: sort(byInterest.entries()).map(([interest, count]) => ({ interest, count })),
  };
}

export function formatTagReport(report: TagReport): string {
  const lines = [
    `Otagowane: ${report.tagged} z ${report.total}, bez tagu (status pending): ${report.pending}`,
  ];
  if (report.topUnassigned.length > 0) {
    lines.push("", "Najczęstsze kategorie bez przypisania (dopisz do lib/catalog/category-map.ts):", ...report.topUnassigned.map((row) => `- ${row.category}: ${row.count}`));
  }
  return lines.join("\n");
}
