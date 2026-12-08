/**
 * Diagnostic run of the PAID web search on 5 personas from eval:free, with the real Anthropic API.
 *
 *   npm run eval:paid:web
 *
 * One search per persona (no second attempt, no dedications, no profile call): exactly 5 searches. A hard cost cap
 * (EVAL_PAID_MAX_USD, default 3) stops the run before the next persona when it is reached.
 * Writes nothing to the database (no results, no purchases, no ai_usage). Reads only the active allowed_shops.
 * Report: reports/eval-paid-<date>.md and .json (synthetic personas only; counts, codes and shop domains).
 * Env: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, ANTHROPIC_API_KEY, USD_PLN_RATE.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import Anthropic from "@anthropic-ai/sdk";
import { createClient } from "@supabase/supabase-js";

import {
  countSummary,
  failedFetchDomains,
  failedFetchMap,
  SEARCH_LIMITS,
  searchWebWithClaude,
  todayInWarsaw,
  verifyWebPicks,
  type RejectReason,
} from "../lib/search/core.ts";
import { isAllowedTag } from "../lib/tags.ts";
import type { QuizAnswers } from "../lib/quiz/schema.ts";

const apiKey = process.env.ANTHROPIC_API_KEY;
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL ?? "";
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
if (!apiKey || !supabaseUrl || !serviceKey) {
  console.error("Brakuje ANTHROPIC_API_KEY, NEXT_PUBLIC_SUPABASE_URL lub SUPABASE_SERVICE_ROLE_KEY.");
  process.exit(1);
}
const capUsd = Number(process.env.EVAL_PAID_MAX_USD ?? "3");
const usdPln = Number(process.env.USD_PLN_RATE ?? "4");
const model = process.env.ANTHROPIC_MODEL || "claude-haiku-5-5";

const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
const { data: shops, error } = await db.from("allowed_shops").select("*").eq("active", true);
if (error || !shops) throw new Error("Nie udało się wczytać allowed_shops");

const client = new Anthropic({ apiKey, maxRetries: 0, timeout: 150_000, logLevel: "off" });

type Persona = { name: string; answers: QuizAnswers };
// The first five personas of eval:free that need no photo (copied from scripts/eval-free.ts).
const PERSONAS: Persona[] = [
  { name: "Mama 50 lat, lubi ogród", answers: { recipient: "mom", budget: 200, occasion: "christmas", interests: ["ogród", "rośliny", "gotowanie"], lifestyle: "homebody", giftType: "practical", description: "50 lat, lubi ogród" } },
  { name: "Dziewczyna 19, alternatywka, kocha koty", answers: { recipient: "partner", gender: "f", budget: 100, occasion: "birthday", interests: ["koty", "muzyka", "moda"], lifestyle: "artist", giftType: "thing", description: "19 lat, alternatywka, kocha koty" } },
  { name: "Tata, nic nie lubi", answers: { recipient: "dad", budget: 100, occasion: "christmas", interests: ["dom", "relaks", "kawa"], lifestyle: "homebody", giftType: "practical", description: "nic nie lubi" } },
  { name: "Brat 15, gry", answers: { recipient: "friend", budget: 200, occasion: "birthday", interests: ["gry", "technologia", "anime"], lifestyle: "gamer", giftType: "funny", description: "brat 15, gry" } },
  { name: "Szef, sam quiz", answers: { recipient: "other", budget: 200, occasion: "christmas", interests: ["kawa", "biuro", "planowanie"], lifestyle: "workaholic", giftType: "practical" } },
];

type Row = {
  persona: string;
  candidates: number;
  rejected: Record<string, number>;
  verified: number;
  seconds: number;
  costUsd: number;
  costPln: number;
  searches: number;
  fetches: number;
  searchResults: number;
  fetchOk: number;
  fetchFailed: number;
  blockedDomains: string;
  fetchCodes: string;
  stop: string | null;
  error: string | null;
  skipped?: boolean;
};

const limits = SEARCH_LIMITS.paid;
const rows: Row[] = [];
let spent = 0;
for (const persona of PERSONAS) {
  if (spent >= capUsd) {
    console.log(`Limit kosztu ${capUsd} USD osiągnięty: pomijam "${persona.name}".`);
    rows.push({ persona: persona.name, candidates: 0, rejected: {}, verified: 0, seconds: 0, costUsd: 0, costPln: 0, searches: 0, fetches: 0, searchResults: 0, fetchOk: 0, fetchFailed: 0, blockedDomains: "", fetchCodes: "", stop: null, error: "pominięta (limit kosztu)", skipped: true });
    continue;
  }
  const started = Date.now();
  const tags = persona.answers.interests.filter(isAllowedTag);
  const row: Row = { persona: persona.name, candidates: 0, rejected: {}, verified: 0, seconds: 0, costUsd: 0, costPln: 0, searches: 0, fetches: 0, searchResults: 0, fetchOk: 0, fetchFailed: 0, blockedDomains: "", fetchCodes: "", stop: null, error: null };
  try {
    const output = await searchWebWithClaude(client, model, {
      kind: "paid",
      answers: persona.answers,
      profile: { styleProfile: persona.answers.description ?? "", tags, avoid: [] },
      allowedShops: shops,
      freeProductNames: [],
      today: todayInWarsaw(),
      count: limits.count,
      maxSearches: Number(process.env.PAID_SEARCH_MAX_SEARCHES ?? limits.maxSearches),
      maxFetches: Number(process.env.PAID_SEARCH_MAX_FETCHES ?? limits.maxFetches),
    });
    const rejected: RejectReason[] = [];
    const verified = verifyWebPicks(output.picks, {
      shops,
      fetchedPages: output.fetchedPages,
      budget: persona.answers.budget,
      freeProductNames: [],
      onReject: (reason) => rejected.push(reason),
      failedFetches: failedFetchMap(output.diagnostics),
    });
    const usage = output.usage[0];
    row.candidates = output.picks.length;
    for (const reason of rejected) row.rejected[reason] = (row.rejected[reason] ?? 0) + 1;
    row.verified = verified.length;
    row.costUsd = usage?.costUsd ?? 0;
    row.searches = usage?.webSearches ?? 0;
    row.fetches = usage?.webFetches ?? 0;
    row.searchResults = output.diagnostics?.searchResults ?? 0;
    row.fetchOk = output.diagnostics?.fetchOk ?? 0;
    row.fetchFailed = output.diagnostics?.fetchFailed.length ?? 0;
    row.blockedDomains = countSummary(failedFetchDomains(output.diagnostics));
    row.fetchCodes = countSummary((output.diagnostics?.fetchFailed ?? []).map((failure) => failure.code));
    row.stop = output.stopReason ?? null;
  } catch (e) {
    row.error = e instanceof Error ? e.message.replace(/[A-Za-z0-9_*-]{24,}/g, "[redacted]").slice(0, 160) : "błąd";
  }
  row.seconds = Math.round((Date.now() - started) / 1000);
  row.costPln = Math.round(row.costUsd * usdPln * 100) / 100;
  spent += row.costUsd;
  rows.push(row);
  console.log(`${persona.name}: kandydaci ${row.candidates}, zweryfikowani ${row.verified}, ${row.seconds} s, ${row.costUsd.toFixed(3)} USD${row.error ? ` (błąd: ${row.error})` : ""}`);
}

const reasonText = (rejected: Record<string, number>) =>
  Object.entries(rejected)
    .sort((a, b) => b[1] - a[1])
    .map(([reason, count]) => `${reason}:${count}`)
    .join(", ") || "-";

const md = [
  `# Płatne wyszukiwanie: diagnostyka (${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC)`,
  "",
  `Model ${model}, po jednym wyszukiwaniu na personę (bez drugiej próby), limity: wyszukiwania ${process.env.PAID_SEARCH_MAX_SEARCHES ?? limits.maxSearches}, pobrania ${process.env.PAID_SEARCH_MAX_FETCHES ?? limits.maxFetches}, zwrot gdy < ${limits.minVerified} zweryfikowanych.`,
  "",
  "| Persona | Kandydaci | Odrzuceni wg powodu | Zweryfikowani | Czas | Koszt |",
  "|---|---|---|---|---|---|",
  ...rows.map((row) => `| ${row.persona} | ${row.candidates} | ${reasonText(row.rejected)} | ${row.verified} | ${row.seconds} s | ${row.costUsd.toFixed(3)} USD (${row.costPln.toFixed(2)} zł) |`),
  "",
  "## Pobieranie stron",
  "",
  "| Persona | Wyniki wyszukiwania | Wyszukiwania | Pobrania ok | Pobrania nieudane | Kody błędów | Zablokowane domeny | Stop |",
  "|---|---|---|---|---|---|---|---|",
  ...rows.map((row) => `| ${row.persona} | ${row.searchResults} | ${row.searches} | ${row.fetchOk} | ${row.fetchFailed} | ${row.fetchCodes || "-"} | ${row.blockedDomains || "-"} | ${row.stop ?? "-"}${row.error ? ` (${row.error})` : ""} |`),
  "",
  `Razem: ${spent.toFixed(3)} USD (${(spent * usdPln).toFixed(2)} zł).`,
  "",
].join("\n");

mkdirSync("reports", { recursive: true });
const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
writeFileSync(path.join("reports", `eval-paid-${stamp}.md`), md);
writeFileSync(path.join("reports", `eval-paid-${stamp}.json`), JSON.stringify({ model, rows, spentUsd: spent }, null, 2));
console.log(`\n${md}`);
console.log(`Raport: reports/eval-paid-${stamp}.md`);
