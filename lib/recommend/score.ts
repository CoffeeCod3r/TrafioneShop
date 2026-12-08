/**
 * Free "algorithm first" recommendation: one SQL query (recommend_pool) + plain TypeScript, no AI.
 *
 * Hard filters: never above the budget ("do 50 zł" = at most 50.00 zł), in stock, shop allowed (allowed_shops or
 * affiliate network, the /go rule), link verified, age and gender compatible ('any' always is), no children's items
 * for adults, no avoided interests; for children and teenagers the safety filter of child-safety.ts.
 * Score: interests x3 (quiz and description), recipients x2, styles x2, occasions x1, lifestyle/gift-type fit +1,
 * a bonus for a price near the middle of the budget, owned items -4, and a small jitter seeded with the result id
 * (a new search shows other picks; the same result link always shows the same ones, since it is stored).
 * A product of a niche shop (allowed_shops.tier = niche) that matches an interest gets a bonus (WEIGHTS.niche).
 * Diversity: at most 1 product per category and 2 per shop in the top 5.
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
import { ageOfGroup, isMinorRecipient, productRecipients, topicsByValue } from "../quiz/family.ts";
import type { QuizAnswers } from "../quiz/schema.ts";
import { getRepos } from "../services/db.ts";
import { normalizeForMatching } from "../tags.ts";
import { isSafeForChild } from "./child-safety.ts";
import type { ParsedDescription } from "./keywords.ts";
import { ruleTags } from "./rules.ts";
import {
  interestPhrase,
  isGender,
  parseRecTags,
  relatedOf,
  STYLE_PHRASES,
  type Gender,
  type Interest,
  type Occasion,
  type Recipient,
  type RecTags,
  type Style,
} from "./taxonomy.ts";

export const TOP_N = 5;
export const AI_CANDIDATES = 25;
/** Lower end of the budget range as a share of the chosen budget ("do 100 zł" = 40-100 zł). */
export const BUDGET_FLOOR_SHARE = 0.4;
export const BAND_STRICT = 0.15;
export const BAND_WIDE = 0.3;
export const WEIGHTS = { interest: 3, lifestyle: 1, related: 1, niche: 1.5, recipient: 2, style: 2, occasion: 1, keyword: 3, fit: 1, priceMax: 1.5, owned: -4, jitterMax: 0.75 };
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
  gender: Gender;
  /** Age of the child from the quiz, else the age the description names. */
  age: number | null;
  /** Set for a gift for someone under 18: the hard safety filter applies (child-safety.ts). */
  childAge?: number | null;
  /** The recipient tapped in the quiz (recipients above are the product codes it stands for). */
  quizRecipient?: string;
  /** Normalized word stems of narrower wishes ("klocki", "dinozaur"): a name that has one ranks higher. */
  keywords?: string[];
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
const RECIPIENT_GENDER: Record<string, Gender> = { mom: "f", dad: "m" };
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
  const lifestyleInterests = (LIFESTYLE_INTERESTS[answers.lifestyle ?? ""] ?? []).filter((tag) => !answers.interests.includes(tag));
  const childAge = isMinorRecipient(answers.recipient) ? ageOfGroup(answers.ageGroup) : null;
  const gender: Gender = answers.gender ?? RECIPIENT_GENDER[answers.recipient] ?? "any";
  return {
    budget: answers.budget,
    interests: [...answers.interests],
    lifestyleInterests,
    related: relatedOf(answers.interests, lifestyleInterests),
    recipients: productRecipients(answers.recipient, gender) as Recipient[],
    quizRecipient: answers.recipient,
    keywords: topicsByValue(answers.topics).flatMap((topic) => topic.stems ?? []),
    styles: [...(GIFT_TYPE_STYLES[answers.giftType ?? ""] ?? [])],
    occasions: OCCASION_CODES.has(answers.occasion) ? [answers.occasion as Occasion] : [],
    avoid: [],
    gender,
    age: childAge,
    childAge,
    lifestyle: answers.lifestyle ?? null,
    giftType: answers.giftType ?? null,
    owned: ownedStems(answers.ownedItems),
  };
}

/** Adds what the description says (lib/recommend/keywords.ts): its interests count x3 like the quiz's. */
export function applyDescription(wanted: Wanted, parsed: ParsedDescription): Wanted {
  const avoid = [...new Set([...wanted.avoid, ...parsed.avoid])];
  const interests = [...new Set([...wanted.interests, ...parsed.interests])].filter((tag) => !avoid.includes(tag));
  const minor = isMinorRecipient(wanted.quizRecipient);
  // "Rodzeństwo", "przyjaciel", "inna osoba" ask no age: a description naming one makes it a gift for a child.
  const describedChild = !minor && parsed.age !== null && parsed.age < 18 && ["sibling", "friend", "other"].includes(wanted.quizRecipient ?? "");
  return {
    ...wanted,
    childAge: wanted.childAge ?? (describedChild ? parsed.age : null),
    keywords: [...new Set([...(wanted.keywords ?? []), ...parsed.keywords])],
    interests,
    lifestyleInterests: wanted.lifestyleInterests.filter((tag) => !interests.includes(tag) && !avoid.includes(tag)),
    related: relatedOf(interests, wanted.lifestyleInterests).filter((tag) => !avoid.includes(tag)),
    recipients: minor ? wanted.recipients : [...new Set([...wanted.recipients, ...parsed.recipients])],
    styles: [...new Set([...wanted.styles, ...parsed.styles])],
    occasions: [...new Set([...wanted.occasions, ...parsed.occasions])],
    avoid,
    // The quiz's recipient decides the gender when it implies one; the description only fills it in.
    gender: wanted.gender !== "any" ? wanted.gender : parsed.gender,
    age: wanted.childAge ?? parsed.age ?? wanted.age,
  };
}

// ---------------------------------------------------------------------------
// Scoring (pure)
// ---------------------------------------------------------------------------

export type Scored = {
  row: RecommendPoolRow;
  tags: RecTags;
  score: number;
  matched: { interests: Interest[]; styles: Style[]; recipient: boolean; occasions: Occasion[]; related: Interest[]; keyword?: boolean };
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

/** Age, gender, children's-item and child-safety filters. */
export function passesPersonFilters(row: RecommendPoolRow, wanted: Wanted): boolean {
  const childAge = wanted.childAge ?? null;
  if (childAge !== null && !isSafeForChild(row, childAge, { requireEvidence: true })) return false;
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
  const styles = tags.styles.filter((tag) => wanted.styles.includes(tag));
  const occasions = tags.occasions.filter((tag) => wanted.occasions.includes(tag));
  const recipient = tags.recipients.some((tag) => wanted.recipients.includes(tag));

  const { low, high, mid } = budgetRange(wanted.budget);
  const half = Math.max(1, (high - low) / 2);
  const priceBonus = WEIGHTS.priceMax * Math.max(0, 1 - Math.abs(row.price_pln - mid) / (half * 1.6));
  const name = normalizeForMatching(row.name);
  const owned = wanted.owned.some((stem) => name.includes(stem));
  const keyword = (wanted.keywords ?? []).some((stem) => name.includes(stem));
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
    (keyword ? WEIGHTS.keyword : 0) +
    styles.length * WEIGHTS.style +
    occasions.length * WEIGHTS.occasion +
    fit +
    priceBonus +
    (owned ? WEIGHTS.owned : 0) +
    qualityScore(row) +
    random() * WEIGHTS.jitterMax;
  return { row, tags, score, matched: { interests, styles, recipient, occasions, related, keyword }, level: 0 };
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
    const interestHits = item.matched.interests.length + (item.matched.keyword ? 1 : 0);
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
  partner: "partnera lub partnerki",
  sibling: "brata lub siostry",
  other: "bliskiej osoby",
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
  // A partner of a known gender reads better as "dziewczyny" / "chłopaka".
  const code = wanted.quizRecipient === "partner" && wanted.recipients.length === 1 ? wanted.recipients[0] : (wanted.quizRecipient ?? wanted.recipients[0]);
  const who = RECIPIENT_GENITIVE[code ?? ""] ?? "bliskiej osoby";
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

/** What the database needs to filter and pre-rank the candidates itself (recommend_candidates). */
export function poolRanking(wanted: Wanted, excludeIds: readonly string[] = []) {
  return {
    interests: wanted.interests,
    lifestyleInterests: wanted.lifestyleInterests,
    related: wanted.related ?? [],
    avoid: wanted.avoid,
    recipients: wanted.recipients,
    styles: wanted.styles,
    occasions: wanted.occasions,
    gender: wanted.gender,
    age: wanted.childAge ?? wanted.age,
    childAge: wanted.childAge ?? null,
    lifestyle: wanted.lifestyle ?? null,
    giftType: wanted.giftType ?? null,
    rangeLow: budgetRange(wanted.budget).low,
    ...(excludeIds.length > 0 ? { excludeIds } : {}),
  };
}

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
  const recipient = wanted.quizRecipient ?? wanted.recipients[0];
  const ranking = poolRanking(wanted);
  let rows = await products.recommendPool({ minPrice: wide.min, maxPrice: wide.max, networkDomains, limit: POOL_LIMIT, tags, recipient, ranking });
  let ranked = preferCatalog(rankPool(rows, wanted, seed));
  if (ranked.length < TOP_N) {
    rows = await products.recommendPool({ minPrice: 0, maxPrice: wide.max, networkDomains, limit: POOL_LIMIT, tags, recipient, ranking });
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

/** Top candidates for the AI path: the ranked list with at most 4 per category, so the AI has real choice. */
export function aiCandidates(ranked: Scored[], count = AI_CANDIDATES): Scored[] {
  const perCategory = new Map<string, number>();
  const result: Scored[] = [];
  for (const item of ranked) {
    const key = categoryOf(item.row);
    if ((perCategory.get(key) ?? 0) >= 4) continue;
    perCategory.set(key, (perCategory.get(key) ?? 0) + 1);
    result.push(item);
    if (result.length >= count) return result;
  }
  for (const item of ranked) {
    if (result.length >= count) break;
    if (!result.includes(item)) result.push(item);
  }
  return result;
}
