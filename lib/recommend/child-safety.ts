/**
 * HARD filter for gifts for children and teenagers. Applied to every path: the free ranking, the paid database
 * search, the pool top-up, the AI web search and the replacement of an unavailable product.
 *
 *   - the product's age mark (stored age_min or the name) is never above the child's age;
 *   - never: adult items, alcohol and its accessories, tobacco, weapons, knives and sharp tools, adult cosmetics,
 *     games rated for adults, pet products;
 *   - under 9 years: no electronics;
 *   - 0-2 years: only products explicitly marked for babies (0+, "dla niemowląt"), nothing with small parts;
 *   - catalog products for children under 13 also need a sign that they are meant for children at all
 *     (`requireEvidence`), so an adult bestseller never fills an empty place.
 * Portable (relative imports only): the Edge Function gets a copy.
 */
import { restrictedKind } from "../crawl/filters.ts";
import { normalizeForMatching } from "../tags.ts";
import { parseAgeMarks } from "./age.ts";

export type ChildCheckItem = {
  name: string;
  category?: string | null;
  tags?: readonly string[] | null;
  age_min?: number | null;
  age_max?: number | null;
};

export type ChildRejection = "age" | "adult" | "alcohol" | "sharp" | "cosmetics" | "game_rating" | "pet" | "electronics" | "not_for_infant" | "not_for_children";

/** Teenagers start here; younger children need a children's product. */
const TEEN_AGE = 13;
const ELECTRONICS_AGE = 9;

const KID_WORDS =
  /dla dzieci|dla dziecka|dzieciec|\bdzieci\b|niemowl|noworod|\bbobas|maluch|maluszk|przedszkol|dla chlopca|dla dziewczynki|dla chlopcow|dla dziewczynek|zabawk|pluszak|maskotk|\blego\b|\bduplo\b|\bbajk|dinozaur/;

const ADULT = /dla doroslych|erotyk|erotyczn|hazard|\bpoker|\bruletk|piersiowk|zapalniczk|popielniczk|kac\b|kaca\b|imprezow\w* dla par/;
const ALCOHOL =
  /\b(?:wino|wina|winem|piwo|piwa|piwem)\b|do wina|do piwa|winiarsk|piwosz|kieliszk|karafk|korkociag|dekanter|\bkufel|\bkufl|whisk|\bwodk|\brum\b|\bgin\b|\bdrink|alkohol|barmansk|\bshaker|nalewk|likier|bimber/;
const SHARP =
  /\b(?:noz|noze|nozy|noza)\b|scyzoryk|multitool|siekier|toporek|maczet|\btasak|brzytw|zyletk|\bpila\b|\bpily\b|pilark|wiertark|wkretark|szlifierk|lutownic|\bpalnik|\bdluto|\bszabl|\bkatana/;
const COSMETICS = /perfum|woda toaletowa|woda perfumowana|\bkrem\b|\bserum\b|makijaz|pomadk|\bpodklad\b|do golenia|depilac|przeciwzmarszcz|samoopalacz|do oczu|do ust|do brwi|do rzes|do powiek|do paznokci/;
/** Titles rated 16/18 that shops often list without the rating. */
const ADULT_GAMES = /\bgta\b|grand theft|call of duty|cyberpunk|wiedzmin 3|mortal kombat|\bdoom\b|resident evil|\bdiablo\b|cards against|karty przeciwko/;
const PET = /dla psa|dla psow|dla kota|dla kotow|dla pupila|dla zwierzat|dla zwierzakow|legowisk|drapak|\bkarma\b|\bkuweta|\bsmycz|\bobroza/;
const DEVICES = /smartfon|smartwatch|smartband|\btablet\b|konsol|playstation|\bxbox\b|nintendo|sluchawk|\blaptop|powerbank|\bdron\b|gogle vr/;
const SMALL_PARTS = /drobn\w* element|mal\w* element|mal\w* czesci|koralik|magnes|bateri\w* guzik|\blego\b(?!.*duplo)|puzzle \d{3,}/;
/**
 * 9-12: things that suit children even when the shop does not say so. By name, not by tag: the "kreatywność" and
 * "rysowanie" tags also sit on hand-painted mugs and jewellery.
 */
const NEUTRAL_NAMES = /kredk|\bfarby|flamastr|szkicownik|do rysowania|malowank|malowanie po numerach|(?:zestaw|pudelko) (?:kreatywn|artystyczn|plastyczn)|puzzle|gra planszowa|gra karciana|planszow|plastelin|modelin|origami/;
/** Regular LEGO sets without an age on them are built for school children. */
const LEGO_SCHOOL_AGE = 6;

function puzzleMinAge(name: string): number {
  if (!/puzzl/.test(name)) return 0;
  const pieces = Number(/(\d{2,5}) ?(?:elem|el\b|czesc|szt)/.exec(name)?.[1] ?? /puzzle (\d{2,5})\b/.exec(name)?.[1] ?? 0);
  return pieces >= 500 ? 10 : pieces >= 200 ? 7 : pieces >= 60 ? 5 : 0;
}

export function childRejection(item: ChildCheckItem, age: number, options: { requireEvidence?: boolean } = {}): ChildRejection | null {
  const tags = item.tags ?? [];
  const name = normalizeForMatching(item.name);
  const text = ` ${name} | ${normalizeForMatching(item.category ?? "")} `;
  const marks = parseAgeMarks(`${item.name} | ${item.category ?? ""}`);
  const minAge = Math.max(item.age_min ?? 0, marks.min ?? 0);
  const kidMarked = KID_WORDS.test(text);

  if (minAge > age) return "age";
  if (age < LEGO_SCHOOL_AGE && marks.min === null && /\blego\b/.test(text) && !/duplo|classic/.test(text)) return "age";
  if (restrictedKind(item.name, item.category ?? null) !== null || ADULT.test(text)) return "adult";
  if (ALCOHOL.test(text) || tags.includes("wino") || tags.includes("piwo")) return "alcohol";
  if (SHARP.test(text) || (tags.includes("narzędzia") && !kidMarked)) return "sharp";
  if (!kidMarked && (COSMETICS.test(text) || tags.includes("perfumy") || tags.includes("uroda") || tags.includes("pielęgnacja"))) return "cosmetics";
  if (ADULT_GAMES.test(text)) return "game_rating";
  if (PET.test(text)) return "pet";
  if (age < ELECTRONICS_AGE && (DEVICES.test(text) || (!kidMarked && tags.some((tag) => tag === "technologia" || tag === "smart-home" || tag === "gadżety")))) {
    return "electronics";
  }
  if (age < 3) {
    const forBabies = marks.infant || item.age_min === 0;
    return !forBabies || SMALL_PARTS.test(text) ? "not_for_infant" : null;
  }
  // A product made for babies only is not a gift for an older child.
  if (marks.infant && marks.max === null) return "age";
  // A jigsaw without an age on it: the number of pieces tells.
  if (marks.min === null && age < puzzleMinAge(name)) return "age";
  if (item.age_max !== null && item.age_max !== undefined && age > item.age_max) return "age";
  if (options.requireEvidence && age < TEEN_AGE) {
    const evidence =
      kidMarked ||
      (marks.min !== null && marks.min < TEEN_AGE) ||
      (item.age_max !== null && item.age_max !== undefined && item.age_max <= 12) ||
      tags.includes("zabawki") ||
      tags.includes("dzieci") ||
      (age >= ELECTRONICS_AGE && NEUTRAL_NAMES.test(name));
    if (!evidence) return "not_for_children";
  }
  return null;
}

export function isSafeForChild(item: ChildCheckItem, age: number, options: { requireEvidence?: boolean } = {}): boolean {
  return childRejection(item, age, options) === null;
}
