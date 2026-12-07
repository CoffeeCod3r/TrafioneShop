/**
 * Tests of /api/feedback for free and paid results (demo database in a temp file, demo AI; no network):
 *   npm run test:feedback
 * A product of the paid list -> 204, a product outside the result -> 404, the dedication vote -> 204 (one per
 * result), source free/paid, is_test in demo mode, paid picks without a stored product id still ratable.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.DEMO_DB_PATH = path.join(mkdtempSync(path.join(tmpdir(), "test-feedback-")), "demo-db.json");
process.env.MOCK_MODE = "true";
delete process.env.PAID_WEB_SEARCH;

const { POST } = await import("../app/api/feedback/route.ts");
const { getRepos } = await import("../lib/services/db.ts");
const { dispatchSearch, paidSearchJob } = await import("../lib/search/job.ts");
const { getResultView } = await import("../lib/results.ts");
const { getLearningStats } = await import("../lib/admin/learning.ts");
type Json = import("../lib/db.ts").Json;
type WebPick = import("../lib/paid/schema.ts").WebPick;

let failed = 0;
function check(ok: boolean, label: string) {
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${label}`);
  if (!ok) failed++;
}

const repos = getRepos();
const post = async (body: Record<string, unknown>) =>
  (await POST(new Request("http://localhost:3000/api/feedback", { method: "POST", headers: { "content-type": "application/json", "x-real-ip": "10.0.0.1" }, body: JSON.stringify(body) }))).status;
const votes = async () => repos.feedback.listSince("2000-01-01T00:00:00Z");

const catalog = await repos.products.recommendPool({ minPrice: 0, maxPrice: 500, networkDomains: [], limit: 3000 });
const answers = { recipient: "mom", budget: 200, occasion: "birthday", interests: ["kawa", "książki", "gotowanie"], lifestyle: "homebody", giftType: "thing" };
const free = catalog.slice(0, 5).map((row) => row.id);
const outside = catalog.slice(-1)[0].id;
const result = await repos.results.create({ answers: answers as unknown as Json, recipient: "mom", budget_pln: 200, product_ids: free, paid_status: "none", search_status: "ready", ref_code: "TESTFB1" });

console.log("\nDarmowa lista");
check((await post({ resultId: result.id, productId: free[0], vote: "up" })) === 204, "produkt z darmowej listy -> 204");
check((await post({ resultId: result.id, productId: outside, vote: "up" })) === 404, "produkt spoza wyniku -> 404");
check((await post({ kind: "dedication", resultId: result.id, vote: "up" })) === 404, "dedykacje przed płatnym wyszukiwaniem -> 404");

console.log("\nPłatna lista (wyszukiwanie demo)");
await repos.results.update(result.id, { paid_status: "searching" });
await dispatchSearch(paidSearchJob(result.id, "demo-purchase"));
const view = await getResultView(result.id);
const picks = view?.result.webPicks ?? [];
check(view?.result.paid_status === "ready" && picks.length === 10, `płatny wynik gotowy, 10 produktów (${picks.length})`);
check(picks.every((pick) => !!pick.productId), "każdy płatny produkt ma identyfikator (przyciski ocen)");
const paid = picks[0].productId as string;
check((await post({ resultId: result.id, productId: paid, vote: "down", reason: "not_their_style" })) === 204, "produkt z płatnej listy -> 204");
check((await post({ resultId: result.id, productId: outside, vote: "down" })) === 404, "produkt spoza wyniku -> nadal 404");

console.log("\nStare wyniki bez identyfikatora w web_picks");
const stored = (await repos.results.getById(result.id))!.web_picks as unknown as WebPick[];
await repos.results.update(result.id, { web_picks: stored.map((pick) => ({ ...pick, productId: undefined })) as unknown as Json });
check(((await getResultView(result.id))?.result.webPicks ?? []).every((pick) => !!pick.productId), "identyfikator odnaleziony po adresie produktu");
check((await post({ resultId: result.id, productId: picks[1].productId as string, vote: "up" })) === 204, "ocena -> 204");

console.log("\nDedykacje");
check((await post({ kind: "dedication", resultId: result.id, vote: "up" })) === 204, "ocena dedykacji -> 204");
check((await post({ kind: "dedication", resultId: result.id, vote: "down" })) === 204, "zmiana oceny -> 204");
check((await post({ kind: "dedication", resultId: result.id, vote: "meh" })) === 400, "zły głos -> 400");

console.log("\nZapis");
const rows = await votes();
const dedication = rows.filter((row) => row.kind === "dedication");
check(dedication.length === 1 && dedication[0].product_id === null && dedication[0].vote === -1, "jedna ocena dedykacji na wynik, bez product_id");
check(rows.find((row) => row.product_id === free[0])?.source === "free" && rows.find((row) => row.product_id === paid)?.source === "paid", "source = free / paid");
check(rows.find((row) => row.product_id === paid)?.reason === "not_their_style", "powód zapisany");
check(rows.length === 4 && rows.every((row) => row.is_test), "tryb demo: wszystkie oceny z is_test");
const stats = await getLearningStats("2000-01-01T00:00:00Z");
check(stats.feedback.free.up === 0 && stats.feedback.paid.up === 0 && stats.dedications.down === 0, "kafelki w /admin nie liczą ruchu testowego");

if (failed > 0) {
  console.error(`\n${failed} testów nie przeszło.`);
  process.exit(1);
}
console.log("\nWszystkie testy przeszły.");
