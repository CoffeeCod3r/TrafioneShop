import type { Curation } from "./curation.ts";
import type { FeedSource } from "./types.ts";

/**
 * Partner shops whose feeds the weekly import reads (npm run import:feed, .github/workflows/feeds-import.yml).
 *
 * WebePartners: the feed id comes from panel → Datafeeds → "Pokaż adres" (https://xml.weben1.com/xml/<fid>.xml);
 * the feed only carries our tracked links, so the id is not a secret. Awin feed URLs carry the publisher API key,
 * so only the feed id is kept here and the key comes from AWIN_API_KEY (never in this file).
 *
 * To add a shop: append an entry, run `npm run import:feed -- --dry-run --shop "<name>"` and read the report.
 * `quota` is the shop's target size in the catalog, not a limit per run; keep any single shop under ~15% of it.
 */
export type ShopFeed =
  | { network: "webepartners"; merchant: string; merchantId: string; feedId: string; curation: Curation }
  | { network: "awin"; merchant: string; merchantId: string; feedId: string; language: string; curation: Curation };

const WOMEN = ["mom", "girlfriend", "friend", "grandparent"];

export const SHOP_FEEDS: ShopFeed[] = [
  // Handmade marketplace: broad, so the largest quota.
  { network: "webepartners", merchant: "Pakamera", merchantId: "11903", feedId: "49777a24-1981-4a2c-a015-3507842d812f", curation: { quota: 750, exclude: /kolczyk.*sztuk|naklejk|wizytówk|zaproszeni|metryczk|tort|balon/i } },
  { network: "webepartners", merchant: "Songea", merchantId: "12706", feedId: "9ae2ce9b-6954-4ce8-b2d5-4d8576f194d4", curation: { quota: 300, defaultTags: ["biżuteria"], defaultRecipients: WOMEN, exclude: /pierścion/i } },
  { network: "webepartners", merchant: "ATdiament", merchantId: "13595", feedId: "0222fb25-4834-4451-bff7-507827defcbf", curation: { quota: 300, defaultTags: ["biżuteria"], defaultRecipients: WOMEN, exclude: /pierścion|zaręczyn|obrączk/i } },
  { network: "webepartners", merchant: "Jubilea.pl", merchantId: "172", feedId: "1d276772-8e14-4cbe-8492-3a9b80605173", curation: { quota: 350, defaultTags: ["biżuteria", "moda"], defaultRecipients: WOMEN, exclude: /pierścion|broszk/i } },
  { network: "webepartners", merchant: "Planeta Klocków", merchantId: "12727", feedId: "c59876bc-312c-4599-bde6-9548f8b7ae73", curation: { quota: 300, defaultTags: ["zabawki", "kreatywność"], allowKids: true, include: /botanical|icons|creator expert|technic|architecture|ideas|\bart\b|star wars|harry potter|speed champions|bonsai|orchide|kwiat|marvel|ninjago|minecraft|lord of the rings|władca pierścieni|f1|ferrari|porsche|lamborghini/i, exclude: /duplo|\b[1-5]\+|dla dzieci|niemowl|pudełko|głowa|figurk/i } },
  { network: "webepartners", merchant: "forsomeone.pl", merchantId: "12146", feedId: "4da6793c-6730-4d55-9a1b-621349393341", curation: { quota: 350, exclude: /balon|kurier|\b20(2[0-5])\b|fizjoterapeut|rolnik|mechanik|cukiernik|świadk|druhn/i, excludeCategory: /kurier balon|narodzin|chrzest|komuni/i } },
  { network: "webepartners", merchant: "Jagadżet.pl", merchantId: "12428", feedId: "b449db01-e30b-4043-9932-79c24d27ab57", curation: { quota: 350, exclude: /śliniak|piersi/i } },
  { network: "webepartners", merchant: "scyzoryki.net", merchantId: "12533", feedId: "776107db-b242-4129-9f88-20bb063f4746", curation: { quota: 150, exclude: /pokrowiec|etui|obieraczk|szczepi|nożyczk|pilnik|pęset|pierścion|gaz pieprz|paralizator|manicure/i, excludeCategory: /zdrowie|suplement/i } },
  { network: "webepartners", merchant: "Świeżo Palona", merchantId: "13170", feedId: "a5746d3e-8976-47fc-b9d0-4a13b3b6b93b", curation: { quota: 150, exclude: /żarno|filtr|spray|czyszcz|szczotk|igienic|detergent|puly|dozownik mleka/i, excludeCategory: /części|archiwum/i } },
  { network: "webepartners", merchant: "Ministerstwo Gadżetów", merchantId: "297", feedId: "e4fbb627-3e7a-4437-83ee-058a3a391961", curation: { quota: 150, exclude: /piersi|pluszow|singielk/i } },
  { network: "webepartners", merchant: "Cup&You", merchantId: "12258", feedId: "451180e6-5e31-49df-a791-632b870b990d", curation: { quota: 150 } },
  { network: "webepartners", merchant: "gadzetyrajdowe.pl", merchantId: "12223", feedId: "9843be76-96e9-4ded-be0f-9c8319483ca1", curation: { quota: 200, defaultTags: ["motoryzacja"] } },
  { network: "webepartners", merchant: "Kryształy3D", merchantId: "2008", feedId: "2fccce7a-f4ab-4025-b2df-4dc829979c1c", curation: { quota: 100, defaultTags: ["personalizacja", "dekoracje"] } },
  { network: "webepartners", merchant: "Czajownia", merchantId: "12590", feedId: "8fc75ba7-8876-4d65-89b1-9e55e7592aa1", curation: { quota: 80, defaultTags: ["herbata"], exclude: /czapk|próbk/i } },
  { network: "webepartners", merchant: "Koh-i-noor.pl", merchantId: "12317", feedId: "c2c340b7-c6ca-46de-aaae-30f74d6351ea", curation: { quota: 80, defaultTags: ["rysowanie", "kreatywność"], include: /zestaw|komplet|kredk|pastel|akwarel|farb|szkicown|kaset|ołówki/i, exclude: /cyrkiel|rozcieńczalnik|uchwyt|piórnik|zeszyt|tornister/i, excludeCategory: /szkolne/i } },
  { network: "webepartners", merchant: "ChocoBox", merchantId: "535", feedId: "fad15c5d-2569-4565-a67b-14c5cdf21dd8", curation: { quota: 100, defaultTags: ["słodycze"], exclude: /wielkan|ślub|dzień dziecka/i, excludeCategory: /erotyk/i } },
  { network: "webepartners", merchant: "Iluminar", merchantId: "13785", feedId: "4a9be3de-e2de-4fda-a3c0-e48c962fc0ed", curation: { quota: 150, defaultTags: ["dekoracje", "dom"] } },
  { network: "webepartners", merchant: "Animax", merchantId: "13206", feedId: "dff05d20-8990-44c0-b140-93fcd8f4042c", curation: { quota: 40, defaultTags: ["zwierzęta"] } },
  { network: "webepartners", merchant: "Pets store", merchantId: "13672", feedId: "f9d667d2-ad5b-4f4b-804d-77e3470021c9", curation: { quota: 15, defaultTags: ["psy", "zwierzęta"], exclude: /supplement|preparat|stawy|insect|odor|odplamiacz|neutraliz|shield|mobilno/i } },
  { network: "webepartners", merchant: "Cafes Guilis", merchantId: "13134", feedId: "0e848bb5-3b3e-40c8-a139-21dd9dc7dea6", curation: { quota: 10, defaultTags: ["kawa"] } },
  // Household goods: most of the feed is cleaning products, jars and bins, so only gift-like names pass.
  {
    network: "awin",
    merchant: "Kadax",
    merchantId: "72395",
    feedId: "91244",
    language: "en",
    curation: {
      quota: 200,
      include: /kieliszk|karafk|dekanter|zestaw obiadowy|serwis|sztućc|fiskars|kamionk|czajnik|młynek|skrzynka narzędziowa|siekier|piła|leżak|hamak|donic|doniczk|świec|lampion|bieżnik|poduszka dekoracyjna|\bkoc\b|pled|winyl|legowisk|kociołek/i,
      exclude: /do wody|nóż do darni|nóż uniwersalny|pufa|słoik|wieczk|kosz na|sanki/i,
    },
  },
];

const AWIN_COLUMNS = [
  "data_feed_id",
  "merchant_id",
  "merchant_name",
  "aw_product_id",
  "aw_deep_link",
  "aw_image_url",
  "merchant_category",
  "category_name",
  "merchant_product_id",
  "product_name",
  "description",
  "merchant_deep_link",
  "merchant_image_url",
  "search_price",
  "currency",
  "in_stock",
].join("%2C");

export function shopFeedUrl(shop: ShopFeed, awinApiKey: string | undefined): string | null {
  if (shop.network === "webepartners") return `https://xml.weben1.com/xml/${shop.feedId}.xml`;
  if (!awinApiKey) return null;
  return (
    `https://productdata.awin.com/datafeed/download/apikey/${encodeURIComponent(awinApiKey)}/fid/${shop.feedId}` +
    `/format/csv/language/${shop.language}/delimiter/%2C/compression/gzip/columns/${AWIN_COLUMNS}/`
  );
}

/**
 * Feed sources for the import. Awin shops are skipped (reported in `skipped`) when AWIN_API_KEY is missing.
 * `only` limits the run to shops whose name contains the given text (case-insensitive).
 */
export function shopFeedSources(options: { awinApiKey?: string; only?: string } = {}): {
  sources: FeedSource[];
  skipped: string[];
} {
  const sources: FeedSource[] = [];
  const skipped: string[] = [];
  const only = options.only?.toLowerCase();
  for (const shop of SHOP_FEEDS) {
    if (only && !shop.merchant.toLowerCase().includes(only)) continue;
    const url = shopFeedUrl(shop, options.awinApiKey);
    if (!url) {
      skipped.push(`${shop.merchant} (brak AWIN_API_KEY)`);
      continue;
    }
    sources.push({
      network: shop.network,
      url,
      merchant: shop.merchant,
      idPrefix: `${shop.merchantId}:`,
      curation: shop.curation,
    });
  }
  return { sources, skipped };
}
