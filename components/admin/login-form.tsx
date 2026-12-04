"use client";

import { useCallback, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Lock } from "lucide-react";

import { TurnstileWidget, type TurnstileHandle } from "@/components/turnstile-widget";
import { Button } from "@/components/ui/button";

type AdminLoginFormProps = {
  /** MOCK_MODE: no Turnstile widget (the demo captcha always passes). */
  demo?: boolean;
};

export function AdminLoginForm({ demo = false }: AdminLoginFormProps) {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(demo ? "demo" : null);
  const turnstileRef = useRef<TurnstileHandle>(null);
  const handleToken = useCallback((token: string | null) => setTurnstileToken(token), []);
  const handleTurnstileError = useCallback(() => setError("Nie udało się wczytać weryfikacji. Odśwież stronę."), []);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!turnstileToken) {
      setError("Trwa weryfikacja, spróbuj za sekundę.");
      return;
    }
    setBusy(true);
    setError(null);
    const response = await fetch("/api/admin/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password, turnstileToken }),
    }).catch(() => null);
    if (response?.ok) {
      router.refresh();
      return;
    }
    // Turnstile tokens are single-use.
    if (!demo) turnstileRef.current?.reset();
    const data = (await response?.json().catch(() => null)) as { error?: string } | null;
    setError(data?.error ?? "Nie udało się zalogować.");
    setBusy(false);
  }

  return (
    <form onSubmit={submit} className="mx-auto flex w-full max-w-sm flex-col gap-4 py-16">
      <h1 className="flex items-center gap-2 text-2xl font-bold">
        <Lock className="size-6" aria-hidden />
        Panel admina
      </h1>
      <label className="flex flex-col gap-2 text-sm font-medium">
        Hasło
        <input
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          className="h-12 rounded-xl border-2 bg-card px-4 text-base outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
        />
      </label>
      {!demo && (
        <TurnstileWidget ref={turnstileRef} action="admin_login" onToken={handleToken} onError={handleTurnstileError} />
      )}
      <Button type="submit" size="xl" disabled={busy || !password}>
        {busy && <Loader2 className="animate-spin" aria-hidden />}
        Zaloguj
      </Button>
      {error && (
        <p className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

export function AdminLogoutButton() {
  const router = useRouter();
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      onClick={async () => {
        await fetch("/api/admin/logout", { method: "POST" }).catch(() => null);
        router.refresh();
      }}
    >
      Wyloguj
    </Button>
  );
}
