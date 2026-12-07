/**
 * Free "algorithm first" recommendation: one SQL query (recommend_pool) + plain TypeScript, no AI.
 *
 * Hard filters: never above the budget ("do 50 zł" = at most 50.00 zł), in stock, shop allowed (allowed_shops or
 * affiliate network, the /go rule), link verified, age and gender compatible ('any' always is), no children's items
 * for adults, no avoided interests.
 * Score: interests x3 (quiz and description), recipients x2, styles x2, occasions x1, lifestyle/gift-type fit +1,
 * a bonus for a price near the middle of the budget, owned items -4, and a small jitter seeded with the result id
 * (a new search shows other picks; the same result link always shows the same ones, since it is stored).
 * A product of a niche shop (allowed_shops.tier = niche) that matches an interest gets a bonus (WEIGHTS.niche).
 * Diversity: at most 1 product per category and 2 per shop in the top 5.
 * AI path (aiCandidates): 30 candidates = the 20 best with the style weight raised to 3, plus 10 from other
 * categories; avoided tags and owned things are excluded outright there.
 * The budget range is 40-100 % of the chosen budget. Widening goes DOWN only (all quiz budgets have an upper
 * limit): -15 %, then -30 % of the range's lower end. The result page says so when it shows cheaper products.
 * Never fewer than 5 while the pool has products within the budget, widening step by step:
 *   level 1  the budget range, an interest match (and a style match when styles are wanted)
 *   level 2  the same, widened down to -30 %
 *   level 3  any interest match in the widened range (styles dropped)
 *   level 4  RELATED interests ("kawa" -> "herbata") in the widened range
 *   level 5  recipient bestsellers: the rest of the widened range, most clicked first (clicks on results for this
 *            recipient count first, then all clicks)
 *   level 6  any price up to the budget
 * Inside a level the budget range goes first, then -15 %, then -30 %.
 * The commission never influences anything here (see /jak-zarabiamy).
 * Shared with Node scripts: relative imports with `.ts` extensions only.
 */
import type { RecommendPoolRow } from "../db.ts";
import { affiliateNetworkDomains } from "../outbound.ts";
import type { QuizAnswers } from "../quiz/schema.ts";
import { getRepos } from "../services/db.ts";
import { normalizeForMatching } from "../tags.ts";
import type { ParsedDescription } from "./keywords.ts";
import { ruleTags } from "./rules.ts";
import {
  interestPhrase,
  isGender,
  parseRecTags,
  productStyles,
  relatedOf,
  STYLE_PHRASES,
  withStyleParents,
  type Gender,
  type Interest,
  type Occasion,
  type Recipient,
  type RecTags,
  type Style,
} from "./taxonomy.ts";

export const TOP_N = 5;
export const AI_CANDIDATES = 30;
/** How many of them are the best by score; the rest explores other categories. */
export const AI_BEST = 20;
/** Style weight when choosing the AI's candidates (WEIGHTS.style elsewhere). */
export const AI_STYLE_WEIGHT = 3;
const AI_BEST_PER_SHOP = 5;
/** Lower end of the budget range as a share of the chosen budget ("do 100 zł" = 40-100 zł). */
export const BUDGET_FLOOR_SHARE = 0.4;
export const BAND_STRICT = 0.15;
export const BAND_WIDE = 0.3;
export const WEIGHTS = { interest: 3, lifestyle: 1, related: 1, niche: 1.5, recipient: 2, style: 2, occasion: 1, fit: 1, priceMax: 1.5, owned: -4, jitterMax: 0.75 };
const POOL_LIMIT = 3000;

/**
 * What visitors did with a product (product_stats, rebuilt nightly from real traffic only). Smoothed with a prior
 * (Bayes) so a new or rarely shown product scores 0, neither rewarded nor punished:
 *   CTR  (clicks + PRIOR_CTR * PRIOR_WEIGHT) / (impressions + PRIOR_WEIGHT), compared with PRIOR_CTR, in [-1, 1];
 *   thumbs  (up + 1) / (up + down + 2), centred on 0.5, in [-1, 1];
 *   a penalty growing with the "Nie to" votes, and one for a product shown NO_CLICK_IMPRESSIONS+ times never clicked.
 * The weights stay below one interest match (3): behaviour reorders good matches, it never beats the quiz.
 * The commission plays no part in it (see /jak-zarabiamy).
 */
export const QUALITY = { priorCtr: 0.1, priorWeight: 20, ctr: 1, thumbs: 1, down: 0.5, noClicks: 1, noClickImpressions: 30 };

export function qualityScore(stats: { impressions?: number; stat_clicks?: number; thumbs_up?: number; thumbs_down?: number }): number {
  const impressions = stats.impressions ?? 0;
  const clicks = stats.stat_clicks ?? 0;
  const up = stats.thumbs_up ?? 0;
  const down = stats.thumbs_down ?? 0;
  const ctr = (clicks + QUALITY.priorCtr * QUALITY.priorWeight) / (impressions + QUALITY.priorWeight);
  const ctrLift = Math.max(-1, Math.min(1, (ctr - QUALITY.priorCtr) / QUALITY.priorCtr));
  const thumbs = ((up + 1) / (up + down + 2) - 0.5) * 2;
  const downPenalty = down / (down + 2);
  const neverClicked = impressions >= QUALITY.noClickImpressions && clicks === 0 ? 1 : 0;
  return ctrLift * QUALITY.ctr + thumbs * QUALITY.thumbs - downPenalty * QUALITY.down - neverClicked * QUALITY.noClicks;
}

/** A product shown fewer times than this is "new": one slot of five is kept for one that fits the quiz. */
export const EXPLORE_MAX_IMPRESSIONS = 10;

/**
 * Exploration: when none of the 5 picks is new, the last place goes to the best-ranked new product that matches the
 * quiz (an interest match, level 1-3), so the catalog keeps learning instead of showing the same products forever.
 */
export function withExploration(top: Scored[], ranked: Scored[]): Scored[] {
  if (top.length < TOP_N || top.some((item) => (item.row.impressions ?? 0) < EXPLORE_MAX_IMPRESSIONS)) return top;
  const fresh = ranked.find((item) => item.level <= 3 && (item.row.impressions ?? 0) < EXPLORE_MAX_IMPRESSIONS && !top.includes(item));
  return fresh ? [...top.slice(0, TOP_N - 1), fresh] : top;
}

// ---------------------------------------------------------------------------
// What we look for
// ---------------------------------------------------------------------------

export type Wanted = {
  budget: number;
  /** Quiz interests and interests recognized in the description (both x3). */
  interests: Interest[];
  /** Interest implied by the lifestyle answer (x1). */
  lifestyleInterests: Interest[];
  /** Interests next to the wanted ones (taxonomy RELATED_INTERESTS): the level-4 fallback. */
  related: Interest[];
  recipients: Recipient[];
  styles: Style[];
  occasions: Occasion[];
  avoid: Interest[];
  /** Styles the person rejects (description, photo): excluded from the AI's candidates. */
  avoidStyles?: Style[];
  gender: Gender;
  /** Age from the description, when it names one. */
  age: number | null;
  lifestyle: string | null;
  giftType: string | null;
  /** Normalized stems of things the person already has: products with them in the name rank lower. */
  owned: string[];
};

const LIFESTYLE_INTERESTS: Record<string, Interest[]> = {
  homebody: ["dom", "relaks"],
  athlete: ["sport"],
  gamer: ["gry"],
  traveler: ["podróże"],
  artist: ["kreatywność"],
  workaholic: ["biuro"],
};
const GIFT_TYPE_STYLES: Record<string, Style[]> = { practical: ["praktyczny"], funny: ["zabawny"] };
const RECIPIENT_GENDER: Record<string, Gender> = { mom: "f", girlfriend: "f", dad: "m", boyfriend: "m" };
const OCCASION_CODES = new Set<string>(["christmas", "st_nicholas", "birthday"]);

/** Words shorter than this are not used to match owned items against product names. */
const OWNED_MIN_STEM = 4;
const OWNED_STOP = new Set(["juz", "ma", "posiada", "mial", "miala", "nowy", "nowa", "nowe", "stary", "stara", "dobry", "duzo"]);

export function ownedStems(ownedItems: string | undefined): string[] {
  return [
    ...new Set(
      normalizeForMatching(ownedItems ?? "")
        .split(/[^a-z0-9]+/)
        .filter((word) => word.length >= OWNED_MIN_STEM && !OWNED_STOP.has(word))
        // A short stem catches the inflected forms ("ekspres", "ekspresu").
        .map((word) => word.slice(0, Math.max(OWNED_MIN_STEM, word.length - 2))),
    ),
  ].slice(0, 6);
}

export function wantedFromQuiz(answers: QuizAnswers): Wanted {
  const lifestyleInterests = (LIFESTYLE_INTERESTS[answers.lifestyle] ?? []).filter((tag) => !answers.interests.includes(tag));
  return {
    budget: answers.budget,
    interests: [...answers.interests],
    lifestyleInterests,
    related: relatedOf(answers.interests, lifestyleInterests),
    recipients: [answers.recipient],
    styles: [...(GIFT_TYPE_STYLES[answers.giftType] ?? [])],
    occasions: OCCASION_CODES.has(answers.occasion) ? [answers.occasion as Occasion] : [],
    avoid: [],
    gender: RECIPIENT_GENDER[answers.recipient] ?? "any",
    age: null,
    lifestyle: answers.lifestyle,
    giftType: answers.giftType,
    owned: ownedStems(answers.ownedItems),
  };
}

/** Adds what the description says (lib/recommend/keywords.ts): its interests count x3 like the quiz's. */
export function applyDescription(wanted: Wanted, parsed: ParsedDescription): Wanted {
  const avoid = [...new Set([...wanted.avoid, ...parsed.avoid])];
  const interests = [...new Set([...wanted.interests, ...parsed.interests])].filter((tag) => !avoid.includes(tag));
  return {
    ...wanted,
    interests,
    lifestyleInterests: wanted.lifestyleInterests.filter((tag) => !interests.includes(tag) && !avoid.includes(tag)),
    related: relatedOf(interests, wanted.lifestyleInterests).filter((tag) => !avoid.includes(tag)),
    recipients: [...new Set([...wanted.recipients, ...parsed.recipients])],
    styles: withStyleParents([...wanted.styles, ...parsed.styles]),
    occasions: [...new Set([...wanted.occasions, ...parsed.occasions])],
    avoid,
    avoidStyles: [...new Set([...(wanted.avoidStyles ?? []), ...parsed.avoidStyles])],
    // The quiz's recipient decides the gender when it implies one; the description only fills it in.
    gender: wanted.gender !== "any" ? wanted.gender : parsed.gender,
    age: parsed.age ?? wanted.age,
  };
}

/** Adds the style profile read from the photo (only called when it was confident enough). */
export function applyPhotoStyle(
  wanted: Wanted,
  photo: { styleTags: Style[]; interestTags: Interest[]; avoidStyles: Style[]; avoidInterests: Interest[] },
): Wanted {
  // What the quiz asked for wins over what the photo would avoid.
  const avoid = [...new Set([...wanted.avoid, ...photo.avoidInterests.filter((tag) => !wanted.interests.includes(tag))])];
  const interests = [...new Set([...wanted.interests, ...photo.interestTags])].filter((tag) => !avoid.includes(tag));
  const styles = withStyleParents([...wanted.styles, ...photo.styleTags]);
  return {
    ...wanted,
    interests,
    avoid,
    styles,
    avoidStyles: [...new Set([...(wanted.avoidStyles ?? []), ...photo.avoidStyles.filter((style) => !styles.includes(style))])],
    lifestyleInterests: wanted.lifestyleInterests.filter((tag) => !interests.includes(tag) && !avoid.includes(tag)),
    related: relatedOf(interests, wanted.lifestyleInterests).filter((tag) => !avoid.includes(tag)),
  };
}

// ---------------------------------------------------------------------------
// Scoring (pure)
// ---------------------------------------------------------------------------

export type Scored = {
  row: RecommendPoolRow;
  tags: RecTags;
  score: number;
  matched: { interests: Interest[]; styles: Style[]; recipient: boolean; occasions: Occasion[]; related: Interest[] };
  /** Which fallback level admitted it (1 = strict band with all conditions). */
  level: number;
};

/** Deterministic PRNG (mulberry32) seeded from a string (the result id). */
export function seededRandom(seed: string): () => number {
  let state = 2166136261;
  for (let index = 0; index < seed.length; index++) state = Math.imul(state ^ seed.charCodeAt(index), 16777619);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

export function budgetRange(budget: number): { low: number; high: number; mid: number } {
  const low = Math.round(budget * BUDGET_FLOOR_SHARE * 100) / 100;
  return { low, high: budget, mid: (low + budget) / 2 };
}

/** The budget range widened by `widen` (a share) downwards only: the budget itself is a hard upper limit. */
export function band(budget: number, widen: number): { min: number; max: number } {
  const { low, high } = budgetRange(budget);
  return { min: Math.floor(low * (1 - widen) * 100) / 100, max: high };
}

/** Shown on a result that holds products cheaper than the budget range (the range had to be widened). */
export function budgetNotice(prices: readonly number[], budget: number | null): string | null {
  if (budget === null) return null;
  const { low } = budgetRange(budget);
  if (!prices.some((price) => price < low)) return null;
  return `Żeby pokazać więcej pasujących pomysłów, dodaliśmy też prezenty tańsze niż ${low} zł. Żaden nie przekracza ${budget} zł.`;
}

/** Tags of a pool row: the stored rec_tags once tagged, the rules meanwhile; catalog tags always count as interests. */
export function tagsOf(row: RecommendPoolRow): RecTags {
  const base = row.tagged_at ? parseRecTags(row.rec_tags) : ruleTags({ ...row, recipients: row.recipients ?? [], gift_types: row.gift_types ?? [], lifestyles: row.lifestyles ?? [] }).tags;
  const interests = [...new Set([...base.interests, ...parseRecTags({ interests: row.tags }).interests])];
  const recipients = [...new Set([...base.recipients, ...parseRecTags({ recipients: row.recipients ?? [] }).recipients])];
  return { ...base, interests, recipients };
}

/** Age, gender and children's-item filters. */
export function passesPersonFilters(row: RecommendPoolRow, wanted: Wanted): boolean {
  const gender = row.gender && isGender(row.gender) ? row.gender : "any";
  if (wanted.gender !== "any" && gender !== "any" && gender !== wanted.gender) return false;
  const age = wanted.age;
  if (age !== null) {
    if (row.age_min !== null && age < row.age_min) return false;
    if (row.age_max !== null && age > row.age_max) return false;
  } else if (row.age_max !== null && row.age_max <= 12 && !wanted.recipients.includes("child")) {
    // A toy for small children is never a gift for an adult the quiz describes.
    return false;
  }
  return true;
}

export function scoreRow(row: RecommendPoolRow, wanted: Wanted, random: () => number): Scored {
  const tags = tagsOf(row);
  const interests = tags.interests.filter((tag) => wanted.interests.includes(tag));
  const lifestyle = tags.interests.filter((tag) => wanted.lifestyleInterests.includes(tag));
  const related = tags.interests.filter((tag) => (wanted.related ?? []).includes(tag));
  const styles = productStyles(tags).filter((tag) => wanted.styles.includes(tag));
  const occasions = tags.occasions.filter((tag) => wanted.occasions.includes(tag));
  const recipient = tags.recipients.some((tag) => wanted.recipients.includes(tag));

  const { low, high, mid } = budgetRange(wanted.budget);
  const half = Math.max(1, (high - low) / 2);
  const priceBonus = WEIGHTS.priceMax * Math.max(0, 1 - Math.abs(row.price_pln - mid) / (half * 1.6));
  const name = normalizeForMatching(row.name);
  const owned = wanted.owned.some((stem) => name.includes(stem));
  const fit =
    (wanted.lifestyle && row.lifestyles?.includes(wanted.lifestyle) ? WEIGHTS.fit : 0) +
    (wanted.giftType && row.gift_types?.includes(wanted.giftType) ? WEIGHTS.fit : 0);

  const score =
    interests.length * WEIGHTS.interest +
    lifestyle.length * WEIGHTS.lifestyle +
    (related.length > 0 ? WEIGHTS.related : 0) +
    // A small niche shop that fits an interest is where a "trafiony" gift usually is.
    (row.shop_tier === "niche" && interests.length > 0 ? WEIGHTS.niche : 0) +
    (recipient ? WEIGHTS.recipient : 0) +
    styles.length * WEIGHTS.style +
    occasions.length * WEIGHTS.occasion +
    fit +
    priceBonus +
    (owned ? WEIGHTS.owned : 0) +
    qualityScore(row) +
    random() * WEIGHTS.jitterMax;
  return { row, tags, score, matched: { interests, styles, recipient, occasions, related }, level: 0 };
}

const inBand = (row: RecommendPoolRow, range: { min: number; max: number }) => row.price_pln >= range.min && row.price_pln <= range.max;

/** Orders the pool by fallback level (see the file header), then score. */
export function rankPool(rows: RecommendPoolRow[], wanted: Wanted, seed: string): Scored[] {
  const random = seededRandom(seed);
  const range = band(wanted.budget, 0);
  const strict = band(wanted.budget, BAND_STRICT);
  const wide = band(wanted.budget, BAND_WIDE);
  // 0 = in the budget range, then how far below it.
  const widening = (row: RecommendPoolRow) => (inBand(row, range) ? 0 : inBand(row, strict) ? 1 : 2);
  const scored = rows
    .filter((row) => row.price_pln <= wanted.budget && passesPersonFilters(row, wanted))
    .map((row) => scoreRow(row, wanted, random))
    .filter((item) => !item.tags.interests.some((tag) => wanted.avoid.includes(tag)));

  for (const item of scored) {
    const interestHits = item.matched.interests.length;
    const styleOk = wanted.styles.length === 0 || item.matched.styles.length > 0 || interestHits >= 2;
    if (interestHits > 0 && styleOk && inBand(item.row, range)) item.level = 1;
    else if (interestHits > 0 && styleOk && inBand(item.row, wide)) item.level = 2;
    else if (interestHits > 0 && inBand(item.row, wide)) item.level = 3;
    else if (item.matched.related.length > 0 && inBand(item.row, wide)) item.level = 4;
    else if (inBand(item.row, wide)) item.level = 5;
    else item.level = 6;
  }
  return scored.sort(
    (a, b) =>
      a.level - b.level ||
      widening(a.row) - widening(b.row) ||
      (a.level >= 5 ? (b.row.clicks_recipient_30d ?? 0) - (a.row.clicks_recipient_30d ?? 0) || b.row.clicks_30d - a.row.clicks_30d : 0) ||
      b.score - a.score ||
      a.row.id.localeCompare(b.row.id),
  );
}

const shopOf = (row: RecommendPoolRow) => row.merchant.trim().toLowerCase();
const categoryOf = (row: RecommendPoolRow) => (row.category ?? "inne").trim().toLowerCase();

/**
 * Top N with at most `perCategory` per category and `perShop` per shop. When the ranked list cannot fill N that
 * way, the category rule is relaxed first, then the shop rule, so the list is never shorter than the pool allows.
 */
export function pickDiverse(ranked: Scored[], count = TOP_N, perCategory = 1, perShop = 2): Scored[] {
  const passes: { category: number; shop: number }[] = [
    { category: perCategory, shop: perShop },
    { category: Number.POSITIVE_INFINITY, shop: perShop },
    { category: Number.POSITIVE_INFINITY, shop: Number.POSITIVE_INFINITY },
  ];
  const picked: Scored[] = [];
  for (const limits of passes) {
    for (const item of ranked) {
      if (picked.length >= count) return picked;
      if (picked.includes(item)) continue;
      const sameCategory = picked.filter((pick) => categoryOf(pick.row) === categoryOf(item.row)).length;
      const sameShop = picked.filter((pick) => shopOf(pick.row) === shopOf(item.row)).length;
      if (sameCategory < limits.category && sameShop < limits.shop) picked.push(item);
    }
  }
  return picked;
}

export const MAX_PER_SHOP = 2;
export const MIN_CATEGORIES = 3;

/**
 * Diversity of an AI choice: at most MAX_PER_SHOP products of one shop and at least MIN_CATEGORIES categories among
 * `count`. The preferred (AI) picks stay in their order while they fit; the free places come from the algorithm's
 * ranking. When the pool cannot satisfy a rule, the category rule is relaxed first, then the shop rule.
 */
export function enforceDiversity(preferred: Scored[], ranked: Scored[], count = TOP_N): Scored[] {
  const passes = [
    { shop: MAX_PER_SHOP, categories: MIN_CATEGORIES },
    { shop: MAX_PER_SHOP, categories: 0 },
    { shop: Number.POSITIVE_INFINITY, categories: 0 },
  ];
  const picked: Scored[] = [];
  for (const limits of passes) {
    for (const item of [...preferred, ...ranked]) {
      if (picked.length >= count) return picked;
      if (picked.some((pick) => pick.row.id === item.row.id)) continue;
      if (picked.filter((pick) => shopOf(pick.row) === shopOf(item.row)).length >= limits.shop) continue;
      // The places left after this one must still be enough for the missing categories.
      const categories = new Set([...picked, item].map((pick) => categoryOf(pick.row))).size;
      if (limits.categories - categories > count - picked.length - 1) continue;
      picked.push(item);
    }
  }
  return picked;
}

// ---------------------------------------------------------------------------
// "Why it fits" (template, no AI)
// ---------------------------------------------------------------------------

const RECIPIENT_GENITIVE: Record<string, string> = {
  dad: "taty",
  mom: "mamy",
  girlfriend: "dziewczyny",
  boyfriend: "chłopaka",
  friend: "przyjaciela lub przyjaciółki",
  boss: "szefa lub szefowej",
  grandparent: "dziadka lub babci",
  teen: "nastolatka",
  child: "dziecka",
};

function joinPhrases(phrases: string[]): string {
  if (phrases.length <= 1) return phrases.join("");
  return `${phrases.slice(0, -1).join(", ")} i ${phrases[phrases.length - 1]}`;
}

export function reasonFor(item: Scored, wanted: Wanted): string {
  const phrases = [
    // "zwierzęta" says less than "koty" or "psy": only one of them in the sentence.
    ...item.matched.interests
      .filter((tag) => !(tag === "zwierzęta" && item.matched.interests.some((other) => other === "koty" || other === "psy")))
      .slice(0, 2)
      .map(interestPhrase),
    ...item.matched.styles.slice(0, 1).map((style) => STYLE_PHRASES[style]),
  ];
  if (phrases.length > 0) return `Bo ${joinPhrases(phrases)}.`;
  const who = RECIPIENT_GENITIVE[wanted.recipients[0] ?? ""] ?? "bliskiej osoby";
  if (item.level === 4) return "Pomysł blisko Twoich zainteresowań, w Twoim budżecie.";
  if (item.level >= 5 && item.row.clicks_30d > 0) return `Często wybierany prezent, mieści się w Twoim budżecie.`;
  return `Sprawdzony pomysł na prezent dla ${who} w Twoim budżecie.`;
}

export function summaryFor(picks: Scored[], wanted: Wanted): string {
  const first = picks[0];
  if (!first) return "Nie znaleźliśmy jeszcze prezentu w tym budżecie. Spróbuj zmienić budżet albo zainteresowania.";
  const reason = reasonFor(first, wanted).replace(/^Bo /, "bo ").replace(/\.$/, "");
  const why = reason.startsWith("bo ") ? `, ${reason}` : "";
  return (
    `Na pierwsze miejsce stawiamy „${first.row.name.slice(0, 80)}”${why}. ` +
    "Pozostałe propozycje to inne kategorie w Twoim budżecie, gdyby faworyt nie pasował."
  );
}

/** Short style-profile sentence stored with the result (no AI). */
export function profileText(wanted: Wanted): string {
  const phrases = [...wanted.interests.slice(0, 3).map(interestPhrase), ...wanted.styles.slice(0, 1).map((style) => STYLE_PHRASES[style])];
  return phrases.length > 0
    ? `Szukamy prezentu dla osoby, która ${joinPhrases(phrases)}.`
    : "Szukamy uniwersalnego prezentu, który sprawdzi się w Twoim budżecie.";
}

// ---------------------------------------------------------------------------
// The whole step
// ---------------------------------------------------------------------------

export type Recommendation = {
  picks: { productId: string; reason: string }[];
  /** The ranked list (best first), for the AI path (top 25) and the eval report. */
  ranked: Scored[];
  top: Scored[];
  summary: string;
  ms: number;
};

/**
 * Runs the algorithm. `seed` is the id of the result being created. One query; a second one only when the
 * widened range holds fewer than 5 products (then any price up to the budget).
 */
export async function recommend(wanted: Wanted, seed: string): Promise<Recommendation> {
  const started = performance.now();
  const products = getRepos().products;
  const wide = band(wanted.budget, BAND_WIDE);
  const networkDomains = affiliateNetworkDomains();
  // Products that share a wanted (or related) interest come first in the query, so a large pool never hides them.
  const tags = [...wanted.interests, ...wanted.lifestyleInterests, ...(wanted.related ?? [])];
  const recipient = wanted.recipients[0];
  let rows = await products.recommendPool({ minPrice: wide.min, maxPrice: wide.max, networkDomains, limit: POOL_LIMIT, tags, recipient });
  let ranked = preferCatalog(rankPool(rows, wanted, seed));
  if (ranked.length < TOP_N) {
    rows = await products.recommendPool({ minPrice: 0, maxPrice: wide.max, networkDomains, limit: POOL_LIMIT, tags, recipient });
    ranked = preferCatalog(rankPool(rows, wanted, seed));
  }
  const top = withExploration(pickDiverse(ranked), ranked);
  return {
    picks: top.map((item) => ({ productId: item.row.id, reason: reasonFor(item, wanted) })),
    ranked,
    top,
    summary: summaryFor(top, wanted),
    ms: Math.round(performance.now() - started),
  };
}

/** A match: an interest (levels 1-3) or a related interest (level 4) inside the widened range. */
export const MATCH_MAX_LEVEL = 4;

/**
 * The free result takes products from our catalog (partner feeds and the price comparison, network ≠ "direct") and
 * reaches for products found on the internet ("direct") only when the catalog has too few matches. Order: catalog
 * matches, internet matches, then the rest of the catalog, then the rest of the internet; inside each group the
 * ranking stays exactly as rankPool made it (the commission never enters it, see /jak-zarabiamy).
 */
export function preferCatalog(ranked: Scored[]): Scored[] {
  const group = (item: Scored) => (item.level <= MATCH_MAX_LEVEL ? 0 : 2) + (item.row.network === "direct" ? 1 : 0);
  return ranked
    .map((item, index) => ({ item, index }))
    .sort((a, b) => group(a.item) - group(b.item) || a.index - b.index)
    .map(({ item }) => item);
}

/** A product the person rejects: an avoided interest or style, or something they already have. */
export function isExcluded(item: Scored, wanted: Wanted): boolean {
  if (item.tags.interests.some((tag) => wanted.avoid.includes(tag))) return true;
  if (productStyles(item.tags).some((style) => (wanted.avoidStyles ?? []).includes(style))) return true;
  const name = normalizeForMatching(item.row.name);
  return wanted.owned.some((stem) => name.includes(stem));
}

const styledScore = (item: Scored) => item.score + item.matched.styles.length * (AI_STYLE_WEIGHT - WEIGHTS.style);

/** Best fit first: a style match, then a matched interest, then the score with the style weight. */
export function byFit(items: Scored[]): Scored[] {
  const hit = (item: Scored) => (item.matched.styles.length > 0 ? 2 : 0) + (item.matched.interests.length > 0 ? 1 : 0);
  return [...items].sort((a, b) => hit(b) - hit(a) || styledScore(b) - styledScore(a) || a.row.id.localeCompare(b.row.id));
}

/**
 * The AI's candidates: the AI_BEST products with the best score when a style match counts AI_STYLE_WEIGHT (at most 5
 * per shop), then products of the categories that are least represented so far, one per category per round, so the AI
 * can also choose something the score would not have put first. Excluded products never get in. The catalog still
 * goes before products found on the internet, matches before the rest (preferCatalog).
 */
export function aiCandidates(ranked: Scored[], wanted: Wanted, count = AI_CANDIDATES): Scored[] {
  const matches = (item: Scored) => item.level <= MATCH_MAX_LEVEL || (item.level === 5 && item.matched.styles.length > 0);
  const group = (item: Scored) => (matches(item) ? 0 : 2) + (item.row.network === "direct" ? 1 : 0);
  const ordered = ranked
    .filter((item) => !isExcluded(item, wanted))
    .sort((a, b) => group(a) - group(b) || styledScore(b) - styledScore(a) || a.row.id.localeCompare(b.row.id));

  const result: Scored[] = [];
  const perShop = new Map<string, number>();
  for (const item of ordered) {
    if (result.length >= Math.min(AI_BEST, count)) break;
    const shop = shopOf(item.row);
    if ((perShop.get(shop) ?? 0) >= AI_BEST_PER_SHOP) continue;
    perShop.set(shop, (perShop.get(shop) ?? 0) + 1);
    result.push(item);
  }

  // Exploration: round by round, the best remaining product of each category, thinnest categories first.
  const taken = new Set(result);
  const byCategory = new Map<string, Scored[]>();
  for (const item of ordered) {
    if (!taken.has(item)) byCategory.set(categoryOf(item.row), [...(byCategory.get(categoryOf(item.row)) ?? []), item]);
  }
  const used = (category: string) => result.filter((item) => categoryOf(item.row) === category).length;
  while (result.length < count && byCategory.size > 0) {
    const categories = [...byCategory.keys()].sort((a, b) => used(a) - used(b) || group(byCategory.get(a)![0]) - group(byCategory.get(b)![0]));
    for (const category of categories) {
      if (result.length >= count) break;
      const queue = byCategory.get(category)!;
      result.push(queue.shift()!);
      if (queue.length === 0) byCategory.delete(category);
    }
  }
  return result;
}
