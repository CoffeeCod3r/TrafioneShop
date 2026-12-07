/**
 * The free "algorithm first" pipeline without request plumbing (lib/recommend/free.ts adds saving, usage records
 * and the gates' storage). Shared by /api/analyze and `npm run eval:free`, so the eval measures the real code.
 *   algo     quiz only                                  -> no AI
 *   algo_kw  description fully recognized (keywords.ts)  -> no AI
 *   ai_pick  photo, or unknown words in the description  -> (photo: one Haiku call reading its style first) one
 *            Haiku call choosing 5 of 30 candidates, then max 2 per shop and min 3 categories (enforceDiversity);
 *            picks whose reason quotes nothing about the person are replaced from the ranking
 * Shared with Node scripts: relative imports with `.ts` extensions only.
 */
import type { FreeSource } from "../db.ts";
import type { QuizAnswers } from "../quiz/schema.ts";
import type { UsageEntry } from "../search/core.ts";
import { buildSignals, FREE_PICK_COUNT, type FreePick, type FreePickInput, type FreePickResult } from "./ai-pick.ts";
import { usablePhotoStyle, type PhotoStyle, type PhotoStyleResult } from "./photo-style.ts";
import { parseDescription, type ParsedDescription } from "./keywords.ts";
import { choosePath, type FreePath } from "./path.ts";
import { aiCandidates, applyDescription, applyPhotoStyle, byFit, enforceDiversity, isExcluded, profileText, reasonFor, recommend, wantedFromQuiz, type Recommendation, type Scored, type Wanted } from "./score.ts";

/** Shown when a child's photo was not analyzed (same text as lib/analyze/schema.ts CHILD_PHOTO_NOTICE). */
export const CHILD_NOTICE = "Nie analizujemy zdjęć dzieci, dobierzemy prezent na podstawie odpowiedzi";

/** Why the AI step was skipped: daily budget used up, hourly limit for this IP reached. */
export type AiGate = "ok" | "budget" | "limit";

export type PipelinePhoto = { mediaType: "image/jpeg"; base64: string };

export type PipelineDeps = {
  pickFree: (input: FreePickInput) => Promise<FreePickResult>;
  /** Reads the style from the photo (the only step that ever gets the photo). */
  styleFromPhoto: (photo: PipelinePhoto) => Promise<PhotoStyleResult>;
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

/** The AI's choice made diverse (shops, categories); free places come from the candidates, then the ranking. */
function diverseAiPicks(aiPicks: FreePick[], shortlist: Scored[], recommendation: Recommendation, wanted: Wanted): FreePick[] {
  const chosen = aiPicks.flatMap((pick) => shortlist.find((item) => item.row.id === pick.productId) ?? []);
  const reasons = new Map(aiPicks.map((pick) => [pick.productId, pick.reason]));
  // A replacement (a pick without a signal, a third product of a shop, a missing category) is the best fitting one.
  const rest = recommendation.ranked.filter((item) => !isExcluded(item, wanted) && !shortlist.includes(item));
  return enforceDiversity(chosen, [...byFit(shortlist), ...byFit(rest)]).map((item) => ({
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

/**
 * The profile sentence stored with the result. With a usable photo it also names the styles seen: the paid search gets
 * this finished text (never the photo) and reads the styles back from it (lib/search/db-search.ts).
 */
function photoProfileText(wanted: Wanted, photoStyle: PhotoStyle | null): string {
  const text = profileText(wanted);
  if (!photoStyle || photoStyle.styleTags.length === 0) return text;
  return `${text} Styl ze zdjęcia: ${photoStyle.styleTags.join(", ")}.`;
}

export async function runPipeline(
  input: { answers: QuizAnswers; photo: PipelinePhoto | null; descriptionMode: "smart" | "always"; seed: string },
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

  const usage: UsageEntry[] = [];
  let photoStyle: PhotoStyle | null = null;
  let known = wanted;
  let ranking = recommendation;
  if (photo) {
    try {
      const read = await deps.styleFromPhoto(photo);
      usage.push(...read.usage);
      // A child's photo is not analyzed: the algorithm's picks (built from the answers only) are shown instead.
      if (read.style?.childPhoto) return { ...base, freeSource: "ai_fallback", usage, notice: CHILD_NOTICE };
      if (usablePhotoStyle(read.style)) {
        photoStyle = read.style;
        known = applyPhotoStyle(wanted, photoStyle);
        ranking = await recommend(known, input.seed);
      }
    } catch (error) {
      deps.log?.("photo_style.failed", { name: error instanceof Error ? error.name : "unknown" });
    }
  }

  const withPhoto: PipelineResult = {
    ...base,
    wanted: known,
    recommendation: ranking,
    picks: ranking.picks,
    summary: ranking.summary,
    styleProfile: photoProfileText(known, photoStyle),
    usage,
  };
  const shortlist = aiCandidates(ranking.ranked, known);
  const shops = [...new Set(shortlist.map((item) => item.row.merchant))];
  const candidates = shortlist.map((item) => ({
    id: item.row.id,
    name: item.row.name,
    tags: [...item.tags.styles.slice(0, 3), ...item.tags.interests.slice(0, 3)],
    giftFor: item.tags.gift_for,
    category: item.row.category ?? "inne",
    shop: `s${shops.indexOf(item.row.merchant) + 1}`,
    price: item.row.price_pln,
  }));
  // With 5 or fewer candidates there is nothing to choose.
  if (candidates.length <= FREE_PICK_COUNT) return { ...withPhoto, path: withoutAi, freeSource: withoutAi };

  const fallback = { ...withPhoto, freeSource: "ai_fallback" as const, aiCandidates: candidates.length };
  try {
    const ai = await deps.pickFree({ answers, candidates, signals: buildSignals(answers, photoStyle), photoStyle });
    usage.push(...ai.usage);
    if (ai.error || ai.picks.length === 0) return fallback;
    const picks = diverseAiPicks(ai.picks, shortlist, ranking, known);
    return { ...fallback, freeSource: "ai_pick", picks, summary: aiSummary(picks, ranking) };
  } catch (error) {
    deps.log?.("free_pick.failed", { name: error instanceof Error ? error.name : "unknown" });
    return fallback;
  }
}
