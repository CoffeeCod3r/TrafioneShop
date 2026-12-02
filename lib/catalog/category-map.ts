/**
 * Category phrase -> quiz tags (lib/tags.ts ALLOWED_TAGS), the heart of the rule tagging (no AI).
 * A phrase is matched as a substring of a normalized breadcrumb segment of the shop ("Ekspresy do kawy"), so use
 * stems. EASY TO EDIT: the report of `npm run catalog:tag:rules` lists the most frequent categories that matched
 * nothing; add a line for them here and run `npm run catalog:tag:rules -- --all`.
 *
 *   phrases    normalized stems (case and Polish diacritics do not matter)
 *   tags       interests the products of that category fit (most specific first, max 6 per product in total)
 *   recipients explicit recipients the category implies (usually none: an empty list fits everyone)
 *   kids       the category is for children (age_max 12: never offered as a gift for an adult)
 * Shared with Node scripts: relative imports with `.ts` extensions only.
 */
import { normalizeForMatching } from "../tags.ts";
import type { AllowedTag } from "../tags.ts";

export type CategoryRule = {
  phrases: string[];
  tags: AllowedTag[];
  recipients?: ("dad" | "mom" | "girlfriend" | "boyfriend" | "friend" | "boss" | "grandparent")[];
  kids?: boolean;
};

export const CATEGORY_MAP: CategoryRule[] = [
  // --- kawa i herbata ---
  { phrases: ["ekspresy do kawy", "ekspres do kawy", "ekspresy cisnieniowe", "ekspresy przelewowe", "kawiarki"], tags: ["kawa", "gotowanie", "dom"] },
  { phrases: ["mlynki do kawy", "mlynek do kawy", "akcesoria do kawy", "akcesoria baristy", "dripy", "french press", "aeropress", "kubki termiczne", "kawa ziarnista", "kawa mielona", "kawy"], tags: ["kawa"] },
  { phrases: ["herbaty", "herbata", "zaparzacze", "czajniczki", "czajniki do herbaty", "matcha", "yerba"], tags: ["herbata"] },
  { phrases: ["czajniki", "czajnik elektryczny"], tags: ["herbata", "dom"] },

  // --- kuchnia ---
  { phrases: ["garnki", "patelnie", "noze kuchenne", "kuchnia", "akcesoria kuchenne", "naczynia kuchenne", "przyprawy", "sprzet kuchenny", "roboty kuchenne", "blendery", "miksery", "wolnowary", "frytkownice", "toastery", "sokowirowki", "mlynki do przypraw"], tags: ["gotowanie", "dom"] },
  { phrases: ["foremki", "formy do pieczenia", "pieczenie", "cukiernicze", "wypieki", "babeczki", "mikser planetarny"], tags: ["pieczenie", "gotowanie"] },
  { phrases: ["kieliszki", "karafki", "dekantery", "korkociagi", "akcesoria do wina", "akcesoria barmanskie", "szklanki", "kufle"], tags: ["wino", "dom"] },
  { phrases: ["slodycze", "czekolad", "pralin", "cukierki", "ciastka", "bombonierki", "przekaski", "miody", "dzemy", "orzechy"], tags: ["słodycze"] },

  // --- gry, filmy, książki, muzyka ---
  { phrases: ["gry planszowe", "planszowki", "gry karciane", "gry towarzyskie", "karty do gry", "gry imprezowe", "gry strategiczne", "gry logiczne", "gry rodzinne"], tags: ["planszówki", "gry"] },
  { phrases: ["puzzle", "ukladanki", "lamiglowki", "kostka rubika"], tags: ["puzzle"] },
  { phrases: ["konsole", "gry na pc", "gry komputerowe", "gry wideo", "playstation", "xbox", "nintendo", "gaming", "dla graczy", "myszki dla graczy", "klawiatury dla graczy", "fotele gamingowe", "sluchawki dla graczy", "gamepady", "kontrolery"], tags: ["gry", "technologia"] },
  { phrases: ["ksiazki", "literatura", "powiesci", "kryminaly", "fantastyka", "reportaz", "biografie", "poradniki", "audiobook", "ebook", "czytniki", "kalendarze ksiazkowe"], tags: ["książki"] },
  { phrases: ["komiksy", "komiks", "powiesci graficzne"], tags: ["komiksy"] },
  { phrases: ["manga", "mangi", "anime", "figurki anime", "light novel", "naruto", "one piece", "dragon ball", "pokemon", "attack on titan", "kawaii", "japonia", "otaku"], tags: ["anime", "komiksy"] },
  { phrases: ["filmy", "seriale", "blu-ray", "dvd", "kino domowe", "projektory", "fani filmow"], tags: ["filmy"] },
  { phrases: ["winyle", "plyty winylowe", "gramofony", "plyty cd", "instrumenty", "gitary", "ukulele", "keyboardy", "pianina", "perkusje", "mikrofony", "glosniki", "sluchawki", "sluchawki bezprzewodowe", "muzyka"], tags: ["muzyka"] },

  // --- technologia ---
  { phrases: ["smartfony", "telefony", "tablety", "laptopy", "komputery", "monitory", "klawiatury", "myszki", "drukarki", "routery", "pendrive", "dyski", "powerbank", "ladowarki", "kable", "etui na telefon", "akcesoria gsm", "smartwatche", "opaski sportowe", "elektronika"], tags: ["technologia", "gadżety"] },
  { phrases: ["gadzety", "gadzet", "drony", "kolekcjonerskie", "figurki kolekcjonerskie", "lampki biurkowe led", "brelok"], tags: ["gadżety"] },
  { phrases: ["aparaty", "obiektywy", "fotografia", "instax", "statywy", "kamery sportowe", "gimbale", "albumy na zdjecia", "ramki na zdjecia", "fotoksiazki"], tags: ["fotografia"] },
  { phrases: ["smart home", "inteligentny dom", "zarowki smart", "czujniki", "asystenci glosowi", "odkurzacze automatyczne", "roboty sprzatajace"], tags: ["smart-home", "technologia"] },
  { phrases: ["telewizory", "audio", "soundbary", "hi-fi", "rtv"], tags: ["technologia", "filmy"] },

  // --- sport i outdoor ---
  { phrases: ["bieganie", "buty do biegania", "odziez biegowa", "zegarki sportowe", "pasy biegowe"], tags: ["bieganie", "sport"] },
  { phrases: ["rowery", "rower", "kolarstwo", "akcesoria rowerowe", "kaski rowerowe", "odziez rowerowa", "hulajnogi"], tags: ["rower", "sport"] },
  { phrases: ["fitness", "silownia", "hantle", "kettlebell", "maty do cwiczen", "gumy oporowe", "suplementy sportowe", "trening", "rolowanie", "pilates"], tags: ["fitness", "sport"] },
  { phrases: ["joga", "yoga", "medytacja", "maty do jogi", "kadzidla"], tags: ["joga", "relaks"] },
  { phrases: ["gory", "gorskie", "trekking", "wspinaczka", "kijki trekkingowe", "odziez gorska", "buty trekkingowe", "narty", "snowboard", "turystyka gorska"], tags: ["góry", "turystyka", "sport"] },
  { phrases: ["turystyka", "turystyczne", "outdoor", "plecaki turystyczne", "latarki czolowe", "termosy turystyczne", "survival", "noze turystyczne"], tags: ["turystyka"] },
  { phrases: ["kemping", "camping", "namioty", "spiwory", "karimaty", "hamaki", "kuchenki turystyczne", "lodowki turystyczne"], tags: ["kemping", "turystyka"] },
  { phrases: ["wedkarstwo", "wedkarskie", "wedki", "kolowrotki", "przynety", "woblery", "haczyki", "podbieraki", "spinning", "karpiowe", "muszkarstwo", "echosondy"], tags: ["wędkarstwo"] },
  { phrases: ["sport", "pilki", "pilka", "rakiety", "tenis", "pływanie", "plywanie", "sporty wodne", "deskorolki", "rolki", "sporty zespolowe", "boks", "sztuki walki", "golf", "siatkowka", "koszykowka", "pilka nozna"], tags: ["sport"] },
  { phrases: ["podroze", "walizki", "bagaz", "organizery podroznicze", "poduszki podroznicze", "mapy", "globusy", "przewodniki"], tags: ["podróże"] },

  // --- dom i ogród ---
  { phrases: ["dekoracje", "ozdoby", "obrazy", "plakaty", "ramki", "wazony", "figurki dekoracyjne", "zegary scienne", "lustra", "swieczniki", "dekoracje scienne", "kwietniki", "poduszki dekoracyjne", "narzuty"], tags: ["dekoracje", "dom"] },
  { phrases: ["dom i wnetrze", "wyposazenie domu", "artykuly domowe", "tekstylia domowe", "koce", "pledy", "poscie", "recznik", "dywany", "zaslony", "lampy", "oswietlenie", "organizery", "pojemniki", "porzadek", "lazienka", "kuchnia i jadalnia", "stolowe", "sypialnia", "salon"], tags: ["dom"] },
  { phrases: ["minimalizm", "skandynawskie", "styl skandynawski"], tags: ["minimalizm", "dom"] },
  { phrases: ["ogrod", "ogrodowe", "grille", "grill", "meble ogrodowe", "narzedzia ogrodowe", "pergole", "oczka wodne", "akcesoria ogrodowe", "kosiarki", "podlewanie"], tags: ["ogród"] },
  { phrases: ["rosliny", "kwiaty", "doniczki", "nasiona", "cebulki", "storczyki", "sukulenty", "kaktusy", "nawozy", "ziemia do kwiatow", "terraria", "kwiaty doniczkowe", "zestawy do uprawy", "mini ogrodki"], tags: ["rośliny", "ogród"] },
  { phrases: ["majsterkowanie", "diy", "warsztat", "organizery narzedziowe", "multitoole", "miernik", "kleje", "sprzet warsztatowy"], tags: ["majsterkowanie", "narzędzia"] },
  { phrases: ["narzedzia", "wkretarki", "elektronarzedzia", "zestawy kluczy", "klucze", "mlotki", "wiertarki", "szlifierki", "pily", "poziomice"], tags: ["narzędzia", "majsterkowanie"] },
  { phrases: ["motoryzacja", "samochod", "akcesoria samochodowe", "kosmetyki samochodowe", "oleje", "wycieraczki", "uchwyty samochodowe", "ladowarki samochodowe", "kamery samochodowe", "dywaniki samochodowe", "nawigacje", "motocykl", "kaski motocyklowe", "chemia samochodowa", "pokrowce samochodowe", "tuning"], tags: ["motoryzacja"] },

  // --- uroda, moda, biżuteria ---
  { phrases: ["perfumy", "wody perfumowane", "wody toaletowe", "zapachy", "dezodoranty perfumowane", "woda kolonska", "mgielki"], tags: ["perfumy", "uroda"] },
  { phrases: ["kosmetyki", "makijaz", "pielegnacja twarzy", "kremy", "serum", "maski do twarzy", "pomadki", "tusze do rzes", "paletki", "kosmetyczki", "szczotki do wlosow", "suszarki", "prostownice", "pielegnacja wlosow", "szampony", "odzywki do wlosow", "paznokcie", "lakiery do paznokci", "depilacja", "golarki", "brody", "do golenia", "perfumeria"], tags: ["uroda", "pielęgnacja"] },
  { phrases: ["pielegnacja", "balsamy", "kremy do rak", "kremy do ciala", "zele pod prysznic", "mydla", "peelingi", "olejki do ciala", "kapiel", "bomby do kapieli", "sole do kapieli"], tags: ["pielęgnacja", "uroda", "spa"] },
  { phrases: ["odziez", "ubrania", "bluzy", "koszule", "swetry", "t-shirty", "koszulki", "kurtki", "plaszcze", "spodnie", "sukienki", "spodnice", "szaliki", "czapki", "rekawiczki", "skarpety", "bielizna", "pizamy", "szlafroki", "kapcie", "buty", "obuwie", "sneakersy", "okulary przeciwsloneczne", "paski", "krawaty", "muszki", "apaszki", "chusty"], tags: ["moda"] },
  { phrases: ["bizuteria", "naszyjniki", "bransoletki", "kolczyki", "pierscionki", "wisiorki", "zawieszki", "charmsy", "zloto", "srebro", "obraczki", "broszki", "spinki do mankietow"], tags: ["biżuteria", "moda"] },
  { phrases: ["zegarki", "zegarek", "smartbandy"], tags: ["zegarki", "moda"] },
  { phrases: ["torebki", "torby", "plecaki", "portfele", "saszetki", "nerki", "kosmetyczki podrozne", "listonoszki", "shopper", "walizki kabinowe"], tags: ["torby", "moda"] },

  // --- relaks ---
  { phrases: ["swiece", "swiece zapachowe", "swiece sojowe", "woski zapachowe", "kominki zapachowe", "wosk"], tags: ["świece", "relaks"] },
  { phrases: ["aromaterapia", "dyfuzory", "olejki eteryczne", "masaz", "masazery", "poduszki do masazu", "relaks", "kadzidlo"], tags: ["relaks"] },
  { phrases: ["spa", "sauna", "zestawy do kapieli", "domowe spa", "maseczki", "ksiazki do kolorowania antystresowe"], tags: ["spa", "relaks"] },

  // --- zwierzęta ---
  { phrases: ["dla psa", "dla psow", "psy", "karma dla psow", "smycze", "obroze", "legowiska dla psow", "zabawki dla psow", "szelki dla psow", "transportery dla psow"], tags: ["psy", "zwierzęta"] },
  { phrases: ["dla kota", "dla kotow", "koty", "drapaki", "karma dla kotow", "legowiska dla kotow", "zabawki dla kotow", "kuwety", "fontanny dla kotow"], tags: ["koty", "zwierzęta"] },
  { phrases: ["zwierzeta", "akwarystyka", "akwaria", "ptaki", "gryzonie", "terrarystyka", "dla zwierzat", "zoologiczne", "konie", "jezdziectwo"], tags: ["zwierzęta"] },

  // --- dzieci ---
  { phrases: ["klocki", "lego", "zabawki konstrukcyjne"], tags: ["zabawki", "dzieci"], kids: true },
  { phrases: ["zabawki", "lalki", "pluszaki", "maskotki", "samochodziki", "kolejki", "gry dla dzieci", "dla dzieci", "dla niemowlat", "dla maluchow", "niemowlece", "dzieciece", "ksiazeczki dla dzieci", "przedszkolne", "szkolne", "plecaki szkolne", "artykuly szkolne", "wozki dla lalek"], tags: ["dzieci", "zabawki"], kids: true },

  // --- kreatywność, nauka, biuro ---
  { phrases: ["rekodzielo", "szydelkowanie", "wloczki", "dziergan", "haft", "szycie", "pasmanteria", "makrama", "decoupage", "scrapbooking", "koraliki", "ceramika", "modelina", "masa solna", "mydla robione", "swiece robione", "diy dla doroslych", "zestawy kreatywne", "zrob to sam", "hobby i rekodzielo"], tags: ["rękodzieło", "kreatywność"] },
  { phrases: ["rysowanie", "malowanie", "farby", "pedzle", "kredki", "szkicowniki", "sztalugi", "markery", "pastele", "akwarele", "malowanie po numerach", "artykuly plastyczne", "artystyczne", "kaligrafia", "tusze"], tags: ["rysowanie", "kreatywność"] },
  { phrases: ["kreatywne", "kreatywnosc", "hobby", "modelarstwo", "modele do sklejania", "modele plastikowe", "zestawy modelarskie", "klocki dla doroslych", "modele 3d", "puzzle 3d", "origami"], tags: ["kreatywność"] },
  { phrases: ["nauka", "edukacja", "edukacyjne", "eksperymenty", "mikroskopy", "teleskopy", "kosmos", "kursy", "jezyki obce", "slowniki", "atlasy", "globusy edukacyjne", "elektronika dla dzieci", "robotyka", "programowanie"], tags: ["nauka"] },
  { phrases: ["biuro", "artykuly biurowe", "artykuly pismiennicze", "dlugopisy", "pioro", "pioro wieczne", "teczki", "segregatory", "podkladki na biurko", "organizery biurkowe", "wyposazenie biura", "krzesla biurowe", "biurka", "papeteria"], tags: ["biuro"] },
  { phrases: ["planery", "kalendarze", "notesy", "notatniki", "zeszyty", "bullet journal", "organizery", "terminarze", "kartki", "naklejki"], tags: ["planowanie", "biuro"] },

  // --- charakter prezentu ---
  { phrases: ["personalizowane", "personalizacja", "z grawerem", "grawer", "z nadrukiem", "z imieniem", "na zamowienie", "spersonalizowane"], tags: ["personalizacja"] },
  { phrases: ["eko", "ekologiczne", "bambusowe", "wielorazowe", "zero waste", "naturalne", "organiczne", "recyklingowane", "bez plastiku"], tags: ["eko"] },
  { phrases: ["smieszne", "zabawne", "humor", "gadzety imprezowe", "prezenty humorystyczne", "zartobliwe", "gag", "kubki z napisem", "koszulki z nadrukiem", "dowcipne"], tags: ["humor"] },
  { phrases: ["luksusowe", "premium", "ekskluzywne", "delux", "kolekcja premium"], tags: ["premium"] },
];

/** Normalized form used for matching: lowercase, no Polish diacritics, single spaces. */
export const normalizeSegment = (value: string): string => normalizeForMatching(value).replace(/\s+/g, " ").trim();

/** Short phrases ("gry", "spa", "eko") must be whole words, longer ones are stems ("sportow" in "sportowe"). */
function phraseMatcher(phrase: string): (segment: string) => boolean {
  if (phrase.length > 4) return (segment) => segment.includes(phrase);
  const regex = new RegExp(`(^|[^a-z0-9])${phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`);
  return (segment) => regex.test(segment);
}

const COMPILED = CATEGORY_MAP.map((rule) => ({
  rule,
  matchers: rule.phrases.map((phrase) => normalizeSegment(phrase)).filter(Boolean).map(phraseMatcher),
}));

export type CategoryMatch = { tags: AllowedTag[]; recipients: string[]; kids: boolean; matchedSegment: string | null };

export const splitCategoryPath = (path: string | null | undefined): string[] =>
  (path ?? "")
    .split(/\s*(?:>|\/|\||»|›)\s*/)
    .map((segment) => segment.trim())
    .filter(Boolean);

/**
 * Tags of a breadcrumb path. The deepest segment that matches any phrase decides; when it gives fewer than 2 tags
 * the next shallower matching segment adds its own. Top-level groups ("Dom i ogród") are therefore only a last resort.
 */
export function tagsFromCategoryPath(path: string | null | undefined, maxTags = 6): CategoryMatch {
  const segments = splitCategoryPath(path).map(normalizeSegment).reverse();
  const tags: AllowedTag[] = [];
  const recipients: string[] = [];
  let kids = false;
  let matchedSegment: string | null = null;
  let used = 0;
  for (const segment of segments) {
    let matched = false;
    for (const { rule, matchers } of COMPILED) {
      if (!matchers.some((matches) => matches(segment))) continue;
      matched = true;
      for (const tag of rule.tags) if (!tags.includes(tag) && tags.length < maxTags) tags.push(tag);
      for (const recipient of rule.recipients ?? []) if (!recipients.includes(recipient)) recipients.push(recipient);
      kids ||= rule.kids === true;
    }
    if (matched) {
      matchedSegment ??= segment;
      used++;
      if (tags.length >= 2 || used >= 2) break;
    }
  }
  return { tags, recipients, kids, matchedSegment };
}
