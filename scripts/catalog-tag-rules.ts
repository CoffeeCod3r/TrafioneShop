/**
 * Tags crawled products with rules, ZERO AI (lib/catalog/tag-rules.ts). Real database (needs the Supabase keys).
 *
 *   npm run catalog:tag:rules                 products never tagged, or pending
 *   npm run catalog:tag:rules -- --all        every crawled product again (after editing the category map)
 *   npm run catalog:tag:rules -- --dry-run    print the report, write nothing
 */
export {};
process.env.REAL_DB ??= "true";
process.env.NEXT_PUBLIC_SUPABASE_URL ||= process.env.SUPABASE_URL;

const args = process.argv.slice(2);
const all = args.includes("--all") || process.env.ALL === "1";
const dryRun = args.includes("--dry-run") || process.env.DRY_RUN === "1";
const limitIndex = args.indexOf("--limit");
const limit = limitIndex >= 0 ? Number(args[limitIndex + 1]) : process.env.LIMIT ? Number(process.env.LIMIT) : undefined;

const { buildTagReport, formatTagReport, tagCrawledProduct } = await import("../lib/catalog/tag-rules.ts");
const { appendStepSummary } = await import("../lib/crawl/summary.ts");
const { getRepos } = await import("../lib/services/db.ts");

const started = Date.now();
const repos = getRepos();
const run = dryRun ? null : await repos.crawl.createRun("tag");
const products = await repos.crawl.listForRuleTagging({ all, limit: limit && limit > 0 ? limit : undefined });
const nowIso = new Date().toISOString();
const results = products.map((product) => tagCrawledProduct(product, nowIso));
const report = buildTagReport(results);
console.log(formatTagReport(report));
appendStepSummary(`## Tagowanie regułami\n\n${formatTagReport(report)}`);
if (!dryRun) {
  await repos.crawl.saveRuleTags(results.map((result) => result.patch));
  await repos.crawl.finishRun(run!.id, {
    status: "completed",
    updated: results.length,
    minutes: Math.round(((Date.now() - started) / 60000) * 100) / 100,
    details: { tagged: report.tagged, pending: report.pending, topUnassigned: report.topUnassigned },
  });
  console.log(`Zapisano ${results.length} produktów.`);
} else {
  console.log("Na próbę: nic nie zapisano.");
}
