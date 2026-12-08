/**
 * Tests of saving a result by e-mail and PDF (no network, no database, nothing is sent):
 *
 *   npm run test:save
 */
import { existsSync } from "node:fs";
import path from "node:path";

const { buildSavedResult } = await import("../lib/save/content.ts");
const { resultsEmail } = await import("../lib/save/email.ts");
const { sendResults, SENDS_PER_RESULT } = await import("../lib/save/send.ts");
type ResultView = import("../lib/results.ts").ResultView;
type SendDeps = import("../lib/save/send.ts").SendDeps;
type EmailMessage = import("../lib/services/email.ts").EmailMessage;

let failures = 0;
function check(condition: boolean, text: string): void {
  console.log(`  ${condition ? "OK  " : "FAIL"}  ${text}`);
  if (!condition) failures++;
}

const SITE = "https://prezentoskop.pl";
const RESULT = "11111111-1111-4111-8111-111111111111";

function product(index: number, network: string, imageUrl: string | null) {
  return {
    id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    name: index === 1 ? 'Kubek <script>"x"</script>' : `Produkt ${index}`,
    price_pln: 49.9,
    merchant: `sklep${index}.pl`,
    image_url: imageUrl,
    affiliate_url: `https://sklep${index}.pl/produkt`,
    in_stock: true,
    category: "dom",
    checked_at: null,
    network,
    affiliate: network !== "direct",
    reason: "Bo lubi kawę",
    replaces: null,
  };
}

function view(patch: Partial<ResultView["result"]> = {}): ResultView {
  return {
    result: {
      id: RESULT,
      created_at: "2026-12-08T10:00:00Z",
      recipient: "girlfriend",
      style_profile: "PROFIL-STYLU-NIE-WYSYŁAĆ",
      tags: [],
      ref_code: "ABC2345",
      budget_pln: 100,
      paid_status: "none",
      price_variant: null,
      pick_summary: null,
      search_status: "ready",
      free_source: "algo",
      webPicks: null,
      dedications: null,
      ...patch,
    },
    products: [
      product(1, "awin", "https://feed.example/1.jpg"),
      product(2, "direct", "https://shop-photo.example/2.jpg"),
      product(3, "webepartners", null),
      product(4, "direct", null),
      product(5, "direct", null),
    ],
  };
}

const webPicks = Array.from({ length: 10 }, (_, index) => ({
  title: `Płatny ${index}`,
  url: `https://sklep.pl/p${index}`,
  outboundUrl: `https://sklep.pl/p${index}`,
  shopDomain: "sklep.pl",
  shopName: null,
  pricePln: 80,
  imageUrl: "https://shop-photo.example/paid.jpg",
  reason: "Pasuje do stylu",
  checkedAt: "2026-12-08T10:00:00Z",
  category: "gry",
}));
const paidView = view({ paid_status: "ready", webPicks, dedications: ["Dedykacja pierwsza", "Dedykacja druga", "Dedykacja trzecia"] });

const operator = { name: "Operator", address: "Adres 1", contactEmail: "kontakt@prezentoskop.pl", siteUrl: SITE };

function hrefs(html: string): string[] {
  return [...html.matchAll(/href="([^"]+)"/g)].map((match) => match[1].replace(/&#38;/g, "&"));
}

console.log("Links and pictures");
for (const channel of ["email", "pdf"] as const) {
  const free = buildSavedResult(view(), channel, SITE);
  check(free.items.every((item) => item.href.startsWith(`${SITE}/go/00000000-`) && item.href.includes(`r=${RESULT}`)), `${channel}: free links go through /go/[id]`);
  check(free.items.every((item) => item.href.includes(`utm_source=${channel}&utm_campaign=results`)), `${channel}: utm_source=${channel}`);
  const paid = buildSavedResult(paidView, channel, SITE);
  check(paid.items.length === 10 && paid.items.every((item, i) => item.href === `${SITE}/go/w/${RESULT}/${i}?utm_source=${channel}&utm_campaign=results`), `${channel}: 10 paid links through /go/w`);
  check(paid.dedications.length === 3, `${channel}: 3 dedications for a paid result`);
}
const content = buildSavedResult(view(), "email", SITE);
check(content.items[0].imageUrl === "https://feed.example/1.jpg", "a partner feed photo is used");
check(content.items[1].imageUrl === `${SITE}/illustrations/png/dom.png`, "a shop photo of a 'direct' product is never used");
check(buildSavedResult(paidView, "email", SITE).items.every((item) => item.imageUrl.startsWith(`${SITE}/illustrations/png/`)), "paid picks use illustrations only");
for (const name of ["dom", "ogrod", "kuchnia", "jedzenie", "ksiazki", "gry", "elektronika", "sport", "moda", "uroda", "hobby", "podroze", "prezent"]) {
  if (!existsSync(path.join("public", "illustrations", "png", `${name}.png`))) check(false, `missing PNG illustration ${name}`);
}
check(content.recipient === "Partner / partnerka", "an old recipient code is shown with today's label");

console.log("Message");
const message = resultsEmail({ to: "a@example.com", content: buildSavedResult(paidView, "email", SITE), operator });
const links = hrefs(message.html ?? "");
check(links.every((link) => link.startsWith(`${SITE}/go/`) || link.startsWith(`${SITE}/wynik/`) || link === `${SITE}/prywatnosc`), "every link in the HTML is ours (no direct shop link)");
check(!message.html?.includes("https://sklep") && !message.text.includes("https://sklep"), "no shop address anywhere in the message");
check(message.subject === "Twoje propozycje prezentów dla: Partner / partnerka", "subject names the recipient");
check(!message.html?.includes("PROFIL-STYLU") && !message.text.includes("PROFIL-STYLU"), "no style profile in the message");
check(!message.headers, "no unsubscribe headers without a sign-up");
check(!resultsEmail({ to: "a@example.com", content, operator }).html?.includes("<script>"), "product names are escaped");

console.log("Sending");
function fakes() {
  const sent: EmailMessage[] = [];
  const writes: { call: string; value: unknown }[] = [];
  const logs: string[] = [];
  const counters = new Map<string, number>();
  const deps: SendDeps = {
    getView: async () => view(),
    consume: async (key, windowStart, limit) => {
      const id = `${key}|${windowStart}`;
      const next = (counters.get(id) ?? 0) + 1;
      counters.set(id, next);
      return next <= limit;
    },
    subscribers: {
      getByEmail: async () => {
        writes.push({ call: "get", value: null });
        return null;
      },
      upsertByEmail: async (row) => void writes.push({ call: "upsert", value: row }),
      updateByEmail: async (email) => void writes.push({ call: "update", value: email }),
    },
    send: async (mail) => void sent.push(mail),
    reminderLinks: () => ({ confirmUrl: `${SITE}/zapis/potwierdz?token=c`, unsubscribeUrl: `${SITE}/wypisz?token=u`, oneClickUrl: `${SITE}/api/unsubscribe?token=u` }),
    reminderOccasions: ["birthdays"],
    operator,
    log: (event, details) => void logs.push(`${event} ${JSON.stringify(details)}`),
    hash: (value) => `hash-${value.length}`,
    now: new Date("2026-12-08T10:15:00Z"),
  };
  return { deps, sent, writes, logs };
}

const email = "osoba@example.com";
{
  const { deps, sent, writes, logs } = fakes();
  const outcome = await sendResults({ resultId: RESULT, email, remind: false, ip: "1.2.3.4" }, deps);
  check(outcome.ok && sent.length === 1 && sent[0].to === email, "the message is sent");
  check(writes.length === 0, "without the checkbox the address is not stored (no subscriber read or write)");
  check(logs.length > 0 && !logs.join().includes(email), "logs carry only a hash of the address");
}
{
  const { deps, sent, writes } = fakes();
  await sendResults({ resultId: RESULT, email, remind: true, ip: "1.2.3.4" }, deps);
  const row = writes.find((write) => write.call === "upsert")?.value as { source: string; confirmed_at: null; consent_at: string } | undefined;
  check(row?.source === "results_email" && row.confirmed_at === null && row.consent_at === "2026-12-08T10:15:00.000Z", "with the checkbox: sign-up with date and source, not yet confirmed");
  check(Boolean(sent[0].headers?.["List-Unsubscribe"]) && Boolean(sent[0].html?.includes("/wypisz?token=u")) && Boolean(sent[0].html?.includes("/zapis/potwierdz?token=c")), "with the checkbox: confirm and unsubscribe links");
}
{
  const { deps, sent } = fakes();
  const outcomes = [];
  for (let i = 0; i < 5; i++) outcomes.push(await sendResults({ resultId: RESULT, email, remind: false, ip: `ip-${"x".repeat(i)}` }, deps));
  check(sent.length === SENDS_PER_RESULT && outcomes[3].ok === false && outcomes[3].reason === "result_limit", "at most 3 sends per result");
}
{
  const { deps, sent } = fakes();
  const outcomes = [];
  for (let i = 0; i < 6; i++) outcomes.push(await sendResults({ resultId: `${RESULT.slice(0, -1)}${i}`, email, remind: false, ip: "1.2.3.4" }, deps));
  check(sent.length === 5 && outcomes[5].ok === false && outcomes[5].reason === "ip_limit", "at most 5 sends per IP per hour");
}
{
  const { deps, sent, writes } = fakes();
  deps.getView = async () => null;
  const outcome = await sendResults({ resultId: RESULT, email, remind: true, ip: "1.2.3.4" }, deps);
  check(!outcome.ok && sent.length === 0 && writes.length === 0, "an unknown result sends and stores nothing");
}

console.log(failures ? `\n${failures} test(s) failed.` : "\nAll save tests passed.");
process.exit(failures ? 1 : 0);
