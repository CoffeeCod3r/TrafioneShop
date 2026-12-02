/**
 * What the crawler never keeps: no price, other currency, not available, over 1000 zł, and adult / alcohol /
 * tobacco / weapon items. Portable (only a relative import).
 */
import { normalizeForMatching } from "../tags.ts";

export const MAX_PRICE_PLN = 1000;

export type RejectReason =
  | "no_price"
  | "currency"
  | "unavailable"
  | "too_expensive"
  | "restricted"
  | "no_product_data"
  | "not_html"
  | "gone"
  | "duplicate"
  | "robots";

type Restricted = "adult" | "alcohol" | "tobacco" | "weapon";

const ADULT = /erotyk|erotyczn|sex ?shop|seks|wibrator|lubrykant|prezerwatyw|bdsm|porno|dla doroslych|\b18\+|stymulator|dildo|masturbat/;
const TOBACCO = /papieros|tyton|cygar|e-?papieros|vape|vaping|shisha|szisza|fajk[aiu] do tytoniu|liquid do e|snus|bibulki do papier/;
const WEAPON =
  /bron palna|bron bia[lł]|amunicj|wiatrowk|\basg\b|replika (?:broni|pistoletu|karabinu)|paralizator|gaz pieprzowy|kastet|kusz[aey]\b|palka teleskop|noz (?:sprezynow|motylkow|bojow|taktyczn|mysliwsk|do rzucania)|maczet|pistolet na kulki|bron treningow/;
/** The drink itself (not a glass, a decanter or a book about it). */
const ALCOHOL_DRINK =
  /\b(?:wino|wina|wodka|whisky|whiskey|rum|gin|likier|nalewka|koniak|brandy|szampan|prosecco|cydr|piwo|piwa|bourbon|tequila|absynt|miod pitny|aperol|vermouth|wermut)\b/;
const ALCOHOL_CATEGORY = /\balkohol|alkohole|trunki|spirytus|nalewki|piwa rzemieslnicze|wina i/;
/** Words that make an alcohol word harmless: it is a glass, a gadget, a book, a care product. */
const ACCESSORY = /kieliszk|karafk|korkociag|otwieracz|chlodziark|dekanter|szklank|szklo|kufel|kubek|stojak|pojemnik|gadzet|akcesori|nalewak|lodowk|ksiazk|poradnik|szafa|regal|zestaw do wina|do wina|do piwa|do whisky|do drinkow|swieca|mydlo|szampon|zapach|perfum|woda toaletowa|brelok|puzzle|gra\b|koszulk|plakat|obraz|magnes|naklejk|bezalkoholow|0%|0,0%/;

export type RestrictedHit = Restricted | null;

/** Looks at the product name and the shop's category path. Returns what kind of restricted item it is, or null. */
export function restrictedKind(name: string, categoryPath: string | null): RestrictedHit {
  const nameText = normalizeForMatching(name);
  const text = `${nameText} | ${normalizeForMatching(categoryPath ?? "")}`;
  if (ADULT.test(text)) return "adult";
  if (TOBACCO.test(text)) return "tobacco";
  if (WEAPON.test(text)) return "weapon";
  const drink = ALCOHOL_DRINK.test(nameText) || ALCOHOL_CATEGORY.test(text);
  if (drink && !ACCESSORY.test(text)) return "alcohol";
  return null;
}

export type ProductDraft = {
  name: string;
  pricePln: number | null;
  currency: string | null;
  available: boolean;
  categoryPath: string | null;
};

/** The crawler's keep-or-reject decision for one parsed product. Null = keep. */
export function rejectReason(product: ProductDraft): RejectReason | null {
  if (product.pricePln === null || !(product.pricePln > 0)) return "no_price";
  if (product.currency !== null && product.currency.toUpperCase() !== "PLN") return "currency";
  if (!product.available) return "unavailable";
  if (product.pricePln > MAX_PRICE_PLN) return "too_expensive";
  if (restrictedKind(product.name, product.categoryPath) !== null) return "restricted";
  return null;
}
