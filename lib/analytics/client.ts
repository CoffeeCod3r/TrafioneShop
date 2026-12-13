"use client";

import type { PostHog } from "posthog-js";

/**
 * PostHog events. `track` does nothing until the visitor accepts analytics cookies
 * (components/consent/analytics.tsx sets the instance only after consent).
 * Never pass personal data, quiz free text or anything from the photo.
 */
export type AnalyticsEvent =
  | "quiz_started"
  | `quiz_step_${number}`
  | "quiz_completed"
  | "photo_added"
  | "result_viewed"
  | "product_clicked"
  | "share_clicked"
  | "web_search_viewed"
  | "offer_selected"
  | "checkout_started"
  | "product_feedback_submitted"
  | "contact_form_submitted"
  | "pack_redeemed"
  | "web_search_paid"
  | "web_search_refunded"
  | "subscribed"
  | "results_email_sent"
  | "results_pdf_download";

type Properties = Record<string, string | number | boolean | null>;

let instance: PostHog | null = null;

export function setAnalyticsInstance(client: PostHog | null): void {
  instance = client;
}

export function track(event: AnalyticsEvent, properties: Properties = {}): void {
  try {
    instance?.capture(event, properties);
  } catch {
    // Analytics must never break the page.
  }
}

/** Reports an error caught by a Next.js error boundary (error.tsx / global-error.tsx); no-op without consent. */
export function trackException(error: unknown): void {
  try {
    instance?.captureException(error);
  } catch {
    // Analytics must never break the page.
  }
}

/** Value of a PostHog feature flag (A/B variant); null without analytics consent or when the flag is off. */
export function featureFlag(key: string): string | null {
  try {
    const value = instance?.getFeatureFlag(key);
    return typeof value === "string" ? value : value === true ? "true" : null;
  } catch {
    return null;
  }
}

/** Fires an event at most once per browser tab session (e.g. "paid" after returning from Stripe). */
export function trackOnce(key: string, event: AnalyticsEvent, properties: Properties = {}): void {
  try {
    if (window.sessionStorage.getItem(key)) return;
    if (!instance) return; // no consent yet: do not mark as sent
    window.sessionStorage.setItem(key, "1");
  } catch {
    // sessionStorage unavailable: send anyway
  }
  track(event, properties);
}
