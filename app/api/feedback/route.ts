import { z } from "zod";

import { FEEDBACK_REASONS, type FeedbackSource, type ResultRow } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { describeError, logEvent } from "@/lib/log";
import { withProductIds } from "@/lib/paid/product-ids";
import { webPickSchema } from "@/lib/paid/schema";
import { consumeRateLimit } from "@/lib/rate-limit";
import { getClientIp, hashIp } from "@/lib/request";
import { getRepos } from "@/lib/services/db";

const vote = z.enum(["up", "down"]);
const bodySchema = z.union([
  z.object({ kind: z.literal("dedication"), resultId: z.uuid(), vote }),
  z.object({
    kind: z.literal("product").optional(),
    resultId: z.uuid(),
    productId: z.uuid(),
    vote,
    reason: z.enum(FEEDBACK_REASONS).nullish(),
  }),
]);

/** The paid part is on the page when the search delivered, or when it was refunded and shows what it found. */
const paidShown = (result: ResultRow) => result.paid_status === "ready" || result.paid_status === "refunded";

/** Where the result shows this product: its free list, its paid list, or nowhere (null). */
async function sourceOf(result: ResultRow, productId: string): Promise<FeedbackSource | null> {
  if (result.product_ids.includes(productId)) return "free";
  if (!paidShown(result) || !Array.isArray(result.web_picks)) return null;
  const picks = result.web_picks.flatMap((item) => {
    const parsed = webPickSchema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
  return (await withProductIds(picks)).some((pick) => pick.productId === productId) ? "paid" : null;
}

/**
 * POST /api/feedback – "Trafione" / "Nie to" under a product of a result (free or paid), and "Przydały się
 * dedykacje?" under the dedications. No login and no personal data: only the result, the product, the vote and an
 * optional reason code. One vote per product (and one for the dedications) of a result; voting again replaces it.
 * Only what the result really shows can be rated.
 */
export async function POST(request: Request) {
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Nieprawidłowe dane." }, { status: 400 });
  const body = parsed.data;
  const value = body.vote === "up" ? 1 : -1;

  try {
    if (!(await consumeRateLimit("feedback", hashIp(getClientIp(request), getEnv().IP_HASH_SALT)))) {
      return Response.json({ error: "Za dużo ocen. Spróbuj jutro." }, { status: 429 });
    }
    const repos = getRepos();
    const result = await repos.results.getById(body.resultId);

    if (body.kind === "dedication") {
      if (!result || !paidShown(result) || !result.dedications) {
        return Response.json({ error: "Ten wynik nie ma dedykacji." }, { status: 404 });
      }
      await repos.feedback.upsertDedication({ result_id: body.resultId, vote: value });
      return new Response(null, { status: 204 });
    }

    const source = result ? await sourceOf(result, body.productId) : null;
    if (!source) return Response.json({ error: "Nie znaleziono produktu w tym wyniku." }, { status: 404 });
    await repos.feedback.upsert({
      result_id: body.resultId,
      product_id: body.productId,
      vote: value,
      // A reason belongs to a "Nie to" only.
      reason: body.vote === "down" ? (body.reason ?? null) : null,
      source,
    });
    return new Response(null, { status: 204 });
  } catch (error) {
    logEvent("feedback.failed", describeError(error));
    return Response.json({ error: "Nie udało się zapisać oceny." }, { status: 500 });
  }
}
