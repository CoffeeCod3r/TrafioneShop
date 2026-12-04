import { z } from "zod";

import { FEEDBACK_REASONS } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { describeError, logEvent } from "@/lib/log";
import { consumeRateLimit } from "@/lib/rate-limit";
import { getClientIp, hashIp } from "@/lib/request";
import { getRepos } from "@/lib/services/db";

const bodySchema = z.object({
  resultId: z.uuid(),
  productId: z.uuid(),
  vote: z.enum(["up", "down"]),
  reason: z.enum(FEEDBACK_REASONS).nullish(),
});

/**
 * POST /api/feedback – "Trafione" / "Nie to" under a product of a free result (no login, no personal data: only
 * the result, the product, the vote and an optional reason code). One vote per product of a result; voting again
 * replaces it. The product must belong to the result, so nobody can vote on products a result never showed.
 */
export async function POST(request: Request) {
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Nieprawidłowe dane." }, { status: 400 });
  const { resultId, productId, vote, reason } = parsed.data;

  try {
    if (!(await consumeRateLimit("feedback", hashIp(getClientIp(request), getEnv().IP_HASH_SALT)))) {
      return Response.json({ error: "Za dużo ocen. Spróbuj jutro." }, { status: 429 });
    }
    const repos = getRepos();
    const result = await repos.results.getById(resultId);
    if (!result || !result.product_ids.includes(productId)) {
      return Response.json({ error: "Nie znaleziono produktu w tym wyniku." }, { status: 404 });
    }
    await repos.feedback.upsert({
      result_id: resultId,
      product_id: productId,
      vote: vote === "up" ? 1 : -1,
      // A reason belongs to a "Nie to" only.
      reason: vote === "down" ? (reason ?? null) : null,
    });
    return new Response(null, { status: 204 });
  } catch (error) {
    logEvent("feedback.failed", describeError(error));
    return Response.json({ error: "Nie udało się zapisać oceny." }, { status: 500 });
  }
}
