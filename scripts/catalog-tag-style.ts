/**
 * One-off style tags and "gift_for" phrases (lib/recommend/tag-style.ts), through Claude Message Batches.
 *
 *   npm run catalog:tag:style -- --dry-run          count and estimated cost only: no AI, no writes
 *   npm run catalog:tag:style                       submit, wait, save
 *   npm run catalog:tag:style -- --limit 100        at most 100 products
 *   npm run catalog:tag:style -- --resume <batchId> collect a batch that had not ended in time
 *
 * PowerShell swallows the "--": use $env:DRY_RUN = "1", $env:TAG_LIMIT = "100" instead.
 * Limit: TAG_STYLE_BUDGET_USD (default 1.50). Before writing, the old tags go to backups/ (git-ignored).
 * Env: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, ANTHROPIC_API_KEY (not for --dry-run).
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

process.env.REAL_DB ??= "true";

const { values } = parseArgs({
  options: { "dry-run": { type: "boolean", default: false }, limit: { type: "string" }, resume: { type: "string" } },
});

const { getRepos } = await import("../lib/services/db.ts");
const tagStyle = await import("../lib/recommend/tag-style.ts");
const { savePatches, waitForBatch } = await import("../lib/recommend/tagging.ts");
const { messageCostUsd, promptTokens } = await import("../lib/ai/cost.ts");
type StyleTagSource = import("../lib/services/db.ts").StyleTagSource;

const dryRun = values["dry-run"] || process.env.DRY_RUN === "1";
const limit = Number(values.limit ?? process.env.TAG_LIMIT ?? "20000");
const budgetUsd = Number(process.env.TAG_STYLE_BUDGET_USD ?? "1.50");
const maxWaitMs = Number(process.env.TAG_WAIT_MIN ?? "45") * 60_000;
const model = process.env.ANTHROPIC_MODEL || "claude-haiku-5-5";
const usdPln = Number(process.env.USD_PLN_RATE ?? "4");
if (!Number.isInteger(limit) || limit <= 0 || !(budgetUsd > 0)) {
  console.error("--limit i TAG_STYLE_BUDGET_USD muszą być dodatnie.");
  process.exit(1);
}

const repos = getRepos();
const all = await repos.catalog.listForStyleTagging();
const todo = all.filter(tagStyle.needsStyleTags).slice(0, limit);
const estimate = tagStyle.estimateStyleCostUsd(model, todo);
console.log(`Produkty w puli: ${all.length} · do otagowania stylem: ${todo.length} · ${estimate.requests} wiadomości · szac. $${estimate.usd.toFixed(4)} (limit $${budgetUsd.toFixed(2)})`);
if (dryRun) {
  console.log("NA PRÓBĘ: bez AI i bez zapisu.");
  process.exit(0);
}
if (!values.resume && todo.length === 0) process.exit(0);
if (!values.resume && estimate.usd > budgetUsd) {
  console.error("Szacowany koszt przekracza limit: nic nie wysłano. Zmniejsz --limit.");
  process.exit(1);
}
const apiKey = process.env.ANTHROPIC_API_KEY;
if (!apiKey) {
  console.error("Brak ANTHROPIC_API_KEY.");
  process.exit(1);
}
const Anthropic = (await import("@anthropic-ai/sdk")).default;
const client = new Anthropic({ apiKey, maxRetries: 2, logLevel: "off" });

const manifestDir = join(tmpdir(), "prezentoskop-catalog-tag-style");
type Manifest = { batchId: string; chunks: Record<string, string[]> };
let manifest: Manifest;
if (values.resume) {
  manifest = JSON.parse(await readFile(join(manifestDir, `${values.resume}.json`), "utf8")) as Manifest;
} else {
  const chunks = tagStyle.chunkProducts(todo);
  const batch = await client.messages.batches.create({ requests: chunks.map((items, index) => tagStyle.styleTagRequest(model, items, `c${index}`)) });
  manifest = { batchId: batch.id, chunks: Object.fromEntries(chunks.map((items, index) => [`c${index}`, items.map((item) => item.id)])) };
  await mkdir(manifestDir, { recursive: true });
  await writeFile(join(manifestDir, `${batch.id}.json`), JSON.stringify(manifest));
}
console.log(`Batch ${manifest.batchId}: czekam (maks. ${Math.round(maxWaitMs / 60_000)} min)...`);
if (!(await waitForBatch(client, manifest.batchId, { maxWaitMs, log: (line) => console.log(line) }))) {
  console.log(`Batch jeszcze trwa. Dokończ później: npm run catalog:tag:style -- --resume ${manifest.batchId}`);
  process.exit(0);
}

const sources = new Map<string, StyleTagSource>(all.map((product) => [product.id, product]));
const usage = { input: 0, output: 0, cost: 0, model };
const now = new Date().toISOString();
const patches: { id: string; patch: ReturnType<typeof tagStyle.styleTagPatch> }[] = [];
let failed = 0;
for await (const entry of await client.messages.batches.results(manifest.batchId)) {
  const ids = manifest.chunks[entry.custom_id] ?? [];
  if (entry.result.type !== "succeeded") {
    failed++;
    continue;
  }
  const message = entry.result.message;
  usage.model = message.model ?? usage.model;
  usage.input += promptTokens(message.usage);
  usage.output += message.usage.output_tokens;
  usage.cost += messageCostUsd(message.usage) * 0.5;
  // A product that left the pool meanwhile keeps its place in the list, so the numbers stay aligned.
  const products = ids.map((id) => sources.get(id) ?? ({ id: "" } as StyleTagSource));
  const call = message.content.find((block) => block.type === "tool_use");
  for (const added of tagStyle.parseStyleOutput(call && "input" in call ? call.input : null, products)) {
    const product = sources.get(added.id);
    if (product) patches.push({ id: added.id, patch: tagStyle.styleTagPatch(product, added, now) });
  }
}

await mkdir("backups", { recursive: true });
const backup = join("backups", `rec-tags-przed-stylem-${now.slice(0, 19).replace(/:/g, "-")}.json`);
await writeFile(
  backup,
  JSON.stringify(patches.map(({ id }) => { const p = sources.get(id)!; return { id, rec_tags: p.rec_tags, tagged_at: p.tagged_at, gender: p.gender, age_min: p.age_min, age_max: p.age_max }; })),
);
const saved = await savePatches((id, patch) => repos.catalog.saveRecTags(id, patch), patches);

await repos.aiUsage.createMany([
  { result_id: null, step: "catalog_tag", model: usage.model, input_tokens: usage.input, output_tokens: usage.output, web_searches: 0, web_fetches: 0, cost_usd: usage.cost },
]);
console.log(`Zapisane: ${saved}/${todo.length || patches.length} · nieudane wiadomości: ${failed} · kopia starych tagów: ${backup}`);
console.log(`Koszt AI: $${usage.cost.toFixed(4)} (≈ ${(usage.cost * usdPln).toFixed(3)} zł) · tokeny ${usage.input} / ${usage.output}`);
