"use client";

import { useState } from "react";
import { ThumbsDown, ThumbsUp } from "lucide-react";

import { track } from "@/lib/analytics/client";

const REASONS = [
  { code: "too_expensive", label: "Za drogie" },
  { code: "not_their_style", label: "Nie ten styl" },
  { code: "already_has", label: "Już to ma" },
  { code: "poor_quality", label: "Słaba jakość" },
] as const;

type Stage = "idle" | "down" | "done" | "error";

/**
 * Discreet "Trafione" / "Nie to" under a product of a free result. After "Nie to" an optional reason. No login and no
 * personal data: only the result, the product, the vote and a reason code go to /api/feedback.
 */
export function ProductFeedback({ resultId, productId }: { resultId: string; productId: string }) {
  const [stage, setStage] = useState<Stage>("idle");

  async function send(vote: "up" | "down", reason: string | null = null) {
    try {
      const response = await fetch("/api/feedback", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ resultId, productId, vote, reason }),
      });
      if (!response.ok) throw new Error(String(response.status));
      // Funnel event (only after analytics consent); no ids of the person, only the vote and the reason code.
      track("feedback_vote", { vote, reason });
      return true;
    } catch {
      setStage("error");
      return false;
    }
  }

  if (stage === "done") return <p className="px-4 pb-3 text-xs text-muted-foreground" role="status">Dzięki, to pomaga dobierać lepiej.</p>;
  if (stage === "error") return <p className="px-4 pb-3 text-xs text-muted-foreground" role="status">Nie udało się zapisać oceny.</p>;

  if (stage === "down") {
    return (
      <div className="flex flex-col gap-2 px-4 pb-3">
        <p className="text-xs text-muted-foreground">Co nie pasuje? (opcjonalnie)</p>
        <div className="flex flex-wrap gap-2">
          {REASONS.map((reason) => (
            <button
              key={reason.code}
              type="button"
              className="min-h-9 rounded-full border px-3 text-xs hover:bg-secondary"
              onClick={async () => {
                if (await send("down", reason.code)) setStage("done");
              }}
            >
              {reason.label}
            </button>
          ))}
          <button type="button" className="min-h-9 px-2 text-xs text-muted-foreground underline" onClick={() => setStage("done")}>
            Pomiń
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2 px-4 pb-3 text-xs text-muted-foreground">
      <button
        type="button"
        className="inline-flex min-h-9 items-center gap-1 rounded-full border px-3 hover:bg-secondary"
        onClick={async () => {
          if (await send("up")) setStage("done");
        }}
      >
        <ThumbsUp className="size-3.5" aria-hidden />
        Trafione
      </button>
      <button
        type="button"
        className="inline-flex min-h-9 items-center gap-1 rounded-full border px-3 hover:bg-secondary"
        onClick={async () => {
          if (await send("down")) setStage("down");
        }}
      >
        <ThumbsDown className="size-3.5" aria-hidden />
        Nie to
      </button>
    </div>
  );
}
