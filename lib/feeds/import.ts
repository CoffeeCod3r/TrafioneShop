import { describeSource } from "./config.ts";
import { curateNewProducts, type CurationStats } from "./curation.ts";
import { fetchFeed } from "./fetch.ts";
import { hostnameOf } from "./google-merchant.ts";
import {
  normalizeProduct,
  REJECT_REASONS,
  type ProductUpsert,
  type RejectReason,
} from "./normalize.ts";
import { getAdapter } from "./registry.ts";
import type { ProductStore } from "./store.ts";
import type { FeedSource } from "./types.ts";

/**
 * Safety net: if a feed suddenly has far fewer products than we have in stock from it,
 * the feed is probably broken. Skip marking products out of stock instead of hiding the catalog.
 */
export const MIN_SEEN_RATIO = 0.5;
export const MIN_PREVIOUS_FOR_RATIO_CHECK = 20;

export type FeedStats = {
  source: string;
  network: string;
  merchant?: string;
  status: "ok" | "failed";
  error?: string;
  parsed: number;
  accepted: number;
  duplicates: number;
  rejected: Record<RejectReason, number>;
  upserted: number;
  /** Curated feeds only: products already stored whose price, link and stock were refreshed. */
  refreshed?: number;
  /** Curated feeds only: why new products were or were not picked. */
  curation?: CurationStats;
};

export type NetworkStats = {
  /** Network, plus the shop for curated feeds ("webepartners / Pakamera"). */
  network: string;
  previouslyInStock: number;
  seen: number;
  markedOutOfStock: number;
  skippedReason?: string;
};

export type ImportStats = {
  startedAt: string;
  durationMs: number;
  dryRun: boolean;
  feeds: FeedStats[];
  networks: NetworkStats[];
  totals: {
    feeds: number;
    failedFeeds: number;
    parsed: number;
    accepted: number;
    rejected: number;
    upserted: number;
    markedOutOfStock: number;
  };
};

export type RunImportOptions = {
  sources: FeedSource[];
  store: ProductStore;
  /** Returns the feed text. Defaults to downloading the URL. */
  loadFeed?: (source: FeedSource) => Promise<string>;
  /** No writes at all; reads (what is already stored) still happen. */
  dryRun?: boolean;
  log?: (message: string) => void;
};

/** Stale-check scope: a whole network (plain feeds) or one shop's id prefix (curated feeds). */
type Scope = {
  label: string;
  network: string;
  idPrefix?: string;
  seen: Set<string>;
  failed: boolean;
  /** In-stock ids stored before this run (curated feeds read them up front). */
  previous?: string[];
};

/** Columns refreshed on products already in the catalog: the feed's facts, never our tags or quiz fit. */
type RefreshRow = Pick<
  ProductUpsert,
  "network" | "external_id" | "merchant" | "name" | "price_pln" | "affiliate_url" | "image_url" | "url" | "in_stock"
>;

function emptyRejected(): Record<RejectReason, number> {
  return Object.fromEntries(REJECT_REASONS.map((reason) => [reason, 0])) as Record<RejectReason, number>;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function toRefreshRow(row: ProductUpsert): RefreshRow {
  return {
    network: row.network,
    external_id: row.external_id,
    merchant: row.merchant,
    name: row.name,
    price_pln: row.price_pln,
    affiliate_url: row.affiliate_url,
    image_url: row.image_url,
    url: row.url ?? null,
    in_stock: row.in_stock ?? true,
  };
}

export async function runImport({
  sources,
  store,
  loadFeed = (source) => fetchFeed(source.url),
  dryRun = false,
  log = () => {},
}: RunImportOptions): Promise<ImportStats> {
  const started = Date.now();
  const feeds: FeedStats[] = [];
  const scopes = new Map<string, Scope>();

  for (const [index, source] of sources.entries()) {
    const label = source.merchant ? `#${index + 1} ${source.network} / ${source.merchant}` : describeSource(source, index);
    const curated = Boolean(source.curation && source.idPrefix);
    const scopeKey = curated ? `${source.network}|${source.idPrefix}` : source.network;
    const scope: Scope = scopes.get(scopeKey) ?? {
      label: source.merchant ? `${source.network} / ${source.merchant}` : source.network,
      network: source.network,
      idPrefix: curated ? source.idPrefix : undefined,
      seen: new Set<string>(),
      failed: false,
    };
    scopes.set(scopeKey, scope);

    const stats: FeedStats = {
      source: label,
      network: source.network,
      merchant: source.merchant,
      status: "ok",
      parsed: 0,
      accepted: 0,
      duplicates: 0,
      rejected: emptyRejected(),
      upserted: 0,
    };
    feeds.push(stats);

    try {
      log(`Feed ${label}: downloading`);
      const adapter = getAdapter(source.network);
      const body = await loadFeed(source);
      const rawProducts = adapter.parse(body, { sourceUrl: source.url });
      stats.parsed = rawProducts.length;

      const byExternalId = new Map<string, ProductUpsert>();
      const fallbackMerchant = source.merchant ?? hostnameOf(source.url);
      for (const raw of rawProducts) {
        const result = normalizeProduct(raw, source.network, fallbackMerchant);
        if (!result.ok) {
          stats.rejected[result.reason]++;
          // Rejected products count as "not in the feed" and get marked out of stock.
          continue;
        }
        const product = source.merchant ? { ...result.product, merchant: source.merchant } : result.product;
        if (curated && !product.external_id.startsWith(source.idPrefix!)) continue;
        if (byExternalId.has(product.external_id)) stats.duplicates++;
        byExternalId.set(product.external_id, product);
      }

      const rows = [...byExternalId.values()];
      stats.accepted = rows.length;
      for (const row of rows) if (row.in_stock !== false) scope.seen.add(row.external_id);

      if (curated) {
        const stored = await store.listInStockFeedProducts(source.network, source.idPrefix!);
        scope.previous = stored.map((row) => row.external_id);
        const storedIds = new Set(scope.previous);

        const refresh = rows.filter((row) => storedIds.has(row.external_id)).map(toRefreshRow);
        const stillInStock = refresh.filter((row) => row.in_stock !== false).length;
        const { selected, stats: curationStats } = curateNewProducts(
          rows.filter((row) => !storedIds.has(row.external_id)),
          source.curation!,
          { count: stillInStock, names: stored.map((row) => row.name) },
        );
        stats.curation = curationStats;
        stats.refreshed = refresh.length;

        if (!dryRun) {
          if (selected.length > 0) await store.upsertMany(selected);
          if (refresh.length > 0) await store.upsertMany(refresh as ProductUpsert[]);
        }
        stats.upserted = dryRun ? 0 : selected.length;
        log(
          `Feed ${label}: parsed ${stats.parsed}, valid ${stats.accepted}, in catalog ${stillInStock}, ` +
            `gift candidates ${curationStats.kept}, new ${curationStats.selected}${dryRun ? " (dry run)" : ""}`,
        );
      } else {
        if (!dryRun && rows.length > 0) await store.upsertMany(rows);
        stats.upserted = dryRun ? 0 : rows.length;
        log(`Feed ${label}: parsed ${stats.parsed}, accepted ${stats.accepted}`);
      }
    } catch (error) {
      stats.status = "failed";
      stats.error = errorMessage(error);
      scope.failed = true;
      log(`Feed ${label}: FAILED – ${stats.error}`);
    }
  }

  const networks: NetworkStats[] = [];
  for (const scope of scopes.values()) {
    const stats: NetworkStats = { network: scope.label, previouslyInStock: 0, seen: scope.seen.size, markedOutOfStock: 0 };
    networks.push(stats);

    if (scope.failed) {
      stats.skippedReason = "a feed for this scope failed";
      continue;
    }
    if (scope.seen.size === 0) {
      stats.skippedReason = "no in-stock products in feed";
      continue;
    }

    try {
      const previous = scope.previous ?? (await store.listInStockExternalIds(scope.network));
      stats.previouslyInStock = previous.length;

      if (previous.length >= MIN_PREVIOUS_FOR_RATIO_CHECK && scope.seen.size < previous.length * MIN_SEEN_RATIO) {
        stats.skippedReason = `feed has only ${scope.seen.size} of ${previous.length} in-stock products (safety check)`;
        continue;
      }

      const missing = previous.filter((externalId) => !scope.seen.has(externalId));
      if (!dryRun && missing.length > 0) await store.markOutOfStock(scope.network, missing);
      stats.markedOutOfStock = missing.length;
    } catch (error) {
      stats.skippedReason = `stale check failed: ${errorMessage(error)}`;
    }
  }

  const sum = (pick: (feed: FeedStats) => number) => feeds.reduce((total, feed) => total + pick(feed), 0);
  return {
    startedAt: new Date(started).toISOString(),
    durationMs: Date.now() - started,
    dryRun,
    feeds,
    networks,
    totals: {
      feeds: feeds.length,
      failedFeeds: feeds.filter((feed) => feed.status === "failed").length,
      parsed: sum((feed) => feed.parsed),
      accepted: sum((feed) => feed.accepted),
      rejected: sum((feed) => Object.values(feed.rejected).reduce((a, b) => a + b, 0)),
      upserted: sum((feed) => feed.upserted),
      markedOutOfStock: networks.reduce((total, network) => total + network.markedOutOfStock, 0),
    },
  };
}
