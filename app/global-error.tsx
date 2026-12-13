"use client";

import { useEffect } from "react";

import { trackException } from "@/lib/analytics/client";

/** Catches errors in the root layout; reports them to PostHog (if consent was given). Must render its own html/body. */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    trackException(error);
  }, [error]);

  return (
    <html lang="pl">
      <body style={{ fontFamily: "system-ui, sans-serif", textAlign: "center", padding: "4rem 1rem" }}>
        <h1>Coś poszło nie tak</h1>
        <p>Wystąpił nieoczekiwany błąd. Spróbuj ponownie za chwilę.</p>
        <button type="button" onClick={reset}>
          Spróbuj ponownie
        </button>
      </body>
    </html>
  );
}
