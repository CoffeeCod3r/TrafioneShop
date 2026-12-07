/**
 * Does the free result fit the person's STYLE? 10 personas on the real product pool and the real pipeline
 * (lib/recommend/pipeline.ts, ai_pick forced), then a second Haiku call as a judge scores every product 0-2
 * (median of 3 judge calls, so one odd answer does not move the average).
 *
 *   npm run eval:match                                   run and write reports/eval-match-<date>.md and .json
 *   npm run eval:match -- --label przed                  name the run
 *   npm run eval:match -- --compare reports/x.json       add a before/after table against an earlier run
 *
 * PowerShell swallows the "--": use $env:EVAL_LABEL / $env:EVAL_COMPARE instead.
 * Env: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, ANTHROPIC_API_KEY, USD_PLN_RATE.
 * Writes nothing to the database. No photos: the personas describe their style in text.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

process.env.REAL_DB ??= "true";

const { runPipeline } = await import("../lib/recommend/pipeline.ts");
const { callFreePick } = await import("../lib/recommend/ai-pick-call.ts");
const { messageCostUsd } = await import("../lib/ai/cost.ts");
const { callPhotoStyle } = await import("../lib/recommend/photo-style.ts");
const Anthropic = (await import("@anthropic-ai/sdk")).default;
type QuizAnswers = import("../lib/quiz/schema.ts").QuizAnswers;

const { values } = parseArgs({ options: { label: { type: "string" }, compare: { type: "string" } } });
const runLabel = values.label ?? process.env.EVAL_LABEL ?? "run";
const comparePath = values.compare ?? process.env.EVAL_COMPARE;
const model = process.env.ANTHROPIC_MODEL || "claude-haiku-5-5";
const usdPln = Number(process.env.USD_PLN_RATE ?? "4");
const JUDGE_VOTES = 3;
export const TARGET_MEAN = 1.6;

const apiKey = process.env.ANTHROPIC_API_KEY;
if (!apiKey) {
  console.error("Brak ANTHROPIC_API_KEY.");
  process.exit(1);
}
const client = new Anthropic({ apiKey, maxRetries: 2, timeout: 20_000, logLevel: "off" });

type Persona = { name: string; answers: QuizAnswers };
const PERSONAS: Persona[] = [
  {
    name: "Dziewczyna 19, gotycki/alternatywny",
    answers: { recipient: "girlfriend", budget: 200, occasion: "birthday", interests: ["moda", "biżuteria", "uroda"], lifestyle: "artist", giftType: "thing", description: "19 lat, styl gotycki i alternatywny, czarne ubrania, biżuteria, makijaż" },
  },
  {
    name: "Chłopak, streetwear i sneakersy",
    answers: { recipient: "boyfriend", budget: 200, occasion: "birthday", interests: ["moda", "sport", "muzyka"], lifestyle: "gamer", giftType: "thing", description: "streetwear, sneakersy, bluzy oversize, słucha rapu" },
  },
  {
    name: "Mama boho, rośliny",
    answers: { recipient: "mom", budget: 200, occasion: "christmas", interests: ["rośliny", "dekoracje", "dom"], lifestyle: "homebody", giftType: "thing", description: "styl boho, kocha rośliny i naturalne materiały" },
  },
  {
    name: "Tata minimalista, technologia",
    answers: { recipient: "dad", budget: 500, occasion: "christmas", interests: ["technologia", "gadżety", "minimalizm"], lifestyle: "workaholic", giftType: "practical", description: "minimalista, proste czarne i szare rzeczy, lubi nowinki techniczne" },
  },
  {
    name: "Przyjaciółka kawaii, pastele",
    answers: { recipient: "friend", budget: 100, occasion: "birthday", interests: ["kreatywność", "anime", "uroda"], lifestyle: "artist", giftType: "thing", description: "kocha pastele i styl kawaii, słodkie rzeczy z kotkami" },
  },
  {
    name: "Dziewczyna romantyczka",
    answers: { recipient: "girlfriend", budget: 200, occasion: "other", interests: ["biżuteria", "świece", "książki"], lifestyle: "homebody", giftType: "thing", description: "romantyczka, delikatna biżuteria, róże i nastrojowe świece" },
  },
  {
    name: "Przyjaciel vintage, winyle",
    answers: { recipient: "friend", budget: 200, occasion: "christmas", interests: ["muzyka", "filmy", "książki"], lifestyle: "homebody", giftType: "thing", description: "klimat vintage i retro, winyle i stare kino" },
  },
  {
    name: "Szefowa elegancka",
    answers: { recipient: "boss", budget: 200, occasion: "christmas", interests: ["kawa", "biuro", "planowanie"], lifestyle: "workaholic", giftType: "thing", description: "elegancka, klasyczny styl, ceni rzeczy w dobrym gatunku" },
  },
  {
    name: "Chłopak sportowy, biega",
    answers: { recipient: "boyfriend", budget: 200, occasion: "birthday", interests: ["bieganie", "fitness", "sport"], lifestyle: "athlete", giftType: "practical", description: "sportowy styl, biega codziennie, funkcjonalne rzeczy" },
  },
  {
    name: "Babcia, przytulne wnętrze",
    answers: { recipient: "grandparent", budget: 100, occasion: "christmas", interests: ["dekoracje", "herbata", "świece"], lifestyle: "homebody", giftType: "thing", description: "przytulne wnętrze i zapachy do domu, nie lubi gadżetów" },
  },
];

const JUDGE_SYSTEM = [
  "Jesteś surowym sędzią trafności prezentów. Dostajesz opis osoby i 5 produktów. Oceń KAŻDY produkt pod kątem tego,",
  "czy pasuje do STYLU i zainteresowań tej osoby:",
  "2 = wyraźnie pasuje do jej stylu (estetyka, kolory, klimat) i zainteresowań;",
  "1 = pasuje do zainteresowań albo ogólnie, ale styl jest obojętny lub niepewny;",
  "0 = nie pasuje albo gryzie się ze stylem.",
  "Oceniaj tylko to, co wynika z nazwy i kategorii produktu. Odpowiedz wyłącznie przez narzędzie save_scores.",
].join("\n");

const JUDGE_TOOL = {
  name: "save_scores",
  description: "Zapisz ocenę 0-2 każdego produktu.",
  input_schema: {
    type: "object" as const,
    properties: {
      scores: {
        type: "array",
        items: { type: "object", properties: { n: { type: "integer" }, score: { type: "integer", enum: [0, 1, 2] } }, required: ["n", "score"] },
      },
    },
    required: ["scores"],
  },
};

type Product = { name: string; category: string; merchant: string; price: number };

let costPick = 0;
let costJudge = 0;
let calls = 0;

async function judge(persona: Persona, products: Product[]): Promise<number[]> {
  const content = [
    `Osoba: ${persona.name}. Opis: ${persona.answers.description}. Zainteresowania: ${persona.answers.interests.join(", ")}.`,
    "Produkty (numer | nazwa | kategoria):",
    ...products.map((product, index) => `${index + 1} | ${product.name.slice(0, 120)} | ${product.category}`),
  ].join("\n");
  const votes: number[][] = products.map(() => []);
  for (let vote = 0; vote < JUDGE_VOTES; vote++) {
    const message = await client.messages.create({
      model,
      max_tokens: 400,
      thinking: { type: "disabled" },
      system: JUDGE_SYSTEM,
      tools: [JUDGE_TOOL],
      tool_choice: { type: "tool", name: JUDGE_TOOL.name },
      messages: [{ role: "user", content }],
    });
    calls++;
    costJudge += messageCostUsd(message.usage);
    const block = message.content.find((item) => item.type === "tool_use");
    const scores = (block && "input" in block ? (block.input as { scores?: { n: number; score: number }[] }).scores : null) ?? [];
    for (const item of scores) if (votes[item.n - 1] && [0, 1, 2].includes(item.score)) votes[item.n - 1].push(item.score);
  }
  return votes.map((list) => (list.length === 0 ? 0 : [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)]));
}

type Row = { persona: string; source: string; products: (Product & { score: number; reason: string; ai?: boolean })[]; mean: number };

const mean = (list: number[]) => (list.length === 0 ? 0 : list.reduce((sum, value) => sum + value, 0) / list.length);

const rows: Row[] = [];
for (const [index, persona] of PERSONAS.entries()) {
  const chosenByAi = new Set<string>();
  const result = await runPipeline(
    { answers: persona.answers, photo: null, descriptionMode: "always", seed: `eval-match-${index}` },
    {
      pickFree: async (input) => {
        const output = await callFreePick(client, model, input);
        for (const entry of output.usage) costPick += entry.costUsd ?? 0;
        calls += output.usage.length;
        for (const pick of output.picks) chosenByAi.add(pick.productId);
        return output;
      },
      styleFromPhoto: (photo) => callPhotoStyle(client, model, photo),
      aiGate: async () => "ok",
    },
  );
  const products = result.picks.flatMap((pick) => {
    const item = result.recommendation.ranked.find((candidate) => candidate.row.id === pick.productId);
    if (!item) return [];
    return [{ name: item.row.name, category: item.row.category ?? "inne", merchant: item.row.merchant, price: item.row.price_pln, reason: pick.reason, ai: chosenByAi.has(pick.productId) }];
  });
  const scores = await judge(persona, products);
  const scored = products.map((product, i) => ({ ...product, score: scores[i] }));
  rows.push({ persona: persona.name, source: result.freeSource, products: scored, mean: mean(scores) });
  console.log(`${persona.name}: ${scores.join(" ")} → ${mean(scores).toFixed(2)} (${result.freeSource})`);
}

const total = mean(rows.map((row) => row.mean));
const cost = costPick + costJudge;
const cell = (text: string) => text.replace(/\|/g, "/");
const list = (row: Row) => row.products.map((product) => `${cell(product.name.slice(0, 70))} (${product.score}${product.ai === false ? ", dopełnienie" : ""})`).join("<br>");

const lines = [
  `# eval:match – ${runLabel}`,
  "",
  `Model: ${model}. Sędzia: mediana z ${JUDGE_VOTES} wywołań. Cel: średnia ≥ ${TARGET_MEAN}. **Średnia: ${total.toFixed(2)}**.`,
  `Wywołania API: ${calls}, koszt: $${cost.toFixed(4)} (≈ ${(cost * usdPln).toFixed(3)} zł; dobór $${costPick.toFixed(4)}, sędzia $${costJudge.toFixed(4)}).`,
  "",
  "| Persona | 5 produktów (ocena 0–2) | Średnia |",
  "| --- | --- | --- |",
  ...rows.map((row) => `| ${row.persona} | ${list(row)} | ${row.mean.toFixed(2)} |`),
];

if (comparePath) {
  const before = JSON.parse(readFileSync(comparePath, "utf8")) as { total: number; rows: Row[] };
  lines.push("", "## Przed / po", "", "| Persona | Przed | Po | 5 produktów po zmianie |", "| --- | --- | --- | --- |");
  for (const row of rows) {
    const old = before.rows.find((item) => item.persona === row.persona);
    lines.push(`| ${row.persona} | ${old ? old.mean.toFixed(2) : "-"} | ${row.mean.toFixed(2)} | ${list(row)} |`);
  }
  lines.push(`| **Średnia** | **${before.total.toFixed(2)}** | **${total.toFixed(2)}** | |`);
}

mkdirSync("reports", { recursive: true });
const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
const base = path.join("reports", `eval-match-${runLabel}-${stamp}`);
writeFileSync(`${base}.md`, `${lines.join("\n")}\n`);
writeFileSync(`${base}.json`, JSON.stringify({ label: runLabel, total, costUsd: cost, calls, rows }, null, 2));
console.log(`\nŚrednia: ${total.toFixed(2)} · koszt $${cost.toFixed(4)} · ${base}.md`);
