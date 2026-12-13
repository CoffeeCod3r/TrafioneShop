import { clickUtmSource } from "@/lib/attribution";
import { describeError, logEvent } from "@/lib/log";
import { affiliateNetworkDomains, hostMatches, safeOutboundUrl } from "@/lib/outbound";
import { webPickSchema } from "@/lib/paid/schema";
import { toOutboundUrl } from "@/lib/search/core";
import { getRepos } from "@/lib/services/db";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
}

/**
 * GET /go/w/[resultId]/[index] – outbound link for a paid web pick.
 * Records the click (source "paid-web", no product_id) and redirects (302) to the stored
 * outbound URL (affiliate deeplink when the shop has one). Only stored, verified URLs are used.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ resultId: string; index: string }> },
) {
  const { resultId, index } = await params;
  const home = new URL("/", request.url);
  const position = Number(index);
  if (!UUID.test(resultId) || !Number.isInteger(position) || position < 0 || position > 50) {
    return Response.redirect(home, 302);
  }

  const repos = getRepos();
  const result = await repos.results.getById(resultId).catch(() => null);
  const picks = Array.isArray(result?.web_picks) ? result.web_picks : [];
  const pick = webPickSchema.safeParse(picks[position]);
  // "refunded": the products that were found stay available for free next to the refund notice.
  if (!result || (result.paid_status !== "ready" && result.paid_status !== "refunded") || !pick.success) return Response.redirect(home, 302);

  const shops = await repos.allowedShops.listActive().catch(() => []);
  // A pick stored with the plain shop address (found before the shop joined our partners, or by the web search,
  // which builds the link at search time) leads through the shop's partner deeplink when it has one now.
  let destination = pick.data.outboundUrl;
  if (destination === pick.data.url) {
    const host = hostOf(pick.data.url);
    const shop = shops.find((item) => hostMatches(host, item.domain));
    if (shop) destination = toOutboundUrl(pick.data.url, shop);
  }
  const target = safeOutboundUrl(destination, request.url, [...shops.map((shop) => shop.domain), ...affiliateNetworkDomains()]);
  if (!target) {
    logEvent("click.blocked_destination", { network: "paid-web" });
    return Response.redirect(home, 302);
  }
  try {
    await repos.clicks.create({
      result_id: resultId,
      product_id: null,
      url: target.toString(),
      source: "paid-web",
      utm_source: clickUtmSource(new URL(request.url).searchParams),
    });
  } catch (error) {
    logEvent("click.save_failed", describeError(error));
  }

  return new Response(null, {
    status: 302,
    headers: { location: target.toString(), "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" },
  });
}
