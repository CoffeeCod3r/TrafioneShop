/**
 * Copies seeds/shops.ts into allowed_shops (new shops start inactive until `npm run shops:probe` approves them).
 * Uses the REAL database (needs NEXT_PUBLIC_SUPABASE_URL / SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY).
 *   npm run shops:seed            copy
 *   npm run shops:seed -- --check only validate the list (no database)
 */
export {};
process.env.REAL_DB ??= "true";
process.env.NEXT_PUBLIC_SUPABASE_URL ||= process.env.SUPABASE_URL;

const { SHOP_SEEDS, validateSeeds } = await import("../seeds/shops.ts");
const problems = validateSeeds();
if (problems.length > 0) {
  console.error(`Lista sklepów ma błędy:\n- ${problems.join("\n- ")}`);
  process.exit(1);
}
if (process.argv.includes("--check")) {
  console.log(`Lista sklepów jest poprawna: ${SHOP_SEEDS.length} sklepów.`);
  process.exit(0);
}
const { getRepos } = await import("../lib/services/db.ts");
const result = await getRepos().crawl.syncShopSeeds(SHOP_SEEDS);
console.log(`Sklepy: dodane ${result.inserted}, zaktualizowane ${result.updated}.`);
