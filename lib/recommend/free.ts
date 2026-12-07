/**
 * Free result, "algorithm first" (FREE_ENGINE=algo): lib/recommend/pipeline.ts plus the request plumbing
 * (result memory, budget and rate-limit gates, saving the result, AI usage, unknown description words).
 * Result memory: an ai_pick result without a photo is remembered for 24 h under a salted hash of the normalized
 * answers and description; the same quiz then gets the same picks without a new AI call. The algorithm paths are
 * not remembered: they cost nothing, answer in milliseconds, and a new search should show other picks.
 * PRIVACY: never logs or stores the description text or the photo. The photo only goes to the AI call. Unknown
 * description words (no names, no digits, max 5) are counted in unknown_keywords with no link to the result or visitor.
 */
import { randomUUID } from "node:crypto";

import { after } from "next/server";

import { recordAiUsage } from "@/lib/ai/usage";
import type { StyleProfile } from "@/lib/analyze/schema";
import type { FreeSource, ResultPath } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { describeError, logEvent } from "@/lib/log";
import type { QuizAnswers } from "@/lib/quiz/schema";
import { consumeRateLimit } from "@/lib/rate-limit";
import { createResult, profileOf } from "@/lib/results";
import { findRememberedResult, freeAiHash, isDailyBudgetExceeded } from "@/lib/search/gates";
import { getAi, type Photo } from "@/lib/services/ai";
import { getRepos } from "@/lib/services/db";

import { parseDescription } from "./keywords";
import { choosePath } from "./path";
import { runPipeline, type AiGate } from "./pipeline";

export type FreeOutcome = {
  resultId: string;
  refCode: string;
  profile: StyleProfile;
  path: ResultPath;
  freeSource: FreeSource;
  notice?: string;
};

function recordUnknown(words: string[]): void {
  if (words.length === 0) return;
  after(async () => {
    try {
      await getRepos().unknownKeywords.record(words);
    } catch (error) {
      logEvent("keywords.record_failed", describeError(error));
    }
  });
}

/**
 * Before the AI call: the daily AI budget (DAILY_AI_BUDGET_PLN; paid searches go on) and 5 AI calls per IP per
 * hour. Any database error closes the gate: the algorithm answers instead (no AI spend without a working limit).
 */
function aiGateFor(ipHash: string): () => Promise<AiGate> {
  return async () => {
    try {
      if (await isDailyBudgetExceeded()) return "budget";
      return (await consumeRateLimit("aiPick", ipHash)) ? "ok" : "limit";
    } catch (error) {
      logEvent("free_pick.gate_failed", describeError(error));
      return "limit";
    }
  };
}

export async function runFreeAlgo(input: {
  answers: QuizAnswers;
  photo: Photo | null;
  source: string | null | undefined;
  /** A/B variant label, already checked (lib/experiments.ts parseExperimentLabel). */
  experiment?: string | null;
  /** Salted hash of the visitor's IP (rate limit of the AI path). */
  ipHash: string;
}): Promise<FreeOutcome> {
  const started = performance.now();
  const { answers, photo, source } = input;
  const descriptionMode = getEnv().DESCRIPTION_AI_MODE;

  // Result memory (ai_pick without a photo only): checked before any AI call is paid for.
  let memoryKey: string | null = null;
  if (!photo && answers.description?.trim()) {
    const planned = choosePath({ photo: false, parsed: parseDescription(answers.description), mode: descriptionMode });
    if (planned === "ai_pick") {
      memoryKey = freeAiHash(answers);
      const remembered = await findRememberedResult(memoryKey);
      if (remembered) {
        const reasons = (remembered.reasons ?? {}) as Record<string, string>;
        const profile = profileOf(remembered);
        const saved = await createResult({
          answers,
          profile,
          picks: remembered.product_ids.map((productId) => ({ productId, reason: reasons[productId] ?? "" })),
          summary: remembered.pick_summary,
          source,
          experiment: input.experiment,
          freeSource: "cache",
          path: "ai_pick",
        });
        logEvent("analyze.done", { freeSource: "cache", path: "ai_pick", ms: Math.round(performance.now() - started) });
        return { resultId: saved.id, refCode: saved.refCode, profile, path: "ai_pick", freeSource: "cache" };
      }
    }
  }

  const id = randomUUID();
  const result = await runPipeline(
    { answers, photo, descriptionMode, seed: id },
    {
      pickFree: (request) => getAi().pickFree(request),
      styleFromPhoto: (image) => getAi().styleFromPhoto(image),
      aiGate: aiGateFor(input.ipHash),
      log: (event, data) => logEvent(event, data),
    },
  );
  if (result.parsed) recordUnknown(result.parsed.unknown);

  const profile: StyleProfile = { styleProfile: result.styleProfile, tags: result.wanted.interests, avoid: result.wanted.avoid };
  const saved = await createResult({
    id,
    answers,
    profile,
    picks: result.picks,
    summary: result.summary,
    source,
    experiment: input.experiment,
    freeSource: result.freeSource,
    path: result.path,
    // Only real AI picks are remembered (never a fallback, never with a photo).
    quizHash: memoryKey && result.freeSource === "ai_pick" ? memoryKey : null,
  });
  if (result.usage.length > 0) await recordAiUsage(result.usage, saved.id, result.path);
  logEvent("analyze.done", {
    freeSource: result.freeSource,
    path: result.path,
    withPhoto: photo !== null,
    algoMs: result.recommendation.ms,
    ms: Math.round(performance.now() - started),
    picks: result.picks.length,
  });
  return { resultId: saved.id, refCode: saved.refCode, profile, path: result.path, freeSource: result.freeSource, notice: result.notice };
}
