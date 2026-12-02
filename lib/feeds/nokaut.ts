import type { FeedContext, RawProduct } from "./types.ts";
import { childText, findAll, parseXml, type XmlNode } from "./xml.ts";

/**
 * WebePartners datafeed in the Nokaut XML schema (panel → Datafeeds → "Utwórz plik"):
 *   <offers><offer><id/><name/><url/>(tracked link)<image/><price/><category/><availability/>
 *   <property name="ProductUrl">…</property></offer></offers>
 * The external id is "<merchant id>:<offer id>"; the merchant id comes from the tracked link
 * (https://webep1.com/c/<mid>/… or https://click.webeh1.com/c/<mid>/…), so ids stay unique across shops.
 */
export function parseNokautFeed(body: string, context: FeedContext): RawProduct[] {
  void context;
  const root = parseXml(body);
  return findAll(root, ["offer"]).map((offer) => {
    const url = childText(offer, ["url"]);
    const id = childText(offer, ["id"]);
    const merchantId = url?.match(/^https?:\/\/[^/]+\/c\/(\d+)\//)?.[1];
    const props = properties(offer);

    return {
      externalId: id && merchantId ? `${merchantId}:${id}` : id,
      name: childText(offer, ["name"]),
      description: childText(offer, ["description"]),
      price: childText(offer, ["price"]),
      category: childText(offer, ["category", "shopcategory"]),
      imageUrl: childText(offer, ["image"]),
      url,
      productUrl: props.ProductUrl,
      inStock: isAvailable(childText(offer, ["availability", "avail"])),
    } satisfies RawProduct;
  });
}

function properties(offer: XmlNode): Record<string, string> {
  const result: Record<string, string> = {};
  for (const item of offer.children) {
    if (item.name !== "property" || !item.attrs.name) continue;
    const value = item.text.trim();
    if (value) result[item.attrs.name] = value;
  }
  return result;
}

/** Shops fill availability differently: empty, a stock count, "in stock", "in_stock", "out_of_stock", "backorder"… */
export function isAvailable(value: string | undefined): boolean {
  const text = (value ?? "").trim().toLowerCase();
  if (text === "") return true;
  if (/^\d+$/.test(text)) return Number(text) > 0;
  return !/out[ _-]?of[ _-]?stock|backorder|preorder|niedost|brak|unavailable|discontinued/.test(text);
}

export function looksLikeNokaut(body: string): boolean {
  return /<offers[\s>]/.test(body.slice(0, 5000)) || /<offer[\s>]/.test(body.slice(0, 20000));
}
