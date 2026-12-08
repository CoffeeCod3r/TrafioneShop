/**
 * Tests of the family and children rules (no network, no database):
 *
 *   npm run test:family
 */
export {};

const { parseAgeMarks } = await import("../lib/recommend/age.ts");
const { childRejection } = await import("../lib/recommend/child-safety.ts");
const { productRecipients, normalizeRecipient, topicsFor, RECIPIENT_OPTIONS } = await import("../lib/quiz/family.ts");
const { quizAnswersSchema, quizSteps } = await import("../lib/quiz/schema.ts");
const { dedicationTemplates } = await import("../lib/search/dedication-templates.ts");

let failures = 0;
function check(condition: boolean, text: string): void {
  console.log(`  ${condition ? "OK  " : "FAIL"}  ${text}`);
  if (!condition) failures++;
}
const reject = (name: string, age: number, extra: { tags?: string[]; age_min?: number; age_max?: number; category?: string } = {}) =>
  childRejection({ name, category: extra.category ?? null, tags: extra.tags ?? [], age_min: extra.age_min ?? null, age_max: extra.age_max ?? null }, age, {
    requireEvidence: true,
  });

console.log("Age marks");
check(parseAgeMarks("Klocki 3+").min === 3, "3+");
check(parseAgeMarks("Zestaw od 6 lat").min === 6, "od 6 lat");
check(parseAgeMarks("Gra PEGI 12").min === 12, "PEGI 12");
check(parseAgeMarks("Grzechotka dla niemowląt").infant, "dla niemowląt");

console.log("Safety filter");
check(reject("Klocki drewniane 3+", 0, { tags: ["zabawki"] }) !== null, "0–2 does not get a 3+ product");
check(reject("Klocki dla dzieci", 0, { tags: ["zabawki"] }) !== null, "0–2 gets only products marked for babies");
check(reject("Grzechotka dla niemowląt 0+", 0, { tags: ["zabawki"] }) === null, "0–2 gets a baby toy");
check(reject("Mata dla niemowląt z koralikami", 0) !== null, "0–2: nothing with small parts");
check(reject("Klocki 6+", 3, { tags: ["zabawki"] }) === "age", "age_min above the child's age is rejected");
check(reject("Pluszak", 3, { tags: ["zabawki"], age_min: 5 }) === "age", "stored age_min counts too");
check(reject("Zestaw kieliszków do wina", 9, { tags: ["dom"] }) !== null, "no alcohol accessories");
check(reject("Scyzoryk dla dzieci", 9) === "sharp", "no knives");
check(reject("Kredka do oczu, nr 13", 9, { tags: ["rysowanie"] }) === "cosmetics", "an eye pencil is not a crayon");
check(reject("Perfumy damskie", 13, { tags: ["perfumy"] }) === "cosmetics", "no adult cosmetics");
check(reject("Gra GTA V", 13, { tags: ["gry"] }) === "game_rating", "no 18+ games");
check(reject("Gra na konsolę PEGI 16", 13) === "age", "PEGI 16 is too old for 13");
check(reject("Smartwatch dla dzieci", 6, { tags: ["technologia"] }) === "electronics", "no electronics under 9");
check(reject("Smartwatch dla dzieci", 9, { tags: ["technologia"] }) === null, "electronics from 9");
check(reject("Młynek do kawy", 6, { tags: ["kawa"] }) === "not_for_children", "an adult product never fills a child's list");

check(reject("Legowisko dla zwierząt 80 x 70 cm", 3, { age_max: 12 }) === "pet", "a pet bed is not a child's gift");
check(reject("LEGO 71853 Ninjago Bitwa w Smoczym Mechu", 3, { age_max: 12 }) === "age", "a school-age LEGO set is not for a preschooler");
check(reject("LEGO DUPLO Farma", 3) === null, "DUPLO is");
check(reject("Srebrne kolczyki koła", 9, { tags: ["kreatywność"] }) === "not_for_children", "a creative tag alone is no proof for children");
check(reject("Kredki ołówkowe 36 kolorów", 9, { tags: ["rysowanie"] }) === null, "crayons suit a 10-year-old");

check(reject("Grzechotka sensoryczna dla niemowląt 0+", 3, { tags: ["zabawki"] }) === "age", "a baby rattle is not for a 3-5 year old");
check(reject("Puzzle 1000 elementów – mapa świata", 3, { tags: ["puzzle", "dzieci"] }) === "age", "no 1000-piece jigsaw for a preschooler");
check(reject("Puzzle 1000 elementów – mapa świata", 13, { tags: ["puzzle"] }) === null, "a teenager may get it");
check(reject("Puzzle dla dzieci 24 elementy", 3, { tags: ["puzzle", "dzieci"] }) === null, "a small jigsaw stays");

console.log("Recipients");
check(normalizeRecipient("girlfriend") === "partner" && normalizeRecipient("boyfriend") === "partner" && normalizeRecipient("boss") === "other", "old codes map to new ones");
check(RECIPIENT_OPTIONS.length === 9, "9 recipient tiles");
check(productRecipients("partner", "f").join() === "girlfriend" && productRecipients("sibling").join() === "friend", "product codes stay as before");
const old = quizAnswersSchema.safeParse({
  recipient: "girlfriend",
  ageGroup: undefined,
  budget: 100,
  occasion: "birthday",
  interests: ["kawa", "książki", "dom"],
  lifestyle: "homebody",
  giftType: "practical",
  age: 28,
});
check(old.success && old.data.recipient === "partner" && old.data.gender === "f", old.success ? "answers saved with 'girlfriend' still parse" : `old answers: ${old.error.issues[0]?.message}`);

console.log("Quiz for a child");
check(quizSteps("child").length <= 7, `at most 7 screens (${quizSteps("child").length})`);
check(topicsFor("child", "3-5")!.length === 7 && topicsFor("child", "9-12")!.length === 8, "electronics only from 9 years");
check(topicsFor("grandparent")!.length === 6, "6 topics for grandparents");
check(topicsFor("grandparent")!.every((topic) => !topic.tags.some((tag) => ["moda", "biżuteria", "buty", "torby"].includes(tag))), "no fashion choices for grandparents");

console.log("Dedications");
const forToddler = dedicationTemplates({ occasion: "birthday", ageGroup: "3-5" }).join(" ");
check(/rodzic|cioc|babci|dziad/i.test(forToddler), "a child's dedications come from parents, aunt, grandparents");

console.log(failures ? `\n${failures} test(s) failed.` : "\nAll family tests passed.");
process.exit(failures ? 1 : 0);
