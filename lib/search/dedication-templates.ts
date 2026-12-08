/**
 * Gift-card dedications from templates: the paid search uses them when the AI call fails, or when the daily AI
 * budget is used up. Three different tones per occasion (warm, funny, short and elegant), neutral in gender.
 * For a child or a teenager the three come from different givers (parent, aunt or uncle, grandparents), worded for
 * the age.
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

const OCCASION_WISH: Record<string, string> = {
  christmas: "Wesołych Świąt",
  st_nicholas: "Udanych Mikołajek",
  birthday: "Wszystkiego najlepszego z okazji urodzin",
  other: "Dużo radości",
};

/** [from the parents, from an aunt or uncle, from the grandparents] */
function forChild(group: string, wish: string): Dedications {
  if (group === "0-2" || group === "3-5") {
    return [
      `${wish}, Skarbie! Kochamy Cię bardzo, bardzo mocno. Mama i Tata`,
      `${wish}! Niech ta niespodzianka da Ci dużo zabawy. Buziaki od cioci`,
      `${wish}, Wnusiu! Babcia i Dziadek przytulają Cię najmocniej na świecie.`,
    ];
  }
  if (group === "6-8" || group === "9-12") {
    return [
      `${wish}! Jesteśmy z Ciebie dumni i kochamy patrzeć, jak odkrywasz świat. Mama i Tata`,
      `${wish}! Mam nadzieję, że to będzie Twoja nowa ulubiona rzecz. Ściskam, ciocia`,
      `${wish}! Przyjdź i pokaż nam, jak się bawisz. Babcia i Dziadek`,
    ];
  }
  return [
    `${wish}! Dobrze widzieć, kim się stajesz. Zawsze możesz na nas liczyć. Mama i Tata`,
    `${wish}! Wybrane tak, żeby nie było obciachu. Daj znać, czy się udało. Ciocia`,
    `${wish}! Miej odwagę iść za tym, co lubisz. Z miłością, Babcia i Dziadek`,
  ];
}

/** Three dedications for the quiz's occasion (and, for a child, the age). Never fails. */
export function dedicationTemplates(answers: Pick<QuizAnswers, "occasion" | "ageGroup">): Dedications {
  if (answers.ageGroup) return forChild(answers.ageGroup, OCCASION_WISH[answers.occasion] ?? OCCASION_WISH.other);
  return [...(BY_OCCASION[answers.occasion] ?? FALLBACK)] as Dedications;
}
