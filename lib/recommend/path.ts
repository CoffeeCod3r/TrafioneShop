/**
 * Which free path a request takes, before the budget and rate-limit gates (lib/recommend/free.ts).
 * Shared with Node scripts: relative imports with `.ts` extensions only.
 */
import type { ResultPath } from "../db.ts";
import type { ParsedDescription } from "./keywords.ts";

export type FreePath = Exclude<ResultPath, "paid">;

export function choosePath(input: { photo: boolean; parsed: ParsedDescription | null; mode: "smart" | "always" }): FreePath {
  if (input.photo) return "ai_pick";
  if (!input.parsed) return "algo";
  if (input.mode === "always" || !input.parsed.fullyRecognized) return "ai_pick";
  return "algo_kw";
}
