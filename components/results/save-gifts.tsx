"use client";

import { useCallback, useId, useRef, useState } from "react";
import Link from "next/link";
import { FileDown, Loader2, Mail, MailCheck } from "lucide-react";

import { TurnstileWidget, type TurnstileHandle } from "@/components/turnstile-widget";
import { Button } from "@/components/ui/button";
import { track } from "@/lib/analytics/client";

type SaveGiftsProps = {
  resultId: string;
  /** MOCK_MODE: no Turnstile widget (the demo captcha always passes). */
  demo?: boolean;
};

/** "Zapisz prezenty": send the result by e-mail (once) or save it as a PDF from the print view. */
export function SaveGifts({ resultId, demo = false }: SaveGiftsProps) {
  const emailId = useId();
  const remindId = useId();
  const headingId = useId();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [remind, setRemind] = useState(false);
  const [website, setWebsite] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(demo ? "demo" : null);
  const turnstileRef = useRef<TurnstileHandle>(null);
  const handleToken = useCallback((token: string | null) => setTurnstileToken(token), []);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError("Podaj poprawny adres e-mail.");
    if (!turnstileToken) return setError("Trwa weryfikacja, spróbuj za sekundę.");

    setBusy(true);
    try {
      const response = await fetch(`/api/results/${resultId}/email`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, remind, website, turnstileToken }),
      });
      const data = (await response.json().catch(() => null)) as { message?: string; error?: string } | null;
      if (!response.ok) throw new Error(data?.error ?? "Nie udało się wysłać wiadomości.");
      setDone(data?.message ?? "Wysłane! Sprawdź skrzynkę.");
      // No address in analytics.
      track("results_email_sent", { reminder: remind });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Nie udało się wysłać wiadomości.");
    } finally {
      setBusy(false);
      // Turnstile tokens are single-use.
      if (!demo) turnstileRef.current?.reset();
    }
  }

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3 rounded-xl border p-4">
      <h2 id={headingId} className="font-semibold">
        Zapisz prezenty
      </h2>
      <div className="grid gap-2 sm:grid-cols-2">
        <Button type="button" size="xl" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
          <Mail aria-hidden />
          Wyślij na e-mail
        </Button>
        <Button asChild variant="outline" size="xl">
          <Link href={`/wynik/${resultId}/pdf?drukuj=1`} prefetch={false}>
            <FileDown aria-hidden />
            Pobierz PDF
          </Link>
        </Button>
      </div>

      {open &&
        (done ? (
          <p className="flex items-start gap-3 text-sm" role="status">
            <MailCheck className="mt-0.5 size-5 shrink-0" aria-hidden />
            {done}
          </p>
        ) : (
          <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
            <label htmlFor={emailId} className="text-sm font-medium">
              Twój e-mail
            </label>
            <input
              id={emailId}
              type="email"
              inputMode="email"
              autoComplete="email"
              required
              maxLength={254}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="ty@example.pl"
              className="h-12 rounded-xl border-2 bg-card px-4 text-base outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
            />
            {/* Honeypot: hidden from people, bots tend to fill it. */}
            <input
              type="text"
              name="website"
              tabIndex={-1}
              autoComplete="off"
              value={website}
              onChange={(event) => setWebsite(event.target.value)}
              className="hidden"
              aria-hidden
            />
            <label htmlFor={remindId} className="flex min-h-11 cursor-pointer items-start gap-3 text-sm">
              <input
                id={remindId}
                type="checkbox"
                checked={remind}
                onChange={(event) => setRemind(event.target.checked)}
                className="mt-0.5 size-5 shrink-0 accent-primary"
              />
              <span>
                Chcę dostać przypomnienie przed kolejnymi okazjami
                <span className="block text-xs text-muted-foreground">
                  Zgoda na e-maile marketingowe od Prezentoskopu (przypomnienia i pomysły na prezenty). Zapis potwierdzasz
                  linkiem w wiadomości, wypisać możesz się w każdej chwili.
                </span>
              </span>
            </label>
            <p className="text-xs text-muted-foreground">
              Bez zaznaczenia użyjemy adresu tylko do tej jednej wysyłki i go nie zapiszemy.{" "}
              <Link href="/prywatnosc" className="underline">
                Polityka prywatności
              </Link>
            </p>
            {!demo && <TurnstileWidget ref={turnstileRef} action="results_email" onToken={handleToken} />}
            <Button type="submit" size="lg" disabled={busy}>
              {busy && <Loader2 className="animate-spin" aria-hidden />}
              Wyślij
            </Button>
            {error && (
              <p className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive" role="alert">
                {error}
              </p>
            )}
          </form>
        ))}
    </section>
  );
}
