/**
 * A/B tests: ONE change at a time, assigned by a PostHog feature flag (the flag's key = the experiment key, its
 * values = the variants). PostHog runs only after the visitor accepts analytics cookies, so visitors without consent
 * always get the control variant and are not counted in the experiment. The variant a result was made in is stored
 * in results.experiment ("<key>:<variant>"); /admin compares quiz -> shop click and quiz -> purchase per variant.
 * Shared by the browser and the server: no server-only imports.
 *
 * To start a test: set ACTIVE_EXPERIMENT, create the multivariate flag with the same key in PostHog, and read the
 * variant where the change is shown (useExperimentVariant in the quiz). null = no test running.
 */
export type Experiment = { key: string; variants: readonly [string, ...string[]] };

export const ACTIVE_EXPERIMENT: Experiment | null = null;
// Example for the next test (the variant itself still has to be built):
// { key: "quiz-extra-questions", variants: ["control", "extra-4"] }

const KEY = /^[a-z0-9-]{1,40}$/;
const VARIANT = /^[a-z0-9-]{1,20}$/;

/** "<key>:<variant>" for a variant of the active experiment, else null (unknown values are never stored). */
export function experimentLabel(experiment: Experiment | null, variant: string | null | undefined): string | null {
  if (!experiment || !variant || !KEY.test(experiment.key) || !VARIANT.test(variant)) return null;
  return experiment.variants.includes(variant) ? `${experiment.key}:${variant}` : null;
}

/** Server side: accepts a label from the browser only when it names a variant of the active experiment. */
export function parseExperimentLabel(label: unknown, experiment: Experiment | null = ACTIVE_EXPERIMENT): string | null {
  if (typeof label !== "string" || !experiment) return null;
  const [key, variant] = label.split(":");
  return key === experiment.key ? experimentLabel(experiment, variant) : null;
}
