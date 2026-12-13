/**
 * Database row types. They mirror supabase/migrations and are shared by both
 * implementations of the db service (lib/services/db.ts): Supabase and the demo JSON file.
 * Once the project is linked you can replace them with `supabase gen types typescript`.
 * Type-only module: safe to import from Node scripts.
 */

// ---------------------------------------------------------------------------
// Shared value types
// ---------------------------------------------------------------------------

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

/** Price in grosze (499 = 4.99 PLN). On purchases: the amount actually charged. */
export type PriceVariant = number;
/** Paid offers: one web search, a pack of 10 searches (10 recipients), or the legacy pack of 8. */
export type PurchaseOffer = "single" | "pack10" | "pack8";
export type PaidStatus = "none" | "pending" | "searching" | "ready" | "refunded";
/** Outbound click sources. "free"/"web" are legacy values; new clicks use free-web, paid-web, catalog (or share). */
export type ClickSource = "free" | "web" | "share" | "free-web" | "paid-web" | "catalog";
/** Free result state: "searching" while the web search runs in the background. */
export type SearchStatus = "searching" | "ready";
/** Where the free picks came from. */
/** warm = ready top 5 of a warmed-up quiz combination (warm_results), no AI. */
/** algo / algo_kw / ai_pick = the free algorithm-first paths; ai_fallback, ai_budget, ai_limit = ai_pick answered by the algorithm. */
export type FreeSource =
  | "web" | "cache" | "catalog" | "catalog_budget" | "catalog_device" | "catalog_fallback" | "warm"
  | "algo" | "algo_kw" | "ai_pick" | "ai_fallback" | "ai_budget" | "ai_limit";
/** Which free path made a result (lib/recommend): no AI (algo, algo_kw), one Haiku call (ai_pick), or paid. */
export type ResultPath = "algo" | "algo_kw" | "ai_pick" | "paid";
export type PurchaseStatus = "paid" | "refunded";
export type AiUsageStep = "profile" | "picks" | "web_search" | "dedications" | "free_web_search" | "catalog_build" | "catalog_tag" | "free_pick";
/** "review": 3+ "poor quality" reports (refresh_product_stats): out of results until a person decides. */
export type ProductStatus = "active" | "pending" | "out_of_stock" | "broken" | "review";
export type ProductSource = "catalog_build" | "feed" | "web_search" | "manual" | "crawl";

// ---------------------------------------------------------------------------
// Row types
// ---------------------------------------------------------------------------

export type ProductRow = {
  id: string;
  network: string;
  merchant: string;
  external_id: string;
  name: string;
  description: string | null;
  /** numeric is returned as number by PostgREST */
  price_pln: number;
  category: string | null;
  tags: string[];
  image_url: string | null;
  affiliate_url: string;
  commission_rate: number | null;
  in_stock: boolean;
  updated_at: string;
  /** Plain product page address (products found on the web). affiliate_url is where /go leads. */
  url: string | null;
  /** When price and availability were last checked on the shop's page (web products). */
  checked_at: string | null;
  /** Consecutive failed checks (timeout, 5xx, block); 2 in a row take the product out of stock. */
  failed_checks: number;
  last_check_at: string | null;
  /** Result of the last check (see supabase/migrations/20261126000000_catalog_check.sql). */
  last_check_result: string | null;
  /**
   * Pool status (supabase/migrations/20261129000000_product_pool.sql). In the database a trigger keeps
   * in_stock = status in ('active', 'pending'); code that writes one of them should write both.
   */
  status: ProductStatus;
  source: ProductSource;
  /** Price read from the shop page in the last successful check. */
  price_checked: number | null;
  /** Address after redirects in the last check. */
  final_url: string | null;
  /** Crawled products (source "crawl", migration 20261203000000): brand, the shop's breadcrumb path, the shop's domain, normalized name. */
  brand?: string | null;
  crawl_category?: string | null;
  shop_domain?: string | null;
  name_key?: string | null;
  /**
   * Quiz answers the product fits (codes from lib/quiz/schema.ts, see
   * supabase/migrations/20261128000000_product_quiz_fit.sql). Empty or missing = fits any answer.
   * recipients excludes other recipients ("none" = children's item, never shown); the other two only rank.
   */
  recipients?: string[];
  gift_types?: string[];
  lifestyles?: string[];
  /**
   * Recommendation tags of the free algorithm path (supabase/migrations/20261202000000_product_rec_tags.sql):
   * { recipients, interests, styles, occasions } with values from lib/recommend/taxonomy.ts. tagged_at null = not tagged.
   */
  rec_tags?: Json;
  age_min?: number | null;
  age_max?: number | null;
  gender?: "any" | "f" | "m";
  tagged_at?: string | null;
};

/** Ready result of a warmed-up quiz combination (supabase/migrations/20261130020000_warm_results.sql). */
export type WarmResultRow = {
  combo_key: string;
  recipient: string;
  budget: number;
  interest: string;
  product_ids: string[];
  /** product id -> template reason */
  reasons: Record<string, string>;
  summary: string | null;
  candidates: number;
  categories: number;
  healthy: boolean;
  refreshed_at: string;
  expires_at: string;
};

export type PriceHistoryRow = {
  id: string;
  product_id: string;
  old_price: number;
  new_price: number;
  checked_at: string;
};

export type CatalogCheckRunRow = {
  id: string;
  started_by: "cron" | "manual";
  started_at: string;
  finished_at: string | null;
  status: "running" | "completed" | "partial" | "failed";
  total: number;
  processed: number;
  cursor: string | null;
  ok: number;
  price_changes: number;
  became_unavailable: number;
  skipped_robots: number;
  unverified: number;
  errors: number;
  /** { "shop.pl": { "timeout": 2 } } */
  failures: Record<string, Record<string, number>>;
  guides_incomplete: string[];
  /** check = one verification run; nightly = the whole night (verify + AI top-up + tags). */
  kind: "check" | "nightly" | "warmup";
  /** Products the AI top-up added to the pool. */
  added: number;
  ai_cost_usd: number;
  /** Nightly report details: verifyRunId, cells, budgetExceeded, pool counts. */
  details: Record<string, unknown>;
};

export type ResultRow = {
  id: string;
  created_at: string;
  recipient: string | null;
  budget_pln: number | null;
  occasion: string | null;
  answers: Json;
  style_profile: string | null;
  tags: string[];
  avoid: string[];
  product_ids: string[];
  reasons: Json;
  ref_code: string | null;
  price_variant: PriceVariant | null;
  paid_status: PaidStatus;
  web_picks: Json | null;
  dedications: Json | null;
  /** utm_source or "ref:<ref_code>" (see lib/attribution.ts). */
  source: string | null;
  /** 2–3 sentences: which pick fits best and why. */
  pick_summary: string | null;
  search_status: SearchStatus;
  free_source: FreeSource | null;
  /** Salted hash of the quiz answers (no photo). Set on results that came from a web search. */
  quiz_hash: string | null;
  search_started_at: string | null;
  /** Free path of this result (null on results from before the algorithm-first path). */
  path?: ResultPath | null;
  /** A/B variant the result was made in, "<experiment>:<variant>" (lib/experiments.ts). */
  experiment?: string | null;
  /** Test traffic (lib/mode.ts isTestTraffic): left out of the /admin statistics. */
  is_test?: boolean;
};

/** One row of the recommend_pool() function (supabase/migrations/20261202010000_recommend_pool.sql). */
export type RecommendPoolRow = Pick<
  ProductRow,
  "id" | "name" | "price_pln" | "merchant" | "category" | "tags" | "network" | "status" | "affiliate_url"
> & {
  recipients: string[] | null;
  gift_types: string[] | null;
  lifestyles: string[] | null;
  rec_tags: Json | null;
  age_min: number | null;
  age_max: number | null;
  gender: string | null;
  tagged_at: string | null;
  clicks_30d: number;
  /** Tier of the product's shop (allowed_shops.tier); null for affiliate network hosts. */
  shop_tier?: ShopTier | null;
  /** Clicks in 30 days on results for the same recipient (when the query named one). */
  clicks_recipient_30d?: number;
  /** product_stats (refreshed nightly): free results that showed it, clicks, thumbs. Absent = 0. */
  impressions?: number;
  stat_clicks?: number;
  thumbs_up?: number;
  thumbs_down?: number;
};

export type QuizStartRow = {
  id: string;
  created_at: string;
  source: string | null;
};

export type AllowedShopRow = {
  id: string;
  domain: string;
  name: string;
  active: boolean;
  has_affiliate: boolean;
  /** Contains a `{url}` placeholder for the product URL. */
  deeplink_template: string | null;
  network: string | null;
  /** false = the AI web search must not search or fetch this shop (it blocks fetches); links to it still work. */
  web_search: boolean;
  /** Crawl fields (migration 20261203000000_catalog_crawl.sql), filled by `npm run shops:probe`. Optional: older rows/fixtures have none. */
  crawl_ok?: boolean;
  /** Share (0..1) of the 5 sample pages with a usable price. */
  crawl_rate?: number | null;
  has_jsonld?: boolean;
  sitemap_url?: string | null;
  /** Source text of a RegExp matching product page URLs. */
  product_url_pattern?: string | null;
  crawl_cursor?: string | null;
  /** Quiz interests (ALLOWED_TAGS) the shop is a source for. */
  categories?: string[];
  tier?: ShopTier;
  last_probe_at?: string | null;
  last_crawl_at?: string | null;
  probe_note?: string | null;
};

export type ShopTier = "general" | "category" | "niche";

/** One run of the catalog workflow (migration 20261203000000_catalog_crawl.sql). */
export type CatalogRunRow = {
  id: string;
  kind: "probe" | "crawl" | "tag" | "verify" | "coverage" | "all";
  started_at: string;
  finished_at: string | null;
  status: "running" | "completed" | "partial" | "failed";
  added: number;
  updated: number;
  rejected: number;
  minutes: number;
  details: Json;
};

export type ClickRow = {
  id: string;
  created_at: string;
  result_id: string | null;
  product_id: string | null;
  url: string;
  source: ClickSource;
  /** Where the link was shown when it is not the site itself: "email" or "pdf" (utm_source of the /go link). */
  utm_source?: string | null;
  /** Test traffic (lib/mode.ts isTestTraffic): left out of the /admin statistics. */
  is_test?: boolean;
};

export type PurchaseRow = {
  id: string;
  created_at: string;
  result_id: string | null;
  stripe_session_id: string;
  payment_intent_id: string | null;
  amount_pln: number;
  price_variant: PriceVariant;
  status: PurchaseStatus;
  offer: PurchaseOffer;
  searches_total: number;
  /** Searches still available to use on other results (the first one is used at purchase). */
  searches_left: number;
  /** Secret pack code (packs only), derived from the Stripe session. */
  pack_code: string | null;
  /** Test traffic (lib/mode.ts isTestTraffic): left out of the /admin statistics. */
  is_test?: boolean;
};

export type GuideProductRow = {
  guide_slug: string;
  product_id: string;
  position: number;
  /** Short "why this is a good choice", written for this guide. */
  reason: string;
  refreshed_at: string;
};

export type SubscriberRow = {
  id: string;
  email: string;
  consent_at: string;
  confirmed_at: string | null;
  occasions: string[];
  /** Where the consent was given (e.g. "results_email"); null for sign-ups from the form. */
  source?: string | null;
};

export type RateLimitRow = {
  key: string;
  window_start: string;
  count: number;
};

export type AiUsageRow = {
  id: string;
  created_at: string;
  result_id: string | null;
  step: AiUsageStep;
  model: string;
  input_tokens: number;
  output_tokens: number;
  web_searches: number;
  web_fetches: number;
  /** Exact cost summed per request (null on rows written before it existed). */
  cost_usd: number | null;
  path?: ResultPath | null;
  /** Test traffic (lib/mode.ts isTestTraffic): left out of the /admin statistics. */
  is_test?: boolean;
};

// ---------------------------------------------------------------------------
// Database type in the shape supabase-js expects
// ---------------------------------------------------------------------------

/** Makes columns with a database default optional on insert. */
type WithDefaults<Row, DefaultKeys extends keyof Row> = Omit<Row, DefaultKeys> &
  Partial<Pick<Row, DefaultKeys>>;

type NullableKeys<Row> = {
  [K in keyof Row]-?: null extends Row[K] ? K : never;
}[keyof Row];

/** Reason codes of a "Nie to" vote (feedback.reason). */
export const FEEDBACK_REASONS = ["too_expensive", "not_their_style", "already_has", "poor_quality"] as const;
export type FeedbackReason = (typeof FEEDBACK_REASONS)[number];

/** One vote on one product of one result. No personal data. */
export type FeedbackRow = {
  id: string;
  created_at: string;
  result_id: string;
  product_id: string;
  vote: 1 | -1;
  reason: FeedbackReason | null;
  is_test: boolean;
};

/** Per product signals, rebuilt nightly from real traffic (refresh_product_stats). */
export type ProductStatsRow = {
  product_id: string;
  impressions: number;
  clicks: number;
  up: number;
  down: number;
  quality_reports: number;
  updated_at: string;
};

type TableDef<Row, DefaultKeys extends keyof Row> = {
  Row: Row;
  Insert: WithDefaults<Row, DefaultKeys | NullableKeys<Row>>;
  Update: Partial<Row>;
  Relationships: [];
};

export type Database = {
  public: {
    Tables: {
      products: TableDef<ProductRow, "id" | "tags" | "in_stock" | "updated_at" | "failed_checks" | "status" | "source" | "price_checked" | "final_url">;
      price_history: TableDef<PriceHistoryRow, "id" | "checked_at">;
      catalog_runs: TableDef<CatalogRunRow, "id" | "started_at" | "status" | "added" | "updated" | "rejected" | "minutes" | "details">;
      warm_results: TableDef<WarmResultRow, "product_ids" | "reasons" | "summary" | "candidates" | "categories" | "healthy" | "refreshed_at">;
      catalog_check_runs: TableDef<
        CatalogCheckRunRow,
        | "id"
        | "started_by"
        | "started_at"
        | "status"
        | "total"
        | "processed"
        | "ok"
        | "price_changes"
        | "became_unavailable"
        | "skipped_robots"
        | "unverified"
        | "errors"
        | "failures"
        | "guides_incomplete"
        | "kind"
        | "added"
        | "ai_cost_usd"
        | "details"
      >;
      results: TableDef<
        ResultRow,
        "id" | "created_at" | "answers" | "tags" | "avoid" | "product_ids" | "reasons" | "paid_status" | "search_status"
      >;
      quiz_starts: TableDef<QuizStartRow, "id" | "created_at">;
      feedback: TableDef<FeedbackRow, "id" | "created_at" | "is_test">;
      product_stats: TableDef<ProductStatsRow, "impressions" | "clicks" | "up" | "down" | "quality_reports" | "updated_at">;
      allowed_shops: TableDef<AllowedShopRow, "id" | "active" | "has_affiliate" | "web_search" | "crawl_ok" | "has_jsonld" | "categories" | "tier">;
      clicks: TableDef<ClickRow, "id" | "created_at">;
      purchases: TableDef<PurchaseRow, "id" | "created_at" | "status" | "offer" | "searches_total" | "searches_left">;
      subscribers: TableDef<SubscriberRow, "id" | "consent_at" | "occasions">;
      guide_products: TableDef<GuideProductRow, "refreshed_at">;
      rate_limits: TableDef<RateLimitRow, "count">;
      ai_usage: TableDef<
        AiUsageRow,
        "id" | "created_at" | "input_tokens" | "output_tokens" | "web_searches" | "web_fetches" | "cost_usd"
      >;
    };
    Views: Record<never, never>;
    Functions: {
      consume_rate_limit: {
        Args: { p_key: string; p_window_start: string; p_limit: number };
        Returns: boolean;
      };
      consume_pack_search: { Args: { p_id: string }; Returns: boolean };
      restore_pack_search: { Args: { p_id: string }; Returns: undefined };
      record_unknown_keywords: { Args: { p_words: string[] }; Returns: undefined };
      refresh_product_stats: { Args: Record<string, never>; Returns: undefined };
      recommend_candidates: {
        Args: { filters: Json };
        Returns: RecommendPoolRow[];
      };
      recommend_pool: {
        Args: { p_min_price: number; p_max_price: number; p_network_domains: string[]; p_limit?: number; p_tags?: string[]; p_recipient?: string; p_fresh_days?: number };
        Returns: RecommendPoolRow[];
      };
      catalog_stats: {
        Args: Record<never, never>;
        Returns: { products: number; shops: number }[];
      };
    };
    Enums: Record<never, never>;
    CompositeTypes: Record<never, never>;
  };
};

export type TableName = keyof Database["public"]["Tables"];
export type Row<T extends TableName> = Database["public"]["Tables"][T]["Row"];
export type Insert<T extends TableName> = Database["public"]["Tables"][T]["Insert"];
export type Update<T extends TableName> = Database["public"]["Tables"][T]["Update"];
