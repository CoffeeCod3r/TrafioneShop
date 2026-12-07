/**
 * Which product of our database each paid pick is, so it can be rated like a free one. New searches store the id on
 * the pick; older results (and a search function not redeployed yet) are matched by the product's address.
 */
import type { WebPick } from "@/lib/paid/schema";
import { getRepos } from "@/lib/services/db";

export async function withProductIds(picks: WebPick[]): Promise<WebPick[]> {
  const unknown = picks.filter((pick) => !pick.productId);
  if (unknown.length === 0) return picks;
  const byUrl = await getRepos().products.findIdsByUrls(unknown.flatMap((pick) => [pick.url, pick.outboundUrl]));
  return picks.map((pick) => ({ ...pick, productId: pick.productId ?? byUrl.get(pick.url) ?? byUrl.get(pick.outboundUrl) ?? null }));
}
