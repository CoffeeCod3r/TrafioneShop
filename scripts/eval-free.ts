/**
 * Evaluation of the free "algorithm first" path on 10 personas, with the real pool (Supabase) and the real
 * pipeline (lib/recommend/pipeline.ts). Only ai_pick personas call Claude (one Haiku request each).
 *
 *   npm run eval:free                 real AI for ai_pick personas (costs a fraction of a grosz per call)
 *   npm run eval:free -- --no-ai      no AI at all: ai_pick personas get the algorithm's fallback (free)
 *
 * PowerShell swallows the "--": use $env:NO_AI = "1" instead.
 * Writes reports/eval-free-<date>.md and .json: path, response time, tokens, cost in PLN, the 5 picks.
 * Env: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, ANTHROPIC_API_KEY (not for --no-ai), USD_PLN_RATE.
 * Writes nothing to the database (no results, no ai_usage, no unknown words). The test photo shows no people.
 */
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

process.env.REAL_DB ??= "true";

const { runPipeline } = await import("../lib/recommend/pipeline.ts");
const { callFreePick } = await import("../lib/recommend/ai-pick-call.ts");
const { callPhotoStyle } = await import("../lib/recommend/photo-style.ts");
const aiPick = await import("../lib/recommend/ai-pick.ts");
const { aiCandidates } = await import("../lib/recommend/score.ts");
const { messageCostUsd } = await import("../lib/ai/cost.ts");
type QuizAnswers = import("../lib/quiz/schema.ts").QuizAnswers;
type PipelineResult = import("../lib/recommend/pipeline.ts").PipelineResult;

const noAi = process.argv.includes("--no-ai") || process.env.NO_AI === "1";
const model = process.env.ANTHROPIC_MODEL || "claude-haiku-5-5";
const usdPln = Number(process.env.USD_PLN_RATE ?? "4");

let client: import("@anthropic-ai/sdk").default | null = null;
if (!noAi) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    console.error("Brak ANTHROPIC_API_KEY. Użyj --no-ai, żeby sprawdzić bez AI.");
    process.exit(1);
  }
  const Anthropic = (await import("@anthropic-ai/sdk")).default;
  client = new Anthropic({ apiKey, maxRetries: 0, timeout: 15_000, logLevel: "off" });
}

const photoPath = path.join("scripts", "fixtures", "photos", "eval-room.jpg");
const photo = { mediaType: "image/jpeg" as const, base64: readFileSync(photoPath).toString("base64") };

type Persona = { name: string; answers: QuizAnswers; photo?: boolean };
const PERSONAS: Persona[] = [
  {
    name: "Mama 50 lat, lubi ogród",
    answers: { recipient: "mom", budget: 200, occasion: "christmas", interests: ["ogród", "rośliny", "gotowanie"], lifestyle: "homebody", giftType: "practical", description: "50 lat, lubi ogród" },
  },
  {
    name: "Dziewczyna 19, alternatywka, kocha koty",
    answers: { recipient: "girlfriend", budget: 100, occasion: "birthday", interests: ["koty", "muzyka", "moda"], lifestyle: "artist", giftType: "thing", description: "19 lat, alternatywka, kocha koty" },
  },
  {
    name: "Tata, nic nie lubi",
    answers: { recipient: "dad", budget: 100, occasion: "christmas", interests: ["dom", "relaks", "kawa"], lifestyle: "homebody", giftType: "practical", description: "nic nie lubi" },
  },
  {
    name: "Brat 15, gry",
    answers: { recipient: "friend", budget: 200, occasion: "birthday", interests: ["gry", "technologia", "anime"], lifestyle: "gamer", giftType: "funny", description: "brat 15, gry" },
  },
  {
    name: "Opis z dziwnym słowem (paralotniarstwo)",
    answers: { recipient: "friend", budget: 200, occasion: "birthday", interests: ["sport", "podróże", "fotografia"], lifestyle: "traveler", giftType: "experience", description: "pasjonatka paralotniarstwa i speleologii" },
  },
  {
    name: "Ze zdjęciem testowym (pokój: kot, książki, plakat)",
    answers: { recipient: "girlfriend", budget: 100, occasion: "christmas", interests: ["koty", "książki", "świece"], lifestyle: "homebody", giftType: "thing" },
    photo: true,
  },
  {
    name: "Szef, sam quiz",
    answers: { recipient: "boss", budget: 200, occasion: "christmas", interests: ["kawa", "biuro", "planowanie"], lifestyle: "workaholic", giftType: "practical" },
  },
  {
    name: "Dziadek, sam quiz",
    answers: { recipient: "grandparent", budget: 100, occasion: "christmas", interests: ["książki", "herbata", "ogród"], lifestyle: "homebody", giftType: "thing" },
  },
  {
    name: "Chłopak, biega maratony (opis rozpoznany)",
    answers: { recipient: "boyfriend", budget: 500, occasion: "birthday", interests: ["bieganie", "gadżety", "sport"], lifestyle: "athlete", giftType: "practical", description: "biega maratony i lubi gadżety" },
  },
  {
    name: "Mama, opis z nieznanymi słowami",
    answers: { recipient: "mom", budget: 100, occasion: "st_nicholas", interests: ["gotowanie", "książki", "relaks"], lifestyle: "homebody", giftType: "thing", description: "uwielbia seriale kostiumowe i robi przetwory" },
  },
];

type Row = {
  persona: string;
  path: string;
  plannedPath: string;
  freeSource: string;
  ms: number;
  algoMs: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  costPln: number;
  /** Local estimate when the AI call failed (no usage from the API): chars/3.5 + image tokens, ~220 output tokens. */
  estimated: boolean;
  aiError: boolean;
  candidates: number;
  unknownWords: string[];
  picks: { name: string; price: number; merchant: string; category: string | null; reason: string }[];
};

const rows: Row[] = [];
for (const persona of PERSONAS) {
  const started = performance.now();
  let result: PipelineResult;
  try {
    result = await runPipeline(
      { answers: persona.answers, photo: persona.photo ? photo : null, descriptionMode: "smart", seed: randomUUID() },
      {
        pickFree: (request) =>
          client
            ? callFreePick(client, model, request)
            : Promise.resolve({ picks: [], valid: false, withoutSignal: 0, error: true, usage: [] }),
        styleFromPhoto: (image) => (client ? callPhotoStyle(client, model, image) : Promise.resolve({ style: null, usage: [] })),
        // The eval never consumes the real rate limit and ignores the daily budget.
        aiGate: async () => "ok",
      },
    );
  } catch (error) {
    console.error(`${persona.name}: ${error instanceof Error ? error.message : error}`);
    process.exit(1);
  }
  const ms = Math.round(performance.now() - started);
  const byId = new Map(result.recommendation.ranked.map((item) => [item.row.id, item.row]));
  const usage = result.usage;
  const row: Row = {
    persona: persona.name,
    path: result.path,
    plannedPath: result.plannedPath,
    freeSource: result.freeSource,
    ms,
    algoMs: result.recommendation.ms,
    inputTokens: usage.reduce((sum, entry) => sum + entry.inputTokens, 0),
    outputTokens: usage.reduce((sum, entry) => sum + entry.outputTokens, 0),
    cacheReadTokens: usage.reduce((sum, entry) => sum + (entry.cacheReadTokens ?? 0), 0),
    costPln: usage.reduce((sum, entry) => sum + (entry.costUsd ?? 0), 0) * usdPln,
    candidates: result.aiCandidates,
    estimated: false,
    aiError: result.freeSource === "ai_fallback" && usage.length === 0,
    unknownWords: result.parsed?.unknown ?? [],
    picks: result.picks.map((pick) => {
      const product = byId.get(pick.productId);
      return { name: product?.name ?? pick.productId, price: product?.price_pln ?? 0, merchant: product?.merchant ?? "?", category: product?.category ?? null, reason: pick.reason };
    }),
  };
  if (row.aiError) {
    // The API gave no usage (error): estimate what this one call costs.
    const candidates = aiCandidates(result.recommendation.ranked, result.wanted).map((item) => ({ id: item.row.id, name: item.row.name, tags: [...item.tags.styles.slice(0, 3), ...item.tags.interests.slice(0, 3)], giftFor: item.tags.gift_for, price: item.row.price_pln }));
    const text = aiPick.FREE_PICK_SYSTEM_PROMPT + JSON.stringify(aiPick.SAVE_FREE_PICKS_TOOL) + aiPick.buildUserText({ answers: persona.answers, candidates, signals: aiPick.buildSignals(persona.answers) });
    const imageTokens = persona.photo ? Math.ceil((512 * 384) / 750) : 0;
    row.inputTokens = Math.ceil(text.length / 3.5) + imageTokens;
    row.outputTokens = 220;
    row.costPln = messageCostUsd({ input_tokens: row.inputTokens, output_tokens: row.outputTokens }) * usdPln;
    row.estimated = true;
  }
  rows.push(row);
  console.log(`${row.path.padEnd(8)} ${row.freeSource.padEnd(12)} ${String(ms).padStart(5)} ms  ${row.picks.length} prop.  ${persona.name}`);
}

const aiRows = rows.filter((row) => row.inputTokens > 0);
const totalPln = rows.reduce((sum, row) => sum + row.costPln, 0);
const summary = {
  date: new Date().toISOString(),
  model,
  noAi,
  personas: rows.length,
  aiShare: aiRows.length / rows.length,
  plannedAiShare: rows.filter((row) => row.plannedPath === "ai_pick").length / rows.length,
  avgCostPln: totalPln / rows.length,
  avgCostAiPln: aiRows.length > 0 ? totalPln / aiRows.length : 0,
  avgMs: Math.round(rows.reduce((sum, row) => sum + row.ms, 0) / rows.length),
  avgMsAlgo: Math.round(rows.filter((row) => row.plannedPath !== "ai_pick").reduce((sum, row) => sum + row.ms, 0) / Math.max(1, rows.filter((row) => row.plannedPath !== "ai_pick").length)),
  avgMsAi: Math.round(aiRows.reduce((sum, row) => sum + row.ms, 0) / Math.max(1, aiRows.length)),
  maxAlgoMs: Math.max(...rows.map((row) => row.algoMs)),
  aiErrors: rows.filter((row) => row.aiError).length,
};

const pln = (value: number) => `${value.toFixed(4)} zł`;
const md = [
  `# Ewaluacja darmowej ścieżki „algorytm najpierw” – ${summary.date.slice(0, 16).replace("T", " ")}`,
  "",
  `Model: ${model}${noAi ? " (BEZ AI: --no-ai)" : ""} · kurs USD/PLN ${usdPln} · ${rows.length} person · baza: prawdziwa pula produktów`,
  "",
  "## Podsumowanie",
  "",
  `- Zapytania do AI: **${Math.round(summary.aiShare * 100)}%** (${aiRows.length}/${rows.length}; zaplanowane ai_pick: ${Math.round(summary.plannedAiShare * 100)}%)`,
  `- Średni koszt jednego darmowego wyszukiwania: **${pln(summary.avgCostPln)}** (wyszukiwanie z AI: ${pln(summary.avgCostAiPln)})`,
  ...(summary.aiErrors > 0 ? [`- **Uwaga:** wywołania AI zakończone błędem API: ${summary.aiErrors}. Użytkownik dostał wynik algorytmu; koszt i tokeny tych wierszy to szacunek (~).`] : []),
  `- Średni czas: **${summary.avgMs} ms** (bez AI: ${summary.avgMsAlgo} ms, z AI: ${summary.avgMsAi} ms; najwolniejszy sam algorytm: ${summary.maxAlgoMs} ms)`,
  "",
  "| Persona | Ścieżka | Źródło | Czas | Tokeny we/wy (z cache) | Koszt |",
  "|---|---|---|---|---|---|",
  ...rows.map((row) => `| ${row.persona} | ${row.path} | ${row.freeSource} | ${row.ms} ms | ${row.estimated ? "~" : ""}${row.inputTokens}/${row.outputTokens} (${row.cacheReadTokens}) | ${row.estimated ? "~" : ""}${pln(row.costPln)} |`),
  ...(rows.some((row) => row.estimated) ? ["", "~ = szacunek: API odrzuciło wywołanie (błąd), więc pokazany jest wynik algorytmu, a tokeny i koszt policzone lokalnie (znaki/3,5, zdjęcie 512x384 ≈ 263 tokeny, ok. 220 tokenów odpowiedzi, bez cache)."] : []),
  "",
  "## Propozycje",
  "",
  ...rows.flatMap((row) => [
    `### ${row.persona} – ${row.path}${row.unknownWords.length > 0 ? ` (nierozpoznane: ${row.unknownWords.join(", ")})` : ""}`,
    "",
    ...row.picks.map((pick, index) => `${index + 1}. **${pick.name}** – ${pick.price.toFixed(2)} zł, ${pick.merchant} (${pick.category ?? "-"})  \n   ${pick.reason}`),
    "",
  ]),
].join("\n");

mkdirSync("reports", { recursive: true });
const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
writeFileSync(path.join("reports", `eval-free-${stamp}.md`), md);
writeFileSync(path.join("reports", `eval-free-${stamp}.json`), JSON.stringify({ summary, rows }, null, 2));
console.log(`\nAI: ${Math.round(summary.aiShare * 100)}% · średni koszt ${pln(summary.avgCostPln)} · średni czas ${summary.avgMs} ms`);
console.log(`Raport: reports/eval-free-${stamp}.md`);
