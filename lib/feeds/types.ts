/** Product as read from a feed, before validation. All fields are raw strings. */
export type RawProduct = {
  externalId?: string;
  name?: string;
  description?: string;
  /** e.g. "49.99", "49,99 PLN", "1 299,00 zł" */
  price?: string;
  currency?: string;
  category?: string;
  imageUrl?: string;
  /** Affiliate (tracked) link to the product. */
  url?: string;
  /** The shop's own product page (stored as products.url; the pool check opens this, never the tracked link). */
  productUrl?: string;
  merchant?: string;
  inStock?: boolean;
};

export type FeedContext = {
  /** Used only as a merchant fallback (hostname). Never log the full URL. */
  sourceUrl: string;
};

export type FeedAdapter = {
  network: string;
  parse(body: string, context: FeedContext): RawProduct[];
};

export type FeedSource = {
  network: string;
  url: string;
  /** Shop name stored in products.merchant (overrides the feed's own merchant field). */
  merchant?: string;
  /**
   * External-id prefix owned by this feed ("<merchant id>:"). When set, the stale check (marking products that left
   * the feed out of stock) only touches products with this prefix, so one shop's feed never hides another shop.
   */
  idPrefix?: string;
  /** Selection rules (lib/feeds/curation.ts). Without them every valid product of the feed is imported. */
  curation?: import("./curation.ts").Curation;
};
