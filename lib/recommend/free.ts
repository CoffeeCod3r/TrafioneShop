/**
 * Free result, "algorithm first" (FREE_ENGINE=algo):
 *   algo     quiz only, no description, no photo                  -> no AI call
 * Returns null for requests this engine does not handle yet (they keep the legacy flow).
 * PRIVACY: never logs or stores the description text or the photo.
 */
import { randomUUID } from "node:crypto";

import type { StyleProfile } from "@/lib/analyze/schema";
import type { FreeSource, ResultPath } from "@/lib/db";
import { logEvent } from "@/lib/log";
import type { QuizAnswers } from "@/lib/quiz/schema";
import { createResult } from "@/lib/results";
import type { Photo } from "@/lib/services/ai";

import { profileText, recommend, wantedFromQuiz } from "./score";

export type FreeOutcome = {
  resultId: string;
  refCode: string;
  profile: StyleProfile;
  path: ResultPath;
  freeSource: FreeSource;
  notice?: string;
};

export async function runFreeAlgo(input: {
  answers: QuizAnswers;
  photo: Photo | null;
  source: string | null | undefined;
}): Promise<FreeOutcome | null> {
  const { answers, photo, source } = input;
  if (photo || answers.description?.trim()) return null;

  const wanted = wantedFromQuiz(answers);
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
    freeSource: "algo",
    path: "algo",
  });
  logEvent("analyze.done", { freeSource: "algo", path: "algo", ms: recommendation.ms, picks: recommendation.picks.length });
  return { resultId: saved.id, refCode: saved.refCode, profile, path: "algo", freeSource: "algo" };
}
