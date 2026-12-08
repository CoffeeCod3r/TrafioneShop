/**
 * Sending a saved result by e-mail. The address is used for this one message; it is stored (subscribers, with the
 * consent date and source) only when the reminder box is ticked, and it never appears in logs (only a hash).
 * Limits: 5 sends per IP per hour, 3 per result over its whole life.
 * Dependencies come in as arguments (route: app/api/results/[id]/email), so the rules are testable.
 */
import type { SubscriberRow } from "../db.ts";
import type { ResultView } from "../results.ts";
import type { EmailMessage } from "../services/email.ts";
import { buildSavedResult } from "./content.ts";
import { resultsEmail, type OperatorInfo, type ReminderLinks } from "./email.ts";

export const SENDS_PER_RESULT = 3;
export const SENDS_PER_IP_PER_HOUR = 5;
/** Far-future window: the per-result counter is never reset or removed by the rate-limit housekeeping. */
export const RESULT_WINDOW = "2100-01-01T00:00:00.000Z";
export const SUBSCRIBE_SOURCE = "results_email";

export type SendDeps = {
  getView(resultId: string): Promise<ResultView | null>;
  consume(key: string, windowStart: string, limit: number): Promise<boolean>;
  subscribers: {
    getByEmail(email: string): Promise<SubscriberRow | null>;
    upsertByEmail(row: { email: string; occasions: string[]; consent_at: string; confirmed_at: null; source: string }): Promise<unknown>;
    updateByEmail(email: string, patch: { occasions: string[]; consent_at: string; source: string }): Promise<void>;
  };
  send(message: EmailMessage): Promise<void>;
  reminderLinks(email: string): ReminderLinks;
  reminderOccasions: string[];
  operator: OperatorInfo;
  log(event: string, details: Record<string, string | number | boolean>): void;
  hash(value: string): string;
  now?: Date;
};

export type SendOutcome = { ok: true; reminder: boolean; items: number } | { ok: false; reason: "not_found" | "ip_limit" | "result_limit" };

export async function sendResults(
  input: { resultId: string; email: string; remind: boolean; ip: string },
  deps: SendDeps,
): Promise<SendOutcome> {
  const view = await deps.getView(input.resultId);
  if (!view || view.result.search_status === "searching") return { ok: false, reason: "not_found" };
  const content = buildSavedResult(view, "email", deps.operator.siteUrl);
  if (content.items.length === 0) return { ok: false, reason: "not_found" };

  const now = deps.now ?? new Date();
  const hour = new Date(Math.floor(now.getTime() / 3_600_000) * 3_600_000).toISOString();
  if (!(await deps.consume(`results_email:ip:${deps.hash(input.ip)}`, hour, SENDS_PER_IP_PER_HOUR))) return { ok: false, reason: "ip_limit" };
  if (!(await deps.consume(`results_email:result:${input.resultId}`, RESULT_WINDOW, SENDS_PER_RESULT))) return { ok: false, reason: "result_limit" };

  let reminder: ReminderLinks | null = null;
  if (input.remind) {
    const existing = await deps.subscribers.getByEmail(input.email);
    const consent = { occasions: deps.reminderOccasions, consent_at: now.toISOString(), source: SUBSCRIBE_SOURCE };
    // A confirmed subscriber stays as is; the link in the message lets them confirm the occasions again.
    if (!existing) await deps.subscribers.upsertByEmail({ email: input.email, confirmed_at: null, ...consent });
    else if (!existing.confirmed_at) await deps.subscribers.updateByEmail(input.email, consent);
    reminder = deps.reminderLinks(input.email);
  }

  await deps.send(resultsEmail({ to: input.email, content, operator: deps.operator, reminder }));
  deps.log("results_email.sent", { email_hash: deps.hash(input.email), items: content.items.length, reminder: input.remind });
  return { ok: true, reminder: input.remind, items: content.items.length };
}
