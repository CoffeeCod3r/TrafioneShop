import { parseGoogleMerchantFeed } from "./google-merchant.ts";
import { looksLikeNokaut, parseNokautFeed } from "./nokaut.ts";
import type { FeedAdapter } from "./types.ts";

/**
 * WebePartners product feed. The panel generates the Nokaut XML schema (`<offer>` elements), which is what
 * lib/feeds/shops.ts points at; a Google Merchant XML export is still understood as a fallback.
 */
export const webepartnersAdapter: FeedAdapter = {
  network: "webepartners",
  parse(body, context) {
    return looksLikeNokaut(body) ? parseNokautFeed(body, context) : parseGoogleMerchantFeed(body, context);
  },
};
