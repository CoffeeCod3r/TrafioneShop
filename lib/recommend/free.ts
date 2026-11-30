/**
 * Free result, "algorithm first" (FREE_ENGINE=algo): lib/recommend/pipeline.ts plus the request plumbing
 * (saving the result, AI usage, unknown description words).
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
import { createResult } from "@/lib/results";
import { getAi, type Photo } from "@/lib/services/ai";
import { getRepos } from "@/lib/services/db";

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

export async function runFreeAlgo(input: {
  answers: QuizAnswers;
  photo: Photo | null;
  source: string | null | undefined;
  /** Budget and rate-limit check before the AI call (ai_pick only). */
  aiGate?: () => Promise<AiGate>;
}): Promise<FreeOutcome> {
  const started = performance.now();
  const { answers, photo, source } = input;
  const id = randomUUID();
  const result = await runPipeline(
    { answers, photo, descriptionMode: getEnv().DESCRIPTION_AI_MODE, seed: id },
    {
      pickFree: (request) => getAi().pickFree(request),
      aiGate: input.aiGate ?? (async () => "ok"),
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
    freeSource: result.freeSource,
    path: result.path,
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
