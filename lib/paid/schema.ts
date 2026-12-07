import { z } from "zod";

/** Raw pick as returned by the AI (save_web_picks), before server-side verification. */
export const rawWebPickSchema = z.object({
  name: z.string().trim().min(2).max(300),
  price_pln: z.number().positive().max(100_000),
  shop: z.string().trim().max(200),
  url: z.string().trim().min(1).max(2000),
  reason: z.string().trim().min(3).max(300),
  /** One of WEB_PICK_CATEGORIES; anything else is stored as "inne". */
  category: z.string().trim().max(40).optional(),
});
export type RawWebPick = z.infer<typeof rawWebPickSchema>;

/** A page the AI actually opened with web_fetch in this run (evidence for verification). */
export type FetchedPage = { url: string; retrievedAt: string | null };

/** A verified product from the paid web search, as stored in results.web_picks. */
export const webPickSchema = z.object({
  title: z.string().trim().min(2).max(300),
  /** Product page that was fetched and checked. */
  url: z.string().min(1).max(2000),
  /** Where "Zobacz w sklepie" leads (affiliate deeplink when the shop has one), via /go/w/... */
  outboundUrl: z.string().min(1).max(4000),
  shopDomain: z.string().min(3).max(200),
  shopName: z.string().max(200).nullable(),
  pricePln: z.number().positive().max(100_000),
  imageUrl: z.string().max(2000).nullable(),
  reason: z.string().trim().min(3).max(200),
  /** ISO time when price and availability were checked. */
  checkedAt: z.string(),
  /** Gift category (icon on the card). Optional: picks saved before categories existed have none. */
  category: z.string().max(40).nullish(),
  /**
   * Where the product came from: "web" = found and checked by the web search, "pool" = topped up from our checked
   * product pool. Absent on picks saved before this field existed. For data and logs only, never shown to users.
   */
  source: z.enum(["web", "pool"]).optional(),
  /** The product in our database (used to rate it). Absent on older results: lib/paid/product-ids.ts finds it. */
  productId: z.string().max(60).nullish(),
});
export type WebPick = z.infer<typeof webPickSchema>;

export const dedicationsSchema = z.array(z.string().trim().min(5).max(300)).length(3);
export type Dedications = z.infer<typeof dedicationsSchema>;

/** The paid search promises 10 products: with fewer the customer is refunded (or the pack credit comes back). */
export const MIN_VERIFIED_WEB_PICKS = 10;
export const MAX_WEB_PICKS = 10;
