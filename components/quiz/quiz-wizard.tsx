"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, Gift, Pencil } from "lucide-react";

import { AnalyzingOverlay } from "@/components/quiz/analyzing-overlay";
import { DescriptionStep } from "@/components/quiz/description-step";
import { OptionTile } from "@/components/quiz/option-tile";
import { PhotoInput } from "@/components/quiz/photo-input";
import { TagChip } from "@/components/quiz/tag-chip";
import { TurnstileWidget, type TurnstileHandle } from "@/components/turnstile-widget";
import { Button } from "@/components/ui/button";
import {
  BUDGET_OPTIONS,
  GIFT_TYPE_OPTIONS,
  LIFESTYLE_OPTIONS,
  MAX_INTERESTS,
  MIN_INTERESTS,
  OCCASION_OPTIONS,
  OWNED_ITEMS_MAX_LENGTH,
  quizAnswersSchema,
  quizSteps,
  RECIPIENT_OPTIONS,
  stepFields,
  tagLabel,
  validateFields,
  type QuizDraft,
  type QuizField,
  type QuizStep,
} from "@/lib/quiz/schema";
import { AGE_GROUPS, isMinorRecipient, MAX_TOPICS, topicsByValue, topicsFor } from "@/lib/quiz/family";
import type { ProcessedPhoto } from "@/lib/photo/resize";
import { submitQuiz, SubmitError } from "@/lib/quiz/submit";
import { featureFlag, track } from "@/lib/analytics/client";
import { ACTIVE_EXPERIMENT, experimentLabel } from "@/lib/experiments";
import { sourceFromParams } from "@/lib/attribution";
import { ALLOWED_TAGS } from "@/lib/tags";
import { cn } from "@/lib/utils";

const TITLES: Record<QuizStep, string> = {
  recipient: "Dla kogo szukasz prezentu?",
  age: "Ile ma lat?",
  budget: "Jaki masz budżet?",
  occasion: "Z jakiej okazji?",
  interests: "Czym się interesuje?",
  lifestyle: "Jaki ma styl życia?",
  gift: "Jaki prezent wolisz?",
  description: "Opisz tę osobę w kilku słowach",
  photo: "Dodaj zdjęcie (opcjonalnie)",
};

type Errors = Partial<Record<QuizField, string>>;

type QuizWizardProps = {
  /** MOCK_MODE: skip the Turnstile widget (the demo captcha always passes). */
  demo?: boolean;
};

const DEMO_TURNSTILE_TOKEN = "demo";

export function QuizWizard({ demo = false }: QuizWizardProps) {
  const router = useRouter();
  const [step, setStep] = useState(0);
  // Direction of the last move, for the slide-in animation (forward: from right, back: from left).
  const [direction, setDirection] = useState<"forward" | "back">("forward");
  const [draft, setDraft] = useState<QuizDraft>({ interests: [] });
  const [errors, setErrors] = useState<Errors>({});
  // Kept separately from the answers: never persisted, never logged.
  const [photo, setPhoto] = useState<ProcessedPhoto | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(demo ? DEMO_TURNSTILE_TOKEN : null);
  const [turnstileFailed, setTurnstileFailed] = useState(false);
  const turnstileRef = useRef<TurnstileHandle>(null);
  const handleToken = useCallback((token: string | null) => {
    setTurnstileToken(token);
    if (token) setTurnstileFailed(false);
  }, []);
  const handleTurnstileError = useCallback(() => setTurnstileFailed(true), []);
  const headingRef = useRef<HTMLHeadingElement>(null);

  // Traffic source from the URL (?utm_source= or ?ref=), read once in the browser.
  const sourceRef = useRef<string | null>(null);
  useEffect(() => {
    const source = sourceFromParams(new URLSearchParams(window.location.search));
    sourceRef.current = source;
    // Anonymous server-side counter (no cookies) + PostHog event (only with consent).
    void fetch("/api/quiz/start", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ source }),
      keepalive: true,
    }).catch(() => undefined);
    track("quiz_started", { source });
  }, []);

  useEffect(() => {
    headingRef.current?.focus();
    window.scrollTo({ top: 0 });
    track(`quiz_step_${step + 1}`, { step: step + 1 });
  }, [step]);

  // The screens depend on the recipient (children: age and a shorter list, no lifestyle, gift type or photo).
  const steps = quizSteps(draft.recipient);
  const current = steps[Math.min(step, steps.length - 1)];
  const minor = isMinorRecipient(draft.recipient);

  function update<K extends QuizField>(field: K, value: QuizDraft[K]) {
    setDraft((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
  }

  function goTo(nextStep: number) {
    setDirection(nextStep >= step ? "forward" : "back");
    setErrors({});
    setStep(Math.max(0, Math.min(steps.length - 1, nextStep)));
  }

  function next(nextDraft: QuizDraft = draft) {
    const nextSteps = quizSteps(nextDraft.recipient);
    const stepErrors = validateFields(nextDraft, stepFields(nextSteps[step]));
    if (Object.keys(stepErrors).length > 0) {
      setErrors(stepErrors);
      return;
    }
    setDirection("forward");
    setErrors({});
    setStep(Math.min(nextSteps.length - 1, step + 1));
  }

  /** Single-choice screens advance right after a tap. */
  function choose<K extends "recipient" | "ageGroup" | "budget" | "occasion" | "lifestyle">(field: K, value: QuizDraft[K]) {
    let nextDraft: QuizDraft = { ...draft, [field]: value };
    // Another recipient or age has another interest list: earlier choices would not fit it.
    if ((field === "recipient" || field === "ageGroup") && draft[field] !== value) {
      nextDraft = { ...nextDraft, interests: [], topics: [] };
      if (field === "recipient") nextDraft.ageGroup = undefined;
      if (isMinorRecipient(nextDraft.recipient)) setPhoto(null);
    }
    setDraft(nextDraft);
    next(nextDraft);
  }

  function toggle<T extends string>(field: "interests" | "topics", value: T) {
    const chosen = (draft[field] ?? []) as string[];
    update(field, (chosen.includes(value) ? chosen.filter((item) => item !== value) : [...chosen, value]) as QuizDraft[typeof field]);
  }

  async function submit() {
    const result = quizAnswersSchema.safeParse(draft);
    if (!result.success) {
      // Jump back to the first screen with a problem.
      const field = result.error.issues[0]?.path[0] as QuizField | undefined;
      const index = Math.max(0, steps.findIndex((item) => field && stepFields(item).includes(field)));
      goTo(index);
      setErrors(validateFields(draft, stepFields(steps[index])));
      return;
    }
    if (!turnstileToken) {
      setSubmitError(
        turnstileFailed
          ? "Nie udało się zweryfikować przeglądarki. Odśwież stronę i spróbuj ponownie."
          : "Trwa weryfikacja, spróbuj za sekundę.",
      );
      return;
    }

    setSubmitError(null);
    setSubmitting(true);
    try {
      const experiment = ACTIVE_EXPERIMENT ? experimentLabel(ACTIVE_EXPERIMENT, featureFlag(ACTIVE_EXPERIMENT.key)) : null;
      const response = await submitQuiz({ answers: result.data, photo: minor ? null : photo, turnstileToken, source: sourceRef.current, experiment });
      // Never the description text itself, only whether one was given.
      track("quiz_completed", {
        has_photo: photo !== null,
        has_description: Boolean(result.data.description),
        budget: result.data.budget,
        source: sourceRef.current,
      });
      router.push(`/wynik/${response.resultId}${response.notice ? "?zdjecie=pominiete" : ""}`);
      // Keep the overlay until the results page replaces this one.
    } catch (caught) {
      setSubmitting(false);
      setSubmitError(caught instanceof SubmitError ? caught.message : "Coś poszło nie tak. Spróbuj ponownie.");
      // Turnstile tokens are single-use.
      if (!demo) turnstileRef.current?.reset();
    }
  }

  const interests = draft.interests ?? [];
  const topicList = topicsFor(draft.recipient, draft.ageGroup);
  const topics = draft.topics ?? [];
  const isQuestion = current !== "photo";
  const progress = ((step + 1) / steps.length) * 100;

  return (
    <div className="flex flex-1 flex-col pb-[calc(11rem+env(safe-area-inset-bottom))] pt-6 sm:pb-28">
      {submitting && <AnalyzingOverlay />}
      <div className="mb-6">
        <div className="mb-2 flex justify-between text-sm text-muted-foreground">
          <span>{isQuestion ? `Pytanie ${step + 1} z ${steps.length - 1}` : "Ostatni krok"}</span>
          <span>{Math.round(progress)}%</span>
        </div>
        <div
          className="h-2 overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-valuemin={1}
          aria-valuemax={steps.length}
          aria-valuenow={step + 1}
          aria-label="Postęp quizu"
        >
          <div className="h-full rounded-full bg-ribbon transition-all duration-300" style={{ width: `${progress}%` }} />
        </div>
      </div>

      <div
        key={step}
        className={cn(
          step > 0 && "animate-in fade-in duration-300",
          step > 0 && (direction === "forward" ? "slide-in-from-right-8" : "slide-in-from-left-8"),
        )}
      >
      <h1 ref={headingRef} tabIndex={-1} className="mb-6 text-3xl font-bold leading-tight outline-none">
        {current === "photo" && minor ? "Sprawdź i gotowe" : TITLES[current]}
      </h1>

      {current === "recipient" && (
        <TileGrid>
          {RECIPIENT_OPTIONS.map((option) => (
            <OptionTile
              key={option.value}
              {...option}
              selected={draft.recipient === option.value}
              onSelect={() => choose("recipient", option.value)}
            />
          ))}
        </TileGrid>
      )}

      {current === "age" && (
        <TileGrid columns={2}>
          {AGE_GROUPS.filter((option) => option.recipient === draft.recipient).map(({ value, label, emoji }) => (
            <OptionTile
              key={value}
              label={label}
              emoji={emoji}
              selected={draft.ageGroup === value}
              onSelect={() => choose("ageGroup", value)}
            />
          ))}
        </TileGrid>
      )}

      {current === "budget" && (
        <TileGrid columns={2}>
          {BUDGET_OPTIONS.map((option) => (
            <OptionTile
              key={option.value}
              {...option}
              selected={draft.budget === option.value}
              onSelect={() => choose("budget", option.value)}
            />
          ))}
        </TileGrid>
      )}

      {current === "occasion" && (
        <TileGrid columns={2}>
          {OCCASION_OPTIONS.map((option) => (
            <OptionTile
              key={option.value}
              {...option}
              selected={draft.occasion === option.value}
              onSelect={() => choose("occasion", option.value)}
            />
          ))}
        </TileGrid>
      )}

      {current === "interests" && topicList && (
        <div>
          <p className="mb-4 text-muted-foreground" aria-live="polite">
            Wybierz od 1 do {MAX_TOPICS}. Wybrano: {topics.length}/{MAX_TOPICS}
          </p>
          <div className="grid grid-cols-2 gap-3">
            {topicList.map(({ value, label, emoji }) => {
              const selected = topics.includes(value);
              return (
                <OptionTile
                  key={value}
                  label={label}
                  emoji={emoji}
                  selected={selected}
                  onSelect={() => (selected || topics.length < MAX_TOPICS) && toggle("topics", value)}
                />
              );
            })}
          </div>
        </div>
      )}

      {current === "interests" && !topicList && (
        <div>
          <p className="mb-4 text-muted-foreground" aria-live="polite">
            Wybierz od {MIN_INTERESTS} do {MAX_INTERESTS}. Wybrano: {interests.length}/{MAX_INTERESTS}
          </p>
          <div className="flex flex-wrap gap-2">
            {ALLOWED_TAGS.map((tag) => {
              const selected = interests.includes(tag);
              return (
                <TagChip
                  key={tag}
                  label={tagLabel(tag)}
                  selected={selected}
                  disabled={!selected && interests.length >= MAX_INTERESTS}
                  onToggle={() => toggle("interests", tag)}
                />
              );
            })}
          </div>
        </div>
      )}

      {current === "lifestyle" && (
        <TileGrid columns={2}>
          {LIFESTYLE_OPTIONS.map((option) => (
            <OptionTile
              key={option.value}
              {...option}
              selected={draft.lifestyle === option.value}
              onSelect={() => choose("lifestyle", option.value)}
            />
          ))}
        </TileGrid>
      )}

      {current === "gift" && (
        <div className="flex flex-col gap-6">
          <TileGrid columns={2}>
            {GIFT_TYPE_OPTIONS.map((option) => (
              <OptionTile
                key={option.value}
                {...option}
                selected={draft.giftType === option.value}
                onSelect={() => update("giftType", option.value)}
              />
            ))}
          </TileGrid>
          <div>
            <label htmlFor="owned-items" className="mb-2 block font-medium">
              Co już ma? <span className="font-normal text-muted-foreground">(opcjonalnie)</span>
            </label>
            <input
              id="owned-items"
              type="text"
              maxLength={OWNED_ITEMS_MAX_LENGTH}
              value={draft.ownedItems ?? ""}
              onChange={(event) => update("ownedItems", event.target.value)}
              placeholder="np. ekspres do kawy, czytnik e-booków"
              aria-invalid={Boolean(errors.ownedItems)}
              aria-describedby="owned-items-hint"
              className="h-12 w-full rounded-xl border-2 bg-card px-4 text-base outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
            />
            <p id="owned-items-hint" className="mt-1 text-right text-sm text-muted-foreground">
              {(draft.ownedItems ?? "").length}/{OWNED_ITEMS_MAX_LENGTH}
            </p>
          </div>
        </div>
      )}

      {current === "description" && (
        <div className="flex flex-col gap-4">
          <DescriptionStep
            recipient={draft.recipient}
            value={draft.description ?? ""}
            onChange={(value) => update("description", value)}
            error={errors.description}
          />
          <Button
            type="button"
            variant="outline"
            size="lg"
            onClick={() => {
              const nextDraft = { ...draft, description: "" };
              setDraft(nextDraft);
              next(nextDraft);
            }}
          >
            Pomiń
          </Button>
        </div>
      )}

      {current === "photo" && (
        <div className="flex flex-col gap-6">
          {!minor && <PhotoInput value={photo} onChange={setPhoto} />}
          <Summary draft={draft} onEdit={goTo} />
          {!demo && (
            <TurnstileWidget ref={turnstileRef} action="analyze" onToken={handleToken} onError={handleTurnstileError} />
          )}
          {submitError && (
            <p className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive" role="alert">
              {submitError}
            </p>
          )}
        </div>
      )}

      </div>

      {Object.values(errors).some(Boolean) && (
        <p className="mt-4 rounded-lg bg-destructive/10 p-3 text-sm text-destructive" role="alert">
          {Object.values(errors).filter(Boolean)[0]}
        </p>
      )}

      <nav className="fixed inset-x-0 bottom-0 border-t bg-background">
        <div className="mx-auto flex max-w-2xl gap-3 px-4 pt-3 pb-[calc(72px+env(safe-area-inset-bottom))] sm:pb-3">
          {step > 0 && (
            <Button type="button" variant="outline" size="xl" className="flex-1" onClick={() => goTo(step - 1)}>
              <ArrowLeft aria-hidden />
              Wstecz
            </Button>
          )}
          {isQuestion ? (
            <Button type="button" size="xl" className="flex-[2]" onClick={() => next()}>
              Dalej
              <ArrowRight aria-hidden />
            </Button>
          ) : (
            <Button type="button" size="xl" className="flex-[2]" onClick={submit} disabled={submitting}>
              <Gift aria-hidden />
              {submitting ? "Szukam…" : "Pokaż prezenty"}
            </Button>
          )}
        </div>
      </nav>
    </div>
  );
}

function TileGrid({ children, columns = 1 }: { children: React.ReactNode; columns?: 1 | 2 }) {
  return <div className={columns === 2 ? "grid grid-cols-2 gap-3" : "grid gap-3"}>{children}</div>;
}

function labelOf<V>(options: readonly { value: V; label: string }[], value: V | undefined) {
  return options.find((option) => option.value === value)?.label ?? "–";
}

function Summary({ draft, onEdit }: { draft: QuizDraft; onEdit: (step: number) => void }) {
  const steps = quizSteps(draft.recipient);
  const value: Partial<Record<QuizStep, [string, string]>> = {
    recipient: ["Dla kogo", labelOf(RECIPIENT_OPTIONS, draft.recipient)],
    age: ["Wiek", labelOf(AGE_GROUPS, draft.ageGroup)],
    budget: ["Budżet", labelOf(BUDGET_OPTIONS, draft.budget)],
    occasion: ["Okazja", labelOf(OCCASION_OPTIONS, draft.occasion)],
    interests: [
      "Zainteresowania",
      (topicsFor(draft.recipient, draft.ageGroup)
        ? topicsByValue(draft.topics).map((topic) => topic.label)
        : (draft.interests ?? []).map(tagLabel)
      ).join(", ") || "–",
    ],
    lifestyle: ["Styl życia", labelOf(LIFESTYLE_OPTIONS, draft.lifestyle)],
    gift: [
      "Typ prezentu",
      labelOf(GIFT_TYPE_OPTIONS, draft.giftType) + (draft.ownedItems?.trim() ? ` · ma już: ${draft.ownedItems.trim()}` : ""),
    ],
    description: ["Opis", draft.description?.trim() || "–"],
  };
  const rows = steps.flatMap((item, index) => (value[item] ? [[...value[item], index] as [string, string, number]] : []));
  return (
    <dl className="divide-y rounded-xl border">
      {rows.map(([label, value, step]) => (
        <div key={label} className="flex items-center gap-3 px-4 py-3">
          <div className="min-w-0 flex-1">
            <dt className="text-sm text-muted-foreground">{label}</dt>
            <dd className="break-words font-medium">{value}</dd>
          </div>
          <Button type="button" variant="ghost" size="icon" onClick={() => onEdit(step)} aria-label={`Zmień: ${label}`}>
            <Pencil aria-hidden />
          </Button>
        </div>
      ))}
    </dl>
  );
}
