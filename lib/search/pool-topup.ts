import { recordAiUsage } from "@/lib/ai/usage";
import type { Json, ProductRow } from "@/lib/db";
import { describeError, logEvent } from "@/lib/log";
import { affiliateNetworkDomains } from "@/lib/outbound";
import { webPickSchema, MIN_VERIFIED_WEB_PICKS, dedicationsSchema, type Dedications, type WebPick } from "@/lib/paid/schema";
import { band, BAND_WIDE, pickDiverse, poolRanking, rankPool, reasonFor, wantedFromQuiz, type Scored, type Wanted } from "@/lib/recommend/score";
import { quizAnswersSchema, type QuizAnswers } from "@/lib/quiz/schema";
import { FALLBACK_DEDICATIONS, isSameProduct, normalizeUrl, type SearchJob } from "@/lib/search/core";
import { dedicationTemplates } from "@/lib/search/dedication-templates";
import { getAi } from "@/lib/services/ai";
import { getRepos } from "@/lib/services/db";
import { isAllowedTag, type AllowedTag } from "@/lib/tags";

/** Products the web search itself must have verified before the pool may fill the rest (0 = the pool may fill all). */
export const MIN_WEB_PICKS_FOR_TOPUP = 0;
/** A pool product counts only when its link was checked within this many days. */
export const POOL_FRESH_DAYS = 7;
const POOL_LIMIT = 1500;

const hostOf = (value: string | null | undefined): string | null => {
  try {
    return value ? new URL(value).hostname.replace(/^www\./, "") : null;
  } catch {
    return null;
  }
};

/** When the product's page was last successfully looked at (the newer of the two check timestamps). */
export function checkedTime(product: ProductRow): number {
  const times = [product.checked_at, product.last_check_at].map((value) => (value ? Date.parse(value) : Number.NaN));
  return Math.max(0, ...times.filter((time) => !Number.isNaN(time)));
}

/** A pool product as a paid pick. Link, price and check time come from the stored, already checked product. */
export function toWebPick(product: ProductRow, reason: string): WebPick | null {
  const url = product.url ?? product.affiliate_url;
  const shopDomain = hostOf(product.url) ?? hostOf(product.affiliate_url);
  const checked = checkedTime(product);
  if (!url || !shopDomain || shopDomain.length < 3 || !checked) return null;
  const parsed = webPickSchema.safeParse({
    title: product.name,
    url,
    outboundUrl: product.affiliate_url || url,
    shopDomain,
    shopName: product.merchant || null,
    pricePln: product.price_checked ?? product.price_pln,
    imageUrl: null,
    reason: reason.slice(0, 200),
    checkedAt: new Date(checked).toISOString(),
    category: product.category,
    source: "pool",
  });
  return parsed.success ? parsed.data : null;
}

/**
 * Ranked pool candidates in widening stages (the free algorithm's ranking, the commission never enters it):
 *   1. the budget range (40-100 %) and an interest match,
 *   2. the range widened downwards (-30 %) and an interest match,
 *   3. related interests (the lifestyle's interests count as wanted too), still in the widened range,
 *   4. the rest of the widened range (other categories).
 * Returns the candidates in that order, each with its stage.
 */
export function stagedCandidates(
  rows: Parameters<typeof rankPool>[0],
  answers: QuizAnswers,
  avoid: string[],
  seed: string,
  /** What the search looks for when it knows more than the quiz (description, photo tags): the paid database search. */
  wantedOverride?: Wanted,
): { item: Scored; stage: number }[] {
  const wanted = wantedOverride ?? { ...wantedFromQuiz(answers), avoid: avoid.filter(isAllowedTag) };
  const related = { ...wanted, interests: [...new Set([...wanted.interests, ...wanted.lifestyleInterests])], lifestyleInterests: [] };
  const ranked = rankPool(rows, wanted, seed);
  const relatedRanked = rankPool(rows, related, seed);
  const seen = new Set<string>();
  const out: { item: Scored; stage: number }[] = [];
  const add = (items: Scored[], stage: number) => {
    for (const item of items) {
      if (seen.has(item.row.id)) continue;
      seen.add(item.row.id);
      out.push({ item, stage });
    }
  };
  add(ranked.filter((item) => item.level === 1), 1);
  add(ranked.filter((item) => item.level === 2 || item.level === 3), 2);
  add(relatedRanked.filter((item) => item.level >= 1 && item.level <= 3), 3);
  add(ranked.filter((item) => item.level === 4 || item.level === 5), 4);
  return out;
}

/** The result's 3 dedications: the ones the search wrote, else one small AI request, else the built-in ones. */
async function dedicationsFor(
  job: SearchJob,
  stored: unknown,
  answers: QuizAnswers,
  profile: { styleProfile: string; tags: AllowedTag[]; avoid: AllowedTag[] },
): Promise<Dedications> {
  const existing = dedicationsSchema.safeParse(stored);
  if (existing.success) return existing.data;
  try {
    const output = await getAi().writeDedications(answers, profile);
    await recordAiUsage(output.usage, job.resultId);
    return output.dedications;
  } catch (error) {
    logEvent("paid.topup_dedications_failed", describeError(error));
    return answers.ageGroup ? dedicationTemplates(answers) : FALLBACK_DEDICATIONS;
  }
}

/**
 * A paid web search verified fewer than 10 products. Fill the missing places from the product pool (active products
 * whose link was checked within 7 days, in the result's budget, never repeating a free pick by id, link or name, nor
 * another pick of this result). With 10 the result is ready. With fewer the found products are stored on the result
 * (still unpaid-for, shown for free next to the refund notice) and false is returned, so the caller refunds a single
 * search or gives the credit back to a pack.
 */
export async function topUpPaidFromPool(job: SearchJob): Promise<boolean> {
  const repos = getRepos();
  const result = await repos.results.getById(job.resultId);
  if (!result) return false;
  // A repeated failure callback after a success must not refund.
  if (result.paid_status === "ready") return true;
  if (result.paid_status !== "searching" && result.paid_status !== "pending") return false;

  const answers = quizAnswersSchema.safeParse(result.answers);
  if (!answers.success) return false;

  const webPicks: WebPick[] = (Array.isArray(result.web_picks) ? result.web_picks : []).flatMap((item) => {
    const pick = webPickSchema.safeParse(item);
    return pick.success ? [{ ...pick.data, source: "web" as const }] : [];
  });
  if (webPicks.length < MIN_WEB_PICKS_FOR_TOPUP) return false;
  const need = MIN_VERIFIED_WEB_PICKS - webPicks.length;
  if (need <= 0) return false;

  // Never repeat the free picks of this result (by id, normalized link and name) or a pick found by the web search.
  const freeProducts = result.product_ids.length > 0 ? await repos.products.getByIds(result.product_ids) : [];
  const excludedIds = new Set(result.product_ids);
  const excludedNames = [...freeProducts.map((product) => product.name), ...webPicks.map((pick) => pick.title)];
  const excludedUrls = new Set(
    [...freeProducts.flatMap((product) => [product.url, product.affiliate_url]), ...webPicks.flatMap((pick) => [pick.url, pick.outboundUrl])].flatMap((url) => (url ? (normalizeUrl(url) ?? []) : [])),
  );

  const wide = band(answers.data.budget, BAND_WIDE);
  const rows = await repos.products.recommendPool({
    minPrice: wide.min,
    maxPrice: wide.max,
    networkDomains: affiliateNetworkDomains(),
    limit: POOL_LIMIT,
    ranking: poolRanking(wantedFromQuiz(answers.data), result.product_ids),
  });
  const budget = result.budget_pln;
  const staged = stagedCandidates(
    rows.filter((row) => row.status === "active" && !excludedIds.has(row.id)),
    answers.data,
    result.avoid,
    `${job.resultId}:paid`,
  ).filter(
    ({ item }) =>
      (budget === null || item.row.price_pln <= budget) && !excludedNames.some((name) => isSameProduct(name, item.row.name)),
  );

  // Diverse order (at most 2 per category and 3 per shop while it can be kept), then the first usable ones.
  const stageOf = new Map(staged.map(({ item, stage }) => [item.row.id, stage]));
  const diverse = pickDiverse(staged.map(({ item }) => item), Math.min(staged.length, need * 4), 2, 3);
  const byId = new Map<string, ProductRow>();
  for (const product of diverse.length > 0 ? await repos.products.getByIds(diverse.map((item) => item.row.id)) : []) byId.set(product.id, product);
  const freshSince = Date.now() - POOL_FRESH_DAYS * 24 * 60 * 60 * 1000;
  const wanted = wantedFromQuiz(answers.data);
  const added: WebPick[] = [];
  const stages: number[] = [];
  for (const item of diverse) {
    if (added.length >= need) break;
    const product = byId.get(item.row.id);
    if (!product || product.status !== "active" || checkedTime(product) < freshSince) continue;
    if (budget !== null && (product.price_checked ?? product.price_pln) > budget) continue;
    const pick = toWebPick(product, reasonFor(item, wanted));
    const key = pick ? normalizeUrl(pick.url) : null;
    if (!pick || (key && excludedUrls.has(key)) || added.some((other) => isSameProduct(other.title, pick.title))) continue;
    if (key) excludedUrls.add(key);
    added.push(pick);
    stages.push(stageOf.get(item.row.id) ?? 0);
  }

  const total = webPicks.length + added.length;
  logEvent("paid.pool_topup", {
    web: webPicks.length,
    pool: added.length,
    total,
    needed: need,
    candidates: staged.length,
    stages: stages.join(","),
    sources: `web:${webPicks.length},pool:${added.length}`,
  });

  if (total === 0) return false;
  const profile = { styleProfile: result.style_profile ?? "", tags: result.tags.filter(isAllowedTag), avoid: result.avoid.filter(isAllowedTag) };
  const dedications = await dedicationsFor(job, result.dedications, answers.data, profile);
  const all = [...webPicks, ...added] as unknown as Json;
  if (total < MIN_VERIFIED_WEB_PICKS) {
    // Not enough: keep what was found (and the dedications) for the free preview next to the refund notice.
    await repos.results.update(job.resultId, { web_picks: all, dedications });
    return false;
  }
  await repos.results.update(job.resultId, { paid_status: "ready", web_picks: all, dedications });
  return true;
}
