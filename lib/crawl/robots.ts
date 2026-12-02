/**
 * robots.txt for the crawler: rules (RFC 9309 subset, shared with the link check), Crawl-delay and Sitemap lines.
 * Portable (only a relative import).
 */
import { parseRobots } from "../catalog-check/robots.ts";

export const CRAWL_USER_AGENT = "PrezentoskopBot (+https://prezentoskop.pl/kontakt)";
/** The product token robots.txt files can address. */
export const CRAWL_TOKEN = "PrezentoskopBot";
/** Longest Crawl-delay we honour; a shop asking for more is left alone for the run. */
export const MAX_CRAWL_DELAY_SEC = 30;

export type CrawlRobots = {
  isAllowed(pathAndQuery: string): boolean;
  /** Seconds between requests asked for our agent (or "*"); null when none. */
  crawlDelaySec: number | null;
  sitemaps: string[];
};

export const ROBOTS_ALLOW_ALL: CrawlRobots = { isAllowed: () => true, crawlDelaySec: null, sitemaps: [] };

export function parseCrawlRobots(text: string): CrawlRobots {
  const rules = parseRobots(text, CRAWL_TOKEN);
  const token = CRAWL_TOKEN.toLowerCase();
  const sitemaps: string[] = [];
  const groups: { agents: string[]; delay: number | null }[] = [];
  let current: { agents: string[]; delay: number | null } | null = null;
  let lastWasAgent = false;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    const separator = line.indexOf(":");
    if (separator === -1) continue;
    const field = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim();
    if (field === "sitemap") {
      if (/^https?:\/\//i.test(value)) sitemaps.push(value);
      continue;
    }
    if (field === "user-agent") {
      if (!current || !lastWasAgent) {
        current = { agents: [], delay: null };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (field === "crawl-delay" && current) {
      const seconds = Number(value);
      if (Number.isFinite(seconds) && seconds >= 0) current.delay = seconds;
    }
  }
  const specific = groups.filter((group) => group.agents.some((name) => name !== "*" && token.includes(name)));
  const chosen = specific.length > 0 ? specific : groups.filter((group) => group.agents.includes("*"));
  const delays = chosen.map((group) => group.delay).filter((delay): delay is number => delay !== null);
  return {
    isAllowed: (path) => rules.isAllowed(path),
    crawlDelaySec: delays.length > 0 ? Math.max(...delays) : null,
    sitemaps: [...new Set(sitemaps)],
  };
}

/** The whole site is closed to us (a rule disallows the home page and an ordinary product path). */
export function forbidsCrawling(robots: CrawlRobots, sampleProductPath = "/produkt/1"): boolean {
  return !robots.isAllowed("/") && !robots.isAllowed(sampleProductPath);
}

/** Milliseconds between two requests to this shop: at least 1 s, or its Crawl-delay when that is longer. */
export function requestIntervalMs(robots: CrawlRobots, baseMs = 1000): number {
  return Math.max(baseMs, Math.round((robots.crawlDelaySec ?? 0) * 1000));
}
