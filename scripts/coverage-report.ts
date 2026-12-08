/**
 * Coverage report of the crawled catalog: interest x budget (do 50, 50-100, 100-200) x recipient, and
 * children: age group x budget.
 * Targets: >= 3 shops per interest, >= 8 products per cell, >= 1500 active products. Prints the gaps and PROPOSES shops
 * for interests without coverage; it never adds a shop itself. Real database.
 *
 *   npm run coverage:report
 */
export {};
process.env.REAL_DB ??= "true";
process.env.NEXT_PUBLIC_SUPABASE_URL ||= process.env.SUPABASE_URL;

const { CHILD_SHOP_CANDIDATES, CORE_INTERESTS, SHOP_CANDIDATES, SHOP_SEEDS } = await import("../seeds/shops.ts");
const { computeChildCoverage, computeCoverageMatrix, formatChildCoverage, formatCoverageReport, proposeShops } = await import("../lib/catalog/coverage.ts");
const { appendStepSummary } = await import("../lib/crawl/summary.ts");
const { getRepos } = await import("../lib/services/db.ts");

const started = Date.now();
const repos = getRepos();
const run = await repos.crawl.createRun("coverage");
const [products, shops] = await Promise.all([repos.crawl.listForCoverage(), repos.crawl.listShops()]);
const report = computeCoverageMatrix(products, CORE_INTERESTS, Date.now());
const known = new Set([...SHOP_SEEDS.map((seed) => seed.domain), ...shops.map((shop) => shop.domain)]);
const proposals = proposeShops(report, SHOP_CANDIDATES, known);
const childCells = computeChildCoverage(products, Date.now());
const text = `${formatCoverageReport(report, proposals)}\n\n${formatChildCoverage(childCells, CHILD_SHOP_CANDIDATES, known)}`;
console.log(text);
appendStepSummary(`## Pokrycie katalogu\n\n${text}`);
await repos.crawl.finishRun(run.id, {
  status: "completed",
  minutes: Math.round(((Date.now() - started) / 60000) * 100) / 100,
  details: {
    totalActive: report.totalActive,
    uncoveredInterests: report.uncoveredInterests,
    unhealthyCells: report.cells.filter((cell) => !cell.healthy).length,
    proposals,
    childCells,
  },
});
