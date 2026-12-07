"use client";

import { useState } from "react";
import { ThumbsDown, ThumbsUp } from "lucide-react";

const BUTTON = "inline-flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-full border px-4 hover:bg-secondary";

/** "Przydały się dedykacje?" under the three dedications: one vote per result, no personal data. */
export function DedicationFeedback({ resultId }: { resultId: string }) {
  const [stage, setStage] = useState<"idle" | "done" | "error">("idle");

  async function send(vote: "up" | "down") {
    try {
      const response = await fetch("/api/feedback", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "dedication", resultId, vote }),
      });
      setStage(response.ok ? "done" : "error");
    } catch {
      setStage("error");
    }
  }

  if (stage === "done") return <p className="text-sm text-muted-foreground" role="status">Dzięki, to pomaga pisać lepsze.</p>;
  if (stage === "error") return <p className="text-sm text-muted-foreground" role="status">Nie udało się zapisać oceny.</p>;
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span>Przydały się dedykacje?</span>
      <button type="button" className={BUTTON} aria-label="Tak, przydały się" onClick={() => send("up")}>
        <ThumbsUp className="size-4" aria-hidden />
      </button>
      <button type="button" className={BUTTON} aria-label="Nie przydały się" onClick={() => send("down")}>
        <ThumbsDown className="size-4" aria-hidden />
      </button>
    </div>
  );
}
