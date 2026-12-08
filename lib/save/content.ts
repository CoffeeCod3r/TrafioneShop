/**
 * What a saved result contains, shared by the e-mail and the PDF view.
 * Every shop link goes through our /go routes (partner link and click tracking stay), with utm_source=email|pdf.
 * Pictures: the partner-feed photo, otherwise our category illustration (as on the site, never a shop photo).
 * Deliberately left out: the photo, the quiz description and the style profile.
 * Pure (relative imports only), so the Node tests can use it.
 */
import { feedPhoto } from "../../components/products/adapters.ts";
import { getRasterIllustration } from "../illustrations.ts";
import { recipientLabel } from "../quiz/family.ts";
import type { ResultView } from "../results.ts";

export type SaveChannel = "email" | "pdf";

export type SavedItem = {
  name: string;
  pricePln: number;
  shop: string;
  reason: string | null;
  /** Absolute URL of our /go route. */
  href: string;
  /** Absolute URL: e-mail clients load it from outside the site. */
  imageUrl: string;
  imageAlt: string;
};

export type SavedResult = {
  recipient: string;
  resultUrl: string;
  items: SavedItem[];
  /** Only for a paid result. */
  dedications: string[];
};

export function formatPln(value: number): string {
  return `${value.toLocaleString("pl-PL", { minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 })} zł`;
}

function absolute(path: string, baseUrl: string): string {
  return new URL(path, baseUrl).toString();
}

function tracking(channel: SaveChannel): string {
  return `utm_source=${channel}&utm_campaign=results`;
}

function picture(photo: string | null, category: string | null | undefined, baseUrl: string): { imageUrl: string; imageAlt: string } {
  if (photo?.startsWith("https://")) return { imageUrl: photo, imageAlt: "" };
  const illustration = getRasterIllustration(category);
  return { imageUrl: absolute(illustration.src, baseUrl), imageAlt: illustration.alt };
}

/** A paid result that is ready gives its 10 products and 3 dedications, every other result the free picks. */
export function buildSavedResult(view: ResultView, channel: SaveChannel, baseUrl: string): SavedResult {
  const { result, products } = view;
  const paid = result.paid_status === "ready" && (result.webPicks?.length ?? 0) > 0;
  const items: SavedItem[] = paid
    ? result.webPicks!.map((pick, index) => ({
        name: pick.title,
        pricePln: pick.pricePln,
        shop: pick.shopName ?? pick.shopDomain,
        reason: pick.reason || null,
        href: absolute(`/go/w/${result.id}/${index}?${tracking(channel)}`, baseUrl),
        // Paid picks never have a feed photo.
        ...picture(null, pick.category, baseUrl),
      }))
    : products.map((product) => ({
        name: product.name,
        pricePln: product.price_pln,
        shop: product.merchant,
        reason: product.reason || null,
        href: absolute(`/go/${product.id}?r=${result.id}&${tracking(channel)}`, baseUrl),
        ...picture(feedPhoto(product.network, product.image_url), product.category, baseUrl),
      }));
  return {
    recipient: recipientLabel(result.recipient),
    resultUrl: absolute(`/wynik/${result.id}?${tracking(channel)}`, baseUrl),
    items,
    dedications: paid ? (result.dedications ?? []) : [],
  };
}
