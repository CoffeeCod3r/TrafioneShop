import { parseCsvRecords } from "./csv.ts";
import { hostnameOf } from "./google-merchant.ts";
import type { FeedAdapter, RawProduct } from "./types.ts";

/**
 * Awin product feed (CSV, standard Awin columns). The external id is "<merchant_id>:<merchant_product_id>"
 * (falls back to aw_product_id), so it stays stable when Awin re-issues its own product ids.
 * The image is Awin's copy (aw_image_url) when present: it is served by Awin, not hotlinked from the shop.
 */
export const awinAdapter: FeedAdapter = {
  network: "awin",
  parse(body, context) {
    return parseCsvRecords(body).map((row) => {
      const stock = (row.in_stock || row.stock_status || "").toLowerCase();
      const merchantProductId = row.merchant_product_id?.trim();
      return {
        externalId:
          row.merchant_id && merchantProductId ? `${row.merchant_id.trim()}:${merchantProductId}` : row.aw_product_id,
        name: row.product_name,
        description: row.description || row.product_short_description,
        price: row.search_price || row.store_price || row.display_price,
        currency: row.currency,
        category: row.merchant_category || row.category_name,
        imageUrl: row.aw_image_url || row.merchant_image_url || row.large_image,
        url: row.aw_deep_link,
        productUrl: row.merchant_deep_link,
        merchant: row.merchant_name || hostnameOf(context.sourceUrl),
        inStock: stock === "" ? true : !["0", "no", "false", "out of stock", "outofstock"].includes(stock),
      } satisfies RawProduct;
    });
  },
};
