/**
 * Database service: one repository per table.
 * Implementations: Supabase (impl/db-real.ts) and a demo JSON file (impl/db-demo.ts).
 * The rest of the code uses only this interface via getRepos().
 * Shared with Node scripts: relative imports with `.ts` extensions only.
 */
import type { PoolCoverageRow as PoolCoverageRowType } from "../catalog-build/coverage.ts";
import type {
  AiUsageRow,
  FeedbackRow,
  ProductStatsRow,
  AllowedShopRow,
  CatalogRunRow,
  ShopTier,
  CatalogCheckRunRow,
  ClickRow,
  GuideProductRow,
  Insert,
  Json,
  ProductRow,
  PurchaseRow,
  QuizStartRow,
  RecommendPoolRow,
  ResultRow,
  SubscriberRow,
  Update,
  WarmResultRow,
} from "../db.ts";
import type { CrawledProduct, KnownProducts } from "../crawl/run.ts";
import type { ProductUpsert } from "../feeds/normalize.ts";
import type { DirectProductRow } from "../search/core.ts";
import { isRealService } from "../mode.ts";
import { createDemoRepos } from "./impl/db-demo.ts";
import { createRealRepos } from "./impl/db-real.ts";

export type ProductCandidateQuery = {
  minPrice: number;
  maxPrice: number;
  /** When set, products must share at least one of these tags. */
  anyOfTags?: readonly string[];
  /** Products with any of these tags are excluded. */
  noneOfTags?: readonly string[];
  /** Product recipient code(s): products for other recipients are left out (an empty list fits everyone). */
  recipient?: string | readonly string[];
  /** Exact category match (used for out-of-stock replacements). */
  category?: string;
  /** Product IDs to leave out. */
  excludeIds?: readonly string[];
  /** Pool strict mode: only status 'active' products checked within this many days. */
  freshWithinDays?: number;
  limit: number;
};

export type RecommendPoolQuery = {
  minPrice: number;
  maxPrice: number;
  /** Products with one of these tags come first, so a large pool does not push the wanted interests out of the limit. */
  tags?: readonly string[];
  /** Quiz recipient: the pool also counts clicks of results for this recipient (bestsellers fallback). */
  recipient?: string;
  /** Only products whose page was checked within this many days (the paid search: 3). */
  freshWithinDays?: number;
  /** Affiliate network hosts allowed besides allowed_shops (lib/outbound.ts affiliateNetworkDomains()). */
  networkDomains: readonly string[];
  limit: number;
  /**
   * What the quiz asks for. With it the database applies the hard filters itself, ranks by tags and returns at most
   * 200 candidates (recommend_candidates); without it, the whole pool up to `limit` (recommend_pool).
   */
  ranking?: PoolRanking;
};

export type PoolRanking = {
  interests: readonly string[];
  lifestyleInterests: readonly string[];
  related: readonly string[];
  avoid: readonly string[];
  recipients: readonly string[];
  styles: readonly string[];
  occasions: readonly string[];
  gender: string;
  age: number | null;
  /** Gift for someone under 18: the database narrows the candidates to children's products. */
  childAge?: number | null;
  lifestyle: string | null;
  giftType: string | null;
  /** Lower end of the budget range: cheaper products rank after the ones inside it. */
  rangeLow: number;
  excludeIds?: readonly string[];
};

export type ProductsRepo = {
  upsertMany(rows: ProductUpsert[]): Promise<void>;
  listInStockExternalIds(network: string): Promise<string[]>;
  /** In-stock products of one feed (external id starts with idPrefix), for the curated feed import. */
  listInStockFeedProducts(network: string, idPrefix: string): Promise<{ external_id: string; name: string }[]>;
  markOutOfStock(network: string, externalIds: string[]): Promise<void>;
  /** In-stock products matching the query, highest price first (never ordered by commission; fit is ranked in code). */
  findCandidates(query: ProductCandidateQuery): Promise<ProductRow[]>;
  getByIds(ids: readonly string[]): Promise<ProductRow[]>;
  /** The single query of the free algorithm: hard filters (and a first ranking) in SQL, the scoring runs in code. */
  recommendPool(query: RecommendPoolQuery): Promise<RecommendPoolRow[]>;
  getById(id: string): Promise<ProductRow | null>;
  /**
   * Saves products found by the web search (network "direct", commission_rate 0). One row per product
   * address: the same address updates price, check time and stock instead of creating a duplicate.
   */
  saveDirect(rows: DirectProductInput[]): Promise<ProductRow[]>;
};

export type DirectProductInput = DirectProductRow;

export type ResultStatsRow = Pick<ResultRow, "id" | "created_at" | "price_variant" | "paid_status" | "source" | "free_source" | "is_test" | "experiment">;

export type ResultsRepo = {
  create(row: Insert<"results">): Promise<ResultRow>;
  getById(id: string): Promise<ResultRow | null>;
  /** Several results in one query (never one query per id). */
  getByIds(ids: readonly string[]): Promise<ResultRow[]>;
  update(id: string, patch: Update<"results">): Promise<void>;
  /**
   * Atomically moves paid_status from "none" to "pending". Returns false when the result
   * was already paid (or is being paid), so one result can never be paid twice.
   */
  claimPayment(id: string): Promise<boolean>;
  /**
   * Atomic "pending"/"searching" -> "none" (paid results cleared) for a failed pack search. False when the search is
   * no longer in progress (already released, finished or refunded): a second failure report must not give a credit again.
   */
  releasePayment(id: string): Promise<boolean>;
  /** A ready web-search result with this quiz hash created at or after `since` (result memory). */
  findCachedByHash(hash: string, since: string): Promise<ResultRow | null>;
  /** Admin stats: results created at or after `since`. */
  listForStats(since: string): Promise<ResultStatsRow[]>;
};

export type ClicksRepo = {
  create(row: Insert<"clicks">): Promise<ClickRow>;
  /** Admin stats. */
  listSince(since: string): Promise<ClickRow[]>;
};

export type QuizStartsRepo = {
  create(row: Insert<"quiz_starts">): Promise<void>;
  /** Admin stats. */
  listSince(since: string): Promise<QuizStartRow[]>;
};

export type PurchasesRepo = {
  /** Inserts unless a purchase with the same stripe_session_id exists (idempotent webhooks). */
  createIfNew(row: Insert<"purchases">): Promise<{ purchase: PurchaseRow; created: boolean }>;
  getById(id: string): Promise<PurchaseRow | null>;
  getBySessionId(stripeSessionId: string): Promise<PurchaseRow | null>;
  /** Pack lookup by its secret code (cookie / pack link). */
  getByPackCode(code: string): Promise<PurchaseRow | null>;
  /** Atomically uses one search of a paid pack. False when none is left. */
  consumeSearch(id: string): Promise<boolean>;
  /** Gives one search back (e.g. the search found too few verified products). */
  restoreSearch(id: string): Promise<void>;
  update(id: string, patch: Update<"purchases">): Promise<void>;
  listByResult(resultId: string): Promise<PurchaseRow[]>;
  /** Admin stats. */
  listSince(since: string): Promise<PurchaseRow[]>;
};

export type SubscribersRepo = {
  upsertByEmail(row: Insert<"subscribers">): Promise<SubscriberRow>;
  getByEmail(email: string): Promise<SubscriberRow | null>;
  updateByEmail(email: string, patch: Update<"subscribers">): Promise<void>;
  /** Unsubscribe: removes the record entirely. Returns false when nothing was deleted. */
  deleteByEmail(email: string): Promise<boolean>;
  /** Housekeeping: drops sign-ups that were never confirmed. Returns the number removed. */
  deleteUnconfirmedOlderThan(isoDate: string): Promise<number>;
};

export type AllowedShopsRepo = {
  listActive(): Promise<AllowedShopRow[]>;
};

export type FeedbackRepo = {
  /** One vote per product of a result: a second vote replaces the first. is_test is set by the implementation. */
  upsert(row: Pick<FeedbackRow, "result_id" | "product_id" | "vote" | "reason">): Promise<void>;
  /** For the admin panel. */
  listSince(since: string): Promise<FeedbackRow[]>;
};

/** product_stats with the product's name and shop, for the admin panel. */
export type ProductStatsView = ProductStatsRow & { name: string; merchant: string };

export type ProductStatsRepo = {
  /** Products shown at least `minImpressions` times (admin tiles "Najlepsze / Najgorsze produkty"). */
  listShown(minImpressions: number): Promise<ProductStatsView[]>;
};

export type AiUsageRepo = {
  createMany(rows: Insert<"ai_usage">[]): Promise<void>;
  /** For the admin panel. */
  listSince(since: string): Promise<AiUsageRow[]>;
};

export type RateLimitsRepo = {
  /** Atomically consumes one unit; false when the limit is reached. */
  consume(key: string, windowStart: string, limit: number): Promise<boolean>;
  /** Current count of one window (0 when there is no row). Does not consume. */
  peek(key: string, windowStart: string): Promise<number>;
  /** Removes every window of the key (e.g. a successful admin login clears the failed attempts). */
  reset(key: string): Promise<void>;
  /** The newest window_start stored for the key, or null. */
  latestWindowStart(key: string): Promise<string | null>;
  /** Housekeeping: removes old windows. Returns the number removed. */
  deleteOlderThan(isoDate: string): Promise<number>;
};

/** A product of a gift guide with the reason written for that guide. */
export type GuideProduct = {
  position: number;
  reason: string;
  refreshedAt: string;
  product: ProductRow;
};

export type GuidesRepo = {
  /** In-stock products of one guide in display order (empty when the guide was never refreshed). */
  listProducts(slug: string): Promise<GuideProduct[]>;
  /** Replaces all products of a guide at once (the weekly refresh). */
  replaceProducts(slug: string, rows: Pick<GuideProductRow, "product_id" | "position" | "reason">[]): Promise<void>;
};

/** A product the weekly check looks at: in stock, and found by the web search (direct) or used in a guide. */
export type CheckableProduct = Pick<
  ProductRow,
  "id" | "name" | "url" | "affiliate_url" | "price_pln" | "network" | "category" | "failed_checks" | "in_stock" | "status" | "last_check_at"
>;

export type ProductCheckPatch = {
  price_pln?: number;
  price_checked?: number;
  checked_at?: string;
  in_stock?: boolean;
  status?: ProductRow["status"];
  final_url?: string;
  failed_checks: number;
  last_check_at: string;
  last_check_result: string;
};

/** A product found and verified by the nightly AI top-up (lib/catalog-build), saved as network "direct". */
export type BuiltProductInput = {
  external_id: string;
  merchant: string;
  name: string;
  price_pln: number;
  category: string;
  tags: string[];
  recipients: string[];
  gift_types: string[];
  lifestyles: string[];
  url: string;
  final_url: string;
  checked_at: string;
};

/** A product as catalog:tag sees it (rec tags not set yet). */
export type RecTagSource = Pick<
  ProductRow,
  "id" | "name" | "category" | "price_pln" | "merchant" | "tags" | "recipients" | "gift_types" | "lifestyles" | "network"
>;

export type RecTagPatch = {
  rec_tags: Json;
  age_min: number | null;
  age_max: number | null;
  gender: "any" | "f" | "m";
  tagged_at: string;
};

export type ProductTagPatch = { tags: string[]; recipients: string[]; gift_types: string[]; lifestyles: string[] };

export type { PoolCoverageRow } from "../catalog-build/coverage.ts";

/** Product pool: checks of links and prices (lib/catalog-check, no AI) and the nightly top-up (lib/catalog-build). */
export type CatalogRepo = {
  listCheckable(): Promise<CheckableProduct[]>;
  /** Writes the outcome of one check; `history` (old and new price) is stored when the price moved by more than 20 %. */
  applyCheck(productId: string, patch: ProductCheckPatch, history?: { old_price: number; new_price: number }): Promise<void>;
  createRun(startedBy: CatalogCheckRunRow["started_by"], kind?: CatalogCheckRunRow["kind"]): Promise<CatalogCheckRunRow>;
  getRun(id: string): Promise<CatalogCheckRunRow | null>;
  updateRun(id: string, patch: Partial<CatalogCheckRunRow>): Promise<void>;
  recentRuns(limit: number): Promise<CatalogCheckRunRow[]>;
  /** Admin: products in stock and not in stock. */
  countProducts(): Promise<{ available: number; unavailable: number }>;
  /** The pool_coverage view: active fresh products per category x price band x recipient. */
  poolCoverage(): Promise<PoolCoverageRowType[]>;
  /** Products per status (demo rows left out). */
  poolStatusCounts(): Promise<Partial<Record<ProductRow["status"], number>>>;
  /** Recipient and budget of the results since a date: which pool cells people actually need. */
  demandSince(isoDate: string): Promise<{ recipient: string | null; budget_pln: number | null; interests?: string[] }[]>;
  /** Saves verified top-up products (status active, source catalog_build); the same address updates the row. */
  saveBuilt(rows: BuiltProductInput[]): Promise<number>;
  /** Products in the pool without tags or gift types, for catalog:tag. */
  listUntagged(limit: number): Promise<Pick<ProductRow, "id" | "name" | "category" | "price_pln" | "merchant">[]>;
  updateTags(productId: string, patch: ProductTagPatch): Promise<void>;
  /** In-stock products without recommendation tags (tagged_at null), for catalog:tag. */
  listForRecTagging(limit: number): Promise<RecTagSource[]>;
  saveRecTags(productId: string, patch: RecTagPatch): Promise<void>;
  /** Ready results of the warmed-up combinations: replaces the rows of the given combinations. */
  saveWarmResults(rows: WarmResultRow[]): Promise<void>;
  /**
   * A healthy, not expired ready result for this recipient and budget whose interest is one of the quiz's interests
   * (the first matching interest in the quiz's order wins).
   */
  findWarmResult(recipient: string, budget: number, interests: readonly string[]): Promise<WarmResultRow | null>;
  listWarmResults(): Promise<WarmResultRow[]>;
};


/** A shop from seeds/shops.ts. */
export type ShopSeedInput = { domain: string; name: string; tier: ShopTier; categories: string[]; sitemap?: string };

/** What `npm run shops:probe` learned about a shop. */
export type ShopProbePatch = {
  crawl_ok: boolean;
  crawl_rate: number;
  has_jsonld: boolean;
  sitemap_url: string | null;
  product_url_pattern: string | null;
  probe_note: string;
  last_probe_at: string;
  /** A shop that cannot be crawled is not offered either: only probe-approved seed shops become active. */
  active?: boolean;
  /** Set when the sitemap changed: the crawl starts from the beginning. */
  crawl_cursor?: null;
};

/** A crawled product waiting for tags (rule tagging, lib/catalog/tag-rules.ts). */
export type RuleTagSource = Pick<
  ProductRow,
  "id" | "name" | "description" | "category" | "price_pln" | "merchant" | "tags" | "recipients" | "status" | "tagged_at"
> & { crawl_category: string | null; shop_domain: string | null };

export type RuleTagPatch = {
  id: string;
  tags: string[];
  recipients: string[];
  category: string | null;
  rec_tags: Json;
  age_min: number | null;
  age_max: number | null;
  gender: "any" | "f" | "m";
  /** active when at least one interest tag was found, pending when none. */
  status: "active" | "pending";
  tagged_at: string;
};

/** What coverage:report needs of a product. */
export type CoverageProductRow = Pick<
  ProductRow,
  "id" | "name" | "price_pln" | "tags" | "recipients" | "merchant" | "status" | "network" | "category" | "last_check_at"
> & { shop_domain: string | null; age_min?: number | null; age_max?: number | null };

/** The crawl-based catalog (lib/crawl, lib/catalog): shop list, probe, crawl, rule tagging, coverage, run log. */
export type CrawlRepo = {
  /** Copies seeds/shops.ts into allowed_shops: new shops start inactive until a probe approves them; known ones keep their state. */
  syncShopSeeds(seeds: ShopSeedInput[]): Promise<{ inserted: number; updated: number }>;
  /** Every shop (also inactive ones), least recently crawled first. */
  listShops(): Promise<AllowedShopRow[]>;
  saveProbe(shopId: string, patch: ShopProbePatch): Promise<void>;
  loadKnown(domain: string): Promise<KnownProducts>;
  upsertCrawled(rows: CrawledProduct[]): Promise<void>;
  saveCursor(shopId: string, cursor: string | null, crawledAt: string): Promise<void>;
  /** Crawled products to tag: those never tagged or waiting (pending); `all` re-tags every active/pending crawled product. */
  listForRuleTagging(options: { all: boolean; limit?: number }): Promise<RuleTagSource[]>;
  saveRuleTags(patches: RuleTagPatch[]): Promise<void>;
  /** Active products and the shops they come from: the numbers of the paid offer. */
  catalogStats(): Promise<{ products: number; shops: number }>;
  /** Every product that is not demo, for the coverage report. */
  listForCoverage(): Promise<CoverageProductRow[]>;
  createRun(kind: CatalogRunRow["kind"]): Promise<CatalogRunRow>;
  finishRun(id: string, patch: Partial<Pick<CatalogRunRow, "status" | "added" | "updated" | "rejected" | "minutes" | "details">>): Promise<void>;
};

/** Description words the dictionary did not recognize (lib/recommend/keywords.ts), counted. */
export type UnknownKeywordsRepo = {
  record(words: readonly string[]): Promise<void>;
};

export type Repos = {
  catalog: CatalogRepo;
  crawl: CrawlRepo;
  guides: GuidesRepo;
  results: ResultsRepo;
  products: ProductsRepo;
  clicks: ClicksRepo;
  purchases: PurchasesRepo;
  subscribers: SubscribersRepo;
  allowedShops: AllowedShopsRepo;
  aiUsage: AiUsageRepo;
  feedback: FeedbackRepo;
  productStats: ProductStatsRepo;
  rateLimits: RateLimitsRepo;
  quizStarts: QuizStartsRepo;
  unknownKeywords: UnknownKeywordsRepo;
};

let repos: Repos | undefined;

export function getRepos(): Repos {
  if (typeof window !== "undefined") throw new Error("Database repositories are server-only");
  repos ??= isRealService("db") ? createRealRepos() : createDemoRepos();
  return repos;
}
