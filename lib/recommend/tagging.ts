/**
 * `npm run catalog:tag` logic: recommendation tags for products with tagged_at null.
 * 1. Rules (lib/recommend/rules.ts, no AI) for every product; products where the rules found an interest and a
 *    style are saved right away.
 * 2. The rest goes to Claude through Message Batches (lib/recommend/tag-ai.ts), 50 products per message.
 *    Rule tags and AI tags are merged; a product the AI did not return keeps tagged_at null (retried next run),
 *    and the algorithm uses its rule tags meanwhile.
 * Shared with Node scripts: relative imports with `.ts` extensions only.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type Anthropic from "@anthropic-ai/sdk";

import { messageCostUsd, promptTokens } from "../ai/cost.ts";
import type { Json } from "../db.ts";
import type { UsageEntry } from "../search/core.ts";
import type { RecTagPatch, RecTagSource } from "../services/db.ts";
import { ruleTags, rulesAreEnough, type RuleTags } from "./rules.ts";
import { estimateTokens, parseTagOutput, tagRequest, TAG_PRODUCTS_PER_MESSAGE, type AiTagResult } from "./tag-ai.ts";
import { mergeRecTags } from "./taxonomy.ts";

/** Batch API price factor (50 % of the standard token price). */
export const BATCH_PRICE_FACTOR = 0.5;

export type TagPlan = {
  /** Fully tagged by the rules. */
  byRules: { id: string; patch: RecTagPatch }[];
  /** Need the AI (with their rule tags, merged in later). */
  forAi: { product: RecTagSource; rules: RuleTags }[];
};

export function patchOf(rules: RuleTags, ai: AiTagResult | null, now: string): RecTagPatch {
  const tags = ai ? mergeRecTags(rules.tags, ai.tags) : rules.tags;
  return {
    rec_tags: tags as unknown as Json,
    gender: rules.gender !== "any" ? rules.gender : (ai?.gender ?? "any"),
    age_min: ai?.ageMin ?? rules.ageMin,
    age_max: rules.ageMax ?? ai?.ageMax ?? null,
    tagged_at: now,
  };
}

export function planTagging(products: RecTagSource[], now = new Date().toISOString()): TagPlan {
  const plan: TagPlan = { byRules: [], forAi: [] };
  for (const product of products) {
    const rules = ruleTags(product);
    if (rulesAreEnough(rules.tags)) plan.byRules.push({ id: product.id, patch: patchOf(rules, null, now) });
    else plan.forAi.push({ product, rules });
  }
  return plan;
}

export function chunk<T>(items: T[], size = TAG_PRODUCTS_PER_MESSAGE): T[][] {
  const chunks: T[][] = [];
  for (let start = 0; start < items.length; start += size) chunks.push(items.slice(start, start + size));
  return chunks;
}

/** Estimated batch cost in USD (Haiku 5.5 short-prompt card, batch discount). */
export function estimateBatchCostUsd(model: string, products: RecTagSource[]): { requests: number; usd: number } {
  const chunks = chunk(products);
  let usd = 0;
  chunks.forEach((items, index) => {
    const tokens = estimateTokens(tagRequest(model, items, String(index)), items.length);
    usd += messageCostUsd({ input_tokens: tokens.input, output_tokens: tokens.output }) * BATCH_PRICE_FACTOR;
  });
  return { requests: chunks.length, usd };
}

type BatchManifest = { batchId: string; model: string; chunks: Record<string, string[]> };

const manifestDir = () => join(tmpdir(), "prezentoskop-catalog-tag");
const manifestPath = (batchId: string) => join(manifestDir(), `${batchId}.json`);

export async function readManifest(batchId: string): Promise<BatchManifest> {
  return JSON.parse(await readFile(manifestPath(batchId), "utf8")) as BatchManifest;
}

/** Submits one batch for the AI part and remembers which products are in which request (for --resume). */
export async function submitTagBatch(
  client: Anthropic,
  model: string,
  items: TagPlan["forAi"],
): Promise<BatchManifest> {
  const chunks = chunk(items.map((item) => item.product));
  const requests = chunks.map((products, index) => tagRequest(model, products, `c${index}`));
  const batch = await client.messages.batches.create({ requests });
  const manifest: BatchManifest = {
    batchId: batch.id,
    model,
    chunks: Object.fromEntries(chunks.map((products, index) => [`c${index}`, products.map((product) => product.id)])),
  };
  await mkdir(manifestDir(), { recursive: true });
  await writeFile(manifestPath(batch.id), JSON.stringify(manifest));
  return manifest;
}

/** Waits until the batch has ended (or the time is up). Returns false on timeout. */
export async function waitForBatch(
  client: Anthropic,
  batchId: string,
  options: { maxWaitMs: number; pollMs?: number; log?: (line: string) => void },
): Promise<boolean> {
  const deadline = Date.now() + options.maxWaitMs;
  for (;;) {
    const batch = await client.messages.batches.retrieve(batchId);
    if (batch.processing_status === "ended") return true;
    options.log?.(`  batch ${batch.processing_status}: ${batch.request_counts.processing} w toku, ${batch.request_counts.succeeded} gotowe`);
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, options.pollMs ?? 20_000));
  }
}

/**
 * Reads the results of an ended batch. `sources` must contain the products of the manifest (their rule tags
 * are recomputed). Returns patches for the products the AI tagged, and the usage (with the batch discount).
 */
export async function collectTagBatch(
  client: Anthropic,
  manifest: BatchManifest,
  sources: Map<string, RecTagSource>,
  now = new Date().toISOString(),
): Promise<{ patches: { id: string; patch: RecTagPatch }[]; usage: UsageEntry; failedRequests: number }> {
  const usage: UsageEntry = { step: "catalog_tag", model: manifest.model, inputTokens: 0, outputTokens: 0, costUsd: 0 };
  const patches: { id: string; patch: RecTagPatch }[] = [];
  let failedRequests = 0;
  for await (const entry of await client.messages.batches.results(manifest.batchId)) {
    const ids = manifest.chunks[entry.custom_id] ?? [];
    const products = ids.map((id) => sources.get(id)).filter((product): product is RecTagSource => Boolean(product));
    if (entry.result.type !== "succeeded") {
      failedRequests++;
      continue;
    }
    const message = entry.result.message;
    usage.model = message.model ?? usage.model;
    usage.inputTokens += promptTokens(message.usage);
    usage.outputTokens += message.usage.output_tokens;
    usage.costUsd = (usage.costUsd ?? 0) + messageCostUsd(message.usage) * BATCH_PRICE_FACTOR;
    // Ids that are no longer untagged (tagged meanwhile) are simply not in `sources`: the products list stays aligned.
    if (products.length !== ids.length) {
      failedRequests++;
      continue;
    }
    const call = message.content.find((block): block is Anthropic.ToolUseBlock => block.type === "tool_use");
    for (const result of parseTagOutput(call?.input, products)) {
      const product = sources.get(result.id)!;
      patches.push({ id: result.id, patch: patchOf(ruleTags(product), result, now) });
    }
  }
  return { patches, usage, failedRequests };
}

/** Saves patches with a few writes at a time. */
export async function savePatches(
  save: (id: string, patch: RecTagPatch) => Promise<void>,
  patches: { id: string; patch: RecTagPatch }[],
  concurrency = 8,
): Promise<number> {
  let next = 0;
  let saved = 0;
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (next < patches.length) {
        const item = patches[next++];
        await save(item.id, item.patch);
        saved++;
      }
    }),
  );
  return saved;
}
