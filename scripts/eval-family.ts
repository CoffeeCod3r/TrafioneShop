/**
 * Evaluation of gifts for children and grandparents: 4 personas on the real pool with the algorithm of the free path.
 * No AI, writes nothing to the database. Checks 5 products each, the age rules and the budget. The upper age of a
 * product is not a failure here: the app knows only the age group, and a toy for a slightly younger child is safe.
 *
 *   npm run eval:family
 *
 * Env: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY. With REAL_DB=false it runs on the demo catalog.
 */
import { randomUUID } from "node:crypto";

process.env.REAL_DB ??= "true";

const { applyDescription, recommend, wantedFromQuiz } = await import("../lib/recommend/score.ts");
const { parseDescription } = await import("../lib/recommend/keywords.ts");
const { childRejection } = await import("../lib/recommend/child-safety.ts");
const { quizAnswersSchema } = await import("../lib/quiz/schema.ts");

type Persona = { name: string; answers: Record<string, unknown>; age: number | null; budget: number };
const PERSONAS: Persona[] = [
  {
    name: "Syn 4 lata, dinozaury i klocki, do 100 zł",
    answers: { recipient: "child", ageGroup: "3-5", budget: 100, occasion: "birthday", topics: ["klocki"], description: "kocha dinozaury i klocki" },
    age: 4,
    budget: 100,
  },
  {
    // The quiz has no 150 zł tile, so the budget is set on the wish list below.
    name: "Córka 10 lat, rysowanie, do 150 zł",
    answers: { recipient: "child", ageGroup: "9-12", budget: 200, occasion: "birthday", topics: ["plastyka"] },
    age: 10,
    budget: 150,
  },
  {
    name: "Nastolatek 15, gry, do 200 zł",
    answers: { recipient: "teen", ageGroup: "13-15", budget: 200, occasion: "birthday", topics: ["elektronika"] },
    age: 15,
    budget: 200,
  },
  {
    name: "Babcia, ogród i kawa, do 100 zł",
    answers: { recipient: "grandparent", budget: 100, occasion: "christmas", topics: ["ogrod", "kawa-herbata"], lifestyle: "homebody", giftType: "practical" },
    age: null,
    budget: 100,
  },
];

let failures = 0;
for (const persona of PERSONAS) {
  const answers = quizAnswersSchema.parse(persona.answers);
  let wanted = { ...wantedFromQuiz(answers), budget: persona.budget };
  if (answers.description) wanted = applyDescription(wanted, parseDescription(answers.description));
  const { top, ranked, ms } = await recommend(wanted, randomUUID());
  console.log(`\n## ${persona.name} (${ms} ms, kandydatów po filtrach: ${ranked.length})`);
  for (const { row } of top) {
    const unsafe = persona.age === null ? null : childRejection({ ...row, age_max: null }, persona.age);
    const over = row.price_pln > persona.budget;
    if (unsafe || over) failures++;
    console.log(
      `  ${unsafe || over ? "BŁĄD" : "ok  "} ${row.price_pln} zł | wiek ${row.age_min ?? "?"}-${row.age_max ?? "?"} | ${row.name} | ${row.merchant}${unsafe ? ` [${unsafe}]` : ""}`,
    );
  }
  if (top.length < 5) {
    failures++;
    console.log(`  BŁĄD: tylko ${top.length} z 5 produktów`);
  }
}
console.log(failures ? `\nProblemy: ${failures}` : "\nWszystkie persony: 5 produktów, wiek i budżet w porządku.");
process.exit(failures ? 1 : 0);
