/**
 * The free "algorithm first" pipeline without request plumbing (lib/recommend/free.ts adds saving, usage records
 * and the gates' storage). Shared by /api/analyze and `npm run eval:free`, so the eval measures the real code.
 *   algo     quiz only                                  -> no AI
 *   algo_kw  description fully recognized (keywords.ts)  -> no AI
 *   ai_pick  photo, or unknown words in the description  -> one Haiku call choosing 5 of the top 25, then max 2 per
 *            shop and min 3 categories (score.ts enforceDiversity)
 * Shared with Node scripts: relative imports with `.ts` extensions only.
 */
import type { FreeSource } from "../db.ts";
import type { QuizAnswers } from "../quiz/schema.ts";
import type { UsageEntry } from "../search/core.ts";
import { FREE_PICK_COUNT, type FreePick, type FreePickCandidate, type FreePickResult } from "./ai-pick.ts";
import type { FreePickPhoto } from "./ai-pick-call.ts";
import { parseDescription, type ParsedDescription } from "./keywords.ts";
import { choosePath, type FreePath } from "./path.ts";
import { aiCandidates, applyDescription, enforceDiversity, profileText, reasonFor, recommend, wantedFromQuiz, type Recommendation, type Wanted } from "./score.ts";

/** Shown when a child's photo was not analyzed (same text as lib/analyze/schema.ts CHILD_PHOTO_NOTICE). */
export const CHILD_NOTICE = "Nie analizujemy zdjęć dzieci, dobierzemy prezent na podstawie odpowiedzi";

/** Why the AI step was skipped: daily budget used up, hourly limit for this IP reached. */
export type AiGate = "ok" | "budget" | "limit";

export type PipelineDeps = {
  pickFree: (input: { answers: QuizAnswers; photo: FreePickPhoto | null; candidates: FreePickCandidate[] }) => Promise<FreePickResult>;
  /** Called only on the ai_pick path, right before the AI call (budget, rate limit). */
  aiGate: () => Promise<AiGate>;
  log?: (event: string, data: Record<string, string | number | boolean | null | undefined>) => void;
};

export type PipelineResult = {
  /** The path the request took (an ai_pick that the gates stopped is recorded as algo / algo_kw). */
  path: FreePath;
  /** The path chosen before the gates. */
  plannedPath: FreePath;
  freeSource: FreeSource;
  wanted: Wanted;
  parsed: ParsedDescription | null;
  recommendation: Recommendation;
  picks: FreePick[];
  summary: string;
  styleProfile: string;
  usage: UsageEntry[];
  notice?: string;
  /** Candidates sent to the AI (ai_pick only), for the eval report. */
  aiCandidates: number;
};

/** The AI's choice made diverse (shops, categories); free places come from the algorithm's ranking. */
function diverseAiPicks(aiPicks: FreePick[], recommendation: Recommendation, wanted: Wanted): FreePick[] {
  const chosen = aiPicks.flatMap((pick) => recommendation.ranked.find((item) => item.row.id === pick.productId) ?? []);
  const reasons = new Map(aiPicks.map((pick) => [pick.productId, pick.reason]));
  return enforceDiversity(chosen, recommendation.ranked).map((item) => ({
    productId: item.row.id,
    reason: reasons.get(item.row.id) ?? reasonFor(item, wanted),
  }));
}

function aiSummary(picks: FreePick[], recommendation: Recommendation): string {
  const first = picks[0];
  const product = first && recommendation.ranked.find((item) => item.row.id === first.productId);
  if (!first || !product) return recommendation.summary;
  return (
    `Na pierwsze miejsce stawiamy „${product.row.name.slice(0, 80)}”. ${first.reason.replace(/\.?$/, ".")} ` +
    "Pozostałe propozycje to inne pomysły w Twoim budżecie, gdyby faworyt nie pasował."
  );
}

export async function runPipeline(
  input: { answers: QuizAnswers; photo: FreePickPhoto | null; descriptionMode: "smart" | "always"; seed: string },
  deps: PipelineDeps,
): Promise<PipelineResult> {
  const { answers, photo } = input;
  const description = answers.description?.trim() ?? "";
  const parsed = description ? parseDescription(description) : null;
  const plannedPath = choosePath({ photo: photo !== null, parsed, mode: input.descriptionMode });
  const wanted = parsed ? applyDescription(wantedFromQuiz(answers), parsed) : wantedFromQuiz(answers);
  const recommendation = await recommend(wanted, input.seed);

  const base: PipelineResult = {
    path: plannedPath,
    plannedPath,
    freeSource: plannedPath,
    wanted,
    parsed,
    recommendation,
    picks: recommendation.picks,
    summary: recommendation.summary,
    styleProfile: profileText(wanted),
    usage: [],
    aiCandidates: 0,
  };
  if (plannedPath !== "ai_pick") return base;

  // The algorithm's answer when the AI is not asked: algo_kw with what the dictionary did understand.
  const withoutAi: FreePath = parsed ? "algo_kw" : "algo";
  const gate = await deps.aiGate();
  if (gate !== "ok") return { ...base, path: withoutAi, freeSource: gate === "budget" ? "ai_budget" : "ai_limit" };

  const candidates = aiCandidates(recommendation.ranked).map((item) => ({
    id: item.row.id,
    name: item.row.name,
    tags: [...item.tags.interests.slice(0, 3), ...item.tags.styles.slice(0, 2)],
    price: item.row.price_pln,
  }));
  // With 5 or fewer candidates there is nothing to choose.
  if (candidates.length <= FREE_PICK_COUNT) return { ...base, path: withoutAi, freeSource: withoutAi };

  const fallback = { ...base, freeSource: "ai_fallback" as const, aiCandidates: candidates.length };
  try {
    const ai = await deps.pickFree({ answers, photo, candidates });
    if (ai.error || ai.picks.length === 0) return { ...fallback, usage: ai.usage };
    if (photo && ai.photoShowsChild) {
      // A child's photo is not analyzed: the algorithm's picks (built from the answers only) are shown instead.
      return { ...fallback, usage: ai.usage, notice: CHILD_NOTICE };
    }
    const picks = diverseAiPicks(ai.picks, recommendation, wanted);
    return { ...fallback, freeSource: "ai_pick", picks, summary: aiSummary(picks, recommendation), usage: ai.usage };
  } catch (error) {
    deps.log?.("free_pick.failed", { name: error instanceof Error ? error.name : "unknown" });
    return fallback;
  }
}
