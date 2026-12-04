/**
 * Copy of the main tables to CSV files in backups/ (git-ignored: it holds customer data, never commit it).
 *
 *   npm run db:backup                    backups/<table>-<YYYY-MM-DD-HHmm>.csv for every table below
 *
 * Reads with the service-role key from .env.local (NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY). Prints only
 * table names and row counts, never row contents.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { createClient } from "@supabase/supabase-js";

const TABLES = ["results", "purchases", "clicks", "subscribers", "ai_usage", "products", "catalog_runs", "unknown_keywords", "rate_limits"];
const PAGE = 1000;

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL ?? "";
const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
if (!url || !key) {
  console.error("Brakuje NEXT_PUBLIC_SUPABASE_URL lub SUPABASE_SERVICE_ROLE_KEY.");
  process.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false } });

function cell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const text = typeof value === "object" ? JSON.stringify(value) : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
const dir = path.join("backups", stamp);
mkdirSync(dir, { recursive: true });

for (const table of TABLES) {
  const rows: Record<string, unknown>[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db.from(table).select("*").range(from, from + PAGE - 1);
    if (error) {
      console.error(`${table}: błąd odczytu (${error.code ?? "?"})`);
      process.exit(1);
    }
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) break;
  }
  const columns = rows.length > 0 ? Object.keys(rows[0]) : [];
  const csv = [columns.join(","), ...rows.map((row) => columns.map((column) => cell(row[column])).join(","))].join("\n");
  writeFileSync(path.join(dir, `${table}.csv`), csv);
  console.log(`${table}: ${rows.length} wierszy`);
}
console.log(`Kopia: ${dir}`);
