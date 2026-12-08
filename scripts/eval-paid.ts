/**
 * Evaluation of the paid search of the database on 8 synthetic personas (no AI, no network except the database; it
 * writes nothing). Run it after the first crawl:
 *
 *   npm run eval:paid                  against the real database (needs the Supabase keys)
 *   npm run eval:paid -- --fresh-days 14   relax "checked within 3 days" while the catalog is still being built
 *
 * For each persona it prints: candidates, the 10 picks (name, shop, price), shops, categories, stages, and what is
 * missing. Exit code 1 when a persona gets fewer than 10 products or fewer than 5 shops (that persona would be refunded).
 * Report: reports/eval-paid-<date>.md (synthetic personas only; product names and shop domains).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

process.env.REAL_DB ??= "true";
process.env.MOCK_MODE ??= "true";
process.env.NEXT_PUBLIC_SUPABASE_URL ||= process.env.SUPABASE_URL;

const args = process.argv.slice(2);
const freshIndex = args.indexOf("--fresh-days");
const freshDays = freshIndex >= 0 ? Number(args[freshIndex + 1]) : process.env.FRESH_DAYS ? Number(process.env.FRESH_DAYS) : 3;

const { deepWanted, paidPoolQuery, rankPaidCandidates, selectPaidPicks, PAID_COUNT, PAID_MIN_SHOPS } = await import("../lib/search/db-search.ts");
const { getRepos } = await import("../lib/services/db.ts");
const { parseDescription } = await import("../lib/recommend/keywords.ts");
type QuizAnswers = import("../lib/quiz/schema.ts").QuizAnswers;

type Persona = { name: string; answers: QuizAnswers; storedTags?: string[] };
const PERSONAS: Persona[] = [
  { name: "Fanka anime, 17 lat", answers: { recipient: "friend", budget: 100, occasion: "birthday", interests: ["anime", "komiksy", "muzyka"], lifestyle: "artist", giftType: "thing", description: "fanka anime, 17 lat" } },
  { name: "Dziadek wędkarz", answers: { recipient: "grandparent", budget: 100, occasion: "christmas", interests: ["wędkarstwo", "ogród", "kawa"], lifestyle: "homebody", giftType: "practical", description: "dziadek wędkarz, 70 lat" } },
  { name: "Siostra kocha rośliny", answers: { recipient: "friend", budget: 100, occasion: "birthday", interests: ["rośliny", "dekoracje", "świece"], lifestyle: "homebody", giftType: "thing", description: "siostra kocha rośliny" } },
  { name: "Chłopak gracz PC", answers: { recipient: "partner", gender: "m", budget: 200, occasion: "birthday", interests: ["gry", "technologia", "gadżety"], lifestyle: "gamer", giftType: "funny", description: "gracz PC" } },
  { name: "Mama, nic nie lubi", answers: { recipient: "mom", budget: 100, occasion: "christmas", interests: ["dom", "relaks", "kawa"], lifestyle: "homebody", giftType: "practical", description: "nic nie lubi" } },
  { name: "Tata, motoryzacja i majsterkowanie", answers: { recipient: "dad", budget: 200, occasion: "christmas", interests: ["motoryzacja", "majsterkowanie", "narzędzia"], lifestyle: "workaholic", giftType: "practical" } },
  { name: "Szefowa, kawa i biuro", answers: { recipient: "other", budget: 50, occasion: "christmas", interests: ["kawa", "biuro", "planowanie"], lifestyle: "workaholic", giftType: "practical" } },
  { name: "Dziewczyna, uroda i podróże", answers: { recipient: "partner", gender: "f", budget: 200, occasion: "anniversary" as never, interests: ["uroda", "perfumy", "podróże"], lifestyle: "traveler", giftType: "thing", description: "lubi podróże i dbać o siebie" }, storedTags: ["moda"] },
];

const repos = getRepos();
const lines: string[] = [`# Eval płatnego wyszukiwania w bazie (${new Date().toISOString().slice(0, 10)})`, "", `Świeżość sprawdzenia: ${freshDays} dni. Persony są syntetyczne.`, ""];
let bad = 0;

for (const persona of PERSONAS) {
  const wanted = deepWanted(persona.answers, persona.storedTags ?? [], []);
  const rows = await repos.products.recommendPool(paidPoolQuery(wanted, persona.answers.budget, freshDays));
  // No free picks are excluded here: the eval looks at the whole candidate set of a fresh result.
  const ordered = rankPaidCandidates(rows, { answers: persona.answers, wanted, avoid: [], seed: `eval:${persona.name}`, budget: persona.answers.budget, excluded: { ids: new Set(), names: [], urls: new Set() } });
  const picks = selectPaidPicks(ordered.map((candidate) => candidate.item));
  const stageOf = new Map(ordered.map((candidate) => [candidate.item.row.id, candidate.stage]));
  const shops = new Set(picks.map((pick) => pick.row.merchant));
  const categories = new Set(picks.map((pick) => pick.row.category));
  const parsed = persona.answers.description ? parseDescription(persona.answers.description) : null;
  const enough = picks.length >= PAID_COUNT && shops.size >= PAID_MIN_SHOPS;
  if (!enough) bad++;

  lines.push(`## ${persona.name} (${persona.answers.recipient}, do ${persona.answers.budget} zł)`);
  lines.push(`- ${enough ? "✅" : "❌"} kandydatów: ${ordered.length}, wybrano: ${picks.length}, sklepów: ${shops.size}, kategorii: ${categories.size}`);
  lines.push(`- opis → zainteresowania: ${parsed?.interests.join(", ") || "-"}; unikać: ${parsed?.avoid.join(", ") || "-"}; wiek: ${parsed?.age ?? "-"}`);
  lines.push(`- etapy (1 = budżet i zainteresowanie, 4 = reszta): ${picks.map((pick) => stageOf.get(pick.row.id) ?? 0).join(",")}`);
  for (const pick of picks) lines.push(`  - ${pick.row.name.slice(0, 70)} | ${pick.row.merchant} | ${pick.row.price_pln} zł | ${(pick.row.tags ?? []).slice(0, 3).join("/")}`);
  if (!enough) lines.push(`  - ⚠️ za mało: potrzeba ${PAID_COUNT} produktów z ${PAID_MIN_SHOPS} sklepów (brak pokrycia: uruchom coverage:report)`);
  lines.push("");
}

const report = lines.join("\n");
console.log(report);
mkdirSync("reports", { recursive: true });
writeFileSync(path.join("reports", `eval-paid-${new Date().toISOString().slice(0, 10)}.md`), `${report}\n`);
console.log(bad === 0 ? "Wszystkie persony dostają 10 produktów z co najmniej 5 sklepów." : `${bad} z ${PERSONAS.length} person dostałoby zwrot (za mało produktów albo sklepów).`);
process.exit(bad === 0 ? 0 : 1);
