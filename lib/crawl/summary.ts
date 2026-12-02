/**
 * Run summaries for GitHub Actions (GITHUB_STEP_SUMMARY): short lines, readable on a phone (no wide tables).
 * Portable except appendStepSummary (Node fs).
 */
import { appendFileSync } from "node:fs";

import type { CrawlSummary } from "./run.ts";

const REASON_LABELS: Record<string, string> = {
  no_price: "brak ceny",
  currency: "waluta inna niż PLN",
  unavailable: "niedostępne",
  too_expensive: "cena > 1000 zł",
  restricted: "alkohol / tytoń / broń / dla dorosłych",
  no_product_data: "brak danych produktu",
  not_html: "nie strona produktu",
  gone: "strona nie istnieje",
  duplicate: "duplikat",
  robots: "zabronione w robots.txt",
};

export const reasonLabel = (reason: string): string => REASON_LABELS[reason] ?? reason;

export function formatCrawlSummary(summary: CrawlSummary, minutes: number): string {
  const lines = [
    "## Crawl katalogu",
    "",
    `- ✅ Dodane produkty: **${summary.added}**`,
    `- 🔄 Zaktualizowane: **${summary.updated}**`,
    `- 🚫 Odrzucone: **${summary.rejected}**`,
    `- 🛒 Sklepy: ${summary.shops.length} (zapytań: ${summary.requests})`,
    `- ⏱ Zużyte minuty: **${minutes.toFixed(1)}**`,
  ];
  const reasons = Object.entries(summary.rejectedByReason).sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0));
  if (reasons.length > 0) {
    lines.push("", "**Powody odrzuceń**", ...reasons.map(([reason, count]) => `- ${reasonLabel(reason)}: ${count}`));
  }
  if (summary.shopsWithErrors.length > 0) {
    lines.push("", "**Sklepy z błędami**", ...summary.shopsWithErrors.map((shop) => `- ${shop.domain}: ${shop.error}`));
  }
  if (summary.skippedForTime.length > 0) {
    lines.push("", `**Pominięte (brak czasu, następny przebieg): ${summary.skippedForTime.length}**`);
  }
  return lines.join("\n");
}

/** Appends Markdown to the job summary when running in GitHub Actions; does nothing elsewhere. */
export function appendStepSummary(markdown: string): void {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (!file) return;
  try {
    appendFileSync(file, `${markdown}\n\n`);
  } catch {
    // The summary is a convenience, never a reason to fail the job.
  }
}
