import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

import demoShops from "../../../data/demo-shops.json" with { type: "json" };
import sampleProducts from "../../../data/sample-products.json" with { type: "json" };
import type {
  AiUsageRow,
  FeedbackRow,
  ProductStatsRow,
  AllowedShopRow,
  CatalogCheckRunRow,
  CatalogRunRow,
  ClickRow,
  GuideProductRow,
  PriceHistoryRow,
  ProductRow,
  PurchaseRow,
  QuizStartRow,
  RateLimitRow,
  ResultRow,
  SubscriberRow,
  WarmResultRow,
} from "../../db.ts";
import { computeCoverage, FRESH_DAYS_BY_NETWORK } from "../../catalog-build/coverage.ts";
import type { Repos } from "../db.ts";

/**
 * Demo database: a JSON file (default .data/demo-db.json, git-ignored).
 * On Vercel previews the project folder is read-only, so /tmp is used there.
 * Delete the file to reset the demo data.
 */

type DemoData = {
  products: ProductRow[];
  results: ResultRow[];
  clicks: ClickRow[];
  purchases: PurchaseRow[];
  subscribers: SubscriberRow[];
  allowed_shops: AllowedShopRow[];
  ai_usage: AiUsageRow[];
  rate_limits: RateLimitRow[];
  unknown_keywords?: { word: string; count: number; first_seen: string; last_seen: string }[];
  quiz_starts: QuizStartRow[];
  guide_products: GuideProductRow[];
  catalog_check_runs: CatalogCheckRunRow[];
  warm_results?: WarmResultRow[];
  price_history: PriceHistoryRow[];
  catalog_runs?: CatalogRunRow[];
  feedback?: FeedbackRow[];
  product_stats?: ProductStatsRow[];
};

export function demoDbPath(): string {
  if (process.env.DEMO_DB_PATH) return process.env.DEMO_DB_PATH;
  if (process.env.VERCEL) return "/tmp/demo-db.json";
  return path.join(process.cwd(), ".data", "demo-db.json");
}

function emptyData(): DemoData {
  return {
    products: [],
    results: [],
    clicks: [],
    purchases: [],
    subscribers: [],
    allowed_shops: [],
    ai_usage: [],
    rate_limits: [],
    quiz_starts: [],
    guide_products: [],
    catalog_check_runs: [],
    price_history: [],
  };
}

/** First run: sample catalog and shops. Deterministic (no random IDs) so reads are stable. */
function initialData(): DemoData {
  return {
    ...emptyData(),
    products: structuredClone(sampleProducts) as ProductRow[],
    allowed_shops: demoShops.map((shop, index) => ({
      id: `d5000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
      active: true,
      web_search: true,
      ...shop,
    })),
  };
}

const now = () => new Date().toISOString();

// All access is serialized so concurrent requests cannot lose writes.
let queue: Promise<unknown> = Promise.resolve();

async function load(file: string): Promise<DemoData> {
  try {
    return { ...emptyData(), ...(JSON.parse(await readFile(file, "utf8")) as Partial<DemoData>) };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return initialData();
    throw new Error("Demo database file is corrupted. Delete it to reset the demo data.");
  }
}

async function save(file: string, data: DemoData): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  await writeFile(temp, JSON.stringify(data, null, 2));
  await rename(temp, file);
}

function withData<T>(fn: (data: DemoData) => T, options: { write: boolean }): Promise<T> {
  const run = queue.then(async () => {
    const file = demoDbPath();
    const data = await load(file);
    const result = fn(data);
    if (options.write) await save(file, data);
    return result;
  });
  queue = run.catch(() => undefined);
  return run;
}

const read = <T>(fn: (data: DemoData) => T) => withData(fn, { write: false });
const write = <T>(fn: (data: DemoData) => T) => withData(fn, { write: true });

function byPriceDesc(a: ProductRow, b: ProductRow): number {
  return b.price_pln - a.price_pln;
}

export function createDemoRepos(): Repos {
  return {
    crawl: {
      syncShopSeeds: (seeds) =>
        write((data) => {
          let inserted = 0;
          let updated = 0;
          for (const seed of seeds) {
            const existing = data.allowed_shops.find((shop) => shop.domain === seed.domain);
            if (existing) {
              Object.assign(existing, { name: seed.name, tier: seed.tier, categories: seed.categories });
              updated++;
            } else {
              data.allowed_shops.push({
                id: randomUUID(), domain: seed.domain, name: seed.name, active: false, has_affiliate: false, deeplink_template: null,
                network: null, web_search: true, tier: seed.tier, categories: seed.categories, sitemap_url: seed.sitemap ?? null,
              });
              inserted++;
            }
          }
          return { inserted, updated };
        }),
      listShops: () =>
        read((data) => [...data.allowed_shops].sort((a, b) => (a.last_crawl_at ?? "").localeCompare(b.last_crawl_at ?? "") || a.domain.localeCompare(b.domain))),
      saveProbe: (shopId, patch) =>
        write((data) => {
          const shop = data.allowed_shops.find((row) => row.id === shopId);
          if (shop) Object.assign(shop, patch);
        }),
      loadKnown: (domain) =>
        read((data) => {
          const rows = data.products.filter((product) => product.source === "crawl" && product.shop_domain === domain);
          return { externalIds: new Set(rows.map((row) => row.external_id)), nameKeys: new Set(rows.flatMap((row) => (row.name_key ? [row.name_key] : []))) };
        }),
      upsertCrawled: (rows) =>
        write((data) => {
          for (const row of rows) {
            const existing = data.products.find((product) => product.network === "direct" && product.external_id === row.external_id);
            const fields = {
              merchant: row.merchant, name: row.name, description: row.description, price_pln: row.price_pln, affiliate_url: row.url, url: row.url,
              final_url: row.url, in_stock: true, status: "active" as const, source: "crawl" as const, failed_checks: 0, checked_at: row.checked_at,
              last_check_at: row.checked_at, last_check_result: "crawl", price_checked: row.price_pln, brand: row.brand, crawl_category: row.crawl_category,
              shop_domain: row.shop_domain, name_key: row.name_key, updated_at: now(),
            };
            if (existing) Object.assign(existing, fields);
            else {
              data.products.push({
                id: randomUUID(), network: "direct", external_id: row.external_id, category: null, tags: [], image_url: null, commission_rate: 0,
                recipients: [], gift_types: [], lifestyles: [], ...fields,
              } as unknown as ProductRow);
            }
          }
        }),
      saveCursor: (shopId, cursor, crawledAt) =>
        write((data) => {
          const shop = data.allowed_shops.find((row) => row.id === shopId);
          if (shop) Object.assign(shop, { crawl_cursor: cursor, last_crawl_at: crawledAt });
        }),
      listForRuleTagging: ({ all, limit }) =>
        read((data) => {
          const rows = data.products.filter(
            (p) => p.source === "crawl" && (p.status === "active" || p.status === "pending") && (all || !p.tagged_at || p.status === "pending"),
          );
          return rows.slice(0, limit ?? rows.length).map((p) => ({
            id: p.id, name: p.name, description: p.description, category: p.category, price_pln: p.price_pln, merchant: p.merchant, tags: p.tags,
            recipients: p.recipients ?? [], status: p.status, tagged_at: p.tagged_at ?? null, crawl_category: p.crawl_category ?? null, shop_domain: p.shop_domain ?? null,
          })) as never;
        }),
      saveRuleTags: (patches) =>
        write((data) => {
          for (const { id, ...patch } of patches) {
            const product = data.products.find((row) => row.id === id);
            if (product) Object.assign(product, patch, { in_stock: patch.status === "active" });
          }
        }),
      listForCoverage: () =>
        read((data) =>
          data.products.filter((p) => p.network !== "demo").map((p) => ({
            id: p.id, price_pln: p.price_pln, tags: p.tags, recipients: p.recipients ?? [], merchant: p.merchant, status: p.status, network: p.network,
            category: p.category, last_check_at: p.last_check_at, shop_domain: p.shop_domain ?? null,
          })) as never,
        ),
      catalogStats: () =>
        read((data) => {
          const active = data.products.filter((p) => p.status === "active" && p.in_stock && p.network !== "demo" && !(p.source === "crawl" && p.tags.length === 0));
          return { products: active.length, shops: new Set(active.map((p) => p.shop_domain ?? p.merchant)).size };
        }),
      createRun: (kind) =>
        write((data) => {
          const run: CatalogRunRow = { id: randomUUID(), kind, started_at: now(), finished_at: null, status: "running", added: 0, updated: 0, rejected: 0, minutes: 0, details: {} };
          (data.catalog_runs ??= []).push(run);
          return run;
        }),
      finishRun: (id, patch) =>
        write((data) => {
          const run = data.catalog_runs?.find((row) => row.id === id);
          if (run) Object.assign(run, patch, { finished_at: now() });
        }),
    },

    catalog: {
      listCheckable: () =>
        read((data) => {
          return data.products
            .filter((product) => product.status !== "broken" && product.network !== "demo")
            .map(({ id, name, url, affiliate_url, price_pln, network, category, failed_checks, in_stock, status, last_check_at }) => ({
              id,
              name,
              url: url ?? null,
              affiliate_url,
              price_pln,
              network,
              category,
              failed_checks: failed_checks ?? 0,
              in_stock,
              status: status ?? (in_stock ? "pending" : "out_of_stock"),
              last_check_at: last_check_at ?? null,
            }))
            .sort((a, b) => a.id.localeCompare(b.id));
        }),
      applyCheck: (productId, patch, history) =>
        write((data) => {
          const product = data.products.find((item) => item.id === productId);
          if (!product) throw new Error("Saving product check failed (not found)");
          Object.assign(product, patch);
          if (history) data.price_history.push({ id: randomUUID(), product_id: productId, checked_at: now(), ...history });
        }),
      createRun: (startedBy, kind = "check") =>
        write((data) => {
          const run: CatalogCheckRunRow = {
            id: randomUUID(),
            started_by: startedBy,
            started_at: now(),
            finished_at: null,
            status: "running",
            total: 0,
            processed: 0,
            cursor: null,
            ok: 0,
            price_changes: 0,
            became_unavailable: 0,
            skipped_robots: 0,
            unverified: 0,
            errors: 0,
            failures: {},
            guides_incomplete: [],
            kind,
            added: 0,
            ai_cost_usd: 0,
            details: {},
          };
          data.catalog_check_runs.push(run);
          return run;
        }),
      getRun: (id) => read((data) => data.catalog_check_runs.find((run) => run.id === id) ?? null),
      updateRun: (id, patch) =>
        write((data) => {
          const run = data.catalog_check_runs.find((item) => item.id === id);
          if (!run) throw new Error("Updating check run failed (not found)");
          Object.assign(run, patch);
        }),
      recentRuns: (limit) =>
        read((data) => [...data.catalog_check_runs].sort((a, b) => b.started_at.localeCompare(a.started_at)).slice(0, limit)),
      countProducts: () =>
        read((data) => ({
          available: data.products.filter((product) => product.in_stock).length,
          unavailable: data.products.filter((product) => !product.in_stock).length,
        })),
      poolCoverage: () =>
        read((data) =>
          computeCoverage(
            data.products.map((p) => ({ ...p, status: p.status ?? (p.in_stock ? "pending" : "out_of_stock"), last_check_at: p.last_check_at ?? null })),
            Date.now(),
          ),
        ),
      poolStatusCounts: () =>
        read((data) => {
          const counts: Partial<Record<ProductRow["status"], number>> = {};
          for (const product of data.products) {
            if (product.network === "demo") continue;
            const status = product.status ?? (product.in_stock ? "pending" : "out_of_stock");
            counts[status] = (counts[status] ?? 0) + 1;
          }
          return counts;
        }),
      demandSince: (isoDate) =>
        read((data) =>
          data.results
            .filter((row) => row.created_at >= isoDate)
            .map((row) => ({ recipient: row.recipient, budget_pln: row.budget_pln, interests: (row.answers as { interests?: string[] } | null)?.interests ?? [] })),
        ),
      saveBuilt: (rows) =>
        write((data) => {
          for (const row of rows) {
            const fields = {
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
              updated_at: now(),
            };
            const existing = data.products.find((p) => p.network === "direct" && p.external_id === row.external_id);
            if (existing) Object.assign(existing, fields);
            else data.products.push({ id: randomUUID(), ...fields });
          }
          return rows.length;
        }),
      listUntagged: (limit) =>
        read((data) =>
          data.products
            .filter((p) => p.network !== "demo" && p.in_stock && (p.tags.length === 0 || !p.gift_types?.length))
            .slice(0, limit)
            .map(({ id, name, category, price_pln, merchant }) => ({ id, name, category, price_pln, merchant })),
        ),
      updateTags: (productId, patch) =>
        write((data) => {
          const product = data.products.find((item) => item.id === productId);
          if (product) Object.assign(product, patch, { updated_at: now() });
        }),
      listForRecTagging: (limit) =>
        read((data) =>
          data.products
            .filter((p) => p.network !== "demo" && p.in_stock && !p.tagged_at)
            .slice(0, limit)
            .map(({ id, name, category, price_pln, merchant, tags, recipients, gift_types, lifestyles, network }) => ({
              id, name, category, price_pln, merchant, tags, recipients, gift_types, lifestyles, network,
            })),
        ),
      saveRecTags: (productId, patch) =>
        write((data) => {
          const product = data.products.find((item) => item.id === productId);
          if (product) Object.assign(product, patch, { updated_at: now() });
        }),
      listForStyleTagging: () => read((data) => data.products.filter((p) => p.in_stock)),
      saveWarmResults: (rows) =>
        write((data) => {
          data.warm_results ??= [];
          for (const row of rows) {
            const index = data.warm_results.findIndex((item) => item.combo_key === row.combo_key);
            if (index >= 0) data.warm_results[index] = row;
            else data.warm_results.push(row);
          }
        }),
      findWarmResult: (recipient, budget, interests) =>
        read((data) => {
          const live = (data.warm_results ?? []).filter(
            (row) => row.recipient === recipient && row.budget === budget && row.healthy && row.expires_at > now(),
          );
          for (const interest of interests) {
            const row = live.find((item) => item.interest === interest);
            if (row) return row;
          }
          return null;
        }),
      listWarmResults: () => read((data) => [...(data.warm_results ?? [])].sort((a, b) => a.combo_key.localeCompare(b.combo_key))),
    },
    guides: {
      listProducts: (slug) =>
        read((data) =>
          data.guide_products
            .filter((link) => link.guide_slug === slug)
            .sort((a, b) => a.position - b.position)
            .flatMap((link) => {
              const product = data.products.find((item) => item.id === link.product_id);
              return product?.in_stock
                ? [{ position: link.position, reason: link.reason, refreshedAt: link.refreshed_at, product }]
                : [];
            }),
        ),
      replaceProducts: (slug, rows) =>
        write((data) => {
          data.guide_products = data.guide_products.filter((link) => link.guide_slug !== slug);
          const refreshedAt = now();
          for (const row of rows) {
            data.guide_products.push({ ...row, guide_slug: slug, refreshed_at: refreshedAt });
          }
        }),
    },

    products: {
      upsertMany: (rows) =>
        write((data) => {
          for (const row of rows) {
            const existing = data.products.find(
              (product) => product.network === row.network && product.external_id === row.external_id,
            );
            if (existing) Object.assign(existing, row, { updated_at: now() });
            else
              data.products.push({
                id: randomUUID(),
                description: null,
                category: null,
                tags: [],
                image_url: null,
                commission_rate: null,
                in_stock: true,
                url: null,
                checked_at: null,
                failed_checks: 0,
                last_check_at: null,
                last_check_result: null,
                status: "pending",
                source: "feed",
                price_checked: null,
                final_url: null,
                ...row,
                updated_at: now(),
              });
          }
        }),
      listInStockExternalIds: (network) =>
        read((data) => data.products.filter((p) => p.network === network && p.in_stock).map((p) => p.external_id)),
      listInStockFeedProducts: (network, idPrefix) =>
        read((data) =>
          data.products
            .filter((p) => p.network === network && p.in_stock && p.external_id.startsWith(idPrefix))
            .map((p) => ({ external_id: p.external_id, name: p.name })),
        ),
      markOutOfStock: (network, externalIds) =>
        write((data) => {
          const ids = new Set(externalIds);
          for (const product of data.products) {
            if (product.network === network && ids.has(product.external_id)) {
              product.in_stock = false;
              product.updated_at = now();
            }
          }
        }),
      findCandidates: ({ minPrice, maxPrice, anyOfTags, noneOfTags, recipient, category, excludeIds, freshWithinDays, limit }) =>
        read((data) =>
          data.products
            .filter(
              (p) =>
                p.in_stock &&
                p.price_pln >= minPrice &&
                p.price_pln <= maxPrice &&
                (!anyOfTags?.length || p.tags.some((tag) => anyOfTags.includes(tag))) &&
                !(noneOfTags?.length && p.tags.some((tag) => noneOfTags.includes(tag))) &&
                (!recipient || !p.recipients?.length || p.recipients.includes(recipient)) &&
                (!category || p.category === category) &&
                (freshWithinDays === undefined ||
                  (p.status === "active" &&
                    !!p.last_check_at &&
                    Date.now() - Date.parse(p.last_check_at) <= (FRESH_DAYS_BY_NETWORK[p.network] ?? freshWithinDays) * 86_400_000)) &&
                !excludeIds?.includes(p.id),
            )
            .sort(byPriceDesc)
            .slice(0, limit),
        ),
      saveDirect: (rows) =>
        write((data) => {
          const saved: ProductRow[] = [];
          for (const row of rows) {
            const existing = data.products.find((p) => p.network === "direct" && p.external_id === row.external_id);
            if (existing) {
              Object.assign(existing, row, { commission_rate: 0, in_stock: true, status: "active", updated_at: now() });
              saved.push(existing);
              continue;
            }
            const product: ProductRow = {
              id: randomUUID(),
              failed_checks: 0,
              last_check_at: row.checked_at,
              last_check_result: null,
              status: "active",
              source: "web_search",
              price_checked: row.price_pln,
              final_url: null,
              ...row,
              network: "direct",
              commission_rate: 0,
              in_stock: true,
              updated_at: now(),
            };
            data.products.push(product);
            saved.push(product);
          }
          return saved;
        }),
      recommendPool: ({ minPrice, maxPrice, networkDomains, limit, tags, recipient, freshWithinDays }) =>
        read((data) => {
          const domains = [...data.allowed_shops.filter((shop) => shop.active).map((shop) => shop.domain.toLowerCase()), ...networkDomains];
          const clicks = new Map<string, number>();
          const recipientClicks = new Map<string, number>();
          const since = Date.now() - 30 * 86_400_000;
          for (const click of data.clicks) {
            if (!click.product_id || Date.parse(click.created_at) <= since) continue;
            clicks.set(click.product_id, (clicks.get(click.product_id) ?? 0) + 1);
            if (recipient && data.results.find((result) => result.id === click.result_id)?.recipient === recipient) {
              recipientClicks.set(click.product_id, (recipientClicks.get(click.product_id) ?? 0) + 1);
            }
          }
          const linkAllowed = (url: string) => {
            // Demo products link to a local page (/demo-produkt/...), which /go allows as same-origin.
            if (url.startsWith("/") && !url.startsWith("//")) return true;
            const host = /^https:\/\/([^/:?#@]+)/i.exec(url)?.[1]?.toLowerCase();
            return Boolean(host && domains.some((domain) => host === domain || host.endsWith(`.${domain}`)));
          };
          const tierOf = (url: string) => {
            const host = /^https:\/\/([^/:?#@]+)/i.exec(url)?.[1]?.toLowerCase();
            const shop = host ? data.allowed_shops.find((row) => row.active && (host === row.domain || host.endsWith(`.${row.domain}`))) : undefined;
            return shop?.tier ?? null;
          };
          return data.products
            .filter(
              (p) =>
                p.in_stock &&
                p.price_pln >= minPrice &&
                p.price_pln <= maxPrice &&
                ((p.status ?? "active") === "active" || (p.status === "pending" && ["webepartners", "awin", "demo"].includes(p.network))) &&
                !(p.recipients ?? []).includes("none") &&
                !(p.source === "crawl" && p.tags.length === 0) &&
                (!freshWithinDays ||
                  Math.max(Date.parse(p.last_check_at ?? "") || 0, Date.parse(p.checked_at ?? "") || 0) > Date.now() - freshWithinDays * 86_400_000) &&
                linkAllowed(p.affiliate_url),
            )
            .sort((a, b) => {
              const wanted = (row: ProductRow) => (tags && tags.some((tag) => row.tags.includes(tag)) ? 0 : 1);
              return wanted(a) - wanted(b) || a.price_pln - b.price_pln;
            })
            .slice(0, limit)
            .map((p) => ({
              id: p.id, name: p.name, price_pln: p.price_pln, merchant: p.merchant, category: p.category, tags: p.tags,
              recipients: p.recipients ?? null, gift_types: p.gift_types ?? null, lifestyles: p.lifestyles ?? null,
              network: p.network, status: p.status, affiliate_url: p.affiliate_url, rec_tags: p.rec_tags ?? null,
              age_min: p.age_min ?? null, age_max: p.age_max ?? null, gender: p.gender ?? null, tagged_at: p.tagged_at ?? null,
              clicks_30d: clicks.get(p.id) ?? 0,
              clicks_recipient_30d: recipientClicks.get(p.id) ?? 0,
              shop_tier: tierOf(p.affiliate_url),
            }));
        }),
      getByIds: (ids) => read((data) => data.products.filter((p) => ids.includes(p.id))),
      findIdsByUrls: (urls) =>
        read((data) => {
          const wanted = new Set(urls);
          const found = new Map<string, string>();
          for (const product of data.products) {
            for (const url of [product.affiliate_url, product.url]) if (url && wanted.has(url)) found.set(url, product.id);
          }
          return found;
        }),
      getById: (id) => read((data) => data.products.find((p) => p.id === id) ?? null),
    },

    results: {
      create: (row) =>
        write((data) => {
          if (row.ref_code && data.results.some((result) => result.ref_code === row.ref_code)) {
            throw Object.assign(new Error("Saving result failed (23505)"), { code: "23505" });
          }
          const result: ResultRow = {
            id: randomUUID(),
            created_at: now(),
            recipient: null,
            budget_pln: null,
            occasion: null,
            answers: {},
            style_profile: null,
            tags: [],
            avoid: [],
            product_ids: [],
            reasons: {},
            ref_code: null,
            price_variant: null,
            paid_status: "none",
            web_picks: null,
            dedications: null,
            source: null,
            pick_summary: null,
            search_status: "ready",
            free_source: null,
            quiz_hash: null,
            search_started_at: null,
            ...row,
          };
          data.results.push(result);
          return result;
        }),
      getById: (id) => read((data) => data.results.find((result) => result.id === id) ?? null),
      update: (id, patch) =>
        write((data) => {
          const result = data.results.find((item) => item.id === id);
          if (!result) throw new Error("Updating result failed (not found)");
          Object.assign(result, patch);
        }),
      claimPayment: (id) =>
        write((data) => {
          const result = data.results.find((item) => item.id === id);
          if (!result || result.paid_status !== "none") return false;
          result.paid_status = "pending";
          return true;
        }),
      releasePayment: (id) =>
        write((data) => {
          const result = data.results.find((item) => item.id === id);
          if (!result || (result.paid_status !== "pending" && result.paid_status !== "searching")) return false;
          Object.assign(result, { paid_status: "none", web_picks: null, dedications: null });
          return true;
        }),
      findCachedByHash: (hash, since) =>
        read(
          (data) =>
            data.results
              .filter((r) => r.quiz_hash === hash && r.search_status === "ready" && r.created_at >= since)
              .sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null,
        ),
      listForStats: (since) =>
        read((data) =>
          data.results
            .filter((result) => result.created_at >= since)
            .map(({ id, created_at, price_variant, paid_status, source, free_source }) => ({
              id,
              created_at,
              price_variant,
              paid_status,
              source: source ?? null,
              free_source: free_source ?? null,
            })),
        ),
    },

    clicks: {
      create: (row) =>
        write((data) => {
          const click: ClickRow = { id: randomUUID(), created_at: now(), result_id: null, product_id: null, ...row };
          data.clicks.push(click);
          return click;
        }),
      listSince: (since) => read((data) => data.clicks.filter((click) => click.created_at >= since)),
    },

    purchases: {
      createIfNew: (row) =>
        write((data) => {
          const existing = data.purchases.find((p) => p.stripe_session_id === row.stripe_session_id);
          if (existing) return { purchase: existing, created: false };
          const purchase: PurchaseRow = {
            id: randomUUID(),
            created_at: now(),
            result_id: null,
            payment_intent_id: null,
            status: "paid",
            offer: "single",
            searches_total: 1,
            searches_left: 0,
            pack_code: null,
            ...row,
          };
          data.purchases.push(purchase);
          return { purchase, created: true };
        }),
      getById: (id) => read((data) => data.purchases.find((p) => p.id === id) ?? null),
      getBySessionId: (sessionId) =>
        read((data) => data.purchases.find((p) => p.stripe_session_id === sessionId) ?? null),
      getByPackCode: (code) => read((data) => data.purchases.find((p) => p.pack_code === code) ?? null),
      consumeSearch: (id) =>
        write((data) => {
          const purchase = data.purchases.find((p) => p.id === id);
          if (!purchase || purchase.status !== "paid" || purchase.searches_left <= 0) return false;
          purchase.searches_left -= 1;
          return true;
        }),
      restoreSearch: (id) =>
        write((data) => {
          const purchase = data.purchases.find((p) => p.id === id);
          if (purchase && purchase.status === "paid") {
            purchase.searches_left = Math.min(purchase.searches_left + 1, purchase.searches_total);
          }
        }),
      update: (id, patch) =>
        write((data) => {
          const purchase = data.purchases.find((p) => p.id === id);
          if (!purchase) throw new Error("Updating purchase failed (not found)");
          Object.assign(purchase, patch);
        }),
      listByResult: (resultId) => read((data) => data.purchases.filter((purchase) => purchase.result_id === resultId)),
      listSince: (since) => read((data) => data.purchases.filter((purchase) => purchase.created_at >= since)),
    },

    subscribers: {
      upsertByEmail: (row) =>
        write((data) => {
          const email = row.email.toLowerCase();
          const existing = data.subscribers.find((s) => s.email === email);
          if (existing) {
            Object.assign(existing, row, { email });
            return existing;
          }
          const subscriber: SubscriberRow = {
            id: randomUUID(),
            consent_at: now(),
            confirmed_at: null,
            occasions: [],
            ...row,
            email,
          };
          data.subscribers.push(subscriber);
          return subscriber;
        }),
      getByEmail: (email) => read((data) => data.subscribers.find((s) => s.email === email.toLowerCase()) ?? null),
      updateByEmail: (email, patch) =>
        write((data) => {
          const subscriber = data.subscribers.find((s) => s.email === email.toLowerCase());
          if (subscriber) Object.assign(subscriber, patch);
        }),
      deleteByEmail: (email) =>
        write((data) => {
          const before = data.subscribers.length;
          data.subscribers = data.subscribers.filter((s) => s.email !== email.toLowerCase());
          return data.subscribers.length < before;
        }),
      deleteUnconfirmedOlderThan: (isoDate) =>
        write((data) => {
          const before = data.subscribers.length;
          data.subscribers = data.subscribers.filter((s) => s.confirmed_at !== null || s.consent_at >= isoDate);
          return before - data.subscribers.length;
        }),
    },

    allowedShops: {
      listActive: () => read((data) => data.allowed_shops.filter((shop) => shop.active)),
    },

    feedback: {
      upsert: (row) =>
        write((data) => {
          data.feedback ??= [];
          const existing = data.feedback.find((item) => item.result_id === row.result_id && item.product_id === row.product_id);
          if (existing) Object.assign(existing, { vote: row.vote, reason: row.reason });
          else data.feedback.push({ id: randomUUID(), created_at: now(), is_test: true, kind: "product", ...row });
        }),
      upsertDedication: (row) =>
        write((data) => {
          data.feedback ??= [];
          const existing = data.feedback.find((item) => item.result_id === row.result_id && item.kind === "dedication");
          if (existing) existing.vote = row.vote;
          else data.feedback.push({ id: randomUUID(), created_at: now(), is_test: true, product_id: null, reason: null, source: "paid", kind: "dedication", ...row });
        }),
      listSince: (since) => read((data) => (data.feedback ?? []).filter((item) => item.created_at >= since)),
    },

    productStats: {
      listShown: (minImpressions) =>
        read((data) =>
          (data.product_stats ?? [])
            .filter((row) => row.impressions >= minImpressions)
            .map((row) => {
              const product = data.products.find((item) => item.id === row.product_id);
              return { ...row, name: product?.name ?? "?", merchant: product?.merchant ?? "?" };
            }),
        ),
    },

    aiUsage: {
      createMany: (rows) =>
        write((data) => {
          for (const row of rows) {
            data.ai_usage.push({
              id: randomUUID(),
              created_at: now(),
              result_id: null,
              input_tokens: 0,
              output_tokens: 0,
              web_searches: 0,
              web_fetches: 0,
              cost_usd: null,
              ...row,
            });
          }
        }),
      listSince: (since) =>
        read((data) => data.ai_usage.filter((row) => row.created_at >= since).sort((a, b) => b.created_at.localeCompare(a.created_at))),
    },

    quizStarts: {
      create: (row) =>
        write((data) => {
          data.quiz_starts.push({ id: randomUUID(), created_at: now(), source: null, ...row });
        }),
      listSince: (since) => read((data) => data.quiz_starts.filter((start) => start.created_at >= since)),
    },

    unknownKeywords: {
      record: (words) =>
        write((data) => {
          data.unknown_keywords ??= [];
          for (const word of words.slice(0, 5)) {
            const existing = data.unknown_keywords.find((item) => item.word === word);
            if (existing) Object.assign(existing, { count: existing.count + 1, last_seen: now() });
            else data.unknown_keywords.push({ word, count: 1, first_seen: now(), last_seen: now() });
          }
        }),
    },

    rateLimits: {
      consume: (key, windowStart, limit) =>
        write((data) => {
          if (limit <= 0) return false;
          const row = data.rate_limits.find((item) => item.key === key && item.window_start === windowStart);
          if (!row) {
            data.rate_limits.push({ key, window_start: windowStart, count: 1 });
            return true;
          }
          if (row.count >= limit) return false;
          row.count += 1;
          return true;
        }),
      peek: (key, windowStart) =>
        read((data) => data.rate_limits.find((item) => item.key === key && item.window_start === windowStart)?.count ?? 0),
      reset: (key) =>
        write((data) => {
          data.rate_limits = data.rate_limits.filter((item) => item.key !== key);
        }),
      latestWindowStart: (key) =>
        read((data) =>
          data.rate_limits
            .filter((item) => item.key === key)
            .map((item) => item.window_start)
            .sort()
            .at(-1) ?? null,
        ),
      deleteOlderThan: (isoDate) =>
        write((data) => {
          const before = data.rate_limits.length;
          data.rate_limits = data.rate_limits.filter((row) => row.window_start >= isoDate);
          return before - data.rate_limits.length;
        }),
    },
  };
}
