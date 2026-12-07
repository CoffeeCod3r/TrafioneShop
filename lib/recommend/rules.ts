/**
 * Rule-based recommendation tags (no AI): from the product's catalog tags, category, name, quiz-fit columns.
 * Used by `npm run catalog:tag` before anything goes to the AI, and by the scoring for products that are not
 * tagged yet (so a new feed product is never invisible to the algorithm).
 * Shared with Node scripts: relative imports with `.ts` extensions only.
 */
import type { ProductRow } from "../db.ts";
import { isAllowedTag, normalizeForMatching, tagsForProduct } from "../tags.ts";
import {
  EMPTY_REC_TAGS,
  isRecipient,
  mergeRecTags,
  type Gender,
  type Occasion,
  type RecTags,
  type Style,
} from "./taxonomy.ts";

export type RuleInput = Pick<ProductRow, "name" | "category" | "tags"> &
  Partial<Pick<ProductRow, "recipients" | "gift_types" | "lifestyles">>;

export type RuleTags = { tags: RecTags; gender: Gender; ageMin: number | null; ageMax: number | null };

type Rule<T> = { stems: string[]; value: T };

const STYLE_RULES: Rule<Style>[] = [
  { stems: ["smieszn", "zabawn", "humor", "zart", "gag "], value: "zabawny" },
  { stems: ["elegan", "ekskluzyw", "skorzan", "jedwab", "kaszmir"], value: "elegancki" },
  { stems: ["luksus", "premium", "zloty", "pozlac"], value: "luksusowy" },
  { stems: ["vintage", "retro", "klasyczn gramofon", "winyl"], value: "vintage" },
  { stems: ["goth", "gotyck", "czaszk", "pentagram", "choker"], value: "gotycki" },
  { stems: ["goth", "gotyck", "czaszk", "punk", " rock", "metal ", " emo ", "alternatyw", "dark "], value: "alternatywny" },
  { stems: ["streetwear", "sneaker", "oversize", "snapback", "deskorolk"], value: "streetwear" },
  { stems: ["boho", "makram", "ratan", "rattan"], value: "boho" },
  { stems: ["kawaii", "pastel"], value: "kawaii" },
  { stems: ["serce", "serduszk", "love", "milosc", "romanty", "dla par", "zakochan"], value: "romantyczny" },
  { stems: [" koc", "pled", "kapci", "skarpet", "swiec", "poduszk", "przytul", "hygge"], value: "przytulny" },
  { stems: ["minimal", "skandynaw", "prosty design"], value: "minimalistyczny" },
  { stems: [" eko", "bambus", "wielorazow", "zero waste", "recykling", "organiczn"], value: "ekologiczny" },
  { stems: ["smart", "bezprzewod", " led", "usb", "bluetooth", "inteligentn"], value: "nowoczesny" },
  { stems: ["sportow", "trening", "fitness", "biegow"], value: "sportowy" },
  { stems: ["zestaw do", "diy", "kreatyw", "do malowania", "do rysowania", "zrob to sam"], value: "kreatywny" },
  { stems: ["star wars", "marvel", "harry potter", "lego", "gamer", "geek", "anime", "manga", "pokemon"], value: "geekowski" },
  { stems: ["organizer", "uchwyt", "praktyczn", "wielofunkc", "termos", "kubek termiczn", "multitool", "narzedz"], value: "praktyczny" },
];

const OCCASION_RULES: Rule<Occasion>[] = [
  { stems: ["swiateczn", "bozonarodz", "choink", "christmas", "xmas", "zimow"], value: "christmas" },
  { stems: ["mikolaj"], value: "st_nicholas" },
  { stems: ["urodzin", "birthday", "sto lat"], value: "birthday" },
  { stems: ["walentyn", "valentine"], value: "valentines" },
  { stems: ["rocznic"], value: "anniversary" },
  { stems: ["parapetow", "nowe mieszkanie"], value: "housewarming" },
];

const FEMALE = ["damsk", "dla niej", "dla kobiet", "kobiec", "dla mamy", "dla babci", "dla dziewczyny"];
const MALE = ["mesk", "dla niego", "dla mezczyzn", "dla taty", "dla dziadka", "dla chlopaka"];
const KIDS = ["dla dzieci", "dla dziecka", "dzieciec", "niemowl", "maluch", "przedszkol"];

function has(haystack: string, stems: readonly string[]): boolean {
  return stems.some((stem) => haystack.includes(stem));
}

/** Tags derived without AI. Never throws, unknown values never appear (all come from the taxonomy). */
export function ruleTags(product: RuleInput): RuleTags {
  const text = ` ${normalizeForMatching(`${product.name} ${product.category ?? ""}`)} `;
  const interests = [...new Set([...product.tags.filter(isAllowedTag), ...tagsForProduct(product.category, product.name)])];

  const styles: Style[] = STYLE_RULES.filter((rule) => has(text, rule.stems)).map((rule) => rule.value);
  if (product.gift_types?.includes("practical")) styles.push("praktyczny");
  if (product.gift_types?.includes("funny") || interests.includes("humor")) styles.push("zabawny");
  if (interests.includes("premium")) styles.push("luksusowy");
  if (interests.includes("minimalizm")) styles.push("minimalistyczny");
  if (interests.includes("eko")) styles.push("ekologiczny");

  const occasions: Occasion[] = OCCASION_RULES.filter((rule) => has(text, rule.stems)).map((rule) => rule.value);
  const recipients = (product.recipients ?? []).filter(isRecipient);

  const kids = (product.recipients ?? []).includes("none") || has(text, KIDS) || interests.includes("zabawki");
  const female = has(text, FEMALE);
  const male = has(text, MALE);
  const gender: Gender = female && !male ? "f" : male && !female ? "m" : "any";

  return {
    tags: mergeRecTags(EMPTY_REC_TAGS, { recipients, interests: interests.slice(0, 8), styles, occasions }),
    gender,
    ageMin: null,
    ageMax: kids ? 12 : null,
  };
}

/** Rules are enough when they found at least one interest and one style; otherwise the AI is asked. */
export function rulesAreEnough(tags: RecTags): boolean {
  return tags.interests.length > 0 && tags.styles.length > 0;
}
