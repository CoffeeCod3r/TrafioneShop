/**
 * Dictionary on the product NAME (second source of the rule tagging, after the shop's category path).
 * Word stems -> quiz tags. Stems are matched at the start of a word of the normalized name ("wedk" matches "wędka",
 * "wędkarski"); words of 4 letters or less must match whole. Brands and fandoms are here too ("naruto", "pokemon").
 * The description dictionary of the quiz (lib/recommend/keywords.ts) is applied to the name as well.
 * Shared with Node scripts: relative imports with `.ts` extensions only.
 */
import { normalizeForMatching } from "../tags.ts";
import type { AllowedTag } from "../tags.ts";

export type NameKeyword = { stems: string[]; tags: AllowedTag[] };

export const NAME_KEYWORDS: NameKeyword[] = [
  { stems: ["ekspres", "kawiark", "mlynek do kawy", "french press", "aeropress", "barista", "latte", "espresso", "cappuccino", "kawa", "kawy", "kubek termiczn"], tags: ["kawa"] },
  { stems: ["herbat", "zaparzacz", "czajniczek", "matcha", "dzbanek do herbaty"], tags: ["herbata"] },
  { stems: ["garnek", "garnki", "patelni", "noz kuchenn", "deska do krojenia", "przypraw", "wok", "blender", "robot kuchenn", "frytkown", "toster", "szatkownic", "tarka", "moździerz", "mozdzierz", "zestaw naczyn", "waga kuchenn"], tags: ["gotowanie"] },
  { stems: ["foremk", "forma do", "mikser", "wałek", "walek do ciasta", "cukiernicz", "ciast"], tags: ["pieczenie"] },
  { stems: ["kieliszk", "karafk", "dekanter", "korkociag", "winiarz", "wine ", "do wina"], tags: ["wino"] },
  { stems: ["kufel", "do piwa", "browar", "piwowar"], tags: ["piwo"] },
  { stems: ["czekolad", "pralin", "bombonier", "cukierk", "ciastk", "krówk", "krowk", "marcepan", "slodycz", "lizak", "żelki", "zelki"], tags: ["słodycze"] },
  { stems: ["planszow", "gra karciana", "gra towarzysk", "catan", "carcassonne", "dixit", "monopoly", "scrabble", "kości do gry", "kosci do gry", "talia kart"], tags: ["planszówki", "gry"] },
  { stems: ["puzzle", "ukladank", "lamiglowk", "kostka rubika"], tags: ["puzzle"] },
  { stems: ["playstation", "xbox", "nintendo", "gamepad", "konsola", "steam", "gaming", "gamingow", "dla graczy", "esport", "minecraft", "zelda", "fortnite", "pc gaming"], tags: ["gry"] },
  { stems: ["ksiazk", "powiesc", "kryminal", "thriller", "biografia", "audiobook", "e-book", "czytnik", "kindle", "zakladka do ksiazki", "lampka do czytania"], tags: ["książki"] },
  { stems: ["komiks", "powiesc graficzna", "marvel", "batman", "superman"], tags: ["komiksy"] },
  { stems: ["manga", "mangi", "anime", "naruto", "one piece", "dragon ball", "pokemon", "pikachu", "attack on titan", "demon slayer", "jujutsu", "my hero", "sailor moon", "ghibli", "totoro", "kawaii", "chibi", "otaku", "cosplay", "figma", "funko"], tags: ["anime"] },
  { stems: ["winyl", "gramofon", "gitar", "ukulele", "keyboard", "pianino", "perkusj", "harmonijk", "glosnik", "sluchawk", "mikrofon", "karaoke", "bluetooth speaker"], tags: ["muzyka"] },
  { stems: ["smartfon", "powerbank", "ladowark", "smartwatch", "smartband", "tablet", "laptop", "klawiatur", "myszk", "hub usb", "pendrive", "dysk ssd", "router", "kabel usb", "etui na telefon", "oled", "drukark"], tags: ["technologia"] },
  { stems: ["gadzet", "dron", "brelok", "lampka led", "projektor", "mini ", "kieszonkow", "multitool", "latarka"], tags: ["gadżety"] },
  { stems: ["aparat", "obiektyw", "statyw", "instax", "polaroid", "kamera sportowa", "gopro", "fotograf"], tags: ["fotografia"] },
  { stems: ["wedk", "kolowrotek", "woblery", "przynet", "spinning", "karp", "podbierak", "echosond", "pontony", "sumowe", "muszkarsk", "feeder"], tags: ["wędkarstwo"] },
  { stems: ["bieg", "biega", "do biegania", "pas biegowy", "opaska na ramie"], tags: ["bieganie"] },
  { stems: ["rower", "rowerow", "kolarsk", "kask rowerowy", "hulajnog"], tags: ["rower"] },
  { stems: ["hantl", "kettlebell", "mata do cwiczen", "guma oporowa", "skakank", "fitness", "trening", "joggers"], tags: ["fitness"] },
  { stems: ["joga", "jogi", "yoga", "pilates", "mata do jogi", "klocek do jogi", "medytac"], tags: ["joga"] },
  { stems: ["trekking", "gorsk", "kijki", "plecak turystyczny", "latarka czolowa", "karabinek", "wspinacz", "termos turystyczny"], tags: ["góry"] },
  { stems: ["namiot", "spiwor", "karimat", "hamak", "kuchenka turystyczna", "kemping", "camping", "survival", "ognisko"], tags: ["kemping"] },
  { stems: ["walizk", "podroz", "organizer podroz", "poduszka podroz", "etykieta na bagaz", "adapter podroz", "paszport"], tags: ["podróże"] },
  { stems: ["pled", "koc ", "poduszk", "narzut", "dywan", "zaslon", "kapci", "recznik", "poscie", "lampa", "lampka", "zegar scienn"], tags: ["dom"] },
  { stems: ["obraz", "plakat", "wazon", "ramka", "swiecznik", "figurka dekoracyjna", "dekoracj", "ozdob", "kwietnik", "lustro"], tags: ["dekoracje"] },
  { stems: ["doniczk", "sukulent", "kaktus", "storczyk", "nasion", "terrarium", "roslin", "kwiat", "bonsai", "monstera"], tags: ["rośliny"] },
  { stems: ["grill", "ogrodow", "podlewan", "sekator", "kosiark", "donic"], tags: ["ogród"] },
  { stems: ["wkretark", "wiertark", "mlotek", "klucz", "zestaw narzedzi", "poziomica", "miara zwijana", "szlifierk"], tags: ["narzędzia"] },
  { stems: ["samochod", "do auta", "motocykl", "wycieraczk", "dywanik samochodowy", "uchwyt samochodowy", "kamera samochodowa", "oponeo", "kosmetyki samochodowe", "felg", "tuning", "autko", "bmw", "mercedes"], tags: ["motoryzacja"] },
  { stems: ["perfum", "woda toaletowa", "woda perfumowana", "edp", "edt", "zapach"], tags: ["perfumy"] },
  { stems: ["krem", "serum", "balsam", "maseczk", "peeling", "szampon", "odzywk", "tonik", "olejek do", "plyn micelarny", "pomadk", "tusz do rzes", "paletka", "lakier do paznokci"], tags: ["pielęgnacja"] },
  { stems: ["bluz", "koszul", "sweter", "czapk", "szalik", "rekawic", "skarpet", "kurtk", "spodni", "sukienk", "pizam", "szlafrok", "krawat", "okulary przeciwsloneczne", "t-shirt"], tags: ["moda"] },
  { stems: ["bizuter", "naszyjnik", "bransolet", "kolczyk", "pierscion", "wisiorek", "charm", "obraczk"], tags: ["biżuteria"] },
  { stems: ["zegarek", "zegarki"], tags: ["zegarki"] },
  { stems: ["torebk", "plecak", "portfel", "saszetk", "nerka", "listonoszk", "kosmetyczk"], tags: ["torby"] },
  { stems: ["swiec", "swiecy", "swieczk", "wosk zapachowy", "kominek zapachowy"], tags: ["świece"] },
  { stems: ["dyfuzor", "olejek eteryczny", "aromaterap", "masazer", "masaz", "kadzid"], tags: ["relaks"] },
  { stems: ["sol do kapieli", "bomba do kapieli", "domowe spa", "zestaw spa", "sauna"], tags: ["spa"] },
  { stems: ["dla psa", "smycz", "obroza", "szelki dla psa", "legowisko dla psa", "gryzak", "pies", "psia"], tags: ["psy"] },
  { stems: ["dla kota", "drapak", "kuweta", "kocimietka", "kot ", "koci"], tags: ["koty"] },
  { stems: ["akwarium", "dla ptakow", "dla chomika", "dla krolika", "terrarium dla"], tags: ["zwierzęta"] },
  { stems: ["klocki", "lego", "lalka", "pluszak", "maskotk", "zabawk"], tags: ["zabawki"] },
  { stems: ["szydelk", "wloczk", "dziergan", "haft", "makrama", "decoupage", "scrapbook", "koraliki", "modelin", "zestaw diy", "zestaw kreatywny", "rekodziel", "pasmanteri", "igla", "nici"], tags: ["rękodzieło"] },
  { stems: ["farby", "pedzel", "kredki", "szkicownik", "sztalug", "marker", "pastele", "akwarel", "malowanie po numerach", "kaligraf"], tags: ["rysowanie"] },
  { stems: ["mikroskop", "teleskop", "eksperyment", "zestaw naukowy", "atlas", "slownik", "robot edukacyjny"], tags: ["nauka"] },
  { stems: ["dlugopis", "pioro wieczne", "piorn", "teczka", "segregator", "podkladka na biurko", "organizer na biurko", "zszywacz", "biurk"], tags: ["biuro"] },
  { stems: ["planer", "kalendarz", "notes", "notatnik", "zeszyt", "terminarz", "bullet journal", "zakladki"], tags: ["planowanie"] },
  { stems: ["personalizowan", "z grawerem", "grawer", "z nadrukiem", "z imieniem", "ze zdjeciem", "na zamowienie"], tags: ["personalizacja"] },
  { stems: ["bambusow", "wielorazow", "zero waste", "ekologiczn", "organiczn", "recykling", "bez plastiku"], tags: ["eko"] },
  { stems: ["smieszn", "zabawn", "z napisem", "humor", "dowcip", "zartobliw"], tags: ["humor"] },
  { stems: ["luksusow", "premium", "ekskluzyw", "limitowana edycja", "kolekcjonersk"], tags: ["premium"] },
];

const normalize = (value: string) => normalizeForMatching(value).replace(/[^a-z0-9+ ]+/g, " ").replace(/\s+/g, " ").trim();

const COMPILED = NAME_KEYWORDS.map((entry) => ({
  tags: entry.tags,
  stems: entry.stems.map((stem) => normalize(stem)).filter(Boolean),
}));

/** Quiz tags suggested by words of a product name (max `maxTags`). */
export function tagsFromName(name: string, maxTags = 4): AllowedTag[] {
  const text = ` ${normalize(name)} `;
  const found: AllowedTag[] = [];
  for (const { tags, stems } of COMPILED) {
    const hit = stems.some((stem) => {
      // Whole word for short stems; word start for longer ones; a multi-word stem is a phrase.
      if (stem.length <= 4 || stem.includes(" ")) return text.includes(` ${stem} `) || (stem.includes(" ") && text.includes(` ${stem}`));
      return text.includes(` ${stem}`);
    });
    if (!hit) continue;
    for (const tag of tags) if (!found.includes(tag) && found.length < maxTags) found.push(tag);
  }
  return found;
}
