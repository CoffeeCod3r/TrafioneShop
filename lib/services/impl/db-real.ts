import type { CatalogCheckRunRow, ProductRow, ProductStatsRow, RecommendPoolRow, WarmResultRow } from "../../db.ts";
import { FRESH_DAYS_BY_NETWORK } from "../../catalog-build/coverage.ts";
import { isTestTraffic } from "../../mode.ts";
import type { CheckableProduct, PoolCoverageRow, RecommendPoolQuery, RecTagSource, Repos } from "../db.ts";
import { createPoolCache } from "./pool-cache.ts";
import { getSupabase } from "./supabase.ts";

const UPSERT_CHUNK = 500;
const PAGE_SIZE = 1000;
const UPDATE_CHUNK = 200;

function fail(action: string, error: { code?: string } | null): never {
  throw new Error(`${action} failed (${error?.code ?? "unknown"})`);
}

/** PostgREST: the column does not exist (yet), here subscribers.source before migration 20261208010000. */
const UNKNOWN_COLUMN = "PGRST204";

function withoutSource<T extends { source?: string | null }>(row: T): Omit<T, "source"> {
  const copy = { ...row };
  delete copy.source;
  return copy;
}

/** Postgres array literal. Values are ALLOWED_TAGS; quoting handles Polish characters. */
function pgArray(values: readonly string[]): string {
  return `{${values.map((value) => `"${value.replace(/["\\]/g, "")}"`).join(",")}}`;
}

/** One cache per server instance: the same filters within 10 minutes do not query the database again. */
const poolCache = createPoolCache<RecommendPoolRow[]>();

async function queryPool({ minPrice, maxPrice, networkDomains, limit, tags, recipient, freshWithinDays, ranking }: RecommendPoolQuery): Promise<RecommendPoolRow[]> {
  let response = ranking
    ? await getSupabase().rpc("recommend_candidates", {
        filters: {
          min_price: minPrice,
          max_price: maxPrice,
          range_low: ranking.rangeLow,
          network_domains: [...networkDomains],
          interests: [...ranking.interests],
          lifestyle_interests: [...ranking.lifestyleInterests],
          related: [...ranking.related],
          avoid: [...ranking.avoid],
          recipients: [...ranking.recipients],
          click_recipient: recipient ?? null,
          styles: [...ranking.styles],
          occasions: [...ranking.occasions],
          gender: ranking.gender,
          age: ranking.age,
          child_age: ranking.childAge ?? null,
          lifestyle: ranking.lifestyle,
          gift_type: ranking.giftType,
          exclude_ids: [...(ranking.excludeIds ?? [])],
          fresh_days: freshWithinDays ?? null,
        },
      })
    : null;
  // PGRST202 = the function does not exist (migration 20261207010000 not applied yet): the whole pool still works.
  if (!response || response.error?.code === "PGRST202") {
    response = await getSupabase().rpc("recommend_pool", {
      p_min_price: minPrice,
      p_max_price: maxPrice,
      p_network_domains: [...networkDomains],
      p_limit: limit,
      ...(tags && tags.length > 0 ? { p_tags: [...tags] } : {}),
      ...(recipient ? { p_recipient: recipient } : {}),
      ...(freshWithinDays ? { p_fresh_days: freshWithinDays } : {}),
    });
  }
  if (response.error) fail("Recommendation pool query", response.error);
  return (response.data ?? []).map((row) => ({
    ...row,
    price_pln: Number(row.price_pln),
    clicks_30d: Number(row.clicks_30d),
    clicks_recipient_30d: Number(row.clicks_recipient_30d ?? 0),
    impressions: Number(row.impressions ?? 0),
    stat_clicks: Number(row.stat_clicks ?? 0),
    thumbs_up: Number(row.thumbs_up ?? 0),
    thumbs_down: Number(row.thumbs_down ?? 0),
  }));
}

/** Fetches every row of a paginated query (PostgREST returns max 1000 rows per request). */
async function fetchAll<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { code?: string } | null }>, action: string): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await page(from, from + PAGE_SIZE - 1);
    if (error) fail(action, error);
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE_SIZE) return rows;
  }
}

/** Supabase implementation of the repositories (tables from supabase/migrations). */
export function createRealRepos(): Repos {
  const db = () => getSupabase();
  /** Views are not in the typed Database schema: read them through an untyped handle. */
  const views = () => getSupabase() as unknown as { from(view: string): ReturnType<ReturnType<typeof getSupabase>["from"]> };

  return {
    crawl: {
      async syncShopSeeds(seeds) {
        const { data: existing, error } = await db().from("allowed_shops").select("id, domain");
        if (error) fail("Loading shops", error);
        const byDomain = new Map(existing.map((row) => [row.domain, row.id]));
        let inserted = 0;
        let updated = 0;
        const fresh = seeds.filter((seed) => !byDomain.has(seed.domain));
        if (fresh.length > 0) {
          // New shops start inactive: the probe switches on those that can really be crawled.
          const { error: insertError } = await db()
            .from("allowed_shops")
            .insert(fresh.map((seed) => ({ domain: seed.domain, name: seed.name, tier: seed.tier, categories: seed.categories, sitemap_url: seed.sitemap ?? null, active: false, has_affiliate: false, deeplink_template: null, network: null })));
          if (insertError) fail("Saving shops", insertError);
          inserted = fresh.length;
        }
        for (const seed of seeds.filter((item) => byDomain.has(item.domain))) {
          const { error: updateError } = await db().from("allowed_shops").update({ name: seed.name, tier: seed.tier, categories: seed.categories }).eq("domain", seed.domain);
          if (updateError) fail("Updating shop", updateError);
          updated++;
        }
        return { inserted, updated };
      },
      async listShops() {
        const { data, error } = await db().from("allowed_shops").select("*").order("last_crawl_at", { ascending: true, nullsFirst: true }).order("domain");
        if (error) fail("Loading shops", error);
        return data;
      },
      async saveProbe(shopId, patch) {
        const { error } = await db().from("allowed_shops").update(patch).eq("id", shopId);
        if (error) fail("Saving probe", error);
      },
      async loadKnown(domain) {
        const rows = await fetchAll(
          (from, to) => db().from("products").select("external_id, name_key").eq("shop_domain", domain).eq("source", "crawl").order("external_id").range(from, to),
          "Loading known products",
        );
        return {
          externalIds: new Set(rows.map((row) => row.external_id)),
          nameKeys: new Set(rows.flatMap((row) => (row.name_key ? [row.name_key] : []))),
        };
      },
      async upsertCrawled(rows) {
        for (let from = 0; from < rows.length; from += UPSERT_CHUNK) {
          const chunk = rows.slice(from, from + UPSERT_CHUNK).map((row) => ({
            network: "direct",
            merchant: row.merchant,
            external_id: row.external_id,
            name: row.name,
            description: row.description,
            price_pln: row.price_pln,
            affiliate_url: row.url,
            url: row.url,
            final_url: row.url,
            commission_rate: 0,
            in_stock: true,
            status: "active" as const,
            source: "crawl" as const,
            failed_checks: 0,
            checked_at: row.checked_at,
            last_check_at: row.checked_at,
            last_check_result: "crawl",
            price_checked: row.price_pln,
            brand: row.brand,
            crawl_category: row.crawl_category,
            shop_domain: row.shop_domain,
            name_key: row.name_key,
          }));
          // Tags, recipients, category and rec_tags are not in the payload: an update keeps what the tagging step wrote.
          const { error } = await db().from("products").upsert(chunk, { onConflict: "network,external_id" });
          if (error) fail("Saving crawled products", error);
        }
      },
      async saveCursor(shopId, cursor, crawledAt) {
        const { error } = await db().from("allowed_shops").update({ crawl_cursor: cursor, last_crawl_at: crawledAt }).eq("id", shopId);
        if (error) fail("Saving crawl cursor", error);
      },
      async listForRuleTagging({ all, limit }) {
        const columns = "id, name, description, category, price_pln, merchant, tags, recipients, status, tagged_at, crawl_category, shop_domain";
        const rows = await fetchAll(
          (from, to) => {
            let query = db().from("products").select(columns).eq("source", "crawl").in("status", ["active", "pending"]);
            if (!all) query = query.or("tagged_at.is.null,status.eq.pending");
            return query.order("id").range(from, to);
          },
          "Loading products to tag",
        );
        return (limit ? rows.slice(0, limit) : rows) as never;
      },
      async saveRuleTags(patches) {
        for (let from = 0; from < patches.length; from += UPDATE_CHUNK) {
          await Promise.all(
            patches.slice(from, from + UPDATE_CHUNK).map(async ({ id, ...patch }) => {
              const { error } = await db().from("products").update(patch).eq("id", id);
              if (error) fail("Saving rule tags", error);
            }),
          );
        }
      },
      async listForCoverage() {
        const rows = await fetchAll(
          (from, to) =>
            db().from("products").select("id, name, price_pln, tags, recipients, merchant, status, network, category, last_check_at, shop_domain, age_min, age_max").neq("network", "demo").order("id").range(from, to),
          "Loading products for coverage",
        );
        return rows.map((row) => ({ ...row, price_pln: Number(row.price_pln) })) as never;
      },
      async catalogStats() {
        const { data, error } = await db().rpc("catalog_stats");
        if (error) fail("Catalog stats", error);
        return { products: Number(data?.[0]?.products ?? 0), shops: Number(data?.[0]?.shops ?? 0) };
      },
      async createRun(kind) {
        const { data, error } = await db().from("catalog_runs").insert({ kind }).select("*").single();
        if (error) fail("Creating catalog run", error);
        return data as never;
      },
      async finishRun(id, patch) {
        const { error } = await db().from("catalog_runs").update({ ...patch, finished_at: new Date().toISOString() }).eq("id", id);
        if (error) fail("Saving catalog run", error);
      },
    },

    catalog: {
      async listCheckable() {
        // Every product that is not gone (broken) and not a demo row; out_of_stock ones are checked again, they may
        // come back. Paged, because PostgREST returns at most 1000 rows per request.
        const columns = "id, name, url, affiliate_url, price_pln, network, category, failed_checks, in_stock, status, last_check_at";
        const page = 1000;
        const all: CheckableProduct[] = [];
        for (let from = 0; ; from += page) {
          const { data, error } = await db()
            .from("products")
            .select(columns)
            .neq("status", "broken")
            .neq("network", "demo")
            .order("id")
            .range(from, from + page - 1);
          if (error) fail("Loading products to check", error);
          all.push(...(data as CheckableProduct[]));
          if (data.length < page) break;
        }
        return all;
      },
      async applyCheck(productId, patch, history) {
        const { error } = await db().from("products").update(patch).eq("id", productId);
        if (error) fail("Saving product check", error);
        if (history) {
          const { error: historyError } = await db().from("price_history").insert({ product_id: productId, ...history });
          if (historyError) fail("Saving price history", historyError);
        }
      },
      async createRun(startedBy, kind = "check") {
        const { data, error } = await db().from("catalog_check_runs").insert({ started_by: startedBy, kind }).select("*").single();
        if (error) fail("Creating check run", error);
        return data as CatalogCheckRunRow;
      },
      async getRun(id) {
        const { data, error } = await db().from("catalog_check_runs").select("*").eq("id", id).maybeSingle();
        if (error) fail("Loading check run", error);
        return data as CatalogCheckRunRow | null;
      },
      async updateRun(id, patch) {
        const { error } = await db().from("catalog_check_runs").update(patch).eq("id", id);
        if (error) fail("Updating check run", error);
      },
      async recentRuns(limit) {
        const { data, error } = await db().from("catalog_check_runs").select("*").order("started_at", { ascending: false }).limit(limit);
        if (error) fail("Loading check runs", error);
        return data as CatalogCheckRunRow[];
      },
      async countProducts() {
        const available = await db().from("products").select("id", { count: "exact", head: true }).eq("in_stock", true);
        const unavailable = await db().from("products").select("id", { count: "exact", head: true }).eq("in_stock", false);
        if (available.error) fail("Counting products", available.error);
        if (unavailable.error) fail("Counting products", unavailable.error);
        return { available: available.count ?? 0, unavailable: unavailable.count ?? 0 };
      },
      async poolCoverage() {
        const { data, error } = await views().from("pool_coverage").select("*").order("category").order("band_order").order("recipient");
        if (error) fail("Loading pool coverage", error);
        return ((data ?? []) as PoolCoverageRow[]).map((row) => ({ ...row, active: Number(row.active) }));
      },
      async poolStatusCounts() {
        const { data, error } = await views().from("pool_status_counts").select("*");
        if (error) fail("Loading pool counts", error);
        return Object.fromEntries(((data ?? []) as { status: string; products: number }[]).map((row) => [row.status, Number(row.products)]));
      },
      async demandSince(isoDate) {
        const { data, error } = await db().from("results").select("recipient, budget_pln, answers").gte("created_at", isoDate).limit(5000);
        if (error) fail("Loading demand", error);
        return data.map((row) => ({
          recipient: row.recipient,
          budget_pln: row.budget_pln,
          interests: ((row.answers as { interests?: string[] } | null)?.interests ?? []).slice(0, 5),
        }));
      },
      async saveBuilt(rows) {
        if (rows.length === 0) return 0;
        const { data, error } = await db()
          .from("products")
          .upsert(
            rows.map((row) => ({
              ...row,
              network: "direct",
              description: null,
              image_url: null,
              affiliate_url: row.url,
              commission_rate: 0,
              in_stock: true,
              status: "active" as const,
              source: "catalog_build" as const,
              failed_checks: 0,
              last_check_at: row.checked_at,
              last_check_result: "ok",
              price_checked: row.price_pln,
            })),
            { onConflict: "network,external_id" },
          )
          .select("id");
        if (error) fail("Saving built products", error);
        return data.length;
      },
      async listUntagged(limit) {
        const { data, error } = await db()
          .from("products")
          .select("id, name, category, price_pln, merchant")
          .in("status", ["active", "pending"])
          .neq("network", "demo")
          .or("tags.eq.{},gift_types.eq.{}")
          .limit(limit);
        if (error) fail("Loading untagged products", error);
        return data;
      },
      async updateTags(productId, patch) {
        const { error } = await db().from("products").update(patch).eq("id", productId);
        if (error) fail("Saving product tags", error);
      },
      async listForRecTagging(limit) {
        const rows: RecTagSource[] = [];
        // PostgREST returns at most 1000 rows per request: page through.
        for (let from = 0; rows.length < limit; from += 1000) {
          const { data, error } = await db()
            .from("products")
            .select("id, name, category, price_pln, merchant, tags, recipients, gift_types, lifestyles, network")
            .is("tagged_at", null)
            .eq("in_stock", true)
            .neq("network", "demo")
            .order("id")
            .range(from, Math.min(from + 999, limit - 1));
          if (error) fail("Loading products for rec tagging", error);
          rows.push(...(data as RecTagSource[]));
          if (data.length < 1000) break;
        }
        return rows;
      },
      async saveRecTags(productId, patch) {
        const { error } = await db().from("products").update(patch).eq("id", productId);
        if (error) fail("Saving recommendation tags", error);
      },
      async saveWarmResults(rows) {
        if (rows.length === 0) return;
        const { error } = await db().from("warm_results").upsert(rows, { onConflict: "combo_key" });
        if (error) fail("Saving warm results", error);
      },
      async findWarmResult(recipient, budget, interests) {
        if (interests.length === 0) return null;
        const { data, error } = await db()
          .from("warm_results")
          .select("*")
          .eq("recipient", recipient)
          .eq("budget", budget)
          .eq("healthy", true)
          .gt("expires_at", new Date().toISOString())
          .in("interest", [...interests]);
        if (error) fail("Loading warm result", error);
        const rows = data as WarmResultRow[];
        for (const interest of interests) {
          const row = rows.find((item) => item.interest === interest);
          if (row) return row;
        }
        return null;
      },
      async listWarmResults() {
        const { data, error } = await db().from("warm_results").select("*").order("combo_key");
        if (error) fail("Loading warm results", error);
        return data as WarmResultRow[];
      },
    },

    guides: {
      async listProducts(slug) {
        const { data: links, error } = await db()
          .from("guide_products")
          .select("*")
          .eq("guide_slug", slug)
          .order("position");
        if (error) fail("Loading guide products", error);
        if (links.length === 0) return [];
        const { data: products, error: productsError } = await db()
          .from("products")
          .select("*")
          .in("id", links.map((link) => link.product_id));
        if (productsError) fail("Loading guide products", productsError);
        const byId = new Map(products.map((product) => [product.id, product]));
        return links.flatMap((link) => {
          const product = byId.get(link.product_id);
          return product?.in_stock
            ? [{ position: link.position, reason: link.reason, refreshedAt: link.refreshed_at, product }]
            : [];
        });
      },
      async replaceProducts(slug, rows) {
        const refreshedAt = new Date().toISOString();
        // Insert first, then drop the rows that are not part of the new list: a failure in between never leaves a guide empty.
        if (rows.length > 0) {
          const { error } = await db()
            .from("guide_products")
            .upsert(
              rows.map((row) => ({ ...row, guide_slug: slug, refreshed_at: refreshedAt })),
              { onConflict: "guide_slug,product_id" },
            );
          if (error) fail("Saving guide products", error);
        }
        const keep = rows.map((row) => row.product_id);
        let remove = db().from("guide_products").delete().eq("guide_slug", slug);
        if (keep.length > 0) remove = remove.not("product_id", "in", `(${keep.join(",")})`);
        const { error: deleteError } = await remove;
        if (deleteError) fail("Cleaning guide products", deleteError);
      },
    },

    products: {
      async upsertMany(rows) {
        for (let i = 0; i < rows.length; i += UPSERT_CHUNK) {
          const { error } = await db()
            .from("products")
            .upsert(rows.slice(i, i + UPSERT_CHUNK), { onConflict: "network,external_id" });
          if (error) fail("Product upsert", error);
        }
      },
      async listInStockExternalIds(network) {
        const ids: string[] = [];
        for (let from = 0; ; from += PAGE_SIZE) {
          const { data, error } = await db()
            .from("products")
            .select("external_id")
            .eq("network", network)
            .eq("in_stock", true)
            .order("external_id")
            .range(from, from + PAGE_SIZE - 1);
          if (error) fail("Listing products", error);
          ids.push(...data.map((row) => row.external_id));
          if (data.length < PAGE_SIZE) return ids;
        }
      },
      async listInStockFeedProducts(network, idPrefix) {
        const rows: { external_id: string; name: string }[] = [];
        const pattern = `${idPrefix.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
        for (let from = 0; ; from += PAGE_SIZE) {
          const { data, error } = await db()
            .from("products")
            .select("external_id, name")
            .eq("network", network)
            .eq("in_stock", true)
            .like("external_id", pattern)
            .order("external_id")
            .range(from, from + PAGE_SIZE - 1);
          if (error) fail("Listing feed products", error);
          rows.push(...data);
          if (data.length < PAGE_SIZE) return rows;
        }
      },
      async markOutOfStock(network, externalIds) {
        for (let i = 0; i < externalIds.length; i += UPDATE_CHUNK) {
          const { error } = await db()
            .from("products")
            .update({ in_stock: false })
            .eq("network", network)
            .in("external_id", externalIds.slice(i, i + UPDATE_CHUNK));
          if (error) fail("Marking out of stock", error);
        }
      },
      async findCandidates({ minPrice, maxPrice, anyOfTags, noneOfTags, recipient, category, excludeIds, freshWithinDays, limit }) {
        let query = db()
          .from("products")
          .select("*")
          .eq("in_stock", true)
          .gte("price_pln", minPrice)
          .lte("price_pln", maxPrice);
        if (anyOfTags && anyOfTags.length > 0) query = query.overlaps("tags", [...anyOfTags]);
        if (noneOfTags && noneOfTags.length > 0) query = query.not("tags", "ov", pgArray(noneOfTags));
        if (recipient?.length) query = query.or(["recipients.eq.{}", ...[recipient].flat().map((code) => `recipients.cs.{${code}}`)].join(","));
        if (category) query = query.eq("category", category);
        if (freshWithinDays !== undefined) {
          // Ceneo checks stay valid for 21 days (FRESH_DAYS_BY_NETWORK), everything else for freshWithinDays.
          const since = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
          const slow = Object.entries(FRESH_DAYS_BY_NETWORK);
          const slowNames = slow.map(([network]) => network).join(",");
          query = query
            .eq("status", "active")
            .or(
              [
                ...slow.map(([network, days]) => `and(network.eq.${network},last_check_at.gte.${since(days)})`),
                `and(network.not.in.(${slowNames}),last_check_at.gte.${since(freshWithinDays)})`,
              ].join(","),
            );
        }
        if (excludeIds && excludeIds.length > 0) query = query.not("id", "in", `(${excludeIds.join(",")})`);
        const { data, error } = await query.order("price_pln", { ascending: false }).limit(limit);
        if (error) fail("Candidate query", error);
        return data;
      },
      recommendPool: (query) => poolCache(JSON.stringify(query), () => queryPool(query)),
      async getByIds(ids) {
        if (ids.length === 0) return [];
        const { data, error } = await db().from("products").select("*").in("id", [...ids]);
        if (error) fail("Loading products", error);
        return data;
      },
      async getById(id) {
        const { data, error } = await db().from("products").select("*").eq("id", id).maybeSingle();
        if (error) fail("Loading product", error);
        return data as ProductRow | null;
      },
      async saveDirect(rows) {
        if (rows.length === 0) return [];
        const { data, error } = await db()
          .from("products")
          .upsert(
            rows.map((row) => ({ ...row, network: "direct", commission_rate: 0, in_stock: true, status: "active", source: "web_search", last_check_at: row.checked_at, price_checked: row.price_pln })),
            { onConflict: "network,external_id" },
          )
          .select("*");
        if (error) fail("Saving web products", error);
        return data;
      },
    },

    results: {
      async findCachedByHash(hash, since) {
        const { data, error } = await db()
          .from("results")
          .select("*")
          .eq("quiz_hash", hash)
          .eq("search_status", "ready")
          .gte("created_at", since)
          .order("created_at", { ascending: false })
          .limit(1);
        if (error) fail("Result memory lookup", error);
        return data[0] ?? null;
      },
      async create(row) {
        const { data, error } = await db().from("results").insert({ ...row, is_test: row.is_test ?? isTestTraffic() }).select("*").single();
        if (error) {
          const wrapped = new Error(`Saving result failed (${error.code ?? "unknown"})`) as Error & { code?: string };
          wrapped.code = error.code;
          throw wrapped;
        }
        return data;
      },
      async getById(id) {
        const { data, error } = await db().from("results").select("*").eq("id", id).maybeSingle();
        if (error) fail("Loading result", error);
        return data;
      },
      async getByIds(ids) {
        const rows = [];
        // Chunks keep the request address short.
        for (let from = 0; from < ids.length; from += UPDATE_CHUNK) {
          const { data, error } = await db().from("results").select("*").in("id", ids.slice(from, from + UPDATE_CHUNK));
          if (error) fail("Loading results", error);
          rows.push(...data);
        }
        return rows;
      },
      async update(id, patch) {
        const { error } = await db().from("results").update(patch).eq("id", id);
        if (error) fail("Updating result", error);
      },
      async claimPayment(id) {
        const { data, error } = await db()
          .from("results")
          .update({ paid_status: "pending" })
          .eq("id", id)
          .eq("paid_status", "none")
          .select("id");
        if (error) fail("Claiming payment", error);
        return data.length === 1;
      },
      async releasePayment(id) {
        const { data, error } = await db()
          .from("results")
          .update({ paid_status: "none", web_picks: null, dedications: null })
          .eq("id", id)
          .in("paid_status", ["pending", "searching"])
          .select("id");
        if (error) fail("Releasing payment", error);
        return data.length === 1;
      },
      listForStats(since) {
        return fetchAll(
          (from, to) =>
            db()
              .from("results")
              .select("id, created_at, price_variant, paid_status, source, free_source, is_test, experiment")
              .gte("created_at", since)
              .order("created_at")
              .range(from, to),
          "Loading results stats",
        );
      },
    },

    clicks: {
      async create(row) {
        const { data, error } = await db().from("clicks").insert({ ...row, is_test: row.is_test ?? isTestTraffic() }).select("*").single();
        if (error) fail("Saving click", error);
        return data;
      },
      listSince(since) {
        return fetchAll(
          (from, to) => db().from("clicks").select("*").gte("created_at", since).order("created_at").range(from, to),
          "Loading clicks",
        );
      },
    },

    purchases: {
      async createIfNew(row) {
        const { data, error } = await db()
          .from("purchases")
          .upsert(
            { ...row, is_test: row.is_test ?? (isTestTraffic() || /^(cs_test_|demo_cs_)/.test(row.stripe_session_id)) },
            { onConflict: "stripe_session_id", ignoreDuplicates: true },
          )
          .select("*");
        if (error) fail("Saving purchase", error);
        if (data.length > 0) return { purchase: data[0], created: true };
        const existing = await this.getBySessionId(row.stripe_session_id);
        if (!existing) fail("Loading purchase", null);
        return { purchase: existing, created: false };
      },
      async getById(id) {
        const { data, error } = await db().from("purchases").select("*").eq("id", id).maybeSingle();
        if (error) fail("Loading purchase", error);
        return data;
      },
      async getBySessionId(stripeSessionId) {
        const { data, error } = await db()
          .from("purchases")
          .select("*")
          .eq("stripe_session_id", stripeSessionId)
          .maybeSingle();
        if (error) fail("Loading purchase", error);
        return data;
      },
      async getByPackCode(code) {
        const { data, error } = await db().from("purchases").select("*").eq("pack_code", code).maybeSingle();
        if (error) fail("Loading pack", error);
        return data;
      },
      async consumeSearch(id) {
        const { data, error } = await db().rpc("consume_pack_search", { p_id: id });
        if (error) fail("Using pack search", error);
        return data === true;
      },
      async restoreSearch(id) {
        const { error } = await db().rpc("restore_pack_search", { p_id: id });
        if (error) fail("Restoring pack search", error);
      },
      async update(id, patch) {
        const { error } = await db().from("purchases").update(patch).eq("id", id);
        if (error) fail("Updating purchase", error);
      },
      async listByResult(resultId) {
        const { data, error } = await db().from("purchases").select("*").eq("result_id", resultId);
        if (error) fail("Loading purchases", error);
        return data;
      },
      listSince(since) {
        return fetchAll(
          (from, to) => db().from("purchases").select("*").gte("created_at", since).order("created_at").range(from, to),
          "Loading purchases",
        );
      },
    },

    subscribers: {
      async upsertByEmail(row) {
        const save = (values: typeof row) =>
          db()
            .from("subscribers")
            .upsert({ ...values, email: values.email.toLowerCase() }, { onConflict: "email" })
            .select("*")
            .single();
        let { data, error } = await save(row);
        if (error?.code === UNKNOWN_COLUMN) ({ data, error } = await save(withoutSource(row)));
        if (error || !data) fail("Saving subscriber", error);
        return data;
      },
      async getByEmail(email) {
        const { data, error } = await db().from("subscribers").select("*").eq("email", email.toLowerCase()).maybeSingle();
        if (error) fail("Loading subscriber", error);
        return data;
      },
      async updateByEmail(email, patch) {
        const save = (values: typeof patch) => db().from("subscribers").update(values).eq("email", email.toLowerCase());
        let { error } = await save(patch);
        if (error?.code === UNKNOWN_COLUMN) ({ error } = await save(withoutSource(patch)));
        if (error) fail("Updating subscriber", error);
      },
      async deleteByEmail(email) {
        const { data, error } = await db().from("subscribers").delete().eq("email", email.toLowerCase()).select("id");
        if (error) fail("Deleting subscriber", error);
        return data.length > 0;
      },
      async deleteUnconfirmedOlderThan(isoDate) {
        const { data, error } = await db()
          .from("subscribers")
          .delete()
          .is("confirmed_at", null)
          .lt("consent_at", isoDate)
          .select("id");
        if (error) fail("Cleaning subscribers", error);
        return data.length;
      },
    },

    allowedShops: {
      async listActive() {
        const { data, error } = await db().from("allowed_shops").select("*").eq("active", true);
        if (error) fail("Loading allowed shops", error);
        return data;
      },
    },

    feedback: {
      async upsert(row) {
        const { error } = await db()
          .from("feedback")
          .upsert({ ...row, is_test: isTestTraffic() }, { onConflict: "result_id,product_id" });
        if (error) fail("Saving feedback", error);
      },
      listSince(since) {
        return fetchAll(
          (from, to) => db().from("feedback").select("*").gte("created_at", since).order("created_at").range(from, to),
          "Loading feedback",
        );
      },
    },

    productStats: {
      async listShown(minImpressions) {
        const { data, error } = await db()
          .from("product_stats")
          .select("*, products(name, merchant)")
          .gte("impressions", minImpressions)
          .limit(2000);
        if (error) fail("Loading product stats", error);
        return ((data ?? []) as unknown as (ProductStatsRow & { products: { name: string; merchant: string } | null })[]).map(
          ({ products, ...row }) => ({ ...row, name: products?.name ?? "?", merchant: products?.merchant ?? "?" }),
        );
      },
    },

    aiUsage: {
      async createMany(rows) {
        if (rows.length === 0) return;
        const testTraffic = isTestTraffic();
        const { error } = await db().from("ai_usage").insert(rows.map((row) => ({ ...row, is_test: row.is_test ?? testTraffic })));
        if (error) fail("Saving AI usage", error);
      },
      listSince(since) {
        return fetchAll(
          (from, to) => db().from("ai_usage").select("*").gte("created_at", since).order("created_at").range(from, to),
          "Loading AI usage",
        );
      },
    },

    quizStarts: {
      async create(row) {
        const { error } = await db().from("quiz_starts").insert(row);
        if (error) fail("Saving quiz start", error);
      },
      listSince(since) {
        return fetchAll(
          (from, to) => db().from("quiz_starts").select("*").gte("created_at", since).order("created_at").range(from, to),
          "Loading quiz starts",
        );
      },
    },

    unknownKeywords: {
      async record(words) {
        if (words.length === 0) return;
        const { error } = await db().rpc("record_unknown_keywords", { p_words: [...words] });
        if (error) fail("Recording unknown keywords", error);
      },
    },

    rateLimits: {
      async consume(key, windowStart, limit) {
        const { data, error } = await db().rpc("consume_rate_limit", {
          p_key: key,
          p_window_start: windowStart,
          p_limit: limit,
        });
        if (error) fail("Rate limit check", error);
        return data === true;
      },
      async peek(key, windowStart) {
        const { data, error } = await db()
          .from("rate_limits")
          .select("count")
          .eq("key", key)
          .eq("window_start", windowStart)
          .maybeSingle();
        if (error) fail("Rate limit peek", error);
        return data?.count ?? 0;
      },
      async reset(key) {
        const { error } = await db().from("rate_limits").delete().eq("key", key);
        if (error) fail("Rate limit reset", error);
      },
      async latestWindowStart(key) {
        const { data, error } = await db()
          .from("rate_limits")
          .select("window_start")
          .eq("key", key)
          .order("window_start", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (error) fail("Rate limit lookup", error);
        return data ? new Date(data.window_start).toISOString() : null;
      },
      async deleteOlderThan(isoDate) {
        const { data, error } = await db().from("rate_limits").delete().lt("window_start", isoDate).select("key");
        if (error) fail("Cleaning rate limits", error);
        return data.length;
      },
    },
  };
}
