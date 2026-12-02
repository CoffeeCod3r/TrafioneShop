/**
 * Where the next crawl run of a shop continues (allowed_shops.crawl_cursor, JSON text). Portable (no imports).
 *   child   index of the product sitemap in the shop's ordered child sitemap list (0 for a plain urlset)
 *   offset  index of the next URL inside that sitemap
 *   pass    completed rounds over the whole sitemap (information only)
 */
export type CrawlCursor = { v: 1; child: number; offset: number; pass: number };

export const START_CURSOR: CrawlCursor = { v: 1, child: 0, offset: 0, pass: 0 };

export function parseCursor(text: string | null | undefined): CrawlCursor {
  if (!text) return { ...START_CURSOR };
  try {
    const value = JSON.parse(text) as Partial<CrawlCursor>;
    const child = Number(value.child);
    const offset = Number(value.offset);
    const pass = Number(value.pass);
    if (value.v === 1 && Number.isInteger(child) && child >= 0 && Number.isInteger(offset) && offset >= 0) {
      return { v: 1, child, offset, pass: Number.isInteger(pass) && pass >= 0 ? pass : 0 };
    }
  } catch {
    // A damaged cursor starts the shop from the beginning.
  }
  return { ...START_CURSOR };
}

export const serializeCursor = (cursor: CrawlCursor): string => JSON.stringify(cursor);

/**
 * Moves the cursor after `consumed` URLs of the current sitemap were handled. When the sitemap is used up the next
 * one starts; after the last one the cursor wraps to the start and `pass` grows. `wrapped` tells the run to stop,
 * so one run never reads the same shop twice.
 */
export function advanceCursor(cursor: CrawlCursor, consumed: number, sitemapLength: number, childCount: number): { cursor: CrawlCursor; wrapped: boolean } {
  const offset = cursor.offset + consumed;
  if (offset < sitemapLength) return { cursor: { ...cursor, offset }, wrapped: false };
  const child = cursor.child + 1;
  if (child < childCount) return { cursor: { ...cursor, child, offset: 0 }, wrapped: false };
  return { cursor: { v: 1, child: 0, offset: 0, pass: cursor.pass + 1 }, wrapped: true };
}
