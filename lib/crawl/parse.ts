/**
 * Reads ONE product page without AI: JSON-LD (Product, ProductGroup, Offer, AggregateOffer, BreadcrumbList) first,
 * meta tags (og:*, product:*, itemprop) as the fallback. Never throws. Portable (only relative imports).
 * The image address is read (parsers are general) but the crawler does not store it: shop photos are never kept.
 */
import { rejectReason, type RejectReason } from "./filters.ts";

export type ParsedProduct = {
  name: string;
  /** Price in PLN (null when the page has none). */
  pricePln: number | null;
  currency: string | null;
  available: boolean;
  imageUrl: string | null;
  brand: string | null;
  /** Breadcrumb path, e.g. "Dom > Kuchnia > Ekspresy do kawy" (without the product itself). */
  categoryPath: string | null;
  description: string | null;
  source: "jsonld" | "meta";
};

export type ParseOutcome = { ok: true; product: ParsedProduct } | { ok: false; reason: RejectReason; product: ParsedProduct | null };

type Obj = Record<string, unknown>;

const isObj = (value: unknown): value is Obj => typeof value === "object" && value !== null && !Array.isArray(value);
const asArray = <T>(value: T | T[] | undefined | null): T[] => (value === undefined || value === null ? [] : Array.isArray(value) ? value : [value]);

const decodeHtml = (value: string) =>
  value
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)));

const clean = (value: unknown, max = 500): string | null => {
  if (typeof value !== "string") return null;
  const text = decodeHtml(value.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
  return text ? text.slice(0, max) : null;
};

/** "1 299,00", "1.299,00", "1,299.00", "299.5", 299 -> number. */
export function parsePrice(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  let text = value.replace(/[^\d.,]/g, "");
  if (!text) return null;
  const lastComma = text.lastIndexOf(",");
  const lastDot = text.lastIndexOf(".");
  if (lastComma >= 0 && lastDot >= 0) {
    // The later separator is the decimal one.
    text = lastComma > lastDot ? text.replace(/\./g, "").replace(",", ".") : text.replace(/,/g, "");
  } else if (lastComma >= 0) {
    text = /,\d{1,2}$/.test(text) ? text.replace(/,/g, ".").replace(/\.(?=.*\.)/g, "") : text.replace(/,/g, "");
  } else if (lastDot >= 0 && /\.\d{3}$/.test(text) && text.split(".").length > 2) {
    text = text.replace(/\./g, "");
  }
  const number = Number.parseFloat(text);
  return Number.isFinite(number) ? number : null;
}

function typesOf(node: Obj): string[] {
  return asArray(node["@type"]).filter((type): type is string => typeof type === "string").map((type) => type.replace(/^.*[/#]/, "").toLowerCase());
}

/** Every JSON object in the page's JSON-LD blocks, @graph and arrays flattened. */
export function jsonLdNodes(html: string): Obj[] {
  const nodes: Obj[] = [];
  const visit = (value: unknown, depth: number) => {
    if (depth > 6) return;
    if (Array.isArray(value)) return value.forEach((item) => visit(item, depth + 1));
    if (!isObj(value)) return;
    nodes.push(value);
    if (value["@graph"]) visit(value["@graph"], depth + 1);
  };
  for (const match of html.matchAll(/<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) {
    const raw = match[1].replace(/^\s*<!--/, "").replace(/-->\s*$/, "").replace(/^\s*\/\*<!\[CDATA\[\*\//, "").replace(/\/\*\]\]>\*\/\s*$/, "").trim();
    try {
      visit(JSON.parse(raw), 0);
    } catch {
      try {
        // Some shops leave trailing commas or raw control characters in the text.
        visit(JSON.parse(raw.replace(/,\s*([}\]])/g, "$1").replace(/[\u0000-\u001f]+/g, " ")), 0);
      } catch {
        // Not usable: the meta fallback takes over.
      }
    }
  }
  return nodes;
}

type OfferInfo = { price: number | null; currency: string | null; available: boolean | null };

function availabilityOf(value: unknown): boolean | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/^.*[/#]/, "").toLowerCase().replace(/[\s_-]/g, "");
  if (/outofstock|soldout|discontinued|preorder|backorder|presale|unavailable|oos/.test(text)) return false;
  if (/instock|limitedavailability|onlineonly|instoreonly|available|inventory/.test(text)) return true;
  return null;
}

function offerInfo(offerValue: unknown): OfferInfo | null {
  const offers = asArray(offerValue).filter(isObj);
  if (offers.length === 0) return null;
  const infos: OfferInfo[] = [];
  for (const offer of offers) {
    const spec = asArray(offer.priceSpecification).find(isObj);
    const nested = asArray(offer.offers).filter(isObj);
    const isAggregate = typesOf(offer).includes("aggregateoffer");
    const price =
      parsePrice(isAggregate ? (offer.lowPrice ?? offer.price) : offer.price) ??
      (spec ? parsePrice(spec.price) : null) ??
      (nested.length > 0 ? offerInfo(nested)?.price ?? null : null);
    const currency =
      (typeof offer.priceCurrency === "string" ? offer.priceCurrency : null) ??
      (spec && typeof spec.priceCurrency === "string" ? spec.priceCurrency : null) ??
      (nested.length > 0 ? offerInfo(nested)?.currency ?? null : null);
    let available = availabilityOf(offer.availability);
    if (available === null && nested.length > 0) available = offerInfo(nested)?.available ?? null;
    infos.push({ price, currency: currency ? currency.trim().toUpperCase() : null, available });
  }
  // The cheapest priced offer; available when any offer is (an unknown availability counts as available).
  const priced = infos.filter((info) => info.price !== null && info.price > 0);
  const base = [...(priced.length > 0 ? priced : infos)].sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity))[0];
  const anyAvailable = infos.some((info) => info.available !== false);
  return { price: base.price, currency: base.currency, available: infos.every((info) => info.available === null) ? null : anyAvailable };
}

function imageOf(value: unknown): string | null {
  const first = asArray(value)[0];
  if (typeof first === "string") return first.slice(0, 1000);
  if (isObj(first) && typeof first.url === "string") return first.url.slice(0, 1000);
  return null;
}

function brandOf(value: unknown): string | null {
  const first = asArray(value)[0];
  if (typeof first === "string") return clean(first, 80);
  if (isObj(first)) return clean(first.name, 80);
  return null;
}

function breadcrumbOf(nodes: Obj[], productName: string | null): string | null {
  for (const node of nodes) {
    if (!typesOf(node).includes("breadcrumblist")) continue;
    const items = asArray(node.itemListElement)
      .filter(isObj)
      .sort((a, b) => Number(a.position ?? 0) - Number(b.position ?? 0))
      .map((item) => {
        const inner = isObj(item.item) ? item.item : null;
        return clean(item.name ?? inner?.name, 80);
      })
      .filter((name): name is string => name !== null);
    // The last crumb is often the product itself.
    const trimmed = productName && items.length > 1 && items[items.length - 1].toLowerCase() === productName.slice(0, 80).toLowerCase() ? items.slice(0, -1) : items;
    const path = trimmed.filter((name) => !/^(strona g[lł][oó]wna|home|start)$/i.test(name));
    if (path.length > 0) return path.join(" > ").slice(0, 300);
  }
  return null;
}

function metaContent(html: string, key: string): string | null {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const tags = html.match(/<meta\b[^>]*>/gi) ?? [];
  for (const tag of tags) {
    const name = /\b(?:property|name|itemprop)\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
    if (!name || !new RegExp(`^${escaped}$`, "i").test(name)) continue;
    const content = /\bcontent\s*=\s*"([^"]*)"|\bcontent\s*=\s*'([^']*)'/i.exec(tag);
    const value = content?.[1] ?? content?.[2];
    if (value !== undefined) return decodeHtml(value).trim();
  }
  return null;
}

const htmlLangIsPolish = (html: string) => /<html[^>]*\blang\s*=\s*["']?pl/i.test(html) || /og:locale["'][^>]*content=["']pl/i.test(html);

function fromJsonLd(nodes: Obj[]): ParsedProduct | null {
  const products = nodes.filter((node) => {
    const types = typesOf(node);
    return types.includes("product") || types.includes("productgroup") || types.includes("individualproduct");
  });
  for (const node of products) {
    const variants = asArray(node.hasVariant).filter(isObj);
    const info = offerInfo(node.offers) ?? variants.map((variant) => offerInfo(variant.offers)).find((candidate) => candidate && candidate.price !== null) ?? null;
    const name = clean(node.name, 300);
    if (!name) continue;
    return {
      name,
      pricePln: info?.price ?? null,
      currency: info?.currency ?? null,
      available: info?.available ?? true,
      imageUrl: imageOf(node.image),
      brand: brandOf(node.brand),
      categoryPath: breadcrumbOf(nodes, name) ?? clean(node.category, 200),
      description: clean(node.description, 300),
      source: "jsonld",
    };
  }
  return null;
}

function fromMeta(html: string, nodes: Obj[]): ParsedProduct | null {
  const type = metaContent(html, "og:type");
  const price = parsePrice(metaContent(html, "product:price:amount") ?? metaContent(html, "og:price:amount") ?? metaContent(html, "price"));
  const name = clean(metaContent(html, "og:title") ?? /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1], 300);
  if (!name || (price === null && !(type && /product/i.test(type)))) return null;
  const availabilityText = metaContent(html, "product:availability") ?? metaContent(html, "og:availability") ?? metaContent(html, "availability");
  const currency = metaContent(html, "product:price:currency") ?? metaContent(html, "og:price:currency") ?? metaContent(html, "priceCurrency");
  return {
    name,
    pricePln: price,
    currency: currency ? currency.trim().toUpperCase() : null,
    available: availabilityText ? (availabilityOf(availabilityText.replace(/\s+/g, "")) ?? !/out of stock|niedostepn|brak/i.test(availabilityText)) : true,
    imageUrl: metaContent(html, "og:image"),
    brand: clean(metaContent(html, "product:brand") ?? metaContent(html, "brand"), 80),
    categoryPath: breadcrumbOf(nodes, name) ?? clean(metaContent(html, "product:category"), 200),
    description: clean(metaContent(html, "og:description") ?? metaContent(html, "description"), 300),
    source: "meta",
  };
}

/** The product on a page, before any keep-or-reject decision (JSON-LD, else meta). */
export function extractProduct(html: string): ParsedProduct | null {
  const nodes = jsonLdNodes(html);
  const ld = fromJsonLd(nodes);
  let product: ParsedProduct | null = ld;
  if (!ld || ld.pricePln === null) {
    const meta = fromMeta(html, nodes);
    if (ld && meta && meta.pricePln !== null) {
      // JSON-LD knows the product but not its price: price, currency and stock come from the meta tags.
      product = { ...ld, pricePln: meta.pricePln, currency: meta.currency ?? ld.currency, available: meta.available };
    } else {
      product = ld ?? meta;
    }
  }
  if (!product) return null;
  // A price without a currency is read as PLN only on a Polish page (a Polish shop's own product page).
  if (product.pricePln !== null && product.currency === null && htmlLangIsPolish(html)) return { ...product, currency: "PLN" };
  return product;
}

/** extractProduct plus the keep-or-reject rules of lib/crawl/filters.ts. */
export function parseProductPage(html: string): ParseOutcome {
  const product = extractProduct(html);
  if (!product) return { ok: false, reason: "no_product_data", product: null };
  // A missing currency cannot be shown to be PLN.
  const currencyUnknown = product.pricePln !== null && product.currency === null;
  const reason = currencyUnknown ? "currency" : rejectReason(product);
  return reason ? { ok: false, reason, product } : { ok: true, product };
}
