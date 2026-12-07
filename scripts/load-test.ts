/**
 * Load test of the recommendation reads on the REAL database: READ-ONLY (it creates no results, purchases, clicks or
 * usage rows, so there is no traffic to flag as is_test) and no AI.
 *
 *   npm run load:test                       30 concurrent quizzes (algo) + 5 paid searches, 3 bursts
 *   LOAD_ALGO=10 LOAD_PAID=2 LOAD_ROUNDS=1  smaller run
 *
 * One "algo quiz" = recommend() + loading the 5 picked products (what the result page reads). One "paid search" = the
 * database search without the link checks of the shops: pool, ranking, selection, loading the 10 products.
 * Every request of a burst is a different filter combination, so the 10 minute cache cannot help inside the first
 * burst; later bursts repeat the combinations and show what the cache does on a warm instance.
 * Exit code 1 when the algo p95 is 1500 ms or more, or any request fails.
 */
export {};

process.env.REAL_DB ??= "true";
process.env.MOCK_MODE ??= "true";
process.env.NEXT_PUBLIC_SUPABASE_URL ||= process.env.SUPABASE_URL;

const { recommend, wantedFromQuiz } = await import("../lib/recommend/score.ts");
const { deepWanted, paidPoolQuery, rankPaidCandidates, selectPaidPicks } = await import("../lib/search/db-search.ts");
const { getRepos } = await import("../lib/services/db.ts");
type QuizAnswers = import("../lib/quiz/schema.ts").QuizAnswers;

const ALGO = Number(process.env.LOAD_ALGO ?? "30");
const PAID = Number(process.env.LOAD_PAID ?? "5");
const ROUNDS = Number(process.env.LOAD_ROUNDS ?? "3");
const TARGET_P95_MS = 1500;

const RECIPIENTS = ["mom", "dad", "girlfriend", "boyfriend", "friend", "grandparent", "boss"] as const;
const BUDGETS = [50, 100, 200, 500] as const;
const INTERESTS = ["kawa", "książki", "gotowanie", "sport", "technologia", "uroda", "podróże", "ogród", "gry", "muzyka", "moda", "dom"] as const;

const answersFor = (index: number): QuizAnswers =>
  ({
    recipient: RECIPIENTS[index % RECIPIENTS.length],
    budget: BUDGETS[index % BUDGETS.length],
    occasion: "birthday",
    interests: [INTERESTS[index % INTERESTS.length], INTERESTS[(index + 5) % INTERESTS.length]],
    lifestyle: "homebody",
    giftType: "thing",
  }) as QuizAnswers;

const repos = getRepos();

async function algoQuiz(index: number) {
  const recommendation = await recommend(wantedFromQuiz(answersFor(index)), `load-${index}`);
  await repos.products.getByIds(recommendation.picks.map((pick) => pick.productId));
  if (recommendation.picks.length < 5) throw new Error(`only ${recommendation.picks.length} picks`);
}

async function paidSearch(index: number) {
  const answers = answersFor(index + 100);
  const wanted = deepWanted(answers, [], []);
  const rows = await repos.products.recommendPool(paidPoolQuery(wanted, answers.budget, 14));
  const ordered = rankPaidCandidates(rows, { answers, wanted, avoid: [], seed: `load-paid-${index}`, budget: answers.budget, excluded: { ids: new Set(), names: [], urls: new Set() } });
  const picks = selectPaidPicks(ordered.map((candidate) => candidate.item));
  await repos.products.getByIds(picks.map((pick) => pick.row.id));
}

type Sample = { kind: "algo" | "paid"; ms: number; error?: string };

async function timed(kind: Sample["kind"], run: () => Promise<void>): Promise<Sample> {
  const started = performance.now();
  try {
    await run();
    return { kind, ms: performance.now() - started };
  } catch (error) {
    return { kind, ms: performance.now() - started, error: error instanceof Error ? error.message : "unknown" };
  }
}

const percentile = (values: number[], share: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length === 0 ? 0 : Math.round(sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * share) - 1)]);
};

function report(label: string, samples: Sample[]) {
  for (const kind of ["algo", "paid"] as const) {
    const of = samples.filter((sample) => sample.kind === kind);
    if (of.length === 0) continue;
    const times = of.map((sample) => sample.ms);
    console.log(`${label.padEnd(10)} ${kind}  n=${of.length}  p50=${percentile(times, 0.5)} ms  p95=${percentile(times, 0.95)} ms  max=${percentile(times, 1)} ms  błędy=${of.filter((sample) => sample.error).length}`);
  }
}

// One cheap request first, so connection setup is not counted as database time.
await repos.products.getByIds([]);
await repos.crawl.catalogStats();

const all: Sample[] = [];
for (let round = 1; round <= ROUNDS; round++) {
  const samples = await Promise.all([
    ...Array.from({ length: ALGO }, (_, index) => timed("algo", () => algoQuiz(index))),
    ...Array.from({ length: PAID }, (_, index) => timed("paid", () => paidSearch(index))),
  ]);
  report(`seria ${round}`, samples);
  all.push(...samples);
  if (round < ROUNDS) await new Promise((resolve) => setTimeout(resolve, 3000));
}
report("razem", all);
const errors = all.filter((sample) => sample.error);
for (const message of new Set(errors.map((sample) => sample.error))) console.log(`błąd: ${message} (x${errors.filter((sample) => sample.error === message).length})`);
const p95 = percentile(all.filter((sample) => sample.kind === "algo").map((sample) => sample.ms), 0.95);
if (errors.length > 0 || p95 >= TARGET_P95_MS) process.exit(1);
