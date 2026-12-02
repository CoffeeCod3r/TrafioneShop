/**
 * Wording of the paid offer: "rozszerzone wyszukiwanie w [N] sprawdzonych produktach z [M] polskich sklepów".
 * The numbers come from the database (CrawlRepo.catalogStats), rounded DOWN so the claim is always true.
 * Until the catalog is big enough to be worth quoting, the sentence has no numbers. Pure and portable.
 */
export type CatalogStats = { products: number; shops: number };

/** Below this the numbers would not impress and could look odd (an empty catalog, a demo database). */
export const CLAIM_MIN_PRODUCTS = 100;
export const CLAIM_MIN_SHOPS = 3;

const formatNumber = (value: number) => new Intl.NumberFormat("pl-PL").format(value).replace(/\s/g, " ");

/** "ponad 4 500" (to the hundred from 1000, to ten below), never more than the real number. */
export function roundedDown(value: number): string {
  const step = value >= 1000 ? 100 : 10;
  return formatNumber(Math.floor(value / step) * step);
}

/** "ponad 4 500 sprawdzonych produktach z 38 polskich sklepów", or without numbers while the catalog is small. */
export function catalogScope(stats: CatalogStats): string {
  if (stats.products < CLAIM_MIN_PRODUCTS || stats.shops < CLAIM_MIN_SHOPS) return "sprawdzonych produktach z polskich sklepów";
  return `ponad ${roundedDown(stats.products)} sprawdzonych produktach z ${stats.shops} polskich sklepów`;
}

/** The sentence part used in the offer, the terms and the FAQ-like pages. */
export const catalogClaim = (stats: CatalogStats): string => `rozszerzone wyszukiwanie w ${catalogScope(stats)}`;
