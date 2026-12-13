import { flushAiObservability, getAnthropic } from "@/lib/ai/anthropic";
import { getEnv } from "@/lib/env";
import { logEvent } from "@/lib/log";
import type { FreePickCandidate, FreePickResult } from "@/lib/recommend/ai-pick";
import { callFreePick } from "@/lib/recommend/ai-pick-call";
import type { QuizAnswers } from "@/lib/quiz/schema";
import type { Photo } from "@/lib/services/ai";

/** Real AiService.pickFree: the free "ai_pick" call (lib/recommend/ai-pick-call.ts) with the server's client. */
export function pickFreeWithClaude(input: { answers: QuizAnswers; photo: Photo | null; candidates: FreePickCandidate[] }): Promise<FreePickResult> {
  return callFreePick(getAnthropic(), getEnv().ANTHROPIC_MODEL, input, (event, data) => logEvent(event, data)).finally(flushAiObservability);
}
