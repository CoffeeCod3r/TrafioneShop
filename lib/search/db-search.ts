/**
 * The paid "Więcej propozycji" search WITHOUT web search (PAID_WEB_SEARCH=false, the default): a deeper search of our
 * own database of checked products. No AI except the 3 dedications.
 *
 *   - 10 DIFFERENT products (no repeat of the free 5 by id, link or name) from at least 5 different shops, all with a
 *     page check younger than 3 days, inside the result's budget;
 *   - a finer score than the free one: budget, recipient, age, style, occasion, and what the description (dictionary)
 *     and the photo (the style-profile tags stored with the result, never the photo) say;
 *   - before showing, a quick GET of the 10 links: sold out / gone / over budget ones are replaced by the next best;
 *   - fewer than 10 (or fewer than 5 shops): the caller refunds a single search / gives the credit back to a pack, and
 *     the products found stay visible for free next to the notice (the existing "refunded" behaviour);
 *   - 3 dedications: ONE Haiku call without tools (max_tokens 400); on error or when the daily AI budget is used up: templates.
 * The commission never enters the ranking (see /jak-zarabiamy).
 */
import { recordAiUsage } from "@/lib/ai/usage";
import type { Json, ProductRow } from "@/lib/db";
import { checkUrl, type CheckOutcome } from "@/lib/catalog-check/check";
import { describeError, logEvent } from "@/lib/log";
import { isMockMode } from "@/lib/mode";
import { affiliateNetworkDomains } from "@/lib/outbound";
import { MIN_VERIFIED_WEB_PICKS, type Dedications, type WebPick } from "@/lib/paid/schema";
import { parseDescription } from "@/lib/recommend/keywords";
import { isStyle, relatedOf } from "@/lib/recommend/taxonomy";
import { applyDescription, band, BAND_WIDE, reasonFor, WEIGHTS, wantedFromQuiz, type Scored, type Wanted } from "@/lib/recommend/score";
import { quizAnswersSchema, type QuizAnswers } from "@/lib/quiz/schema";
import { dedicationTemplates } from "@/lib/search/dedication-templates";
import { isSameProduct, normalizeUrl, type SearchJob, type SearchOutcome } from "@/lib/search/core";
import { checkedTime, stagedCandidates, toWebPick } from "@/lib/search/pool-topup";
import { getAi } from "@/lib/services/ai";
import { getRepos } from "@/lib/services/db";
import { isAllowedTag } from "@/lib/tags";

export const PAID_COUNT = MIN_VERIFIED_WEB_PICKS;
/** Every paid product's page was checked within this many days. */
export const PAID_FRESH_DAYS = 3;
export const PAID_MIN_SHOPS = 5;
const PER_SHOP = 3;
const PER_CATEGORY = 2;
const POOL_LIMIT = 3000;
const VERIFY_ROUNDS = 3;
/** Link checks stop at this time: the search runs inside a serverless request. */
const VERIFY_BUDGET_MS = 17_000;

export type LinkCheck = (url: string) => Promise<CheckOutcome>;

export type DbSearchDeps = {
  /** Quick GET of a product link. null = no checks (demo mode, tests without network). */
  checkLink?: LinkCheck | null;
  budgetExceeded?: () => Promise<boolean>;
  now?: () => number;
};

// ---------------------------------------------------------------------------
// What we look for, and the finer score
// ---------------------------------------------------------------------------

/** The quiz plus the description (dictionary) plus the tags stored with the result (photo-derived on the ai_pick path). */
export function deepWanted(answers: QuizAnswers, storedTags: readonly string[], storedAvoid: readonly string[], styleProfile = ""): Wanted {
  let wanted = wantedFromQuiz(answers);
  const description = answers.description?.trim();
  if (description) wanted = applyDescription(wanted, parseDescription(description));
  // Styles named in the stored style profile (photo path): the paid search never sees the photo itself.
  const seen = styleProfile.split("Styl ze zdjęcia:")[1];
  if (seen) wanted = { ...wanted, styles: [...new Set([...wanted.styles, ...seen.split(/[,.]/).map((part) => part.trim()).filter(isStyle)])] };
  const avoid = [...new Set([...wanted.avoid, ...storedAvoid.filter(isAllowedTag)])];
  const interests = [...new Set([...wanted.interests, ...storedTags.filter(isAllowedTag)])].filter((tag) => !avoid.includes(tag));
  return {
    ...wanted,
    interests,
    avoid,
    lifestyleInterests: wanted.lifestyleInterests.filter((tag) => !interests.includes(tag) && !avoid.includes(tag)),
    related: relatedOf(interests, wanted.lifestyleInterests).filter((tag) => !avoid.includes(tag)),
  };
}

/**
 * The free score plus: occasion and style count more, an explicit age or gender fit counts, and a paid result should
 * use the budget (a product near the top of the budget beats a trinket of the same fit).
 */
export function deepScore(item: Scored, wanted: Wanted, budget: number): number {
  const { row } = item;
  let score = item.score;
  score += item.matched.occasions.length * WEIGHTS.occasion;
  score += item.matched.styles.length * 1;
  if (wanted.age !== null && (row.age_min !== null || row.age_max !== null)) score += 1;
  if (wanted.gender !== "any" && row.gender === wanted.gender) score += 0.5;
  const use = Math.min(1, Math.max(0, (row.price_pln / budget - 0.3) / 0.7));
  return score + 1.5 * use;
}

// ---------------------------------------------------------------------------
// Choosing 10 from at least 5 shops (pure)
// ---------------------------------------------------------------------------

const shopOf = (item: Scored) => item.row.merchant.trim().toLowerCase();
const categoryOf = (item: Scored) => (item.row.category ?? "inne").trim().toLowerCase();

/**
 * Picks `count` items from the ranked list: first the best item of each new shop until `minShops` shops are in, then
 * by rank with at most 3 per shop and 2 per category (relaxed when the list cannot be filled that way).
 * `pinned` items (already verified) are always kept. The result keeps the rank order.
 */
export function selectPaidPicks(ordered: readonly Scored[], count = PAID_COUNT, minShops = PAID_MIN_SHOPS, pinned: readonly Scored[] = []): Scored[] {
  const picks: Scored[] = [...pinned];
  const has = (item: Scored) => picks.includes(item);
  const shopCount = (item: Scored) => picks.filter((pick) => shopOf(pick) === shopOf(item)).length;
  const categoryCount = (item: Scored) => picks.filter((pick) => categoryOf(pick) === categoryOf(item)).length;
  const shops = () => new Set(picks.map(shopOf));

  for (const item of ordered) {
    if (picks.length >= count || shops().size >= minShops) break;
    if (!has(item) && !shops().has(shopOf(item)) && categoryCount(item) < PER_CATEGORY) picks.push(item);
  }
  const passes = [
    { shop: PER_SHOP, category: PER_CATEGORY },
    { shop: PER_SHOP, category: Number.POSITIVE_INFINITY },
    { shop: Number.POSITIVE_INFINITY, category: Number.POSITIVE_INFINITY },
  ];
  for (const limits of passes) {
    for (const item of ordered) {
      if (picks.length >= count) break;
      if (!has(item) && shopCount(item) < limits.shop && categoryCount(item) < limits.category) picks.push(item);
    }
  }
  return picks.sort((a, b) => ordered.indexOf(a) - ordered.indexOf(b));
}

// ---------------------------------------------------------------------------
// The quick GET of the links
// ---------------------------------------------------------------------------

/** The real check: the catalog check's fetch (own User-Agent, robots.txt, 8 s timeout), one request at a time per domain. */
export async function createLinkCheck(): Promise<LinkCheck> {
  const { createPolite } = await import("@/lib/catalog-check/polite");
  const shops = await getRepos().allowedShops.listActive();
  const domains = shops.map((shop) => shop.domain.toLowerCase());
  const polite = createPolite({ intervalMs: 1000, now: () => Date.now(), sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) });
  const deps = {
    fetch: ((url: string, init: RequestInit) => fetch(url, init)) as never,
    isAllowedHost: (host: string) => domains.some((domain) => host === domain || host.endsWith(`.${domain}`)),
    beforeRequest: (url: string) => polite.waitForTurn(url),
  };
  return async (url) => {
    if (!(await polite.allows(url, deps))) return { kind: "unverified", reason: "no_structured_data" };
    return checkUrl(url, deps);
  };
}

type Verdict = "ok" | "bad" | "unknown";

function verdictOf(outcome: CheckOutcome, budget: number): { verdict: Verdict; price: number | null; reason: string } {
  switch (outcome.kind) {
    case "ok":
      if (outcome.price !== null && outcome.price > budget) return { verdict: "bad", price: outcome.price, reason: "over_budget" };
      return { verdict: "ok", price: outcome.price, reason: "ok" };
    case "gone":
      return { verdict: "bad", price: null, reason: outcome.reason };
    case "sold_out":
      return { verdict: "bad", price: null, reason: "sold_out" };
    // Timeouts, blocks and pages without data say nothing about the product: it was checked within 3 days, keep it.
    default:
      return { verdict: "unknown", price: null, reason: outcome.kind === "error" ? outcome.reason : outcome.reason };
  }
}

// ---------------------------------------------------------------------------
// The search
// ---------------------------------------------------------------------------

type Candidate = { item: Scored; stage: number };

/** Writes what a failed link check found back to the pool, so the next search does not meet the same dead link. */
async function recordBadLink(product: ProductRow, reason: string, nowIso: string): Promise<void> {
  try {
    const soldOut = reason === "sold_out";
    const failed = product.failed_checks + 1;
    await getRepos().catalog.applyCheck(product.id, {
      failed_checks: soldOut ? 0 : failed,
      last_check_at: nowIso,
      last_check_result: reason,
      ...(soldOut ? { status: "out_of_stock" as const, in_stock: false } : failed >= 2 && reason !== "over_budget" ? { status: "broken" as const, in_stock: false } : {}),
    });
  } catch (error) {
    logEvent("paid.db_search_record_failed", describeError(error));
  }
}

/** Loaded lazily: gates.ts pulls in request helpers that Node scripts (tests) cannot load. */
async function defaultBudgetExceeded(): Promise<boolean> {
  const { isDailyBudgetExceeded } = await import("@/lib/search/gates");
  return isDailyBudgetExceeded();
}

async function writeDedications(job: SearchJob, answers: QuizAnswers, styleProfile: string, tags: string[], avoid: string[], deps: DbSearchDeps): Promise<Dedications> {
  try {
    if (await (deps.budgetExceeded ?? defaultBudgetExceeded)()) return dedicationTemplates(answers);
    const output = await getAi().writeDedications(answers, { styleProfile, tags: tags.filter(isAllowedTag), avoid: avoid.filter(isAllowedTag) });
    await recordAiUsage(output.usage, job.resultId);
    return output.dedications;
  } catch (error) {
    logEvent("paid.dedications_fallback", describeError(error));
    return dedicationTemplates(answers);
  }
}


/**
 * The ranked candidates of a paid search: pool rows -> stages (strict budget and interest, related interests, the
 * rest) -> the finer score inside a stage. Pure; npm run eval:paid uses it on the real database too.
 */
export function rankPaidCandidates(
  rows: Parameters<typeof stagedCandidates>[0],
  input: {
    answers: QuizAnswers;
    wanted: Wanted;
    avoid: string[];
    seed: string;
    budget: number;
    /** What the free result already showed. */
    excluded: { ids: ReadonlySet<string>; names: readonly string[]; urls: ReadonlySet<string> };
  },
): Candidate[] {
  const { answers, wanted, budget, excluded } = input;
  const staged = stagedCandidates(
    rows.filter((row) => row.status === "active" && !excluded.ids.has(row.id)),
    answers,
    input.avoid,
    input.seed,
    wanted,
  ).filter(({ item }) => {
    if (item.row.price_pln > budget || excluded.names.some((name) => isSameProduct(name, item.row.name))) return false;
    const key = normalizeUrl(item.row.affiliate_url);
    return !(key && excluded.urls.has(key));
  });
  // Stage first (strict budget and interest before related interests), then the finer score inside a stage.
  return staged
    .map((candidate) => ({ ...candidate, deep: deepScore(candidate.item, wanted, budget) }))
    .sort((a, b) => a.stage - b.stage || b.deep - a.deep || a.item.row.id.localeCompare(b.item.row.id))
    .map(({ item, stage }) => ({ item, stage }));
}

/** Fetch of the pool for a paid search (shared with the eval). */
export function paidPoolQuery(wanted: Wanted, budget: number, freshWithinDays: number | undefined = PAID_FRESH_DAYS) {
  const wide = band(budget, BAND_WIDE);
  return {
    minPrice: wide.min,
    maxPrice: budget,
    networkDomains: affiliateNetworkDomains(),
    limit: POOL_LIMIT,
    tags: [...wanted.interests, ...wanted.lifestyleInterests, ...wanted.related],
    recipient: wanted.recipients[0],
    freshWithinDays,
  };
}

/**
 * One paid search of the database for one result. Never throws. On success the result is "ready"; when fewer than 10
 * products from 5 shops were found the products are stored on the result (still "searching") and
 * `{ ok: false, reason: "too_few_products_N" }` is returned: the caller refunds.
 */
export async function runPaidDbSearch(job: SearchJob, deps: DbSearchDeps = {}): Promise<SearchOutcome> {
  const started = (deps.now ?? Date.now)();
  const repos = getRepos();
  const fail = (reason: string, partialProductIds: string[] = []): SearchOutcome => ({ ok: false, reason, partialProductIds });
  try {
    const result = await repos.results.getById(job.resultId);
    const answers = quizAnswersSchema.safeParse(result?.answers);
    if (!result || !answers.success) return fail("invalid_result");
    const budget = result.budget_pln ?? answers.data.budget;
    const wanted = deepWanted(answers.data, result.tags, result.avoid, result.style_profile ?? "");
    const seed = `${job.resultId}:paid`;

    // Never repeat the free picks of this result: by id, normalized link and name.
    const freeProducts = result.product_ids.length > 0 ? await repos.products.getByIds(result.product_ids) : [];
    const excludedIds = new Set(result.product_ids);
    const excludedNames = freeProducts.map((product) => product.name);
    const excludedUrls = new Set(freeProducts.flatMap((product) => [product.url, product.affiliate_url]).flatMap((url) => (url ? (normalizeUrl(url) ?? []) : [])));

    const rows = await repos.products.recommendPool(paidPoolQuery(wanted, budget));
    const ordered = rankPaidCandidates(rows, {
      answers: answers.data,
      wanted,
      avoid: result.avoid,
      seed,
      budget,
      excluded: { ids: excludedIds, names: excludedNames, urls: excludedUrls },
    });
    const stageOf = new Map(ordered.map(({ item, stage }) => [item.row.id, stage]));
    const rankOrder = ordered.map(({ item }) => item);

    const rejected = new Set<string>();
    const verified = new Map<string, WebPick>();
    const verifyDeadline = started + VERIFY_BUDGET_MS;
    const checkLink = deps.checkLink === undefined ? (isMockMode() ? null : await createLinkCheck()) : deps.checkLink;
    const products = new Map<string, ProductRow>();
    const nowIso = new Date((deps.now ?? Date.now)()).toISOString();
    const freshSince = (deps.now ?? Date.now)() - PAID_FRESH_DAYS * 86_400_000;
    let checked = 0;
    let replaced = 0;
    let picks: Scored[] = [];

    for (let round = 0; round < VERIFY_ROUNDS + 1; round++) {
      const available = rankOrder.filter((item) => !rejected.has(item.row.id));
      const pinned = available.filter((item) => verified.has(item.row.id));
      picks = selectPaidPicks(available, PAID_COUNT, PAID_MIN_SHOPS, pinned);
      const fresh = picks.filter((item) => !verified.has(item.row.id));
      if (fresh.length === 0) break;
      const missing = fresh.filter((item) => !products.has(item.row.id)).map((item) => item.row.id);
      for (const product of missing.length > 0 ? await repos.products.getByIds(missing) : []) products.set(product.id, product);

      await Promise.all(
        fresh.map(async (item) => {
          const product = products.get(item.row.id);
          const price = product ? (product.price_checked ?? product.price_pln) : Number.NaN;
          // The stored row must still be what the pool said: active, checked within 3 days, inside the budget.
          if (!product || product.status !== "active" || checkedTime(product) < freshSince || !(price <= budget)) {
            rejected.add(item.row.id);
            return;
          }
          let pick = toWebPick(product, reasonFor(item, wanted));
          if (!pick) {
            rejected.add(item.row.id);
            return;
          }
          if (checkLink && (deps.now ?? Date.now)() < verifyDeadline) {
            checked++;
            const verdict = verdictOf(await checkLink(product.url ?? product.affiliate_url), budget);
            if (verdict.verdict === "bad") {
              rejected.add(item.row.id);
              replaced++;
              await recordBadLink(product, verdict.reason, nowIso);
              return;
            }
            if (verdict.price !== null) pick = { ...pick, pricePln: verdict.price, checkedAt: nowIso };
          }
          verified.set(item.row.id, pick);
        }),
      );
      // Everything shown was either verified now or fresh from the pool: stop when no replacement is needed.
      if (picks.every((item) => verified.has(item.row.id))) break;
    }

    const finalPicks = picks.filter((item) => verified.has(item.row.id));
    const webPicks = finalPicks.map((item) => verified.get(item.row.id) as WebPick);
    const shopCount = new Set(finalPicks.map(shopOf)).size;
    logEvent("paid.db_search", {
      candidates: ordered.length,
      picked: webPicks.length,
      shops: shopCount,
      linksChecked: checked,
      replaced,
      stages: finalPicks.map((item) => stageOf.get(item.row.id) ?? 0).join(","),
      seconds: Math.round(((deps.now ?? Date.now)() - started) / 1000),
    });

    const dedications = webPicks.length > 0 ? await writeDedications(job, answers.data, result.style_profile ?? "", result.tags, result.avoid, deps) : null;
    if (webPicks.length < PAID_COUNT || shopCount < PAID_MIN_SHOPS) {
      // Not enough: keep what was found (and the dedications) for the free preview next to the refund notice.
      await repos.results.update(job.resultId, { web_picks: webPicks as unknown as Json, ...(dedications ? { dedications } : {}) });
      return fail(webPicks.length < PAID_COUNT ? `too_few_products_${webPicks.length}` : `too_few_shops_${shopCount}`, finalPicks.map((item) => item.row.id));
    }
    await repos.results.update(job.resultId, { paid_status: "ready", web_picks: webPicks as unknown as Json, dedications: dedications ?? dedicationTemplates(answers.data) });
    return { ok: true, products: webPicks.length };
  } catch (error) {
    logEvent("paid.db_search_failed", describeError(error));
    return fail("error");
  }
}
