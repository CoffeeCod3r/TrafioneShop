/**
 * Coverage of the crawled catalog: interest x budget band x recipient.
 * Targets: >= 3 shops per interest, >= 8 products per cell, >= 1500 active products in total.
 * `npm run coverage:report` prints the gaps and PROPOSES shops for uncovered interests (it never adds one itself).
 * Pure functions: the products come from CrawlRepo.listForCoverage(). Shared with Node scripts (relative imports).
 */
import { freshDaysFor } from "../catalog-build/coverage.ts";
import { AGE_GROUPS } from "../quiz/family.ts";
import { isSafeForChild } from "../recommend/child-safety.ts";
import type { CoverageProductRow } from "../services/db.ts";

export const COVERAGE_MIN_SHOPS = 3;
export const COVERAGE_MIN_CELL = 8;
export const COVERAGE_MIN_TOTAL = 1500;

export const COVERAGE_BANDS = [
  { band: "do 50", min: 0, max: 50 },
  { band: "50-100", min: 50, max: 100 },
  { band: "100-200", min: 100, max: 200 },
] as const;
export const COVERAGE_RECIPIENTS = ["dad", "mom", "girlfriend", "boyfriend", "friend", "boss", "grandparent"] as const;

export type CoverageCell = { interest: string; band: string; recipient: string; products: number; healthy: boolean };
export type InterestCoverage = {
  interest: string;
  shops: string[];
  products: number;
  unhealthyCells: number;
  /** The weakest cells (fewest products first). */
  worstCells: CoverageCell[];
  enoughShops: boolean;
};
export type CoverageReport = {
  totalActive: number;
  totalOk: boolean;
  cells: CoverageCell[];
  perInterest: InterestCoverage[];
  /** Interests with fewer than 3 shops. */
  uncoveredInterests: string[];
};

/** Active products whose last check is still valid. */
export function freshActive(products: readonly CoverageProductRow[], nowMs: number): CoverageProductRow[] {
  return products.filter(
    (product) =>
      product.status === "active" &&
      product.last_check_at !== null &&
      nowMs - Date.parse(product.last_check_at) < freshDaysFor(product.network) * 86_400_000,
  );
}

export function computeCoverageMatrix(products: readonly CoverageProductRow[], interests: readonly string[], nowMs: number): CoverageReport {
  const active = freshActive(products, nowMs);
  const cells: CoverageCell[] = [];
  const perInterest: InterestCoverage[] = [];
  for (const interest of interests) {
    const withInterest = active.filter((product) => product.tags.includes(interest));
    const own: CoverageCell[] = [];
    for (const band of COVERAGE_BANDS) {
      const inBand = withInterest.filter((product) => product.price_pln > band.min && product.price_pln <= band.max);
      for (const recipient of COVERAGE_RECIPIENTS) {
        const count = inBand.filter((product) => !product.recipients?.length || product.recipients.includes(recipient)).length;
        own.push({ interest, band: band.band, recipient, products: count, healthy: count >= COVERAGE_MIN_CELL });
      }
    }
    cells.push(...own);
    const shops = [...new Set(withInterest.map((product) => product.shop_domain ?? product.merchant))].sort();
    perInterest.push({
      interest,
      shops,
      products: withInterest.length,
      unhealthyCells: own.filter((cell) => !cell.healthy).length,
      worstCells: [...own].sort((a, b) => a.products - b.products).slice(0, 3),
      enoughShops: shops.length >= COVERAGE_MIN_SHOPS,
    });
  }
  return {
    totalActive: active.length,
    totalOk: active.length >= COVERAGE_MIN_TOTAL,
    cells,
    perInterest,
    uncoveredInterests: perInterest.filter((row) => !row.enoughShops).map((row) => row.interest),
  };
}

export type ChildCoverageCell = { ageGroup: string; band: string; products: number; shops: number; healthy: boolean };

/** Gifts for children: age group x budget band, counting only products the child safety filter would let through. */
export function computeChildCoverage(products: readonly CoverageProductRow[], nowMs: number): ChildCoverageCell[] {
  const active = freshActive(products, nowMs);
  return AGE_GROUPS.filter((group) => group.recipient === "child").flatMap((group) => {
    const safe = active.filter((product) => isSafeForChild(product, group.age, { requireEvidence: true }));
    return COVERAGE_BANDS.map((band) => {
      const inBand = safe.filter((product) => product.price_pln > band.min && product.price_pln <= band.max);
      return {
        ageGroup: group.value,
        band: band.band,
        products: inBand.length,
        shops: new Set(inBand.map((product) => product.shop_domain ?? product.merchant)).size,
        healthy: inBand.length >= COVERAGE_MIN_CELL,
      };
    });
  });
}

export function formatChildCoverage(
  cells: readonly ChildCoverageCell[],
  candidates: readonly { domain: string; name: string; note: string }[],
  knownDomains: ReadonlySet<string>,
): string {
  const lines = [`Dzieci: wiek × budżet (cel ≥ ${COVERAGE_MIN_CELL} bezpiecznych produktów w komórce)`, "", "Wiek | budżet | produkty | sklepy"];
  for (const cell of cells) lines.push(`${cell.healthy ? "✅" : "❌"} ${cell.ageGroup} | ${cell.band} | ${cell.products} | ${cell.shops}`);
  if (cells.some((cell) => !cell.healthy)) {
    lines.push("", "Sklepy do rozważenia dla słabych komórek (nic nie dopisano samo, przed dodaniem sprawdź je przez shops:probe):");
    for (const shop of candidates) {
      lines.push(`- ${shop.domain} (${shop.name}): ${shop.note}${knownDomains.has(shop.domain) ? " [jest już na liście sklepów]" : ""}`);
    }
  }
  return lines.join("\n");
}

export type ShopProposal = { interest: string; domain: string; name: string };

/** Shops from the candidate list for the uncovered interests (without those already on our list). Proposals only. */
export function proposeShops(
  report: CoverageReport,
  candidates: Record<string, { domain: string; name: string }[]>,
  knownDomains: ReadonlySet<string>,
  perInterest = 2,
): ShopProposal[] {
  const proposals: ShopProposal[] = [];
  for (const interest of report.uncoveredInterests) {
    const missing = COVERAGE_MIN_SHOPS - (report.perInterest.find((row) => row.interest === interest)?.shops.length ?? 0);
    const fresh = (candidates[interest] ?? []).filter((candidate) => !knownDomains.has(candidate.domain));
    for (const candidate of fresh.slice(0, Math.max(perInterest, missing))) proposals.push({ interest, ...candidate });
  }
  return proposals;
}

export function formatCoverageReport(report: CoverageReport, proposals: readonly ShopProposal[]): string {
  const lines = [
    `Aktywne produkty łącznie: ${report.totalActive} (cel ≥ ${COVERAGE_MIN_TOTAL}) ${report.totalOk ? "✅" : "❌"}`,
    "",
    `Zainteresowanie | sklepy (cel ≥ ${COVERAGE_MIN_SHOPS}) | produkty | słabe komórki (cel ≥ ${COVERAGE_MIN_CELL} w komórce)`,
  ];
  for (const row of report.perInterest) {
    const weak = row.unhealthyCells > 0 ? `${row.unhealthyCells} z ${COVERAGE_BANDS.length * COVERAGE_RECIPIENTS.length}` : "brak";
    lines.push(`${row.enoughShops ? "✅" : "❌"} ${row.interest} | ${row.shops.length} | ${row.products} | ${weak}`);
  }
  const gaps = report.perInterest.filter((row) => row.unhealthyCells > 0).slice(0, 8);
  if (gaps.length > 0) {
    lines.push("", "Braki (najsłabsze komórki zainteresowanie × budżet × odbiorca):");
    for (const row of gaps) lines.push(`- ${row.interest}: ${row.worstCells.map((cell) => `${cell.band} / ${cell.recipient} (${cell.products})`).join(", ")}`);
  }
  if (proposals.length > 0) {
    lines.push("", "Propozycje sklepów do dopisania w seeds/shops.ts (nic nie dopisano samo):");
    for (const proposal of proposals) lines.push(`- ${proposal.interest}: ${proposal.domain} (${proposal.name})`);
  } else if (report.uncoveredInterests.length > 0) {
    lines.push("", `Zainteresowania bez 3 sklepów: ${report.uncoveredInterests.join(", ")} (brak kandydatów na liście, dopisz własnych).`);
  }
  return lines.join("\n");
}
