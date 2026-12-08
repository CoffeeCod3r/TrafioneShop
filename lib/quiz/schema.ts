import { z } from "zod";

import { ALLOWED_TAGS } from "../tags.ts";
import {
  AGE_GROUPS,
  ALL_TOPICS,
  isMinorRecipient,
  LEGACY_RECIPIENTS,
  MAX_TOPICS,
  RECIPIENT_OPTIONS,
  topicsByValue,
  topicsFor,
} from "./family.ts";

/**
 * Quiz options and validation. Values are stable English codes (stored in results.answers),
 * labels are Polish UI text. Shared by the client wizard and the server API.
 */

type Option<V extends string | number> = { value: V; label: string; emoji: string };

export { AGE_GROUPS, RECIPIENT_OPTIONS };

export const BUDGET_OPTIONS = [
  { value: 50, label: "do 50 zł", emoji: "🪙" },
  { value: 100, label: "do 100 zł", emoji: "💵" },
  { value: 200, label: "do 200 zł", emoji: "💳" },
  { value: 500, label: "do 500 zł", emoji: "💎" },
] as const satisfies readonly Option<number>[];

export const OCCASION_OPTIONS = [
  { value: "christmas", label: "Święta", emoji: "🎄" },
  { value: "st_nicholas", label: "Mikołajki", emoji: "🎅" },
  { value: "birthday", label: "Urodziny", emoji: "🎂" },
  { value: "other", label: "Inna okazja", emoji: "🎁" },
] as const satisfies readonly Option<string>[];

export const LIFESTYLE_OPTIONS = [
  { value: "homebody", label: "Domator", emoji: "🛋️" },
  { value: "athlete", label: "Sportowiec", emoji: "🏃" },
  { value: "gamer", label: "Gracz", emoji: "🎮" },
  { value: "traveler", label: "Podróżnik", emoji: "🧳" },
  { value: "artist", label: "Artysta", emoji: "🎨" },
  { value: "workaholic", label: "Pracoholik", emoji: "💻" },
] as const satisfies readonly Option<string>[];

export const GIFT_TYPE_OPTIONS = [
  { value: "thing", label: "Rzecz", emoji: "📦" },
  { value: "experience", label: "Przeżycie", emoji: "🎟️" },
  { value: "practical", label: "Coś praktycznego", emoji: "🧰" },
  { value: "funny", label: "Coś śmiesznego", emoji: "😄" },
] as const satisfies readonly Option<string>[];

export const DESCRIPTION_MAX_LENGTH = 200;

/** Quick suggestions under the description field: each one appends its text. */
export const DESCRIPTION_SUGGESTIONS = [
  "kocha zwierzęta",
  "ma wszystko",
  "lubi gotować",
  "ciągle w podróży",
  "słucha winyli",
  "gra w planszówki",
] as const;

/** Placeholder and suggestions of the description field, worded for who the gift is for. */
export function descriptionHints(recipient: string | null | undefined): { placeholder: string; suggestions: readonly string[] } {
  if (recipient === "child") {
    return {
      placeholder: "np. kocha dinozaury, dużo rysuje, lubi bajki o zwierzętach",
      suggestions: ["kocha dinozaury", "lubi klocki", "dużo rysuje", "kocha zwierzęta", "lubi bajki", "gra w piłkę"],
    };
  }
  if (recipient === "teen") {
    return {
      placeholder: "np. gra na konsoli, słucha muzyki, czyta fantastykę",
      suggestions: ["gra na konsoli", "słucha muzyki", "lubi anime", "uprawia sport", "dużo czyta", "gra w planszówki"],
    };
  }
  return { placeholder: "np. alternatywka, kocha koty, słucha winyli, pije matchę", suggestions: DESCRIPTION_SUGGESTIONS };
}

/**
 * Cleans the free-text description of the recipient. Everything that could carry contact data or an
 * injected link is replaced by a space: control and invisible characters, angle brackets and braces
 * (they could close the <opis_od_uzytkownika> tag in the prompts), links, e-mail addresses, bare domains
 * and phone numbers. Idempotent; an empty result is valid.
 */
export function sanitizeDescription(value: string): string {
  return value
    .normalize("NFC")
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ")
    .replace(/[<>{}]/g, " ")
    .replace(/(?:https?:\/\/|ftp:\/\/|www\.)\S*/gi, " ")
    .replace(/[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gu, " ")
    .replace(/\b(?:[a-z0-9-]+\.)+(?:pl|com|net|org|eu|io|co|info|xyz|de|ru|shop|store|online|site|me|tv)\b\S*/gi, " ")
    .replace(/(?:\+|00)?\d(?:[\s().-]?\d){6,}/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Lowercase, without punctuation: the form of the description used in the result-memory hash. */
export function normalizeDescription(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export const MIN_INTERESTS = 3;
export const MAX_INTERESTS = 5;
export const OWNED_ITEMS_MAX_LENGTH = 100;
/** Tags that up to MAX_TOPICS choices of a short list can stand for. */
const MAX_TOPIC_TAGS = 12;

type Values<T extends readonly { value: unknown }[]> = T[number]["value"];

function valuesOf<const T extends readonly { value: string }[]>(options: T) {
  return options.map((option) => option.value) as [Values<T>, ...Values<T>[]];
}

const required = (message: string) => ({ error: () => message });

export const recipientSchema = z.enum(valuesOf(RECIPIENT_OPTIONS), required("Wybierz, dla kogo szukasz prezentu."));
export const budgetSchema = z.literal(
  BUDGET_OPTIONS.map((option) => option.value) as Values<typeof BUDGET_OPTIONS>[],
  required("Wybierz budżet."),
);
export const occasionSchema = z.enum(valuesOf(OCCASION_OPTIONS), required("Wybierz okazję."));
export const interestsSchema = z
  .array(z.enum(ALLOWED_TAGS, required("Nieznane zainteresowanie.")), required("Wybierz zainteresowania."))
  .min(1, "Wybierz zainteresowania.")
  .max(MAX_TOPIC_TAGS, `Możesz wybrać maksymalnie ${MAX_INTERESTS} zainteresowań.`)
  .refine((items) => new Set(items).size === items.length, "Zainteresowania nie mogą się powtarzać.");
export const ageGroupSchema = z.enum(valuesOf(AGE_GROUPS), required("Wybierz wiek.")).optional();
export const topicsSchema = z
  .array(z.enum(ALL_TOPICS.map((topic) => topic.value) as [string, ...string[]], required("Nieznane zainteresowanie.")))
  .max(MAX_TOPICS, `Możesz wybrać maksymalnie ${MAX_TOPICS}.`)
  .refine((items) => new Set(items).size === items.length, "Zainteresowania nie mogą się powtarzać.")
  .optional();
export const lifestyleSchema = z.enum(valuesOf(LIFESTYLE_OPTIONS), required("Wybierz styl życia.")).optional();
export const giftTypeSchema = z.enum(valuesOf(GIFT_TYPE_OPTIONS), required("Wybierz typ prezentu.")).optional();
export const ownedItemsSchema = z
  .string()
  .trim()
  .max(OWNED_ITEMS_MAX_LENGTH, `Maksymalnie ${OWNED_ITEMS_MAX_LENGTH} znaków.`)
  .optional();

/** Optional description of the person. At most 1000 raw characters are examined, 200 may remain after cleaning. */
export const descriptionSchema = z
  .string()
  .max(1000, `Maksymalnie ${DESCRIPTION_MAX_LENGTH} znaków.`)
  .transform(sanitizeDescription)
  .pipe(z.string().max(DESCRIPTION_MAX_LENGTH, `Maksymalnie ${DESCRIPTION_MAX_LENGTH} znaków.`))
  .optional();

const quizAnswersObject = z.object({
  recipient: recipientSchema,
  /** Children and teenagers only. */
  ageGroup: ageGroupSchema,
  /** The short interest list (children, teenagers, grandparents); `interests` is derived from it. */
  topics: topicsSchema,
  /** Never asked: filled in when an old result said "girlfriend" or "boyfriend". */
  gender: z.enum(["f", "m"]).optional(),
  budget: budgetSchema,
  occasion: occasionSchema,
  interests: interestsSchema,
  lifestyle: lifestyleSchema,
  giftType: giftTypeSchema,
  ownedItems: ownedItemsSchema,
  description: descriptionSchema,
});

export type QuizAnswers = z.infer<typeof quizAnswersObject>;
export type QuizDraft = Partial<QuizAnswers>;
export type QuizField = keyof QuizAnswers;
type Errors = Partial<Record<QuizField, string>>;

/**
 * Brings answers of any quiz version to today's shape: old recipient codes are mapped, the tags of the short list are
 * filled in, and fields that the recipient's branch does not ask about are dropped.
 */
export function upgradeAnswers(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const answers = { ...(raw as Record<string, unknown>) };
  const legacy = typeof answers.recipient === "string" ? LEGACY_RECIPIENTS[answers.recipient] : undefined;
  if (legacy) {
    answers.recipient = legacy.recipient;
    if (legacy.gender) answers.gender ??= legacy.gender;
  }
  const recipient = typeof answers.recipient === "string" ? answers.recipient : null;
  if (isMinorRecipient(recipient)) {
    delete answers.lifestyle;
    delete answers.giftType;
    delete answers.ownedItems;
  } else {
    delete answers.ageGroup;
  }
  if (topicsFor(recipient, null) === null) delete answers.topics;
  else if (Array.isArray(answers.topics) && answers.topics.length > 0) {
    answers.interests = [...new Set(topicsByValue(answers.topics.filter((value) => typeof value === "string")).flatMap((topic) => topic.tags))];
  }
  return answers;
}

/** Rules that depend on the recipient. Only the problems of the fields present in the draft's branch. */
function branchErrors(draft: QuizDraft): Errors {
  const errors: Errors = {};
  const recipient = draft.recipient;
  if (!recipient) return errors;
  if (isMinorRecipient(recipient)) {
    const group = AGE_GROUPS.find((item) => item.value === draft.ageGroup);
    if (!group || group.recipient !== recipient) errors.ageGroup = "Wybierz wiek.";
    const allowed = new Set((topicsFor(recipient, draft.ageGroup) ?? []).map((topic) => topic.value));
    if (!draft.topics?.length) errors.topics = "Wybierz co najmniej jedno zainteresowanie.";
    else if (draft.topics.some((value) => !allowed.has(value))) errors.topics = "Ta opcja nie pasuje do wieku dziecka.";
    return errors;
  }
  if (recipient === "grandparent") {
    // Results saved before the short list have tags only: still valid.
    if (!draft.topics?.length && !draft.interests?.length) errors.topics = "Wybierz co najmniej jedno zainteresowanie.";
  } else {
    const count = draft.interests?.length ?? 0;
    if (count < MIN_INTERESTS) errors.interests = `Wybierz co najmniej ${MIN_INTERESTS} zainteresowania.`;
    else if (count > MAX_INTERESTS) errors.interests = `Możesz wybrać maksymalnie ${MAX_INTERESTS} zainteresowań.`;
  }
  if (!draft.lifestyle) errors.lifestyle = "Wybierz styl życia.";
  if (!draft.giftType) errors.giftType = "Wybierz typ prezentu.";
  return errors;
}

export const quizAnswersSchema = z.preprocess(
  upgradeAnswers,
  quizAnswersObject.superRefine((answers, context) => {
    for (const [field, message] of Object.entries(branchErrors(answers))) context.addIssue({ code: "custom", path: [field], message });
  }),
);

export type QuizStep = "recipient" | "age" | "budget" | "occasion" | "interests" | "lifestyle" | "gift" | "description" | "photo";

/**
 * Screens of the quiz for this recipient, in order. The last one ("photo") holds the summary and the submit button;
 * for children and teenagers it asks for no photo (we never analyze children's photos). A child gets 7 screens.
 */
export function quizSteps(recipient: string | null | undefined): QuizStep[] {
  const minor = isMinorRecipient(recipient);
  return [
    "recipient",
    ...(minor ? (["age"] as const) : []),
    "budget",
    "occasion",
    "interests",
    ...(minor ? [] : (["lifestyle", "gift"] as const)),
    "description",
    "photo",
  ];
}

const STEP_FIELDS: Record<QuizStep, QuizField[]> = {
  recipient: ["recipient"],
  age: ["ageGroup"],
  budget: ["budget"],
  occasion: ["occasion"],
  interests: ["interests", "topics"],
  lifestyle: ["lifestyle"],
  gift: ["giftType", "ownedItems"],
  description: ["description"],
  photo: [],
};

export function stepFields(step: QuizStep): QuizField[] {
  return STEP_FIELDS[step];
}

/** Validates only the given fields of a draft. Returns the first error per field. */
export function validateFields(draft: QuizDraft, fields: QuizField[]): Errors {
  const upgraded = upgradeAnswers(draft) as QuizDraft;
  const errors: Errors = {};
  const shape = quizAnswersObject.shape;
  // The short list replaces the tags: an empty `interests` is reported as the branch's own message below.
  const checked = fields.filter((field) => !(field === "interests" && topicsFor(upgraded.recipient, upgraded.ageGroup) !== null));
  const result = z.object(Object.fromEntries(checked.map((field) => [field, shape[field]]))).safeParse(upgraded);
  if (!result.success) {
    for (const issue of result.error.issues) errors[issue.path[0] as QuizField] ??= issue.message;
  }
  const branch = branchErrors(upgraded);
  for (const field of fields) if (branch[field]) errors[field] = branch[field];
  return errors;
}

export function tagLabel(tag: string): string {
  const text = tag.replace(/-/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}
