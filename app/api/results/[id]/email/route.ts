import { z } from "zod";

import { getEnv } from "@/lib/env";
import { LEGAL } from "@/lib/legal-config";
import { describeError, logEvent } from "@/lib/log";
import { getClientIp, hashIp, readJsonBody, RequestBodyError } from "@/lib/request";
import { getResultView } from "@/lib/results";
import { sendResults } from "@/lib/save/send";
import { getCaptcha } from "@/lib/services/captcha";
import { getRepos } from "@/lib/services/db";
import { getEmail } from "@/lib/services/email";
import { CONTACT_EMAIL } from "@/lib/site";
import { emailSchema, SUBSCRIBE_OCCASIONS } from "@/lib/subscribe/schema";
import { createConfirmToken, createUnsubscribeToken } from "@/lib/subscribe/tokens";

const requestSchema = z.object({
  email: emailSchema,
  /** The separate reminder box; unticked by default. */
  remind: z.boolean().default(false),
  turnstileToken: z.string().max(2048).optional(),
  /** Honeypot: real users never fill it. */
  website: z.string().max(500).optional(),
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MESSAGES = {
  not_found: { status: 404, error: "Nie znaleźliśmy tego wyniku." },
  ip_limit: { status: 429, error: "Zbyt wiele wysyłek. Spróbuj za godzinę." },
  result_limit: { status: 429, error: "Ten wynik wysłaliśmy już 3 razy. Zapisz go jako PDF albo skopiuj link." },
} as const;

function sentMessage(remind: boolean): string {
  return remind
    ? "Wysłane! Sprawdź skrzynkę (także spam) i potwierdź w tej wiadomości przypomnienia."
    : "Wysłane! Sprawdź skrzynkę (także spam).";
}

/** POST /api/results/[id]/email – sends the result to the given address once. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!UUID.test(id)) return Response.json({ error: MESSAGES.not_found.error }, { status: 404 });
    const parsed = requestSchema.safeParse(await readJsonBody(request, 8_000));
    if (!parsed.success) {
      return Response.json({ error: parsed.error.issues[0]?.message ?? "Nieprawidłowe dane." }, { status: 400 });
    }
    const { email, remind, website, turnstileToken } = parsed.data;
    if (website) return Response.json({ message: sentMessage(remind) });

    const env = getEnv();
    const ip = getClientIp(request);
    if (!(await getCaptcha().verify({ token: turnstileToken, ip, action: "results_email" }))) {
      return Response.json({ error: "Weryfikacja nie powiodła się. Odśwież stronę i spróbuj ponownie." }, { status: 403 });
    }

    const repos = getRepos();
    const siteUrl = env.NEXT_PUBLIC_SITE_URL;
    const link = (path: string) => new URL(path, siteUrl).toString();
    const occasions = SUBSCRIBE_OCCASIONS.map((occasion) => occasion.value);
    const outcome = await sendResults(
      { resultId: id, email, remind, ip },
      {
        getView: getResultView,
        consume: (key, windowStart, limit) => repos.rateLimits.consume(key, windowStart, limit),
        subscribers: repos.subscribers,
        send: (message) => getEmail().send(message),
        reminderLinks: (address) => {
          const unsubscribe = createUnsubscribeToken(address);
          return {
            confirmUrl: link(`/zapis/potwierdz?token=${createConfirmToken(address, occasions)}`),
            unsubscribeUrl: link(`/wypisz?token=${unsubscribe}`),
            oneClickUrl: link(`/api/unsubscribe?token=${unsubscribe}`),
          };
        },
        reminderOccasions: occasions,
        operator: { name: LEGAL.ownerName, address: LEGAL.address, contactEmail: CONTACT_EMAIL, siteUrl },
        log: logEvent,
        hash: (value) => hashIp(value, env.IP_HASH_SALT),
      },
    );
    if (!outcome.ok) {
      const { status, error } = MESSAGES[outcome.reason];
      return Response.json({ error }, { status });
    }
    return Response.json({ message: sentMessage(outcome.reminder) });
  } catch (error) {
    if (error instanceof RequestBodyError) return Response.json({ error: error.message }, { status: error.status });
    logEvent("results_email.failed", describeError(error));
    return Response.json({ error: "Nie udało się wysłać wiadomości. Spróbuj ponownie za chwilę." }, { status: 500 });
  }
}
