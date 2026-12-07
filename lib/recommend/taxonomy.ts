/**
 * Fixed tag dictionary of the free "algorithm first" path. Product tags (products.rec_tags), the scoring
 * (lib/recommend/score.ts) and the description dictionary (lib/recommend/keywords.ts) use only these values.
 * Interests are the app-wide ALLOWED_TAGS, so quiz interests map 1:1.
 * Shared with Node scripts: relative imports with `.ts` extensions only.
 */
import { ALLOWED_TAGS, type AllowedTag } from "../tags.ts";

export const INTERESTS = ALLOWED_TAGS;
export type Interest = AllowedTag;

/** Quiz recipient codes (lib/quiz/schema.ts) plus age groups the description can name. */
export const RECIPIENTS = ["dad", "mom", "girlfriend", "boyfriend", "friend", "boss", "grandparent", "teen", "child"] as const;
export type Recipient = (typeof RECIPIENTS)[number];

export const STYLES = [
  "alternatywny",
  "minimalistyczny",
  "elegancki",
  "zabawny",
  "praktyczny",
  "romantyczny",
  "klasyczny",
  "nowoczesny",
  "przytulny",
  "sportowy",
  "luksusowy",
  "ekologiczny",
  "vintage",
  "kreatywny",
  "geekowski",
  "gotycki",
  "streetwear",
  "boho",
  "kawaii",
] as const;
export type Style = (typeof STYLES)[number];

/** A sub-style also counts as its parent: a gothic person likes alternative things too. */
export const STYLE_PARENTS: Partial<Record<Style, Style>> = { gotycki: "alternatywny" };

export function withStyleParents(styles: readonly Style[]): Style[] {
  const out: Style[] = [...styles];
  for (const style of styles) {
    const parent = STYLE_PARENTS[style];
    if (parent && !out.includes(parent)) out.push(parent);
  }
  return [...new Set(out)];
}

/**
 * "Dla kogo to prezent" phrases of a product (rec_tags.gift_for, set by npm run catalog:tag:style). A closed list:
 * each phrase stands for the style or interest of the person it suits.
 */
export const GIFT_FOR = {
  "dla fanów gotyku": { styles: ["gotycki", "alternatywny"] },
  "dla alternatywnej duszy": { styles: ["alternatywny"] },
  "dla minimalistów": { styles: ["minimalistyczny"] },
  "dla miłośników elegancji": { styles: ["elegancki"] },
  "dla romantycznych dusz": { styles: ["romantyczny"] },
  "dla fanów vintage": { styles: ["vintage"] },
  "dla fanów streetwearu": { styles: ["streetwear"] },
  "dla aktywnych": { styles: ["sportowy"] },
  "dla dusz boho": { styles: ["boho"] },
  "dla fanów kawaii i pasteli": { styles: ["kawaii"] },
  "dla domatorów": { styles: ["przytulny"] },
  "dla miłośników klasyki": { styles: ["klasyczny"] },
  "dla fanów biżuterii": { interests: ["biżuteria"] },
  "dla fanów makijażu": { interests: ["makijaż"] },
  "dla fanów manicure": { interests: ["paznokcie"] },
  "dla miłośników świec i zapachów": { interests: ["świece", "zapachy"] },
  "dla fanów pięknych wnętrz": { interests: ["dekoracje"] },
} as const satisfies Record<string, { styles?: readonly string[]; interests?: readonly string[] }>;
export type GiftFor = keyof typeof GIFT_FOR;
export const GIFT_FOR_PHRASES = Object.keys(GIFT_FOR) as GiftFor[];
export const isGiftFor = (value: string): value is GiftFor => Object.hasOwn(GIFT_FOR, value);

/** The styles a product suits: its own ones plus those its gift_for phrases stand for. */
export function productStyles(tags: { styles: readonly Style[]; gift_for?: readonly GiftFor[] }): Style[] {
  const implied = (tags.gift_for ?? []).flatMap((phrase) => {
    const meaning: { styles?: readonly Style[] } = GIFT_FOR[phrase] as { styles?: readonly Style[] };
    return meaning.styles ?? [];
  });
  return [...new Set([...tags.styles, ...implied])];
}

/** Quiz occasion codes plus a few the description can name ("other" in the quiz means no occasion tag). */
export const OCCASIONS = ["christmas", "st_nicholas", "birthday", "nameday", "anniversary", "valentines", "housewarming"] as const;
export type Occasion = (typeof OCCASIONS)[number];

export const GENDERS = ["any", "f", "m"] as const;
export type Gender = (typeof GENDERS)[number];

export type RecTags = {
  recipients: Recipient[];
  interests: Interest[];
  styles: Style[];
  occasions: Occasion[];
  /** Only on products tagged by npm run catalog:tag:style. */
  gift_for?: GiftFor[];
};

export const MAX_STYLES = 5;
export const MAX_GIFT_FOR = 3;

export const EMPTY_REC_TAGS: RecTags = { recipients: [], interests: [], styles: [], occasions: [] };

const sets = {
  recipients: new Set<string>(RECIPIENTS),
  interests: new Set<string>(INTERESTS),
  styles: new Set<string>(STYLES),
  occasions: new Set<string>(OCCASIONS),
};

export const isRecipient = (value: string): value is Recipient => sets.recipients.has(value);
export const isInterest = (value: string): value is Interest => sets.interests.has(value);
export const isStyle = (value: string): value is Style => sets.styles.has(value);
export const isOccasion = (value: string): value is Occasion => sets.occasions.has(value);
export const isGender = (value: string): value is Gender => (GENDERS as readonly string[]).includes(value);

function onlyKnown<T extends string>(values: unknown, guard: (value: string) => value is T, max: number): T[] {
  if (!Array.isArray(values)) return [];
  const result: T[] = [];
  for (const value of values) {
    if (typeof value !== "string") continue;
    const clean = value.trim().toLowerCase();
    if (guard(clean) && !result.includes(clean)) result.push(clean);
    if (result.length >= max) break;
  }
  return result;
}

/** Reads a stored or AI-made tag set: unknown values are dropped, never kept. */
export function parseRecTags(raw: unknown): RecTags {
  const value = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const giftFor = Array.isArray(value.gift_for)
    ? [...new Set(value.gift_for.filter((item): item is GiftFor => typeof item === "string" && isGiftFor(item)))].slice(0, MAX_GIFT_FOR)
    : [];
  return {
    ...(giftFor.length > 0 ? { gift_for: giftFor } : {}),
    recipients: onlyKnown(value.recipients, isRecipient, RECIPIENTS.length),
    interests: onlyKnown(value.interests, isInterest, 8),
    styles: onlyKnown(value.styles, isStyle, MAX_STYLES),
    occasions: onlyKnown(value.occasions, isOccasion, OCCASIONS.length),
  };
}

export function mergeRecTags(...sets: RecTags[]): RecTags {
  const merge = <K extends keyof RecTags>(key: K, max: number) =>
    [...new Set(sets.flatMap((set) => set[key] as string[]))].slice(0, max) as RecTags[K];
  const giftFor = [...new Set(sets.flatMap((set) => set.gift_for ?? []))].slice(0, MAX_GIFT_FOR);
  return {
    ...(giftFor.length > 0 ? { gift_for: giftFor } : {}),
    recipients: merge("recipients", RECIPIENTS.length),
    interests: merge("interests", 8),
    styles: merge("styles", MAX_STYLES),
    occasions: merge("occasions", OCCASIONS.length),
  };
}

/**
 * Interests that sit next to each other (a fallback of the free results when too few products match: "kawa" -> "herbata").
 * Never used for the first levels of the ranking, only to keep the list at 5 products.
 */
export const RELATED_INTERESTS: Partial<Record<Interest, Interest[]>> = {
  kawa: ["herbata", "gotowanie", "słodycze"],
  herbata: ["kawa", "słodycze", "relaks"],
  gotowanie: ["pieczenie", "kawa", "dom"],
  pieczenie: ["gotowanie", "słodycze"],
  wino: ["gotowanie", "piwo", "słodycze"],
  piwo: ["wino", "gotowanie"],
  słodycze: ["pieczenie", "kawa", "herbata"],
  gry: ["planszówki", "puzzle", "technologia", "anime"],
  planszówki: ["gry", "puzzle"],
  puzzle: ["planszówki", "gry", "kreatywność"],
  książki: ["komiksy", "nauka", "filmy"],
  komiksy: ["książki", "anime"],
  anime: ["komiksy", "gry", "gadżety"],
  filmy: ["książki", "muzyka"],
  muzyka: ["filmy", "gadżety"],
  technologia: ["gadżety", "gry", "smart-home"],
  gadżety: ["technologia", "humor"],
  fotografia: ["podróże", "technologia"],
  "smart-home": ["technologia", "dom"],
  sport: ["fitness", "bieganie", "rower", "góry"],
  bieganie: ["sport", "fitness"],
  rower: ["sport", "turystyka"],
  fitness: ["sport", "joga", "bieganie"],
  joga: ["relaks", "fitness"],
  góry: ["turystyka", "kemping", "sport"],
  turystyka: ["góry", "kemping", "podróże"],
  kemping: ["turystyka", "góry"],
  wędkarstwo: ["kemping", "turystyka", "góry"],
  podróże: ["turystyka", "fotografia"],
  dom: ["dekoracje", "relaks", "gotowanie"],
  dekoracje: ["dom", "rośliny", "świece"],
  ogród: ["rośliny", "majsterkowanie"],
  rośliny: ["ogród", "dekoracje"],
  majsterkowanie: ["narzędzia", "motoryzacja"],
  narzędzia: ["majsterkowanie", "motoryzacja"],
  motoryzacja: ["narzędzia", "technologia", "majsterkowanie"],
  uroda: ["pielęgnacja", "perfumy"],
  pielęgnacja: ["uroda", "spa"],
  perfumy: ["uroda", "biżuteria"],
  makijaż: ["uroda", "paznokcie", "pielęgnacja"],
  paznokcie: ["makijaż", "uroda"],
  zapachy: ["świece", "relaks", "dom"],
  moda: ["biżuteria", "torby"],
  biżuteria: ["moda", "zegarki"],
  zegarki: ["biżuteria", "moda"],
  torby: ["moda", "podróże"],
  relaks: ["spa", "świece", "joga"],
  świece: ["relaks", "dom", "spa"],
  spa: ["relaks", "pielęgnacja"],
  zwierzęta: ["psy", "koty"],
  psy: ["zwierzęta"],
  koty: ["zwierzęta"],
  nauka: ["książki", "kreatywność"],
  kreatywność: ["rysowanie", "rękodzieło"],
  rysowanie: ["kreatywność", "rękodzieło"],
  rękodzieło: ["kreatywność", "rysowanie"],
  biuro: ["planowanie"],
  planowanie: ["biuro"],
  humor: ["gadżety"],
};

/** Related interests of the given ones, without the interests themselves and without `exclude`. */
export function relatedOf(interests: readonly Interest[], exclude: readonly Interest[] = []): Interest[] {
  const out: Interest[] = [];
  for (const interest of interests) {
    for (const other of RELATED_INTERESTS[interest] ?? []) {
      if (!interests.includes(other) && !exclude.includes(other) && !out.includes(other)) out.push(other);
    }
  }
  return out;
}

/** "Why it fits" phrases (third person, after "Bo …"). Interests without an entry use the generic form. */
export const INTEREST_PHRASES: Partial<Record<Interest, string>> = {
  kawa: "lubi dobrą kawę",
  herbata: "lubi herbatę",
  gotowanie: "lubi gotować",
  pieczenie: "lubi piec",
  wino: "lubi wino",
  piwo: "lubi dobre piwo",
  słodycze: "lubi słodycze",
  gry: "lubi gry",
  planszówki: "lubi planszówki",
  puzzle: "lubi układać puzzle",
  książki: "lubi czytać",
  komiksy: "lubi komiksy",
  anime: "lubi anime",
  filmy: "lubi filmy",
  muzyka: "kocha muzykę",
  technologia: "lubi technologię",
  gadżety: "lubi gadżety",
  fotografia: "fotografuje",
  sport: "lubi sport",
  bieganie: "biega",
  rower: "jeździ na rowerze",
  fitness: "dba o formę",
  joga: "ćwiczy jogę",
  góry: "kocha góry",
  turystyka: "lubi wędrować",
  kemping: "lubi biwakować",
  wędkarstwo: "łowi ryby",
  podróże: "lubi podróże",
  dom: "lubi spędzać czas w domu",
  dekoracje: "lubi ładne wnętrza",
  ogród: "lubi pracę w ogrodzie",
  rośliny: "lubi rośliny",
  majsterkowanie: "lubi majsterkować",
  motoryzacja: "interesuje się motoryzacją",
  uroda: "dba o urodę",
  pielęgnacja: "dba o siebie",
  perfumy: "lubi perfumy",
  makijaż: "lubi makijaż",
  paznokcie: "dba o paznokcie",
  zapachy: "lubi ładne zapachy w domu",
  moda: "lubi modę",
  biżuteria: "lubi biżuterię",
  relaks: "potrzebuje odpoczynku",
  świece: "lubi nastrojowe świece",
  spa: "lubi domowe spa",
  zwierzęta: "kocha zwierzęta",
  psy: "kocha psy",
  koty: "kocha koty",
  nauka: "lubi się uczyć",
  kreatywność: "ma kreatywną duszę",
  rysowanie: "lubi rysować",
  rękodzieło: "lubi rękodzieło",
  biuro: "dużo pracuje",
  planowanie: "lubi mieć wszystko zaplanowane",
  eko: "dba o planetę",
  humor: "ma poczucie humoru",
};

export const STYLE_PHRASES: Record<Style, string> = {
  alternatywny: "ma alternatywny styl",
  minimalistyczny: "ceni minimalizm",
  elegancki: "ceni elegancję",
  zabawny: "lubi zabawne rzeczy",
  praktyczny: "lubi praktyczne rzeczy",
  romantyczny: "ma romantyczną duszę",
  klasyczny: "lubi klasykę",
  nowoczesny: "lubi nowoczesne rozwiązania",
  przytulny: "lubi przytulne klimaty",
  sportowy: "ma sportowy styl",
  luksusowy: "lubi rzeczy z wyższej półki",
  ekologiczny: "wybiera rzeczy przyjazne naturze",
  vintage: "lubi styl retro",
  kreatywny: "lubi tworzyć",
  geekowski: "jest fanem technologii i popkultury",
  gotycki: "ma gotycki styl",
  streetwear: "lubi streetwear",
  boho: "lubi styl boho",
  kawaii: "lubi styl kawaii i pastele",
};

export function interestPhrase(tag: Interest): string {
  return INTEREST_PHRASES[tag] ?? `interesuje się tematem „${tag}”`;
}
