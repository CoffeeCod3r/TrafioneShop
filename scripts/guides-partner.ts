/**
 * Gift guides (/poradniki/...) from the partner catalog, with NO AI: for every guide the free algorithm's ranking
 * (lib/recommend/score.ts, the commission never enters it) is run on the guide's own brief (recipient, budget,
 * interests). Partner products (WebePartners / Awin feeds) that keep the guide's topic take the places: an interest
 * match in the budget band (levels 1-3) on the guide's FIRST interest, never a product for children.
 * Products the guide already has fill the rest, so a guide is never emptier than before. Guides about experiences
 * keep their list (the partner feeds sell things, not experiences). A guide gets a new list only when it ends with
 * at least GUIDE_PRODUCTS_MIN products.
 *
 *   npm run guides:partner                 all guides, writes guide_products
 *   npm run guides:partner -- --dry-run    print the lists, write nothing   (PowerShell: $env:DRY_RUN = "1")
 *
 * Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (REAL_DB=true). When NEXT_PUBLIC_SITE_URL is a public
 * address and CRON_SECRET is set, it finally asks the site to refresh the cached guide pages.
 */
export {};
process.env.REAL_DB ??= "true";

const dryRun = process.argv.includes("--dry-run") || process.env.DRY_RUN === "1";

const { GUIDES, GUIDE_PRODUCTS_MIN, GUIDE_PRODUCTS_TARGET } = await import("../lib/guides/data.ts");
const { band, BAND_WIDE, pickDiverse, rankPool, reasonFor, wantedFromQuiz } = await import("../lib/recommend/score.ts");
const { affiliateNetworkDomains } = await import("../lib/outbound.ts");
const { KIDS } = await import("../lib/feeds/curation.ts");
const { getRepos } = await import("../lib/services/db.ts");

const PARTNER_NETWORKS = new Set(["webepartners", "awin"]);
const TOPIC_MAX_LEVEL = 3;

const repos = getRepos();
let changed = 0;
for (const guide of GUIDES) {
  const { answers } = guide.search;
  if (answers.giftType === "experience") {
    console.log(`
${guide.slug}: poradnik o przeżyciach, lista bez zmian`);
    continue;
  }
  const wanted = wantedFromQuiz(answers);
  const [mainInterest] = answers.interests;
  const wide = band(answers.budget, BAND_WIDE);
  const rows = await repos.products.recommendPool({
    minPrice: wide.min,
    maxPrice: Math.min(wide.max, answers.budget),
    networkDomains: affiliateNetworkDomains(),
    limit: 3000,
    tags: wanted.interests,
    recipient: answers.recipient,
  });
  const partner = rankPool(rows, wanted, `guide:${guide.slug}`).filter(
    (item) =>
      PARTNER_NETWORKS.has(item.row.network) &&
      item.level <= TOPIC_MAX_LEVEL &&
      item.row.price_pln <= answers.budget &&
      (item.matched.interests as string[]).includes(mainInterest) &&
      !KIDS.test(item.row.name),
  );
  const picks = pickDiverse(partner, GUIDE_PRODUCTS_TARGET, 2, 3);

  const current = await repos.guides.listProducts(guide.slug);
  const list: { product_id: string; reason: string; name: string; partner: boolean }[] = picks.map((item) => ({
    product_id: item.row.id,
    reason: reasonFor(item, wanted),
    name: item.row.name,
    partner: true,
  }));
  for (const old of current) {
    if (list.length >= GUIDE_PRODUCTS_TARGET) break;
    if (list.some((entry) => entry.product_id === old.product.id)) continue;
    list.push({ product_id: old.product.id, reason: old.reason, name: old.product.name, partner: PARTNER_NETWORKS.has(old.product.network) });
  }

  const partners = list.filter((entry) => entry.partner).length;
  console.log(`\n${guide.slug}: ${partners} partnerskich + ${list.length - partners} dotychczasowych (było ${current.length})`);
  for (const entry of list) console.log(`  ${entry.partner ? "P" : "-"} ${entry.name.slice(0, 80)}`);

  if (list.length < GUIDE_PRODUCTS_MIN) {
    console.log(`  za mało produktów (${list.length} < ${GUIDE_PRODUCTS_MIN}): lista bez zmian`);
    continue;
  }
  if (!dryRun) {
    await repos.guides.replaceProducts(
      guide.slug,
      list.map((entry, index) => ({ product_id: entry.product_id, position: index + 1, reason: entry.reason })),
    );
    changed++;
  }
}

console.log(`\n${dryRun ? "[dry-run] nic nie zapisano" : `Zapisano ${changed} poradników`}.`);

if (!dryRun && changed > 0) {
  const site = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "");
  const secret = process.env.CRON_SECRET;
  if (!site || !secret || /localhost|127\.0\.0\.1/.test(site)) {
    console.log("Pomijam odświeżenie cache poradników (brak publicznego NEXT_PUBLIC_SITE_URL lub CRON_SECRET).");
  } else {
    try {
      const response = await fetch(`${site}/api/revalidate-guides`, { method: "POST", headers: { "x-internal-secret": secret }, signal: AbortSignal.timeout(30_000) });
      console.log(response.ok ? "Cache poradników odświeżony." : `Odświeżenie cache nie powiodło się (HTTP ${response.status}).`);
    } catch {
      console.log("Odświeżenie cache nie powiodło się; strony odświeżą się same w ciągu tygodnia.");
    }
  }
}
