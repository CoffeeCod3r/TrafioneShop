"use client";

import { useEffect } from "react";

import { Button } from "@/components/ui/button";
import { trackException } from "@/lib/analytics/client";

/** Route-level error boundary: reports the error to PostHog (if consent was given) and offers a retry. */
export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    trackException(error);
  }, [error]);

  return (
    <div className="flex flex-col items-center gap-4 py-16 text-center">
      <h1 className="text-3xl font-extrabold leading-tight">Coś poszło nie tak</h1>
      <p className="max-w-md text-lg">Wystąpił nieoczekiwany błąd. Spróbuj ponownie za chwilę.</p>
      <Button size="lg" onClick={reset}>
        Spróbuj ponownie
      </Button>
    </div>
  );
}
