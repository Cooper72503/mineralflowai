/**
 * Trial and paid-access status (Phase 0 P0-B R2, R6).
 *
 * Paid access comes from the `subscriptions` table, which only the signature-verified Stripe webhook (and the
 * checkout customer-id upsert) writes with the service role:
 *  - status "active" or "trialing" (Stripe's own checkout trial)           → paid;
 *  - status "past_due" or "unpaid"                                         → past_due (sent to /billing);
 *  - any other non-empty status (canceled, incomplete, paused, ...)        → lapsed (sent to /billing);
 *  - no row, a row with no status yet (checkout clicked, not completed), or a row whose status is "free"
 *    (not a Stripe status: production's rows that never had a paid plan carry it)  → the MFAI trial clock below.
 * A lapsed or failed paid plan never falls back to the MFAI trial clock. There is no grace period (TBD-Cooper).
 * cancel_at_period_end does not end access early: Stripe keeps "active"/"trialing" until the period ends, then the
 * webhook stores the new status.
 *
 * `profiles.subscription_status` is NOT used to decide access: a stale value, or one a client wrote before
 * migration 068, must not grant anything. The MFAI 7-day trial clock is `profiles.trial_started_at`, set only by
 * /api/activate-trial.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

export const TRIAL_DAYS = 7;

/** Stripe statuses that grant paid access (the webhook's plan mapping uses the same two). */
export const PAID_SUBSCRIPTION_STATUSES: readonly string[] = ["active", "trialing"];
/**
 * Stored values that mean "no Stripe subscription yet": empty, and "free". Stripe never reports "free"; no code in
 * this repo writes it, but production's subscriptions rows for accounts that never paid carry it (2026-12-17).
 */
export const NO_SUBSCRIPTION_STATUSES: readonly string[] = ["", "free"];
/** Stripe statuses for a paid plan whose payment is failing. */
export const PAST_DUE_SUBSCRIPTION_STATUSES: readonly string[] = ["past_due", "unpaid"];

export type TrialStatus =
  | { state: "no_trial" }
  | { state: "active"; daysLeft: number; endsAt: Date }
  | { state: "expired"; endedAt: Date }
  | { state: "paid" }
  | { state: "past_due"; subscriptionStatus: string }
  | { state: "lapsed"; subscriptionStatus: string }
  | { state: "error" };

export interface UserProfile {
  trial_started_at: string | null;
  /** Read by nothing here; listed so tests can show a value of "active" grants nothing. */
  subscription_status?: string | null;
}

export interface SubscriptionRow {
  status: string | null;
  cancel_at_period_end?: boolean | null;
  current_period_end?: string | null;
}

const storedStatus = (s: string | null | undefined) => (typeof s === "string" ? s.trim() : "");

/** True when a stored Stripe subscription status grants paid access. */
export function subscriptionGrantsAccess(status: string | null | undefined): boolean {
  return PAID_SUBSCRIPTION_STATUSES.includes(storedStatus(status));
}

export function computeTrialStatus(
  profile: UserProfile | null,
  subscription: SubscriptionRow | null = null,
  now: Date = new Date(),
): TrialStatus {
  const subStatus = storedStatus(subscription?.status);
  if (!NO_SUBSCRIPTION_STATUSES.includes(subStatus)) {
    if (subscriptionGrantsAccess(subStatus)) return { state: "paid" };
    if (PAST_DUE_SUBSCRIPTION_STATUSES.includes(subStatus)) return { state: "past_due", subscriptionStatus: subStatus };
    return { state: "lapsed", subscriptionStatus: subStatus };
  }

  // No Stripe subscription: the MFAI trial clock.
  if (!profile?.trial_started_at) return { state: "no_trial" };

  const startedAt = new Date(profile.trial_started_at);
  const endsAt = new Date(startedAt.getTime() + TRIAL_DAYS * 24 * 60 * 60 * 1000);

  if (now < endsAt) {
    const msLeft = endsAt.getTime() - now.getTime();
    const daysLeft = Math.max(1, Math.ceil(msLeft / (24 * 60 * 60 * 1000)));
    return { state: "active", daysLeft, endsAt };
  }

  return { state: "expired", endedAt: endsAt };
}

/**
 * Trial status for the signed-in user: their `profiles` row (trial clock) and `subscriptions` row (paid access),
 * read with the caller's client. No profile row is `no_trial`. Any query error or exception is `error`, which the
 * (app) layout fails closed on in production (see trial-gate.ts).
 */
export async function fetchTrialStatus(
  supabase: SupabaseClient,
  userId: string,
  now: Date = new Date(),
): Promise<TrialStatus> {
  try {
    const [profileRes, subscriptionRes] = await Promise.all([
      supabase.from("profiles").select("trial_started_at").eq("id", userId).maybeSingle(),
      supabase.from("subscriptions").select("status").eq("user_id", userId).maybeSingle(),
    ]);

    if (profileRes.error) {
      console.warn("[trial] profiles lookup failed:", profileRes.error.message);
      return { state: "error" };
    }
    if (subscriptionRes.error) {
      console.warn("[trial] subscriptions lookup failed:", subscriptionRes.error.message);
      return { state: "error" };
    }

    return computeTrialStatus(profileRes.data as UserProfile | null, subscriptionRes.data as SubscriptionRow | null, now);
  } catch (err) {
    console.warn("[trial] fetchTrialStatus threw:", err);
    return { state: "error" };
  }
}
