/**
 * Removes test data from the database without touching real customers' data.
 *
 *   npm run db:cleanup-test                  report only (dry-run, the default): table | rule | rows | 3 ids
 *   npm run db:cleanup-test -- --confirm     delete what the report lists (PowerShell: $env:CONFIRM = "1")
 *
 * Run `npm run db:backup` first. Rules:
 *   purchases   Stripe test sessions (cs_test_, demo_cs_) or is_test. NEVER a live purchase (cs_live_), refunded or
 *               not: sales records are kept for 5 years.
 *   results     is_test, linked to a test purchase, or created before the site went public (LAUNCH_DATE), but never
 *               one linked to a live purchase.
 *   clicks      is_test or a click of a test result.
 *   ai_usage    never deleted (real money was spent, the totals must stay): rows of test results get is_test = true.
 *   products    network = "demo", unless a result of the last 7 days shows it.
 *   subscribers test addresses only (example.com/.org/.net, test@…, …+test@…).
 *   rate_limits windows older than 24 h.
 * With --confirm every table is re-counted right before its delete and the run stops when the count changed.
 * Prints counts and the first 8 characters of ids only: never e-mail addresses or other customer data.
 */
import { createClient } from "@supabase/supabase-js";

const LAUNCH_DATE = "2026-11-27";
const confirm = process.argv.includes("--confirm") || process.env.CONFIRM === "1";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL ?? "";
const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
if (!url || !key) {
  console.error("Brakuje NEXT_PUBLIC_SUPABASE_URL lub SUPABASE_SERVICE_ROLE_KEY.");
  process.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false } });

async function all<T>(table: string, columns: string): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from(table).select(columns).range(from, from + 999);
    if (error) throw new Error(`${table}: błąd odczytu (${error.code ?? "?"})`);
    rows.push(...((data ?? []) as T[]));
    if (!data || data.length < 1000) return rows;
  }
}

type Plan = { table: string; rule: string; ids: string[]; idColumn: string };

async function plan(): Promise<Plan[]> {
  const purchases = await all<{ id: string; result_id: string | null; stripe_session_id: string; is_test: boolean }>("purchases", "id, result_id, stripe_session_id, is_test");
  const live = (p: { stripe_session_id: string }) => p.stripe_session_id.startsWith("cs_live_");
  const testPurchases = purchases.filter((p) => !live(p) && (p.is_test || /^(cs_test_|demo_cs_)/.test(p.stripe_session_id)));
  const liveResults = new Set(purchases.filter(live).map((p) => p.result_id).filter(Boolean));
  const testPurchaseResults = new Set(testPurchases.map((p) => p.result_id).filter(Boolean));

  const results = await all<{ id: string; created_at: string; is_test: boolean }>("results", "id, created_at, is_test");
  const testResults = results.filter(
    (r) => !liveResults.has(r.id) && (r.is_test || testPurchaseResults.has(r.id) || r.created_at < LAUNCH_DATE),
  );
  const testResultIds = new Set(testResults.map((r) => r.id));

  const clicks = await all<{ id: string; result_id: string | null; is_test: boolean }>("clicks", "id, result_id, is_test");
  const testClicks = clicks.filter((c) => c.is_test || (c.result_id && testResultIds.has(c.result_id)));

  const usage = await all<{ id: string; result_id: string | null; is_test: boolean }>("ai_usage", "id, result_id, is_test");
  const usageToFlag = usage.filter((u) => !u.is_test && u.result_id && testResultIds.has(u.result_id));

  const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const recentRows = (await db.from("results").select("product_ids").gte("created_at", weekAgo)).data ?? [];
  const usedRecently = new Set((recentRows as { product_ids: string[] }[]).flatMap((r) => r.product_ids ?? []));
  const demoRows = ((await db.from("products").select("id").eq("network", "demo")).data ?? []) as { id: string }[];
  const demoProducts = demoRows.filter((p) => !usedRecently.has(p.id));

  const subscribers = await all<{ id: string; email: string }>("subscribers", "id, email");
  const testSubscribers = subscribers.filter((s) => /@example\.(com|org|net)$|^test@|\+test@/i.test(s.email));

  const dayAgo = new Date(Date.now() - 86_400_000).toISOString();
  const oldLimits = ((await db.from("rate_limits").select("key").lt("window_start", dayAgo)).data ?? []) as { key: string }[];

  return [
    { table: "clicks", rule: "is_test albo kliknięcie testowego wyniku", ids: testClicks.map((c) => c.id), idColumn: "id" },
    { table: "ai_usage", rule: "wpisy testowych wyników: tylko is_test = true (bez usuwania)", ids: usageToFlag.map((u) => u.id), idColumn: "id" },
    { table: "results", rule: `is_test, testowy zakup albo sprzed ${LAUNCH_DATE} (nigdy z zakupem live)`, ids: testResults.map((r) => r.id), idColumn: "id" },
    { table: "purchases", rule: "sesja cs_test_/demo_cs_ albo is_test (nigdy cs_live_)", ids: testPurchases.map((p) => p.id), idColumn: "id" },
    { table: "products", rule: "network = demo, nieużywane w wynikach z 7 dni", ids: demoProducts.map((p) => p.id), idColumn: "id" },
    { table: "subscribers", rule: "adresy testowe", ids: testSubscribers.map((s) => s.id), idColumn: "id" },
    { table: "rate_limits", rule: "okna starsze niż 24 h", ids: oldLimits.map((l) => l.key), idColumn: "key" },
  ];
}

const steps = await plan();
console.log("tabela | reguła | wierszy | przykładowe id");
for (const step of steps) console.log(`${step.table} | ${step.rule} | ${step.ids.length} | ${step.ids.slice(0, 3).map((id) => id.slice(0, 8)).join(", ") || "-"}`);

if (!confirm) {
  console.log("\nDry-run: nic nie zmieniono. Usunięcie: npm run db:cleanup-test -- --confirm (najpierw npm run db:backup).");
  process.exit(0);
}

// Re-count right before every change: the order follows the foreign keys (clicks -> results -> purchases -> products).
for (const step of steps) {
  if (step.ids.length === 0) continue;
  const again = (await plan()).find((item) => item.table === step.table)!;
  if (again.ids.length !== step.ids.length) {
    console.error(`${step.table}: liczba zmieniła się (${step.ids.length} -> ${again.ids.length}), przerywam.`);
    process.exit(1);
  }
  for (let index = 0; index < step.ids.length; index += 500) {
    const chunk = step.ids.slice(index, index + 500);
    const query =
      step.table === "ai_usage"
        ? db.from("ai_usage").update({ is_test: true }).in("id", chunk)
        : db.from(step.table).delete().in(step.idColumn, chunk);
    const { error } = await query;
    if (error) {
      console.error(`${step.table}: błąd (${error.code ?? "?"}), przerywam.`);
      process.exit(1);
    }
  }
  console.log(`${step.table}: ${step.table === "ai_usage" ? "oznaczono" : "usunięto"} ${step.ids.length}`);
}
console.log("Gotowe.");
