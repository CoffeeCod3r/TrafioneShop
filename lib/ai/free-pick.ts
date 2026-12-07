import { getAnthropic } from "@/lib/ai/anthropic";
import { getEnv } from "@/lib/env";
import { logEvent } from "@/lib/log";
import type { FreePickInput, FreePickResult } from "@/lib/recommend/ai-pick";
import { callFreePick } from "@/lib/recommend/ai-pick-call";
import { callPhotoStyle, type PhotoStyleResult } from "@/lib/recommend/photo-style";
import type { Photo } from "@/lib/services/ai";

/** Real AiService.pickFree: the free "ai_pick" call (lib/recommend/ai-pick-call.ts) with the server's client. */
export function pickFreeWithClaude(input: FreePickInput): Promise<FreePickResult> {
  return callFreePick(getAnthropic(), getEnv().ANTHROPIC_MODEL, input, (event, data) => logEvent(event, data));
}

/** Real AiService.styleFromPhoto (lib/recommend/photo-style.ts). */
export function styleFromPhotoWithClaude(photo: Photo): Promise<PhotoStyleResult> {
  return callPhotoStyle(getAnthropic(), getEnv().ANTHROPIC_MODEL, photo, (event, data) => logEvent(event, data));
}
