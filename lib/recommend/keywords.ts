/**
 * Description -> taxonomy tags, without AI. About 300 Polish words and their forms (stems end with "*").
 * Normalization: lowercase, no Polish diacritics, punctuation removed; stop words are dropped.
 * A description whose every meaningful word is recognized goes the "algo_kw" path (no AI); otherwise "ai_pick".
 * Shared with Node scripts: relative imports with `.ts` extensions only.
 */
import { normalizeForMatching } from "../tags.ts";
import type { Gender, Interest, Occasion, Recipient, Style } from "./taxonomy.ts";

type Meaning = {
  interests?: Interest[];
  styles?: Style[];
  recipients?: Recipient[];
  occasions?: Occasion[];
  gender?: Exclude<Gender, "any">;
};

/**
 * [space-separated words, meaning]. A word ending with "*" matches every word starting with it (min. 4 letters
 * before the star, so short stems cannot swallow unrelated words). Written without Polish diacritics.
 */
const DICTIONARY: [string, Meaning][] = [
  // Animals
  ["kot kota koty kotow kotem kotek kotki kotka kotkiem kocur* koci* kociar* kotami", { interests: ["koty", "zwierzęta"] }],
  ["pies psa psy psem psow piesek piesk* psiak* psiar* psina psiaki szczeniak*", { interests: ["psy", "zwierzęta"] }],
  ["zwierz* zwierzak* zwierzat* krolik* chomik* rybki akwar* papug* kon konie koni jezdziectw*", { interests: ["zwierzęta"] }],
  // Food & drink
  ["kawa kawy kawe kawka kawke kawosz* kawiar* espresso latte cappuccino barist*", { interests: ["kawa"] }],
  ["herbat* herbaciar* yerba matcha", { interests: ["herbata"] }],
  ["gotowa* gotuje gotuj* kuchar* kuchni* kulinar* przepis* foodie", { interests: ["gotowanie"] }],
  ["piecze piec pieczenie wypiek* ciast* cukierni* tort* babeczk*", { interests: ["pieczenie"] }],
  ["wino wina winem wine winiar* somelier*", { interests: ["wino"] }],
  ["piwo piwa piwem piwosz* browar* craft", { interests: ["piwo"] }],
  ["whisky whiskey drink* koktajl* barman*", { interests: ["premium"] }],
  ["slodycz* czekolad* slodkie slodkosci lakom* cukierk*", { interests: ["słodycze"] }],
  ["jedzeni* jesc smakosz* gurman*", { interests: ["gotowanie", "słodycze"] }],
  ["wege weganin weganka wegetarian* vegan", { styles: ["ekologiczny"], interests: ["gotowanie"] }],
  // Games & entertainment
  ["gry gra gier gracz* gamer* gaming granie grac gra* konsol* playstation xbox nintendo steam esport*", { interests: ["gry"], styles: ["geekowski"] }],
  ["minecraft fortnite roblox", { interests: ["gry"], recipients: ["teen"] }],
  ["planszow* planszowk* karcian* szachy szachist*", { interests: ["planszówki"] }],
  ["puzzl* ukladank* lamiglowk*", { interests: ["puzzle"] }],
  ["ksiazk* czyta czytac czytanie czytel* ksiazkowy literatur* kryminal* fantasy powiesc* poezj*", { interests: ["książki"] }],
  ["komiks* marvel* dc", { interests: ["komiksy"], styles: ["geekowski"] }],
  ["anime manga mangi otaku japoni* kpop*", { interests: ["anime"], styles: ["geekowski"] }],
  ["film filmy filmow* kino kina kinoman* seria* netflix", { interests: ["filmy"] }],
  ["muzyk* muzyczn* spiewa* spiew* gitar* gitarzyst* pianin* piani* perkus* winyl* plyt* koncert* sluch* sluchawk* rap raper* hiphop disco", { interests: ["muzyka"] }],
  ["rock rockman* metal metalow* punk punkow* grunge", { interests: ["muzyka"], styles: ["alternatywny"] }],
  ["harry potter* potterhead starwars gwiezdne wiedzmin* tolkien* hobbit*", { interests: ["książki", "filmy"], styles: ["geekowski"] }],
  // Tech
  ["technolog* techniczn* elektronik* komputer* laptop* programist* programuje informatyk* it", { interests: ["technologia"], styles: ["geekowski"] }],
  ["gadzet* gadzeciar* smartwatch* smartfon* telefon* nowinki", { interests: ["gadżety", "technologia"] }],
  ["geek* nerd*", { styles: ["geekowski"], interests: ["gadżety"] }],
  ["foto* fotograf* zdjec* aparat* instagram*", { interests: ["fotografia"] }],
  ["smart smarthome automatyk*", { interests: ["smart-home"] }],
  ["drony dron dronem", { interests: ["gadżety"] }],
  // Sport & outdoor
  ["sport* sportow* sportowiec trening* trenuje cwicz* aktywn*", { interests: ["sport"], styles: ["sportowy"] }],
  ["biega bieganie biegacz* biegow* maraton* jogging*", { interests: ["bieganie", "sport"] }],
  ["rower* kolarz* kolarstw* mtb", { interests: ["rower", "sport"] }],
  ["silowni* silownia fitness* crossfit* kulturyst* siłka silka gym", { interests: ["fitness", "sport"] }],
  ["joga jogi joge jogin* medytuj* medytac* mindfulness", { interests: ["joga", "relaks"] }],
  ["gory gor gorach gorski* tatry wspinacz* wspina* trekking* himalaj*", { interests: ["góry", "turystyka"] }],
  ["turyst* wedrowk* wedruje szlak* hiking outdoor*", { interests: ["turystyka"] }],
  ["kemping* camping* biwak* namiot* survival* harcer*", { interests: ["kemping", "turystyka"] }],
  ["wedkar* wedk* ryby ryb lowi lowienie", { interests: ["wędkarstwo"] }],
  ["podroz* podrozni* podrozuje zwiedza* wycieczk* wakacj* backpack* samolot*", { interests: ["podróże"] }],
  ["pilka pilke pilkarz* futbol* football siatkow* koszykow* tenis* golf* narty narciar* snowboard* plywa* basen* surf* lyzw* hokej*", { interests: ["sport"], styles: ["sportowy"] }],
  ["moto* motocykl* samochod* auto auta autem car* mechanik* tuning* f1 formula", { interests: ["motoryzacja"] }],
  // Home & garden
  ["dom domu domowy domowa domowe domownik* domator* domatorka kanapa", { interests: ["dom", "relaks"], styles: ["przytulny"] }],
  ["wnetrz* dekorac* urzadza* aranzac*", { interests: ["dekoracje", "dom"] }],
  ["minimalist* minimalizm* minimal", { interests: ["minimalizm"], styles: ["minimalistyczny"] }],
  ["ogrod* ogrodnik* ogrodniczk* dzialk* dzialkowicz*", { interests: ["ogród", "rośliny"] }],
  ["rosli* kwiat* kwiatk* storczyk* sukulent* kaktus* doniczk* zielon*", { interests: ["rośliny"] }],
  ["majsterk* zrob diy narzedzi* warsztat* stolar*", { interests: ["majsterkowanie", "narzędzia"], styles: ["praktyczny"] }],
  // Beauty & fashion
  ["kosmety* uroda urode urody beauty", { interests: ["uroda"] }],
  ["makijaz* szmink* pomadk* eyeliner* makeup", { interests: ["makijaż", "uroda"] }],
  ["pazn* manicure hybryd*", { interests: ["paznokcie", "uroda"] }],
  ["dyfuzor* kadzidl* aromaterap* olejk*", { interests: ["zapachy"] }],
  ["pielegnac* kremy kremow* skincare", { interests: ["pielęgnacja", "uroda"] }],
  ["perfum* zapach* pachn*", { interests: ["perfumy"] }],
  ["moda mody mode modn* fashion* ubran* ciuch* styliz* stylow* modnis*", { interests: ["moda"] }],
  ["bizuter* naszyjnik* bransolet* kolczyk* pierscion* biżuteri*", { interests: ["biżuteria"] }],
  ["zegark* zegarek", { interests: ["zegarki"] }],
  ["torebk* torby torba plecak*", { interests: ["torby"] }],
  // Wellbeing
  ["relaks* odpoczyn* odpoczywa* wypoczyn* zestresowan* stres* zmeczon* przepracowan*", { interests: ["relaks"] }],
  ["swiec* swieczk* nastroj* klimat*", { interests: ["świece"], styles: ["przytulny"] }],
  ["spa kapiel* wanna wanne masaz* sauna*", { interests: ["spa", "relaks"] }],
  ["herbatk* kocyk* koc koce kocem pled* przytul* hygge cieplo cieple", { styles: ["przytulny"], interests: ["dom"] }],
  // Creativity & work
  ["nauk* uczy student* studentka studiuje szkol* uczen uczennica jezyk* angielsk*", { interests: ["nauka"] }],
  ["kreatywn* tworzy tworcz* artyst* artystk* artystyczn* sztuk*", { interests: ["kreatywność"], styles: ["kreatywny"] }],
  ["rysuj* rysow* rysunk* maluje malow* malar* obraz* szkic*", { interests: ["rysowanie", "kreatywność"] }],
  ["rekodziel* szydel* druty drutach wloczk* haft* szyje szyc* krawiec* krawcow* handmade", { interests: ["rękodzieło", "kreatywność"] }],
  ["praca pracy pracuje pracus* pracoholi* biur* biuro korpo* korporac* menedzer* manager* prawnik* ksiegow* dyrektor*", { interests: ["biuro"] }],
  ["planuje planer* planowa* organizac* zorganizowan* kalendarz* notes* notatk* bullet", { interests: ["planowanie"] }],
  // Character & style
  ["alternatywk* alternatywn* alt emo dark czarny czarne", { styles: ["alternatywny"] }],
  ["goth goth* gotk* gotyk* gotyck* mrocz* czaszk* pentagram* choker*", { styles: ["gotycki", "alternatywny"] }],
  ["streetwear* sneaker* oversize* hoodie snapback* skate* deskorolk*", { styles: ["streetwear"], interests: ["moda"] }],
  ["boho makram* rattan* ratan*", { styles: ["boho"] }],
  ["kawaii pastel* uroczy urocza urocze slodziak*", { styles: ["kawaii"] }],
  ["elegan* klasa klasy szyk* stylowa stylowy", { styles: ["elegancki"] }],
  ["luksus* wymagaj* premium markow* ekskluzyw* wszystko", { styles: ["luksusowy"], interests: ["premium"] }],
  ["smieszn* zabawn* humor* zartowni* zarty dowcip* wesol* jajcar* memy mem", { styles: ["zabawny"], interests: ["humor"] }],
  ["praktyczn* konkretn* przydatn* uzyteczn*", { styles: ["praktyczny"] }],
  ["romanty* romantyczk* romantyk", { styles: ["romantyczny"] }],
  ["klasyczn* tradycyjn* tradycjonali*", { styles: ["klasyczny"] }],
  ["nowoczesn* innowac*", { styles: ["nowoczesny"] }],
  ["eko ekolog* ekologiczn* natur* waste planet* klimatu", { styles: ["ekologiczny"], interests: ["eko"] }],
  ["retro vintage oldschool* oldskul* staroci* antyk*", { styles: ["vintage"] }],
  ["personaliz* grawer* imienn*", { interests: ["personalizacja"] }],
  // People (recipient, gender, age group)
  ["mama mamy mamie mame mamusi* matka matki mamuski", { recipients: ["mom"], gender: "f" }],
  ["tata taty tacie tate tato tatus* ojciec ojca ojcu", { recipients: ["dad"], gender: "m" }],
  ["babci* babcia babunia", { recipients: ["grandparent"], gender: "f" }],
  ["dziadek dziadka dziadkowi dziadziu* dziadzi*", { recipients: ["grandparent"], gender: "m" }],
  ["dziewczyna dziewczyny dziewczynie zona zony zonie zonka narzeczon* partnerk* ukochan*", { recipients: ["girlfriend"], gender: "f" }],
  ["chlopak chlopaka chlopakowi maz meza mezowi partner partnera", { recipients: ["boyfriend"], gender: "m" }],
  ["przyjaciolk* kolezank* kumpelk* psiapsi* siostra siostry siostrze siostrzenic* bratanic* ciocia cioci ciotk* tesciow* corka corki corce", { gender: "f" }],
  ["przyjaciel* kolega kolegi koledze kumpel* kumpla ziom* brat brata bratu bratanek siostrzeniec wujek wujka wujkowi tesc* syn syna synowi", { gender: "m" }],
  ["szef szefa szefowi szefowa szefowej kierownik* przelozon*", { recipients: ["boss"] }],
  ["nastolat* nastolatk* nastolatek nastoletni*", { recipients: ["teen"] }],
  ["dziecko dziecka dzieci dzieciak* maluch* przedszkolak*", { recipients: ["child"] }],
  ["senior* emeryt* emerytk*", { recipients: ["grandparent"] }],
  // Occasions
  ["urodzin* urodziny osiemnast* osiemnastk* 18stk* trzydziestk* czterdziestk* piecdziesiatk*", { occasions: ["birthday"] }],
  ["imienin*", { occasions: ["nameday"] }],
  ["rocznic*", { occasions: ["anniversary"] }],
  ["walentyn*", { occasions: ["valentines"], styles: ["romantyczny"] }],
  ["swieta swiat swiateczn* gwiazdk* wigili* choink* bozonarodz*", { occasions: ["christmas"] }],
  ["mikolaj* mikolajk*", { occasions: ["st_nicholas"] }],
  ["parapetow* przeprowadz*", { occasions: ["housewarming"], interests: ["dom"] }],
];

/** Words without meaning for the search (normalized, no diacritics). */
const STOP_WORDS = new Set(
  (
    "i a w we na do z ze o u od po za przy dla bez przez pod nad sie to ten ta te tego tej tym jest sa byl byla jak co czy " +
    "ale oraz lub albo tez takze tylko juz jeszcze bardzo mocno strasznie troche duzo malo raczej zawsze czesto ciagle wciaz " +
    "lubi lubie lubia lubil lubila kocha kochaja uwielbia uwielbiam ubostwia przepada interesuje interesuja zajmuje spedza robi " +
    "ma mam maja miec posiada potrzebuje chce chcialby chcialaby marzy szuka szukam lubic kochac " +
    "on ona oni one jego jej ich mu jemu niej nim nia mnie moj moja moje mojego mojej mojemu moim moich nasz nasza nasze swoj swoja swoje " +
    "ktory ktora ktore ktorzy kto bo ze zeby gdy kiedy jesli wiec natomiast zwlaszcza szczegolnie glownie najbardziej " +
    "osoba osobe osoby czlowiek facet babka pani pan typ typu fan fanka fanem fanka fanki fana milosnik milosniczka pasjonat pasjonatka " +
    "czas czasu czasie wolny wolnym wolnego dzien dni tydzien weekend weekendy rok lat lata letni letnia roku wieku " +
    "fajny fajna fajne super dobry dobra dobre dobrze nowy nowa nowe stary stara inne inny inna wszystkiego cos coś cokolwiek " +
    "prezent prezentu prezenty upominek pomysl rzeczy rzecz sprawy zawsze nigdy nic niczego nikt wszystkich kazdy kazda " +
    "pije pic je jezdzi chodzi oglada nosi zbiera kolekcjonuje uprawia dba sobie siebie sam sama razem jako tak nie tez teraz ostatnio aktualnie obecnie bylo bedzie moze trzeba"
  ).split(/\s+/),
);

/** Words that turn the next recognized interest into something to avoid. */
const NEGATIONS = new Set(["nie", "nienawidzi", "unika", "bez", "zadnych", "zadnego", "zadnej"]);

type Entry = { exact: Map<string, Meaning[]>; stems: { stem: string; meaning: Meaning }[] };

const entries: Entry = (() => {
  const exact = new Map<string, Meaning[]>();
  const stems: { stem: string; meaning: Meaning }[] = [];
  for (const [words, meaning] of DICTIONARY) {
    for (const raw of words.split(/\s+/)) {
      const word = normalizeForMatching(raw);
      if (!word) continue;
      if (word.endsWith("*")) {
        const stem = word.slice(0, -1);
        if (stem.length >= 4) stems.push({ stem, meaning });
        else exact.set(stem, [...(exact.get(stem) ?? []), meaning]);
      } else {
        exact.set(word, [...(exact.get(word) ?? []), meaning]);
      }
    }
  }
  // Longest stems first: the most specific meaning wins.
  stems.sort((a, b) => b.stem.length - a.stem.length);
  return { exact, stems };
})();

/** Number of dictionary forms (exact words + stems), for the tests and the report. */
export const DICTIONARY_SIZE = entries.exact.size + entries.stems.length;

function lookup(word: string): Meaning[] | null {
  const exact = entries.exact.get(word);
  if (exact) return exact;
  const stem = entries.stems.find((item) => word.startsWith(item.stem));
  return stem ? [stem.meaning] : null;
}

export type ParsedDescription = {
  interests: Interest[];
  styles: Style[];
  recipients: Recipient[];
  occasions: Occasion[];
  avoid: Interest[];
  /** Styles the description rejects ("nie lubi nowoczesnych rzeczy"). */
  avoidStyles: Style[];
  gender: Gender;
  age: number | null;
  /** Meaningful words the dictionary did not recognize (normalized, max 5, never names). */
  unknown: string[];
  /** Meaningful words in total (recognized + unknown + skipped names). */
  meaningful: number;
  /** true: every meaningful word was recognized ("algo_kw"); false: "ai_pick". */
  fullyRecognized: boolean;
};

const MAX_UNKNOWN_STORED = 5;
const MAX_UNKNOWN_LENGTH = 50;

const push = <T>(list: T[], values: readonly T[] | undefined) => {
  for (const value of values ?? []) if (!list.includes(value)) list.push(value);
};

/**
 * Parses the cleaned description (lib/quiz/schema.ts sanitizeDescription already removed links, e-mails and phone
 * numbers). Capitalized words that are not in the dictionary are treated as names: they make the description
 * "not fully recognized" but are never returned in `unknown` (they may be personal data).
 */
export function parseDescription(description: string): ParsedDescription {
  const result: ParsedDescription = {
    interests: [],
    styles: [],
    recipients: [],
    occasions: [],
    avoid: [],
    avoidStyles: [],
    gender: "any",
    age: null,
    unknown: [],
    meaningful: 0,
    fullyRecognized: true,
  };
  const genders = new Set<string>();
  const rawWords = description.normalize("NFC").split(/[^\p{L}\p{N}-]+/u).filter(Boolean);
  let negate = 0;

  for (const raw of rawWords) {
    const word = normalizeForMatching(raw).replace(/^-+|-+$/g, "");
    if (!word) continue;

    if (/^\d+$/.test(word) || /^\d+-?(lat\w*|letni\w*|l)$/.test(word)) {
      const age = Number.parseInt(word, 10);
      if (age >= 1 && age <= 110) result.age ??= age;
      continue;
    }
    if (NEGATIONS.has(word)) {
      negate = 3;
      continue;
    }
    if (STOP_WORDS.has(word)) {
      if (negate > 0) negate--;
      continue;
    }
    const meanings = lookup(word) ?? (word.includes("-") ? lookup(word.replace(/-/g, "")) : null);
    if (meanings) {
      result.meaningful++;
      for (const meaning of meanings) {
        if (negate > 0 && (meaning.interests || meaning.styles)) {
          push(result.avoid, meaning.interests);
          push(result.avoidStyles, meaning.styles);
          continue;
        }
        push(result.interests, meaning.interests);
        push(result.styles, meaning.styles);
        push(result.recipients, meaning.recipients);
        push(result.occasions, meaning.occasions);
        if (meaning.gender) genders.add(meaning.gender);
      }
      negate = 0;
      continue;
    }
    if (word.length <= 2) continue;
    // A meaningful word the dictionary does not know.
    result.meaningful++;
    result.fullyRecognized = false;
    const looksLikeName = /^\p{Lu}/u.test(raw);
    if (!looksLikeName && /^[a-z-]+$/.test(word) && word.length <= MAX_UNKNOWN_LENGTH && result.unknown.length < MAX_UNKNOWN_STORED) {
      if (!result.unknown.includes(word)) result.unknown.push(word);
    }
  }

  result.interests = result.interests.filter((tag) => !result.avoid.includes(tag));
  result.styles = result.styles.filter((style) => !result.avoidStyles.includes(style));
  if (genders.size === 1) result.gender = [...genders][0] as Gender;
  if (result.age !== null && result.age < 13) push(result.recipients, ["child"]);
  else if (result.age !== null && result.age < 18) push(result.recipients, ["teen"]);
  return result;
}
