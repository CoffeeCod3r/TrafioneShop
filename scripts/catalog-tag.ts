/**
 * Recommendation tags for products with tagged_at null (lib/recommend/tagging.ts).
 *
 *   npm run catalog:tag                          rules first, the rest through Claude Message Batches (50 % cheaper)
 *   npm run catalog:tag -- --dry-run             counts and estimated cost only: no AI, no writes
 *   npm run catalog:tag -- --limit 200           at most 200 products
 *   npm run catalog:tag -- --rules-only          rules only, no AI
 *   npm run catalog:tag -- --resume <batchId>    collect a batch that had not ended in time
 *
 * PowerShell swallows the "--": use $env:DRY_RUN = "1", $env:TAG_LIMIT = "200", $env:RULES_ONLY = "1" instead.
 * Limits: TAG_MAX_COST_USD (default 0.50) per batch, TAG_WAIT_MIN (default 45) minutes of waiting.
 * Env: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, ANTHROPIC_API_KEY (not for --dry-run / --rules-only).
 * The old base-tag step (products.tags, gift types) stays in `npm run catalog:nightly -- --steps tag`.
 */
import { parseArgs } from "node:util";

process.env.REAL_DB ??= "true";

const { values } = parseArgs({
  options: {
    "dry-run": { type: "boolean", default: false },
    "rules-only": { type: "boolean", default: false },
    limit: { type: "string" },
    resume: { type: "string" },
  },
});

const { getRepos } = await import("../lib/services/db.ts");
const { runCatalogTag } = await import("../lib/recommend/tag-run.ts");

const dryRun = values["dry-run"] || process.env.DRY_RUN === "1";
const rulesOnly = values["rules-only"] || process.env.RULES_ONLY === "1";
const limit = Number(values.limit ?? process.env.TAG_LIMIT ?? "5000");
const maxCostUsd = Number(process.env.TAG_MAX_COST_USD ?? "0.50");
const maxWaitMs = Number(process.env.TAG_WAIT_MIN ?? "45") * 60_000;
const model = process.env.ANTHROPIC_MODEL || "claude-haiku-5-5";

if (!Number.isInteger(limit) || limit <= 0) {
  console.error("--limit musi być dodatnią liczbą całkowitą.");
  process.exit(1);
}

const repos = getRepos();
let client = null;
if (!dryRun && !rulesOnly) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    console.error("Brak ANTHROPIC_API_KEY. Użyj --rules-only albo --dry-run.");
    process.exit(1);
  }
  const Anthropic = (await import("@anthropic-ai/sdk")).default;
  client = new Anthropic({ apiKey, maxRetries: 2, logLevel: "off" });
}

if (dryRun) console.log("NA PRÓBĘ: bez AI i bez zapisu.\n");
const summary = await runCatalogTag({
  repos,
  client,
  model,
  limit,
  dryRun,
  resumeBatchId: values.resume,
  maxWaitMs,
  maxCostUsd,
  log: (line) => console.log(line),
});

if (summary.usage && (summary.usage.inputTokens > 0 || summary.usage.outputTokens > 0)) {
  await repos.aiUsage.createMany([
    {
      result_id: null,
      step: "catalog_tag",
      model: summary.usage.model,
      input_tokens: summary.usage.inputTokens,
      output_tokens: summary.usage.outputTokens,
      web_searches: 0,
      web_fetches: 0,
      cost_usd: summary.usage.costUsd ?? null,
    },
  ]);
}

console.log(
  `\nKoszt AI: $${summary.costUsd.toFixed(4)} (≈ ${(summary.costUsd * Number(process.env.USD_PLN_RATE ?? "4")).toFixed(3)} zł)` +
    (dryRun ? ` · szacunek: $${summary.estimatedUsd.toFixed(4)}` : "") +
    (summary.pending ? ` · batch ${summary.batchId} jeszcze trwa` : ""),
);
