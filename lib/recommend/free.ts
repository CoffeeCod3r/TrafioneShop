/**
 * Free result, "algorithm first" (FREE_ENGINE=algo):
 *   algo     quiz only, no description, no photo                         -> no AI call
 *   algo_kw  description fully recognized by the dictionary (keywords.ts) -> no AI call
 * Returns null for requests this engine does not handle yet (they keep the legacy flow).
 * PRIVACY: never logs or stores the description text or the photo. Unknown description words (no names, no digits,
 * max 5) are counted in unknown_keywords without any link to the result or the visitor.
 */
import { randomUUID } from "node:crypto";

import { after } from "next/server";

import type { StyleProfile } from "@/lib/analyze/schema";
import type { FreeSource, ResultPath } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { describeError, logEvent } from "@/lib/log";
import type { QuizAnswers } from "@/lib/quiz/schema";
import { createResult } from "@/lib/results";
import type { Photo } from "@/lib/services/ai";
import { getRepos } from "@/lib/services/db";

import { parseDescription } from "./keywords";
import { choosePath } from "./path";
import { applyDescription, profileText, recommend, wantedFromQuiz } from "./score";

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
}): Promise<FreeOutcome | null> {
  const { answers, photo, source } = input;
  const description = answers.description?.trim() ?? "";
  const parsed = description ? parseDescription(description) : null;
  if (parsed) recordUnknown(parsed.unknown);

  const path = choosePath({ photo: photo !== null, parsed, mode: getEnv().DESCRIPTION_AI_MODE });
  if (path === "ai_pick") return null;

  const wanted = parsed ? applyDescription(wantedFromQuiz(answers), parsed) : wantedFromQuiz(answers);
  const id = randomUUID();
  const recommendation = await recommend(wanted, id);
  const profile: StyleProfile = { styleProfile: profileText(wanted), tags: wanted.interests, avoid: wanted.avoid };
  const saved = await createResult({
    id,
    answers,
    profile,
    picks: recommendation.picks,
    summary: recommendation.summary,
    source,
    freeSource: path,
    path,
  });
  logEvent("analyze.done", { freeSource: path, path, ms: recommendation.ms, picks: recommendation.picks.length });
  return { resultId: saved.id, refCode: saved.refCode, profile, path, freeSource: path };
}
