import { recordAiUsage } from "@/lib/ai/usage";
import type { Json, ProductRow } from "@/lib/db";
import { describeError, logEvent } from "@/lib/log";
import { affiliateNetworkDomains } from "@/lib/outbound";
import { webPickSchema, MIN_VERIFIED_WEB_PICKS, type WebPick } from "@/lib/paid/schema";
import { band, BAND_WIDE, pickDiverse, rankPool, reasonFor, wantedFromQuiz } from "@/lib/recommend/score";
import { quizAnswersSchema } from "@/lib/quiz/schema";
import { FALLBACK_DEDICATIONS, isSameProduct, normalizeUrl, type SearchJob } from "@/lib/search/core";
import { getAi } from "@/lib/services/ai";
import { getRepos } from "@/lib/services/db";
import { isAllowedTag } from "@/lib/tags";

/** A top-up needs at least this many products the web search itself verified (otherwise it is just the free algorithm). */
export const MIN_WEB_PICKS_FOR_TOPUP = 1;
const POOL_LIMIT = 1500;

const hostOf = (value: string | null | undefined): string | null => {
  try {
    return value ? new URL(value).hostname.replace(/^www\./, "") : null;
  } catch {
    return null;
  }
};

/** A pool product as a paid pick. Link, price and check time come from the stored, already checked product. */
function toWebPick(product: ProductRow, reason: string): WebPick | null {
  const url = product.url ?? product.affiliate_url;
  const shopDomain = hostOf(product.url) ?? hostOf(product.affiliate_url);
  const checkedAt = product.checked_at ?? product.last_check_at;
  if (!url || !shopDomain || shopDomain.length < 3 || !checkedAt) return null;
  const parsed = webPickSchema.safeParse({
    title: product.name,
    url,
    outboundUrl: product.affiliate_url || url,
    shopDomain,
    shopName: product.merchant || null,
    pricePln: product.price_checked ?? product.price_pln,
    imageUrl: null,
    reason: reason.slice(0, 200),
    checkedAt,
    category: product.category,
    source: "pool",
  });
  return parsed.success ? parsed.data : null;
}

/**
 * A paid web search verified fewer than 5 products. Instead of refunding at once, top the result up from the
 * product pool (active products whose link was checked, in the result's budget, never repeating the free picks or a
 * web pick) with the free algorithm's ranking (the commission never enters it). The result becomes "ready" only when
 * the total reaches 5; otherwise nothing is changed and the caller refunds. Returns true when the result is ready.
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

  const webPicks = (Array.isArray(result.web_picks) ? result.web_picks : []).flatMap((item) => {
    const pick = webPickSchema.safeParse(item);
    return pick.success ? [pick.data] : [];
  });
  if (webPicks.length < MIN_WEB_PICKS_FOR_TOPUP) return false;
  const need = MIN_VERIFIED_WEB_PICKS - webPicks.length;
  if (need <= 0) return false;

  const freeProducts = result.product_ids.length > 0 ? await repos.products.getByIds(result.product_ids) : [];
  const excludedNames = [...freeProducts.map((product) => product.name), ...webPicks.map((pick) => pick.title)];
  const excludedUrls = new Set(webPicks.map((pick) => normalizeUrl(pick.url)).filter(Boolean));

  const wanted = { ...wantedFromQuiz(answers.data), avoid: result.avoid.filter(isAllowedTag) };
  const wide = band(wanted.budget, BAND_WIDE);
  const rows = await repos.products.recommendPool({ minPrice: wide.min, maxPrice: wide.max, networkDomains: affiliateNetworkDomains(), limit: POOL_LIMIT });
  const budget = result.budget_pln;
  const ranked = rankPool(rows, wanted, `${job.resultId}:paid`).filter(
    (item) =>
      item.row.status === "active" &&
      (budget === null || item.row.price_pln <= budget) &&
      !excludedNames.some((name) => isSameProduct(name, item.row.name)),
  );

  // Candidates are taken in ranked, diverse order until enough of them have a usable page and check time.
  const byId = new Map<string, ProductRow>();
  const candidates = pickDiverse(ranked, Math.min(need * 3, 15));
  for (const product of await repos.products.getByIds(candidates.map((item) => item.row.id))) byId.set(product.id, product);
  const added: WebPick[] = [];
  for (const item of candidates) {
    if (added.length >= need) break;
    const product = byId.get(item.row.id);
    if (!product) continue;
    const pick = toWebPick(product, reasonFor(item, wanted));
    if (!pick || excludedUrls.has(normalizeUrl(pick.url)) || added.some((other) => isSameProduct(other.title, pick.title))) continue;
    added.push(pick);
  }

  logEvent("paid.pool_topup", { web: webPicks.length, candidates: ranked.length, added: added.length, needed: need });
  if (webPicks.length + added.length < MIN_VERIFIED_WEB_PICKS) return false;

  const profile = { styleProfile: result.style_profile ?? "", tags: result.tags.filter(isAllowedTag), avoid: result.avoid.filter(isAllowedTag) };
  let dedications = FALLBACK_DEDICATIONS;
  try {
    const output = await getAi().writeDedications(answers.data, profile);
    dedications = output.dedications;
    await recordAiUsage(output.usage, job.resultId);
  } catch (error) {
    logEvent("paid.topup_dedications_failed", describeError(error));
  }
  await repos.results.update(job.resultId, { paid_status: "ready", web_picks: [...webPicks, ...added] as unknown as Json, dedications });
  return true;
}
