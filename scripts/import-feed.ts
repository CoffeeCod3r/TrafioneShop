/**
 * Imports partner feeds into the products table (Supabase, or the demo file when MOCK_MODE=true).
 * Shops and their selection rules live in lib/feeds/shops.ts; FEED_URLS (optional) adds plain feeds imported whole.
 *
 *   npm run import:feed                                   # all shops (+ FEED_URLS)
 *   npm run import:feed -- --dry-run                      # download, select and report; no writes
 *   npm run import:feed -- --shop pakamera --dry-run      # one shop (name contains the text)
 *   npm run import:feed -- --file scripts/fixtures/sample-awin.csv --network awin --dry-run
 *
 * Awin shops need AWIN_API_KEY (the publisher key from Awin → Toolbox → Create-a-Feed); without it they are skipped.
 */
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";

import { parseFeedSources } from "../lib/feeds/config.ts";
import { decodeFeedBody } from "../lib/feeds/fetch.ts";
import { runImport } from "../lib/feeds/import.ts";
import { formatImportStats } from "../lib/feeds/report.ts";
import { shopFeedSources } from "../lib/feeds/shops.ts";
import type { ProductStore } from "../lib/feeds/store.ts";
import type { FeedSource } from "../lib/feeds/types.ts";
import { isRealService } from "../lib/mode.ts";
import { getRepos } from "../lib/services/db.ts";

const { values } = parseArgs({
  options: {
    "dry-run": { type: "boolean", default: false },
    file: { type: "string" },
    network: { type: "string" },
    shop: { type: "string" },
  },
});

const dryRun = values["dry-run"] ?? false;

/** Store that reads nothing and writes nothing, for --file dry runs without a database. */
const emptyStore: ProductStore = {
  async upsertMany() {},
  async listInStockExternalIds() {
    return [];
  },
  async listInStockFeedProducts() {
    return [];
  },
  async markOutOfStock() {},
};

async function main() {
  let sources: FeedSource[];
  let loadFeed: ((source: FeedSource) => Promise<string>) | undefined;

  if (values.file) {
    if (!values.network) throw new Error("--file requires --network (awin, webepartners, gmc)");
    const filePath = values.file;
    sources = parseFeedSources(`${values.network}=https://local.file/${encodeURIComponent(filePath)}`);
    loadFeed = async () => decodeFeedBody(new Uint8Array(await readFile(filePath)));
  } else {
    const shops = shopFeedSources({ awinApiKey: process.env.AWIN_API_KEY || undefined, only: values.shop });
    for (const line of shops.skipped) console.log(`Pominięto: ${line}`);
    sources = shops.sources;
    if (process.env.FEED_URLS && !values.shop) sources.push(...parseFeedSources(process.env.FEED_URLS));
    if (sources.length === 0) throw new Error("Brak feedów do importu (sprawdź --shop i AWIN_API_KEY).");
  }

  const realDb = isRealService("db");
  console.log(`Target: ${realDb ? "Supabase" : "demo database file (MOCK_MODE=true)"}${dryRun ? " – dry run, no writes" : ""}`);
  // A dry run still reads what is stored (so the report shows what would be added), except for local test files.
  const store = dryRun && values.file ? emptyStore : getRepos().products;
  const stats = await runImport({ sources, store, loadFeed, dryRun, log: (message) => console.log(message) });

  console.log("");
  console.log(formatImportStats(stats));
  if (stats.totals.failedFeeds > 0) process.exitCode = 1;

  // New feed products get recommendation tags right away (rules, then the AI batch when ANTHROPIC_API_KEY is set;
  // FEED_TAG_AI=0 turns the AI off). Whatever is left is picked up by catalog:tag / the nightly job.
  if (!dryRun && stats.totals.upserted > 0) {
    const { runCatalogTag } = await import("../lib/recommend/tag-run.ts");
    const apiKey = process.env.FEED_TAG_AI === "0" ? undefined : process.env.ANTHROPIC_API_KEY;
    const Anthropic = apiKey ? (await import("@anthropic-ai/sdk")).default : null;
    await runCatalogTag({
      repos: getRepos(),
      client: Anthropic && apiKey ? new Anthropic({ apiKey, maxRetries: 2, logLevel: "off" }) : null,
      model: process.env.ANTHROPIC_MODEL || "claude-haiku-5-5",
      limit: 5000,
      dryRun: false,
      maxWaitMs: 30 * 60_000,
      maxCostUsd: Number(process.env.TAG_MAX_COST_USD ?? "0.50"),
      log: (line) => console.log(`Tagi rekomendacji: ${line}`),
    });
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
