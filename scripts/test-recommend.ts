/**
 * Tests of the free "algorithm first" path (no network, no AI, temporary demo database):
 *
 *   npm run test:recommend
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const tempDir = mkdtempSync(path.join(tmpdir(), "recommend-test-"));
process.env.DEMO_DB_PATH = path.join(tempDir, "db.json");
process.env.REAL_DB = "false";
process.env.MOCK_MODE = "true";

const score = await import("../lib/recommend/score.ts");
const { ruleTags, rulesAreEnough } = await import("../lib/recommend/rules.ts");
const { parseRecTags } = await import("../lib/recommend/taxonomy.ts");
const { parseTagOutput } = await import("../lib/recommend/tag-ai.ts");
type Row = import("../lib/db.ts").RecommendPoolRow;
type QuizAnswers = import("../lib/quiz/schema.ts").QuizAnswers;

let failures = 0;
function check(condition: boolean, text: string): void {
  console.log(`  ${condition ? "OK  " : "FAIL"}  ${text}`);
  if (!condition) failures++;
}

let counter = 0;
function row(partial: Partial<Row> & { interests?: string[]; styles?: string[] }): Row {
  counter++;
  const { interests = [], styles = [], ...rest } = partial;
  return {
    id: `00000000-0000-4000-8000-${String(counter).padStart(12, "0")}`,
    name: `Produkt ${counter}`,
    price_pln: 80,
    merchant: `sklep${counter}.pl`,
    category: `kat${counter}`,
    tags: [],
    network: "webepartners",
    status: "active",
    affiliate_url: "https://webep1.com/x",
    recipients: [],
    gift_types: [],
    lifestyles: [],
    rec_tags: { interests, styles, recipients: [], occasions: [] },
    age_min: null,
    age_max: null,
    gender: "any",
    tagged_at: "2026-12-01T00:00:00Z",
    clicks_30d: 0,
    ...rest,
  };
}

const answers: QuizAnswers = {
  recipient: "partner", gender: "f",
  budget: 100,
  occasion: "christmas",
  interests: ["koty", "książki", "kawa"],
  lifestyle: "homebody",
  giftType: "practical",
};
const wanted = score.wantedFromQuiz(answers);

console.log("\nCzego szukamy (quiz)");
check(wanted.gender === "f", "dziewczyna -> płeć f");
check(wanted.styles.includes("praktyczny"), "coś praktycznego -> styl praktyczny");
check(wanted.lifestyleInterests.includes("dom"), "domator -> zainteresowanie dom (x1)");
check(wanted.occasions[0] === "christmas", "święta -> okazja christmas");

console.log("\nTwarde filtry");
const range = score.band(100, score.BAND_STRICT);
check(range.min === 34 && range.max === 100, `poszerzenie -15% tylko w dół dla 100 zł: ${range.min}-${range.max}`);
const male = row({ gender: "m", interests: ["koty"] });
const kids = row({ age_max: 8, interests: ["koty", "książki"] });
const avoided = row({ interests: ["koty", "kawa"] });
const ok = row({ interests: ["koty"], styles: ["praktyczny"] });
const ranked = score.rankPool([male, kids, avoided, ok], { ...wanted, avoid: ["kawa"] }, "seed");
check(!ranked.some((item) => item.row.id === male.id), "produkt męski odpada dla dziewczyny");
check(!ranked.some((item) => item.row.id === kids.id), "zabawka dla dzieci odpada dla dorosłej osoby");
check(!ranked.some((item) => item.row.id === avoided.id), "produkt z unikanym zainteresowaniem odpada");
check(ranked.length === 1 && ranked[0].row.id === ok.id, "zostaje pasujący produkt");
const teenWanted = { ...wanted, age: 15 };
check(!score.passesPersonFilters(row({ age_min: 18 }), teenWanted), "wiek 15 a produkt 18+ -> odpada");
check(score.passesPersonFilters(row({ age_min: 12, age_max: 99 }), teenWanted), "wiek 15 w przedziale 12-99 -> zostaje");

console.log("\nPunktacja");
const rand = () => 0;
const interestOnly = score.scoreRow(row({ interests: ["koty"] }), wanted, rand);
const twoInterests = score.scoreRow(row({ interests: ["koty", "książki"] }), wanted, rand);
const withStyle = score.scoreRow(row({ interests: ["koty"], styles: ["praktyczny"] }), wanted, rand);
const nothing = score.scoreRow(row({ interests: ["wędkarstwo"] }), wanted, rand);
check(twoInterests.score - interestOnly.score === 3, "każde zainteresowanie +3");
check(withStyle.score - interestOnly.score === 2, "styl +2");
const withRecipient = score.scoreRow(row({ interests: ["koty"], rec_tags: { interests: ["koty"], recipients: ["girlfriend"] } }), wanted, rand);
check(withRecipient.score - interestOnly.score === 2, "odbiorca +2");
check(nothing.score < interestOnly.score, "bez dopasowań niżej");
const mid = score.scoreRow(row({ interests: ["koty"], price_pln: 70 }), wanted, rand);
const edge = score.scoreRow(row({ interests: ["koty"], price_pln: 100 }), wanted, rand);
check(mid.score > edge.score, "cena blisko środka budżetu wyżej");
const owned = score.scoreRow(row({ interests: ["kawa"], name: "Ekspres do kawy" }), { ...wanted, owned: score.ownedStems("ma już ekspres") }, rand);
const notOwned = score.scoreRow(row({ interests: ["kawa"], name: "Młynek do kawy" }), { ...wanted, owned: score.ownedStems("ma już ekspres") }, rand);
check(owned.score < notOwned.score, "rzecz, którą już ma, niżej");
const untagged = row({ tagged_at: null, rec_tags: null, name: "Drapak dla kota", category: "Zoologia > Dla kota" });
check(score.tagsOf(untagged).interests.includes("koty"), "produkt bez tagów dostaje tagi z reguł");

console.log("\nJitter (seed = id wyniku)");
const pool = Array.from({ length: 30 }, () => row({ interests: ["koty"] }));
const a = score.pickDiverse(score.rankPool(pool, wanted, "wynik-1")).map((item) => item.row.id).join();
const b = score.pickDiverse(score.rankPool(pool, wanted, "wynik-1")).map((item) => item.row.id).join();
const c = score.pickDiverse(score.rankPool(pool, wanted, "wynik-2")).map((item) => item.row.id).join();
check(a === b, "ten sam seed -> te same propozycje");
check(a !== c, "inny seed -> inne propozycje");

console.log("\nRóżnorodność");
const sameCat = Array.from({ length: 6 }, (_, index) => row({ interests: ["koty", "książki"], category: "ksiazki", merchant: `s${index}` }));
const sameShop = Array.from({ length: 4 }, (_, index) => row({ interests: ["koty"], category: `c${index}`, merchant: "jeden.pl" }));
const others = Array.from({ length: 3 }, (_, index) => row({ interests: ["kawa"], category: `x${index}` }));
const top = score.pickDiverse(score.rankPool([...sameCat, ...sameShop, ...others], wanted, "s"));
check(top.length === 5, "5 propozycji");
check(top.filter((item) => item.row.category === "ksiazki").length === 1, "max 1 na kategorię");
check(top.filter((item) => item.row.merchant === "jeden.pl").length <= 2, "max 2 na sklep");
const oneCategory = score.pickDiverse(score.rankPool(sameCat, wanted, "s"));
check(oneCategory.length === 5, "gdy kategoria jedna, limit kategorii puszcza (nadal 5)");

console.log("\nFallback < 5");
const thin = [row({ interests: ["koty"], styles: ["praktyczny"], price_pln: 60 }), row({ interests: ["koty"], styles: ["praktyczny"], price_pln: 30 })];
const filler = [row({ interests: ["wędkarstwo"], price_pln: 90, clicks_30d: 9 }), row({ interests: ["wędkarstwo"], price_pln: 50, clicks_30d: 1 })];
const far = [row({ interests: ["wędkarstwo"], price_pln: 10 }), row({ interests: ["wędkarstwo"], price_pln: 12 })];
const fallbackRanked = score.rankPool([...thin, ...filler, ...far], wanted, "s");
check(fallbackRanked[0].level === 1 && fallbackRanked[1].level === 2, "najpierw przedział z budżetu, potem tańsze (-30%)");
check(fallbackRanked[2].row.clicks_30d === 9, "potem bestsellery (kliknięcia 30 dni)");
check(score.pickDiverse(fallbackRanked).length === 5, "nigdy pusta: 5 z poszerzeniem do każdej ceny");
const noStyle = score.rankPool([row({ interests: ["koty"], price_pln: 70 })], wanted, "s");
check(noStyle[0].level === 3, "bez stylu: poziom 3 (odpuszczone style)");
check(score.pickDiverse([], 5).length === 0, "pusta pula -> pusta lista bez błędu");

console.log("\nBudżet: górna granica jest twarda");
{
  const small = { ...wanted, budget: 50 };
  const make = (price_pln: number) => row({ interests: ["koty"], styles: ["praktyczny"], price_pln });
  const [at, over, wayOver] = [make(50), make(50.01), make(57)];
  const kept = score.rankPool([over, at, wayOver], small, "s");
  check(kept.length === 1 && kept[0].row.id === at.id, "do 50 zł: 50,00 zostaje, 50,01 i 57 odpadają na każdym poziomie");
  check(score.band(50, score.BAND_WIDE).max === 50 && score.band(50, score.BAND_WIDE).min === 14, "poszerzenie -30% nie rusza górnej granicy");
  const [inRange, slightly, further] = [make(25), make(18), make(15)];
  const order = score.rankPool([further, slightly, inRange], small, "s").map((item) => item.row.price_pln).join();
  check(order === "25,18,15", `najpierw przedział, potem -15%, potem -30% (${order})`);
  check(score.budgetNotice([20, 45, 50], 50) === null, "wszystko w przedziale: bez komunikatu");
  check(score.budgetNotice([19.99, 45], 50)?.includes("tańsze niż 20 zł") === true, "tańsze niż przedział: komunikat o poszerzeniu");
  check(score.budgetNotice([5], null) === null, "wynik bez budżetu: bez komunikatu");
}

console.log("\nRóżnorodność wyboru AI (enforceDiversity)");
{
  const item = (merchant: string, category: string) => score.scoreRow(row({ interests: ["koty"], merchant, category }), wanted, rand);
  const shops = (list: { row: { merchant: string } }[]) => Math.max(...list.map((one) => list.filter((two) => two.row.merchant === one.row.merchant).length));
  const categories = (list: { row: { category: string | null } }[]) => new Set(list.map((one) => one.row.category)).size;
  const oneShop = Array.from({ length: 5 }, (_, index) => item("jeden.pl", `k${index}`));
  const spare = Array.from({ length: 4 }, (_, index) => item(`s${index}.pl`, `z${index}`));
  const byShop = score.enforceDiversity(oneShop, [...oneShop, ...spare]);
  check(byShop.length === 5 && shops(byShop) === 2, "5 z jednego sklepu -> zostają 2, reszta z rankingu");
  check(byShop.slice(0, 2).every((one, index) => one === oneShop[index]) && byShop.slice(2).every((one, index) => one === spare[index]), "kolejność AI zachowana, dopełnienie wg rankingu");
  const mugs = Array.from({ length: 5 }, (_, index) => item(`m${index}.pl`, "kubki"));
  const byCategory = score.enforceDiversity(mugs, [...mugs, ...spare]);
  check(byCategory.length === 5 && categories(byCategory) === 3 && byCategory.filter((one) => one.row.category === "kubki").length === 3, "5 z jednej kategorii -> min. 3 kategorie");
  const fine = [item("a.pl", "x"), item("a.pl", "x"), item("b.pl", "y"), item("b.pl", "y"), item("c.pl", "z")];
  check(score.enforceDiversity(fine, [...spare, ...fine]).every((one, index) => one === fine[index]), "wybór spełniający zasady zostaje bez zmian");
  check(score.enforceDiversity(mugs, mugs).length === 5, "pula z jedną kategorią: reguła kategorii puszcza (nadal 5)");
  const onlyShop = score.enforceDiversity(oneShop, oneShop);
  check(onlyShop.length === 5, "pula z jednym sklepem: reguła sklepu puszcza (nadal 5)");
  const short = score.enforceDiversity([mugs[0]], [...mugs, ...spare]);
  check(short.length === 5 && short[0] === mugs[0] && categories(short) >= 3, "AI zwróciło 1 pozycję: reszta z rankingu, z zachowaniem zasad");
}

console.log("\nUzasadnienie z szablonu");
const reason = score.reasonFor(score.scoreRow(row({ interests: ["koty"], styles: ["praktyczny"] }), wanted, rand), wanted);
check(reason === "Bo kocha koty i lubi praktyczne rzeczy.", `"${reason}"`);
check(score.reasonFor(nothing, wanted).includes("dziewczyny"), "bez dopasowań: ogólne zdanie z odbiorcą");

console.log("\nTagi z reguł i z AI");
const rules = ruleTags({ name: "Śmieszny kubek z kotem", category: "Dom > Kubki", tags: ["koty"], gift_types: [] });
check(rules.tags.interests.includes("koty") && rules.tags.styles.includes("zabawny"), "reguły: koty + zabawny");
check(rulesAreEnough(rules.tags), "reguły wystarczą (zainteresowanie i styl)");
check(!ruleTags({ name: "Dekoracja ścienna", category: "Dom", tags: [] }).tags.styles.includes("ekologiczny"), "'dekoracja' nie daje stylu eko");
check(parseRecTags({ interests: ["koty", "nieznany", "KAWA"], styles: ["goth"] }).interests.join() === "koty,kawa", "nieznane tagi odrzucone");
const products = [
  { id: "p1", name: "A", category: null, price_pln: 10, merchant: "m", tags: [], network: "x" },
  { id: "p2", name: "B", category: null, price_pln: 10, merchant: "m", tags: [], network: "x" },
];
const parsed = parseTagOutput(
  { products: [{ n: 1, interests: ["koty", "smoki"], recipients: ["mom"], styles: ["zabawny"], occasions: [], gender: "x" }, { n: 9, interests: ["kawa"] }, "zly"] },
  products,
);
check(parsed.length === 1 && parsed[0].id === "p1", "AI: numer spoza listy i zły wpis odrzucone");
check(parsed[0].tags.interests.join() === "koty" && parsed[0].gender === "any", "AI: nieznany tag i płeć odrzucone");

console.log("\nOpis -> słownik (keywords.ts)");
const { parseDescription, DICTIONARY_SIZE } = await import("../lib/recommend/keywords.ts");
check(DICTIONARY_SIZE >= 300, `co najmniej 300 form w słowniku (${DICTIONARY_SIZE})`);
const forms = ["kot", "koty", "kotów", "kotki", "kotem", "kociara"].map((word) => parseDescription(word).interests.includes("koty"));
check(forms.every(Boolean), "odmiany: kot/koty/kotów/kotki/kotem/kociara -> koty");
const alt = parseDescription("Alternatywka, kocha koty");
check(alt.styles.includes("alternatywny") && alt.interests.includes("koty") && alt.fullyRecognized, "alternatywka + koty, w pełni rozpoznany");
check(["alt", "emo", "goth"].every((word) => parseDescription(word).styles.includes("alternatywny")), "alt/emo/goth -> styl alternatywny");
check(parseDescription("kawosz").interests.includes("kawa") && parseDescription("pije dużo kawy").interests.includes("kawa"), "kawosz / kawy -> kawa");
const nothingLiked = parseDescription("nic nie lubi");
check(nothingLiked.fullyRecognized && nothingLiked.interests.length === 0, "\"nic nie lubi\": same stop-słowa, rozpoznany, bez tagów");
const brother = parseDescription("brat 15, gry");
check(brother.age === 15 && brother.gender === "m" && brother.recipients.includes("teen") && brother.interests.includes("gry"), "brat 15, gry -> wiek 15, m, nastolatek, gry");
const negated = parseDescription("nie lubi kawy, uwielbia herbatę");
check(negated.avoid.includes("kawa") && !negated.interests.includes("kawa") && negated.interests.includes("herbata"), "przeczenie: kawa do unikania, herbata zostaje");
const strange = parseDescription("pasjonat paralotniarstwa");
check(!strange.fullyRecognized && strange.unknown.join() === "paralotniarstwa", "nierozpoznane słowo -> ai_pick i zapis słowa");
const named = parseDescription("Zosia lubi koty");
check(!named.fullyRecognized && named.unknown.length === 0, "imię (wielka litera) nie jest zapisywane jako nieznane słowo");
check(parseDescription("dziwnesłowo1 xyz 42").unknown.every((word) => /^[a-z-]+$/.test(word)), "nieznane słowa: tylko litery");
const many = parseDescription("aaa bbb ccc ddd eee fff ggg hhh");
check(many.unknown.length === 5, "max 5 nieznanych słów na opis");
{
  const { choosePath } = await import("../lib/recommend/path.ts");
  check(choosePath({ photo: false, parsed: null, mode: "smart" }) === "algo", "ścieżka: sam quiz -> algo");
  check(choosePath({ photo: false, parsed: alt, mode: "smart" }) === "algo_kw", "ścieżka: rozpoznany opis -> algo_kw");
  check(choosePath({ photo: false, parsed: strange, mode: "smart" }) === "ai_pick", "ścieżka: nierozpoznany opis -> ai_pick");
  check(choosePath({ photo: false, parsed: alt, mode: "always" }) === "ai_pick", "DESCRIPTION_AI_MODE=always -> ai_pick");
  check(choosePath({ photo: true, parsed: null, mode: "smart" }) === "ai_pick", "ścieżka: zdjęcie -> ai_pick");
}
const merged = score.applyDescription(score.wantedFromQuiz({ ...answers, recipient: "friend", gender: undefined }), brother);
check(merged.gender === "m" && merged.age === 15 && merged.interests.includes("gry"), "opis uzupełnia płeć, wiek i zainteresowania (x3)");
check(score.applyDescription(wanted, parseDescription("brat")).gender === "f", "płeć z quizu (dziewczyna) ma pierwszeństwo przed opisem");

console.log("\nWalidacja id z AI (ai_pick)");
const aiPick = await import("../lib/recommend/ai-pick.ts");
const cands = Array.from({ length: 8 }, (_, index) => ({ id: `c${index + 1}`, name: `Kandydat ${index + 1}`, tags: ["koty"], price: 50 }));
const v1 = aiPick.validateFreePicks(
  {
    photo_shows_child: false,
    picks: [
      { id: 3, reason: "Pasuje do kotów." },
      { id: 99, reason: "Spoza listy." },
      { id: 3, reason: "Powtórka." },
      { id: "5", reason: "x".repeat(300) },
      { id: 0, reason: "Zero." },
    ],
  },
  cands,
);
check(v1.valid && v1.picks.map((pick) => pick.productId).join() === "c3,c5", "id spoza listy, 0 i powtórka odrzucone");
check(v1.picks[1].reason.length <= 120, "uzasadnienie przycięte do 120 znaków");
check(!aiPick.validateFreePicks({ foo: 1 }, cands).valid, "zły kształt odpowiedzi -> nieważna (jedna ponowna próba)");
const userText = aiPick.buildUserText({ ...answers, description: "lubi <script> koty ".repeat(30) }, cands, false);
check(!userText.includes("<script>") && /<opis_od_uzytkownika>[^<]{0,200}<\/opis_od_uzytkownika>/.test(userText), "opis bez nawiasów ostrych, max 200 znaków");
check(userText.split("\n").some((line) => line.startsWith("1|Kandydat 1|koty|50 zł")), "kandydaci jako linie nr|nazwa|tagi|cena");
check(aiPick.FREE_PICK_MAX_TOKENS === 600 && aiPick.FREE_PICK_TIMEOUT_MS === 12_000, "max_tokens 600, timeout 12 s");
check(!JSON.stringify(aiPick.SAVE_FREE_PICKS_TOOL).includes("web_"), "bez narzędzi web");
const approxTokens = Math.ceil((aiPick.FREE_PICK_SYSTEM_PROMPT.length + JSON.stringify(aiPick.SAVE_FREE_PICKS_TOOL).length + userText.length) / 3.5);
check(approxTokens < 4000, `wejście bez zdjęcia < 4000 tokenów (szac. ${approxTokens})`);

console.log("\nPipeline (demo baza, AI podstawione)");
const { runPipeline } = await import("../lib/recommend/pipeline.ts");
type PickFree = Parameters<typeof runPipeline>[1]["pickFree"];
let aiCalls = 0;
const goodAi: PickFree = async ({ candidates }) => {
  aiCalls++;
  return {
    picks: [{ productId: candidates[candidates.length - 1].id, reason: "Wybrane przez AI." }],
    photoShowsChild: false,
    valid: true,
    error: false,
    usage: [{ step: "free_pick", model: "test", inputTokens: 1000, outputTokens: 100, costUsd: 0.00015 }],
  };
};
const failingAi: PickFree = async () => {
  aiCalls++;
  return { picks: [], photoShowsChild: false, valid: false, error: true, usage: [] };
};
const childAi: PickFree = async (request) => ({ ...(await goodAi(request)), photoShowsChild: true });
const gateOk = async () => "ok" as const;
const demoAnswers: QuizAnswers = { ...answers, recipient: "mom", interests: ["kawa", "gotowanie", "książki"] };

aiCalls = 0;
const p1 = await runPipeline({ answers: demoAnswers, photo: null, descriptionMode: "smart", seed: "a" }, { pickFree: goodAi, aiGate: gateOk });
check(p1.path === "algo" && aiCalls === 0 && p1.picks.length === 5, "sam quiz -> algo, 0 wywołań AI, 5 propozycji");
check(p1.recommendation.ms < 300, `algorytm < 300 ms (${p1.recommendation.ms} ms, demo)`);
const p2 = await runPipeline({ answers: { ...demoAnswers, description: "kawosz, lubi gotować" }, photo: null, descriptionMode: "smart", seed: "a" }, { pickFree: goodAi, aiGate: gateOk });
check(p2.path === "algo_kw" && aiCalls === 0, "opis rozpoznany -> algo_kw, 0 wywołań AI");
const p3 = await runPipeline({ answers: { ...demoAnswers, description: "pasjonatka paralotniarstwa" }, photo: null, descriptionMode: "smart", seed: "a" }, { pickFree: goodAi, aiGate: gateOk });
check(p3.path === "ai_pick" && p3.freeSource === "ai_pick" && aiCalls === 1 && p3.picks.length === 5, "nierozpoznany opis -> ai_pick, 1 wywołanie, 5 propozycji");
check(p3.aiCandidates > 5 && p3.aiCandidates <= 25, `do AI max 25 kandydatów (${p3.aiCandidates})`);
check(p3.picks[0].reason === "Wybrane przez AI." && new Set(p3.picks.map((pick) => pick.productId)).size === 5, "wybór AI pierwszy, brakujące miejsca z rankingu, bez powtórek");
const shopCounts = new Map<string, number>();
const pickedRows = p3.picks.map((pick) => p3.recommendation.ranked.find((item) => item.row.id === pick.productId)!.row);
for (const picked of pickedRows) shopCounts.set(picked.merchant, (shopCounts.get(picked.merchant) ?? 0) + 1);
check(Math.max(...shopCounts.values()) <= 2 && new Set(pickedRows.map((picked) => picked.category)).size >= 3, "ai_pick: max 2 z jednego sklepu i min. 3 kategorie");
check(pickedRows.every((picked) => picked.price_pln <= demoAnswers.budget), "ai_pick: nic powyżej budżetu");
const p4 = await runPipeline({ answers: { ...demoAnswers, description: "pasjonatka paralotniarstwa" }, photo: null, descriptionMode: "smart", seed: "a" }, { pickFree: failingAi, aiGate: gateOk });
check(p4.freeSource === "ai_fallback" && p4.picks.length === 5 && p4.usage.length === 0, "błąd/timeout AI -> wynik algorytmu (5 propozycji)");
aiCalls = 0;
const p5 = await runPipeline({ answers: { ...demoAnswers, description: "pasjonatka paralotniarstwa" }, photo: null, descriptionMode: "smart", seed: "a" }, { pickFree: goodAi, aiGate: async () => "budget" });
check(p5.path === "algo_kw" && p5.freeSource === "ai_budget" && aiCalls === 0, "dzienny budżet -> algorytm (algo_kw), bez AI");
const p6 = await runPipeline({ answers: demoAnswers, photo: { mediaType: "image/jpeg", base64: "/9j/AAAA" }, descriptionMode: "smart", seed: "a" }, { pickFree: goodAi, aiGate: async () => "limit" });
check(p6.path === "algo" && p6.freeSource === "ai_limit", "limit 5/h -> algorytm (algo), bez AI");
const p7 = await runPipeline({ answers: demoAnswers, photo: { mediaType: "image/jpeg", base64: "/9j/AAAA" }, descriptionMode: "smart", seed: "a" }, { pickFree: childAi, aiGate: gateOk });
check(p7.freeSource === "ai_fallback" && p7.notice?.startsWith("Nie analizujemy zdjęć dzieci") === true, "zdjęcie dziecka -> wynik z odpowiedzi + komunikat");

console.log("\nLimit ścieżki AI (5 na IP na godzinę)");
const { RATE_LIMITS, consumeRateLimit } = await import("../lib/rate-limit.ts");
check(RATE_LIMITS.aiPick.limitPerDay === 5 && RATE_LIMITS.aiPick.windowMinutes === 60, "aiPick: 5 w oknie 60 minut");
const allowed: boolean[] = [];
for (let index = 0; index < 6; index++) allowed.push(await consumeRateLimit("aiPick", "ip-test"));
check(allowed.slice(0, 5).every(Boolean) && allowed[5] === false, "6. wywołanie w godzinie -> limit (algorytm)");
check(await consumeRateLimit("aiPick", "inne-ip"), "inne IP ma własny limit");

console.log("\nKatalog przed produktami z internetu");
{
  const item = (id: string, level: number, network: string) => ({ row: { id, network }, level }) as never;
  const order = score.preferCatalog([item("web-match", 1, "direct"), item("cat-weak", 5, "webepartners"), item("cat-match", 2, "ceneo"), item("web-weak", 5, "direct")]).map((entry) => entry.row.id);
  check(JSON.stringify(order) === JSON.stringify(["cat-match", "web-match", "cat-weak", "web-weak"]), `dopasowania z katalogu, potem z internetu, potem reszta (${order.join(", ")})`);
}

console.log("\nJakość z zachowania użytkowników (qualityScore)");
{
  const q = score.qualityScore;
  check(Math.abs(q({})) < 1e-9, "nowy produkt (brak danych): 0, bez kary i bez premii");
  check(q({ impressions: 5, stat_clicks: 0 }) > -0.5, "mało wyświetleń bez kliknięć: łagodnie (wygładzanie)");
  check(q({ impressions: 40, stat_clicks: 12 }) > 0.5, "wysoki CTR: premia");
  check(q({ impressions: 30, stat_clicks: 0 }) < q({ impressions: 29, stat_clicks: 0 }) - 0.9, "30+ wyświetleń i 0 kliknięć: wyraźny spadek");
  check(q({ thumbs_up: 5 }) > 0 && q({ thumbs_down: 5 }) < -1, "kciuki w górę podnoszą, w dół obniżają (z karą)");
  check(q({ thumbs_up: 3, thumbs_down: 3 }) < q({ thumbs_up: 3 }), "każde „Nie to” obniża");
  const extremes = [q({ impressions: 1000, stat_clicks: 1000, thumbs_up: 1000 }), q({ impressions: 1000, thumbs_down: 1000 })];
  check(extremes[0] < score.WEIGHTS.interest && extremes[1] > -score.WEIGHTS.interest - 0.5, `ograniczone: nigdy więcej niż jedno dopasowanie zainteresowania (${extremes.map((v) => v.toFixed(2)).join(" / ")})`);
}

console.log("\nEksploracja: 1 z 5 miejsc dla nowego produktu");
{
  const item = (id: string, impressions: number, level = 1) => ({ row: { id, impressions }, level }) as never;
  const known = ["a", "b", "c", "d", "e"].map((id) => item(id, 50));
  const fresh = item("nowy", 2, 2);
  const offTopic = item("obok", 0, 5);
  const ids = (list: { row: { id: string } }[]) => list.map((entry) => entry.row.id).join(",");
  check(ids(score.withExploration(known, [...known, offTopic, fresh])) === "a,b,c,d,nowy", "brak nowego w top 5: ostatnie miejsce dla nowego, pasującego do quizu");
  check(ids(score.withExploration([...known.slice(0, 4), fresh], [...known, fresh])) === "a,b,c,d,nowy", "nowy już jest w top 5: bez zmian");
  check(ids(score.withExploration(known, [...known, offTopic])) === "a,b,c,d,e", "nowy, ale niepasujący do quizu: bez zmian");
}

console.log("\nPula kandydatów: cache i filtry dla bazy");
{
  const { createPoolCache } = await import("../lib/services/impl/pool-cache.ts");
  let now = 0;
  let calls = 0;
  const cached = createPoolCache<number>(1000, 2, () => now);
  const load = async () => ++calls;
  const [first, second] = await Promise.all([cached("a", load), cached("a", load)]);
  check(first === 1 && second === 1, "równoczesne żądania o to samo -> jedno zapytanie");
  now = 999;
  check((await cached("a", load)) === 1, "w czasie ważności z pamięci");
  now = 1001;
  check((await cached("a", load)) === 2, "po wygaśnięciu nowe zapytanie");
  await cached("b", load);
  await cached("c", load);
  check((await cached("a", load)) === 5, "limit wpisów: najstarszy wypada");
  await cached("x", async () => Promise.reject(new Error("timeout"))).catch(() => undefined);
  check((await cached("x", async () => 7)) === 7, "błąd nie jest zapamiętywany");

  const ranking = score.poolRanking(wanted, ["id-1"]);
  check(ranking.interests === wanted.interests && ranking.rangeLow === wanted.budget * 0.4 && ranking.excludeIds?.[0] === "id-1", "filtry dla bazy z odpowiedzi quizu");
}

rmSync(tempDir, { recursive: true, force: true });
console.log(failures === 0 ? "\nWszystkie testy przeszły." : `\nNiepowodzenia: ${failures}`);
process.exit(failures === 0 ? 0 : 1);
