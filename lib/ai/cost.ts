// AI cost (USD) for claude-haiku-5-5. No runtime imports: this file is also bundled into the Edge Function.
//
// Haiku 5.5 has two rate cards chosen PER REQUEST by prompt length: up to 100K prompt tokens $0.10 / $0.50 per
// MTok (input / output), above it $0.50 / $2.50. Cache reads cost 0.1x and 5-minute cache writes 1.25x of the
// input rate of that card. Web search: $0.01 per search; web fetch has no fee beyond its tokens.
// A web search run resends the whole conversation (with opened pages) on every request, so later requests often
// cross 100K: the cost must be computed per request (messageCostUsd) and stored with the usage row (cost_usd).

export const AI_PRICES = {
  inputPerMTok: 0.1,
  outputPerMTok: 0.5,
  longInputPerMTok: 0.5,
  longOutputPerMTok: 2.5,
  longPromptTokens: 100_000,
  cacheReadFactor: 0.1,
  cacheWriteFactor: 1.25,
  perWebSearch: 0.01,
};

/** The `usage` object of one Messages API response (only the fields we read). */
export type MessageUsageLike = {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  server_tool_use?: { web_search_requests?: number | null } | null;
};

/** All prompt tokens of one request (uncached + cache read + cache write). */
export function promptTokens(usage: MessageUsageLike): number {
  return usage.input_tokens + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0);
}

/** Exact cost of one request, including its web search fees. */
export function messageCostUsd(usage: MessageUsageLike): number {
  const long = promptTokens(usage) > AI_PRICES.longPromptTokens;
  const input = long ? AI_PRICES.longInputPerMTok : AI_PRICES.inputPerMTok;
  const output = long ? AI_PRICES.longOutputPerMTok : AI_PRICES.outputPerMTok;
  return (
    (usage.input_tokens / 1e6) * input +
    ((usage.cache_read_input_tokens ?? 0) / 1e6) * input * AI_PRICES.cacheReadFactor +
    ((usage.cache_creation_input_tokens ?? 0) / 1e6) * input * AI_PRICES.cacheWriteFactor +
    (usage.output_tokens / 1e6) * output +
    (usage.server_tool_use?.web_search_requests ?? 0) * AI_PRICES.perWebSearch
  );
}

type UsageRowLike = { input_tokens: number; output_tokens: number; web_searches: number; cost_usd?: number | string | null };

/**
 * Cost of a stored usage row: the exact per-request sum when recorded (cost_usd), else the old estimate for rows
 * written before cost_usd existed (short-prompt rate card, so those rows may be under-counted).
 */
export function usageCostUsd(row: UsageRowLike): number {
  if (row.cost_usd !== null && row.cost_usd !== undefined) return Number(row.cost_usd);
  return (
    (row.input_tokens / 1e6) * AI_PRICES.inputPerMTok +
    (row.output_tokens / 1e6) * AI_PRICES.outputPerMTok +
    row.web_searches * AI_PRICES.perWebSearch
  );
}
