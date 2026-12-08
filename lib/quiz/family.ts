/**
 * Recipients, age groups and the shorter interest lists for children, teenagers and grandparents.
 * Portable (only type imports): used by the quiz schema, which the Edge Function gets a copy of.
 *
 * Two vocabularies on purpose:
 *   - the quiz recipient (what the visitor taps, stored in results.recipient),
 *   - the product recipient codes (products.recipients, rec_tags.recipients), which did not change.
 * productRecipients() maps one to the other, so no product had to be re-tagged and no database row rewritten.
 */
import type { AllowedTag } from "../tags.ts";

export const RECIPIENT_OPTIONS = [
  { value: "mom", label: "Mama", emoji: "👩" },
  { value: "dad", label: "Tata", emoji: "👨" },
  { value: "partner", label: "Partner / partnerka", emoji: "❤️" },
  { value: "child", label: "Dziecko", emoji: "🧒" },
  { value: "teen", label: "Nastolatek", emoji: "🧑‍🎤" },
  { value: "sibling", label: "Rodzeństwo", emoji: "🧑‍🤝‍🧑" },
  { value: "grandparent", label: "Babcia / dziadek", emoji: "👵" },
  { value: "friend", label: "Przyjaciel / przyjaciółka", emoji: "🤝" },
  { value: "other", label: "Inna osoba", emoji: "🎁" },
] as const;

export type QuizRecipient = (typeof RECIPIENT_OPTIONS)[number]["value"];

/** Recipient codes of results saved before this quiz version -> today's code (and the gender the old code implied). */
export const LEGACY_RECIPIENTS: Record<string, { recipient: QuizRecipient; gender?: "f" | "m" }> = {
  girlfriend: { recipient: "partner", gender: "f" },
  boyfriend: { recipient: "partner", gender: "m" },
  boss: { recipient: "other" },
};

export function normalizeRecipient(value: string): string {
  return LEGACY_RECIPIENTS[value]?.recipient ?? value;
}

export function recipientLabel(value: string | null | undefined, fallback = "bliskiej osoby"): string {
  const code = normalizeRecipient(value ?? "");
  return RECIPIENT_OPTIONS.find((option) => option.value === code)?.label ?? fallback;
}

/** Product recipient codes that fit a quiz recipient. */
export function productRecipients(recipient: string, gender?: "f" | "m" | "any" | null): string[] {
  const code = normalizeRecipient(recipient);
  if (code === "partner") return gender === "f" ? ["girlfriend"] : gender === "m" ? ["boyfriend"] : ["girlfriend", "boyfriend"];
  if (code === "sibling") return ["friend"];
  if (code === "other") return ["friend", "boss"];
  return [code];
}

export const AGE_GROUPS = [
  { value: "0-2", label: "0–2 lata", emoji: "🍼", recipient: "child", age: 0 },
  { value: "3-5", label: "3–5 lat", emoji: "🧸", recipient: "child", age: 3 },
  { value: "6-8", label: "6–8 lat", emoji: "🎒", recipient: "child", age: 6 },
  { value: "9-12", label: "9–12 lat", emoji: "🚲", recipient: "child", age: 9 },
  { value: "13-15", label: "13–15 lat", emoji: "🎧", recipient: "teen", age: 13 },
  { value: "16-17", label: "16–17 lat", emoji: "🎸", recipient: "teen", age: 16 },
] as const;

export type AgeGroup = (typeof AGE_GROUPS)[number]["value"];

/** The age the safety filters use: the YOUNGEST age of the group, so nothing is ever "a bit too old". */
export function ageOfGroup(group: string | null | undefined): number | null {
  return AGE_GROUPS.find((item) => item.value === group)?.age ?? null;
}

export type Topic = {
  value: string;
  label: string;
  emoji: string;
  /** Quiz tags the choice stands for (what products carry). */
  tags: AllowedTag[];
  /** Normalized word stems: a product whose name has one matches this choice better than its tags alone say. */
  stems?: string[];
  /** Offered only from this age (the lower end of the age group). */
  minAge?: number;
};

export const CHILD_TOPICS: Topic[] = [
  { value: "klocki", label: "Klocki i budowanie", emoji: "🧱", tags: ["zabawki"], stems: ["klock", "lego", "duplo", "konstrukcyjn"] },
  { value: "plastyka", label: "Rysowanie i plastyka", emoji: "🖍️", tags: ["rysowanie", "kreatywność"] },
  { value: "bajki", label: "Książki i bajki", emoji: "📚", tags: ["książki"], stems: ["bajk", "basn", "ksiazeczk"] },
  { value: "eksperymenty", label: "Nauka i eksperymenty", emoji: "🔬", tags: ["nauka"], stems: ["eksperyment", "naukow", "mikroskop"] },
  { value: "planszowe", label: "Gry planszowe", emoji: "🎲", tags: ["planszówki"] },
  { value: "ruch", label: "Sport i ruch", emoji: "⚽", tags: ["sport"], stems: ["pilka", "hulajnog", "rowerek"] },
  { value: "zwierzaki", label: "Zwierzęta", emoji: "🐶", tags: ["zwierzęta"] },
  { value: "elektronika", label: "Gry i elektronika", emoji: "🎮", tags: ["gry", "technologia"], minAge: 9 },
];

export const GRANDPARENT_TOPICS: Topic[] = [
  { value: "ogrod", label: "Ogród", emoji: "🌷", tags: ["ogród", "rośliny"] },
  { value: "kuchnia", label: "Gotowanie", emoji: "🍲", tags: ["gotowanie"] },
  { value: "krzyzowki", label: "Książki i krzyżówki", emoji: "📖", tags: ["książki", "puzzle"], stems: ["krzyzowk", "sudoku"] },
  { value: "zdrowie", label: "Zdrowie i relaks", emoji: "🛁", tags: ["relaks", "spa"] },
  { value: "wnuki", label: "Wnuki i pamiątki", emoji: "🖼️", tags: ["personalizacja", "fotografia"], stems: ["babci", "dziadk", "pamiatk"] },
  { value: "kawa-herbata", label: "Kawa i herbata", emoji: "☕", tags: ["kawa", "herbata"] },
];

export const ALL_TOPICS: Topic[] = [...CHILD_TOPICS, ...GRANDPARENT_TOPICS];
export const MAX_TOPICS = 4;

export function isMinorRecipient(recipient: string | null | undefined): boolean {
  return recipient === "child" || recipient === "teen";
}

/** The short interest list of a recipient, or null when the visitor chooses from all tags. */
export function topicsFor(recipient: string | null | undefined, ageGroup?: string | null): Topic[] | null {
  if (recipient === "grandparent") return GRANDPARENT_TOPICS;
  if (!isMinorRecipient(recipient)) return null;
  const age = ageOfGroup(ageGroup) ?? 0;
  return CHILD_TOPICS.filter((topic) => (topic.minAge ?? 0) <= age);
}

export function topicsByValue(values: readonly string[] | null | undefined): Topic[] {
  return (values ?? []).flatMap((value) => ALL_TOPICS.find((topic) => topic.value === value) ?? []);
}
