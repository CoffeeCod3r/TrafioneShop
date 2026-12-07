import type { FeedbackReason, FeedbackRow } from "@/lib/db";
import { ACTIVE_EXPERIMENT } from "@/lib/experiments";
import { qualityScore } from "@/lib/recommend/score";
import { getRepos } from "@/lib/services/db";

/** Admin tiles of the learning loop (real traffic only: is_test rows are left out). */
export type LearningStats = {
  best: ProductLine[];
  worst: ProductLine[];
  downReasons: { reason: FeedbackReason | "none"; count: number }[];
  downInterests: { interest: string; down: number; votes: number }[];
  /** Product votes by where the product was shown. */
  feedback: Record<"free" | "paid", Votes>;
  /** "Przydały się dedykacje?" */
  dedications: Votes;
  /** null when no A/B test is running (lib/experiments.ts). */
  experiment: { key: string; variants: { variant: string; results: number; clicked: number; paid: number }[] } | null;
};

export type Votes = { up: number; down: number };

const countVotes = (rows: FeedbackRow[]): Votes => ({
  up: rows.filter((row) => row.vote === 1).length,
  down: rows.filter((row) => row.vote === -1).length,
});

export type ProductLine = { name: string; merchant: string; impressions: number; clicks: number; up: number; down: number; quality: number };

/** Products need at least this many impressions to be ranked best / worst (fewer is noise). */
const MIN_IMPRESSIONS = 10;

export async function getLearningStats(since: string): Promise<LearningStats> {
  const repos = getRepos();
  const [shown, votes, results, clicks, purchases] = await Promise.all([
    repos.productStats.listShown(MIN_IMPRESSIONS),
    repos.feedback.listSince(since),
    repos.results.listForStats(since),
    repos.clicks.listSince(since),
    repos.purchases.listSince(since),
  ]);

  const lines = shown
    .map((row) => ({
      name: row.name,
      merchant: row.merchant,
      impressions: row.impressions,
      clicks: row.clicks,
      up: row.up,
      down: row.down,
      quality: qualityScore({ impressions: row.impressions, stat_clicks: row.clicks, thumbs_up: row.up, thumbs_down: row.down }),
    }))
    .sort((a, b) => b.quality - a.quality);

  const rated = votes.filter((vote) => !vote.is_test);
  // Product votes of both sources; the dedication votes have their own tile.
  const real = rated.filter((vote) => vote.kind !== "dedication");
  const down = real.filter((vote) => vote.vote === -1);
  const reasons = new Map<FeedbackReason | "none", number>();
  for (const vote of down) reasons.set(vote.reason ?? "none", (reasons.get(vote.reason ?? "none") ?? 0) + 1);

  // Interests of the quizzes behind the votes (a vote counts once for every interest of its quiz).
  const interestVotes = new Map<string, { down: number; votes: number }>();
  const resultIds = [...new Set(real.map((vote) => vote.result_id))].slice(0, 500);
  const answers = new Map<string, string[]>();
  for (const id of resultIds) {
    const result = await repos.results.getById(id);
    const interests = (result?.answers as { interests?: unknown } | null)?.interests;
    if (Array.isArray(interests)) answers.set(id, interests.filter((item): item is string => typeof item === "string"));
  }
  for (const vote of real) {
    for (const interest of answers.get(vote.result_id) ?? []) {
      const entry = interestVotes.get(interest) ?? { down: 0, votes: 0 };
      entry.votes++;
      if (vote.vote === -1) entry.down++;
      interestVotes.set(interest, entry);
    }
  }

  let experiment: LearningStats["experiment"] = null;
  if (ACTIVE_EXPERIMENT) {
    const prefix = `${ACTIVE_EXPERIMENT.key}:`;
    const realResults = results.filter((row) => !row.is_test && row.experiment?.startsWith(prefix));
    const clickedResults = new Set(clicks.filter((click) => !click.is_test && click.result_id).map((click) => click.result_id));
    const paidResults = new Set(
      purchases.filter((purchase) => !purchase.is_test && purchase.result_id && purchase.stripe_session_id.startsWith("cs_live_")).map((purchase) => purchase.result_id),
    );
    experiment = {
      key: ACTIVE_EXPERIMENT.key,
      variants: ACTIVE_EXPERIMENT.variants.map((variant) => {
        const inVariant = realResults.filter((row) => row.experiment === `${prefix}${variant}`);
        return {
          variant,
          results: inVariant.length,
          clicked: inVariant.filter((row) => clickedResults.has(row.id)).length,
          paid: inVariant.filter((row) => paidResults.has(row.id)).length,
        };
      }),
    };
  }

  return {
    best: lines.slice(0, 10),
    worst: lines.slice(-10).reverse(),
    downReasons: [...reasons.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
    downInterests: [...interestVotes.entries()]
      .map(([interest, entry]) => ({ interest, ...entry }))
      .filter((entry) => entry.down > 0)
      .sort((a, b) => b.down - a.down)
      .slice(0, 10),
    feedback: {
      free: countVotes(real.filter((vote) => vote.source !== "paid")),
      paid: countVotes(real.filter((vote) => vote.source === "paid")),
    },
    dedications: countVotes(rated.filter((vote) => vote.kind === "dedication")),
    experiment,
  };
}
