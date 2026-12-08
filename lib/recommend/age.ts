/**
 * Age marks in product names and shop categories: "3+", "od 6 lat", "6-8 lat", "dla 5-latka", "PEGI 12",
 * "dla niemowląt", "6m+", "od urodzenia", "młodzieżowy". Used by the rule tagging (npm run catalog:tag:rules) and by
 * the child-safety filter, so a product that was never re-tagged is judged by its name too.
 * Portable (only a relative import).
 */
import { normalizeForMatching } from "../tags.ts";

export type AgeMarks = {
  /** Youngest age the product is meant for; null = the text says nothing. */
  min: number | null;
  /** Oldest age named by the text ("6-8 lat"), null = none. */
  max: number | null;
  /** Explicitly for babies (niemowlę, 0+, od urodzenia, a few months). */
  infant: boolean;
};

export function parseAgeMarks(text: string): AgeMarks {
  const value = ` ${normalizeForMatching(text)} `;
  const minima: number[] = [];
  let max: number | null = null;
  let infant = /niemowl|noworod|od urodzenia|\bbobas/.test(value);

  for (const match of value.matchAll(/\bpegi[\s:-]*(\d{1,2})\b/g)) minima.push(Number(match[1]));
  // "3+" on its own. Not "12+256GB", "S24+" or "2+1".
  for (const match of value.matchAll(/(?<=[\s([,/|-])(\d{1,2})\+(?![\w+])/g)) minima.push(Number(match[1]));
  for (const match of value.matchAll(/\bod (\d{1,2})\.? ?(?:lat\b|roku|r\.? ?z)/g)) minima.push(Number(match[1]));
  for (const match of value.matchAll(/\b(\d{1,2}) ?(?:-|–|do) ?(\d{1,2}) ?(?:lat\b|lata\b|l\.)/g)) {
    minima.push(Number(match[1]));
    max = Math.max(max ?? 0, Number(match[2]));
  }
  for (const match of value.matchAll(/\bdla (\d{1,2})[ -]?(?:latk|letni)/g)) minima.push(Number(match[1]));
  // Months only with an explicit "from": "6m+", "6+ mies", "od 12 miesiecy" (never "gwarancja 24 miesiące").
  for (const match of value.matchAll(/(?:\bod (\d{1,2}) ?(?:mies|msc)|\b(\d{1,2}) ?(?:m\+|mies\w*\+|msc\+)|\b(\d{1,2})\+ ?(?:mies|msc|m\b))/g)) {
    const months = Number(match[1] ?? match[2] ?? match[3]);
    minima.push(Math.floor(months / 12));
    if (months <= 12) infant = true;
  }
  if (/dla nastolatk|mlodziezow/.test(value)) minima.push(13);
  if (/(?<=[\s([,/|-])0\+(?![\w+])/.test(value)) infant = true;

  const usable = minima.filter((years) => years >= 0 && years <= 21);
  // Several marks ("3+ ... PEGI 7"): the strictest one counts.
  const min = usable.length > 0 ? Math.max(...usable) : infant ? 0 : null;
  return { min, max, infant: infant && (min === null || min <= 1) };
}
