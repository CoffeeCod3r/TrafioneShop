/**
 * Weekly report: the most frequent words from descriptions the dictionary did not understand (unknown_keywords),
 * each with a PROPOSED quiz tag. Nothing is added automatically: the owner accepts a proposal by adding the word to
 * the description dictionary (lib/recommend/keywords.ts) by hand.
 *
 *   npm run keywords:report               top 40 words seen in the last 7 days -> reports/keywords-<date>.md
 *   npm run keywords:report -- --days 30  a longer window   (PowerShell: $env:DAYS = "30")
 *
 * The words are single lowercase words from quiz descriptions with personal data already stripped
 * (lib/quiz/schema.ts sanitizeDescription); no result or person is attached to them.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { createClient } from "@supabase/supabase-js";

import { parseDescription } from "../lib/recommend/keywords.ts";
import { ALLOWED_TAGS, normalizeForMatching, tagsForProduct } from "../lib/tags.ts";

const daysFlag = process.argv.indexOf("--days");
const days = Number(daysFlag >= 0 ? process.argv[daysFlag + 1] : (process.env.DAYS ?? 7)) || 7;

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL ?? "";
const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
if (!url || !key) {
  console.error("Brakuje NEXT_PUBLIC_SUPABASE_URL lub SUPABASE_SERVICE_ROLE_KEY.");
  process.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false } });
const since = new Date(Date.now() - days * 86_400_000).toISOString();
const { data, error } = await db
  .from("unknown_keywords")
  .select("word, count, last_seen")
  .gte("last_seen", since)
  .order("count", { ascending: false })
  .limit(40);
if (error) {
  console.error(`Błąd odczytu (${error.code ?? "?"})`);
  process.exit(1);
}

/** Proposed tags: the product-name rules, the dictionary on the word, then a tag whose own name starts the same way. */
function propose(word: string): string[] {
  const fromRules = tagsForProduct(null, word);
  const fromDictionary = parseDescription(word).interests;
  const stem = normalizeForMatching(word).slice(0, 5);
  const byName = stem.length >= 4 ? ALLOWED_TAGS.filter((tag) => normalizeForMatching(tag).startsWith(stem)) : [];
  return [...new Set([...fromRules, ...fromDictionary, ...byName])].slice(0, 3);
}

const rows = (data ?? []) as { word: string; count: number; last_seen: string }[];
const lines = [
  `# Nieznane słowa z opisów: ostatnie ${days} dni`,
  "",
  "Propozycje do akceptacji. Nic nie jest dopisywane samo: zaakceptowane słowo dopisz do słownika w `lib/recommend/keywords.ts`.",
  "",
  "| Słowo | Ile razy | Proponowane tagi |",
  "|---|---|---|",
  ...rows.map((row) => `| ${row.word} | ${row.count} | ${propose(row.word).join(", ") || "– (brak propozycji)"} |`),
  "",
];
const report = lines.join("\n");
mkdirSync("reports", { recursive: true });
const file = path.join("reports", `keywords-${new Date().toISOString().slice(0, 10)}.md`);
writeFileSync(file, report);
console.log(report);
console.log(`Raport: ${file}`);
