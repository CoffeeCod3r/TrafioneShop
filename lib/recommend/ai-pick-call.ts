/**
 * The "ai_pick" API call: ONE Haiku request (no web tools) choosing 5 of the algorithm's candidates.
 * The whole step, including one retry on an unusable answer, stays within 12 s; an API error or timeout returns
 * { error: true } and the caller shows the algorithm's own result. The photo is only passed through to the API:
 * never stored, logged or cached here.
 * Shared with Node scripts (eval:free): relative imports with `.ts` extensions only; the client is passed in.
 */
import type Anthropic from "@anthropic-ai/sdk";

import { messageCostUsd, promptTokens } from "../ai/cost.ts";
import type { QuizAnswers } from "../quiz/schema.ts";
import type { UsageEntry } from "../search/core.ts";
import {
  buildUserText,
  FREE_PICK_MAX_TOKENS,
  FREE_PICK_SYSTEM_PROMPT,
  FREE_PICK_TIMEOUT_MS,
  SAVE_FREE_PICKS_TOOL,
  validateFreePicks,
  type FreePickCandidate,
  type FreePickResult,
} from "./ai-pick.ts";

export type FreePickPhoto = { mediaType: "image/jpeg"; base64: string };

export async function callFreePick(
  client: Anthropic,
  model: string,
  input: { answers: QuizAnswers; photo: FreePickPhoto | null; candidates: FreePickCandidate[] },
  log: (event: string, data: Record<string, string | number | boolean | null | undefined>) => void = () => undefined,
): Promise<FreePickResult> {
  const usage: UsageEntry[] = [];
  const deadline = Date.now() + FREE_PICK_TIMEOUT_MS;
  const content: Anthropic.ContentBlockParam[] = [];
  if (input.photo) {
    content.push({ type: "image", source: { type: "base64", media_type: input.photo.mediaType, data: input.photo.base64 } });
  }
  content.push({ type: "text", text: buildUserText(input.answers, input.candidates, input.photo !== null) });

  for (let attempt = 1; attempt <= 2; attempt++) {
    const timeout = deadline - Date.now();
    // A retry only makes sense with enough time left for a whole answer.
    if (timeout < (attempt === 1 ? 1 : 4_000)) break;
    try {
      const message = await client.messages.create(
        {
          model,
          max_tokens: FREE_PICK_MAX_TOKENS,
          // No thinking: a short forced tool call, latency matters more than depth here.
          thinking: { type: "disabled" },
          // Tools render before system: one breakpoint on the system prompt caches both (same for every request).
          system: [{ type: "text", text: FREE_PICK_SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
          tools: [SAVE_FREE_PICKS_TOOL],
          tool_choice: { type: "tool", name: SAVE_FREE_PICKS_TOOL.name, disable_parallel_tool_use: true },
          messages: [{ role: "user", content }],
        },
        { timeout, maxRetries: 0 },
      );
      usage.push({
        step: "free_pick",
        model: message.model ?? model,
        inputTokens: promptTokens(message.usage),
        outputTokens: message.usage.output_tokens,
        costUsd: messageCostUsd(message.usage),
        cacheReadTokens: message.usage.cache_read_input_tokens ?? 0,
      });
      const toolUse = message.content.find(
        (block): block is Anthropic.ToolUseBlock => block.type === "tool_use" && block.name === SAVE_FREE_PICKS_TOOL.name,
      );
      const validated = validateFreePicks(toolUse?.input, input.candidates);
      if (validated.valid) return { ...validated, usage, error: false };
      log("free_pick.invalid_tool_output", { attempt, stopReason: message.stop_reason ?? undefined });
    } catch (error) {
      log("free_pick.model_error", { attempt, name: error instanceof Error ? error.name : "unknown", status: (error as { status?: number }).status });
      return { picks: [], photoShowsChild: false, valid: false, usage, error: true };
    }
  }
  return { picks: [], photoShowsChild: false, valid: false, usage, error: true };
}
