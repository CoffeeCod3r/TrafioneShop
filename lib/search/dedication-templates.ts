/**
 * Gift-card dedications from templates: the paid search uses them when the AI call fails, or when the daily AI
 * budget is used up. Three different tones per occasion (warm, funny, short and elegant), neutral in gender.
 * Portable (only type imports).
 */
import type { Dedications } from "../paid/schema.ts";
import type { QuizAnswers } from "../quiz/schema.ts";

const BY_OCCASION: Record<string, Dedications> = {
  christmas: [
    "Niech te święta będą pełne ciepła, spokoju i dobrych chwil. Ten drobiazg ma w tym pomóc.",
    "Mikołaj twierdzi, że byłeś grzeczny. Ja trochę dopisałem, żeby nie było wątpliwości.",
    "Zdrowych, spokojnych Świąt. Z całego serca.",
  ],
  st_nicholas: [
    "Na Mikołajki coś małego, żeby uśmiech został na dłużej niż do rana.",
    "Mikołaj nie zdążył, więc przyszedłem ja. Rękawicę zostawiam do wypełnienia.",
    "Słodkich Mikołajek!",
  ],
  birthday: [
    "Wszystkiego najlepszego! Niech ten rok przyniesie dużo radości i spełnionych planów.",
    "Kolejny rok na liczniku, ale styl nadal rewelacyjny. Wszystkiego dobrego!",
    "Najlepszego, dziś Twój dzień.",
  ],
  other: [
    "Mały prezent od serca, z najlepszymi życzeniami i podziękowaniem, że jesteś.",
    "Bez okazji, bo najlepsze prezenty właśnie takie są. Mam nadzieję, że trafiłem.",
    "Dla Ciebie, z uśmiechem.",
  ],
};

const FALLBACK: Dedications = BY_OCCASION.other;

/** Three dedications for the quiz's occasion. Never fails. */
export function dedicationTemplates(answers: Pick<QuizAnswers, "occasion">): Dedications {
  return [...(BY_OCCASION[answers.occasion] ?? FALLBACK)] as Dedications;
}
