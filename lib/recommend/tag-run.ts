/**
 * One run of `npm run catalog:tag` (also called after catalog:build in the nightly job and after a feed import).
 * Shared with Node scripts: relative imports with `.ts` extensions only.
 */
import type Anthropic from "@anthropic-ai/sdk";

import type { UsageEntry } from "../search/core.ts";
import type { Repos, RecTagSource } from "../services/db.ts";
import {
  collectTagBatch,
  estimateBatchCostUsd,
  planTagging,
  readManifest,
  savePatches,
  submitTagBatch,
  waitForBatch,
} from "./tagging.ts";

export type CatalogTagOptions = {
  repos: Repos;
  /** null = rules only (no AI key, or --rules-only). */
  client: Anthropic | null;
  model: string;
  limit: number;
  dryRun: boolean;
  /** Collect an earlier batch instead of submitting a new one. */
  resumeBatchId?: string;
  /** How long to wait for the batch (it usually ends within minutes, at most 24 h). */
  maxWaitMs: number;
  /** Do not submit a batch whose estimated cost is above this (USD). */
  maxCostUsd: number;
  log: (line: string) => void;
};

export type CatalogTagSummary = {
  untagged: number;
  byRules: number;
  forAi: number;
  byAi: number;
  estimatedUsd: number;
  costUsd: number;
  batchId: string | null;
  /** true: the batch has not ended in time; run again with --resume <batchId>. */
  pending: boolean;
  usage: UsageEntry | null;
};

export async function runCatalogTag(options: CatalogTagOptions): Promise<CatalogTagSummary> {
  const { repos, client, model, log } = options;
  const products = await repos.catalog.listForRecTagging(options.limit);
  const plan = planTagging(products);
  const estimate = estimateBatchCostUsd(model, plan.forAi.map((item) => item.product));
  const summary: CatalogTagSummary = {
    untagged: products.length,
    byRules: plan.byRules.length,
    forAi: plan.forAi.length,
    byAi: 0,
    estimatedUsd: estimate.usd,
    costUsd: 0,
    batchId: options.resumeBatchId ?? null,
    pending: false,
    usage: null,
  };
  log(`Bez tagów: ${products.length} · wystarczą reguły: ${plan.byRules.length} · do AI: ${plan.forAi.length} (${estimate.requests} wiadomości w batchu, szac. $${estimate.usd.toFixed(4)})`);
  if (options.dryRun) return summary;

  const savedByRules = await savePatches((id, patch) => repos.catalog.saveRecTags(id, patch), plan.byRules);
  log(`Zapisane z reguł: ${savedByRules}`);

  if (!client || (plan.forAi.length === 0 && !options.resumeBatchId)) return summary;
  if (!options.resumeBatchId && estimate.usd > options.maxCostUsd) {
    log(`Batch pominięty: szacowany koszt $${estimate.usd.toFixed(4)} > limit $${options.maxCostUsd.toFixed(2)}.`);
    return summary;
  }

  const manifest = options.resumeBatchId
    ? await readManifest(options.resumeBatchId)
    : await submitTagBatch(client, model, plan.forAi);
  summary.batchId = manifest.batchId;
  log(`Batch ${manifest.batchId}: ${Object.keys(manifest.chunks).length} wiadomości. Czekam (maks. ${Math.round(options.maxWaitMs / 60_000)} min)...`);
  const ended = await waitForBatch(client, manifest.batchId, { maxWaitMs: options.maxWaitMs, log });
  if (!ended) {
    summary.pending = true;
    log(`Batch jeszcze trwa. Dokończ później: npm run catalog:tag -- --resume ${manifest.batchId}`);
    return summary;
  }

  const sources = new Map<string, RecTagSource>(products.map((product) => [product.id, product]));
  const collected = await collectTagBatch(client, manifest, sources);
  summary.byAi = await savePatches((id, patch) => repos.catalog.saveRecTags(id, patch), collected.patches);
  summary.costUsd = collected.usage.costUsd ?? 0;
  summary.usage = collected.usage;
  log(`Otagowane przez AI: ${summary.byAi}/${plan.forAi.length} · nieudane wiadomości: ${collected.failedRequests} · koszt $${summary.costUsd.toFixed(4)}`);
  return summary;
}
