/**
 * Phase 0 P0-B AC2 and AC8: paid access comes from `subscriptions`, the MFAI trial clock from
 * `profiles.trial_started_at`, and `profiles.subscription_status` grants nothing. The clock is injected.
 */
import { describe, expect, it, vi } from "vitest";
import { computeTrialStatus, fetchTrialStatus, subscriptionGrantsAccess, TRIAL_DAYS, type SubscriptionRow, type UserProfile } from "../trial-status";
import { ALWAYS_ALLOWED, isProductionRuntime, trialGateRedirect } from "../trial-gate";

const NOW = new Date("2026-01-20T12:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (n: number) => new Date(NOW.getTime() - n * DAY).toISOString();
const daysAhead = (n: number) => new Date(NOW.getTime() + n * DAY).toISOString();

const fresh: UserProfile = { trial_started_at: null, subscription_status: "none" };
const inTrial: UserProfile = { trial_started_at: daysAgo(2), subscription_status: "trialing" };
const trialOver: UserProfile = { trial_started_at: daysAgo(30), subscription_status: "trialing" };
const claimsPaid: UserProfile = { trial_started_at: daysAgo(30), subscription_status: "active" };

/** [case, subscriptions row, profile, expected state, redirect from /dashboard in production] */
const TABLE: [string, SubscriptionRow | null, UserProfile | null, string, string | null][] = [
  // Paid, decided by subscriptions.
  ["active subscription, trial started 30 days ago", { status: "active" }, trialOver, "paid", null],
  ["Stripe checkout trial, MFAI trial started 30 days ago", { status: "trialing" }, trialOver, "paid", null],
  ["active subscription, no MFAI trial", { status: "active" }, fresh, "paid", null],
  ["active subscription, no profile row", { status: "active" }, null, "paid", null],
  ["active, cancels at period end, period still running", { status: "active", cancel_at_period_end: true, current_period_end: daysAhead(10) }, trialOver, "paid", null],
  ["trialing, cancels at period end", { status: "trialing", cancel_at_period_end: true, current_period_end: daysAhead(3) }, trialOver, "paid", null],
  // Checkout clicked but not completed: no status, so the MFAI trial clock decides.
  ["row without a status, MFAI trial over", { status: null }, trialOver, "expired", "/trial-expired"],
  ["row with an empty status, MFAI trial over", { status: "" }, trialOver, "expired", "/trial-expired"],
  ["row with a blank status, MFAI trial running", { status: "  " }, inTrial, "active", null],
  ["row without a status, no MFAI trial", { status: null }, fresh, "no_trial", "/onboarding"],
  // Production's rows for accounts that never paid say "free" (not a Stripe status): the MFAI trial clock decides.
  ["status free, backfilled trial running", { status: "free" }, inTrial, "active", null],
  ["status free, trial over", { status: "free" }, trialOver, "expired", "/trial-expired"],
  ["status free, no profile row", { status: "free" }, null, "no_trial", "/onboarding"],
  ["status free, profiles says active", { status: "free" }, claimsPaid, "expired", "/trial-expired"],
  // Payment failing: /billing, no grace period, no fallback to a running MFAI trial.
  ["past_due, MFAI trial over", { status: "past_due" }, trialOver, "past_due", "/billing"],
  ["past_due, period end in the future", { status: "past_due", current_period_end: daysAhead(20) }, trialOver, "past_due", "/billing"],
  ["past_due, MFAI trial still running", { status: "past_due" }, inTrial, "past_due", "/billing"],
  ["unpaid", { status: "unpaid" }, trialOver, "past_due", "/billing"],
  // Ended or never-completed paid plans: /billing, and the MFAI clock is not used.
  ["canceled, MFAI trial over", { status: "canceled" }, trialOver, "lapsed", "/billing"],
  ["canceled, MFAI trial still running", { status: "canceled" }, inTrial, "lapsed", "/billing"],
  ["canceled, no MFAI trial ever", { status: "canceled" }, fresh, "lapsed", "/billing"],
  ["canceled, period end still in the future", { status: "canceled", cancel_at_period_end: true, current_period_end: daysAhead(5) }, trialOver, "lapsed", "/billing"],
  ["incomplete", { status: "incomplete" }, inTrial, "lapsed", "/billing"],
  ["incomplete_expired", { status: "incomplete_expired" }, inTrial, "lapsed", "/billing"],
  ["paused", { status: "paused" }, trialOver, "lapsed", "/billing"],
  ["a status this code does not know", { status: "something_new" }, inTrial, "lapsed", "/billing"],
  // No subscriptions row: the MFAI trial as before.
  ["no profile row", null, null, "no_trial", "/onboarding"],
  ["trial not started", null, fresh, "no_trial", "/onboarding"],
  ["trial running", null, inTrial, "active", null],
  ["trial over", null, trialOver, "expired", "/trial-expired"],
  // profiles.subscription_status = "active" grants nothing.
  ["profiles says active, no subscriptions row", null, claimsPaid, "expired", "/trial-expired"],
  ["profiles says active, never started a trial", null, { trial_started_at: null, subscription_status: "active" }, "no_trial", "/onboarding"],
  ["profiles says active, subscriptions past_due", { status: "past_due" }, claimsPaid, "past_due", "/billing"],
  ["profiles says active, subscriptions canceled", { status: "canceled" }, claimsPaid, "lapsed", "/billing"],
  ["profiles says active, subscriptions row without a status", { status: null }, claimsPaid, "expired", "/trial-expired"],
];

describe("computeTrialStatus and the layout redirect", () => {
  it.each(TABLE)("%s", (_case, subscription, profile, state, redirect) => {
    const status = computeTrialStatus(profile, subscription, NOW);
    expect(status.state).toBe(state);
    expect(trialGateRedirect(status, "/dashboard", true)).toBe(redirect);
    // Only "error" depends on the environment.
    expect(trialGateRedirect(status, "/dashboard", false)).toBe(redirect);
  });

  it("keeps the 7-day trial: the last millisecond is active, the 7-day mark is expired", () => {
    expect(TRIAL_DAYS).toBe(7);
    const start = new Date(NOW.getTime() - 7 * DAY);
    const p: UserProfile = { trial_started_at: start.toISOString() };
    expect(computeTrialStatus(p, null, new Date(NOW.getTime() - 1))).toMatchObject({ state: "active", daysLeft: 1 });
    expect(computeTrialStatus(p, null, NOW)).toEqual({ state: "expired", endedAt: NOW });
    expect(computeTrialStatus({ trial_started_at: NOW.toISOString() }, null, NOW)).toMatchObject({ state: "active", daysLeft: 7 });
  });

  it("past_due is never paid, however recent the period end: there is no grace period", () => {
    for (const end of [NOW.toISOString(), daysAgo(0.01), daysAgo(1), daysAgo(3), daysAhead(1)]) {
      for (const status of ["past_due", "unpaid"]) {
        expect(computeTrialStatus(trialOver, { status, current_period_end: end }, NOW).state).toBe("past_due");
      }
    }
  });

  it("only active and trialing grant paid access", () => {
    expect(["active", "trialing"].every(subscriptionGrantsAccess)).toBe(true);
    for (const s of ["past_due", "unpaid", "canceled", "incomplete", "incomplete_expired", "paused", "none", "free", "pro", "ACTIVE", "", " ", null, undefined]) {
      expect(subscriptionGrantsAccess(s), String(s)).toBe(false);
    }
  });
});

describe("trialGateRedirect", () => {
  it("an unverifiable account fails closed in production only", () => {
    expect(trialGateRedirect({ state: "error" }, "/dashboard", true)).toBe("/account-check");
    expect(trialGateRedirect({ state: "error" }, "/dashboard", false)).toBeNull();
  });

  it("staff are never redirected, in any state, on any path", () => {
    for (const state of ["no_trial", "expired", "past_due", "lapsed", "error", "active", "paid"]) {
      for (const production of [true, false]) expect(trialGateRedirect({ state } as never, "/dashboard", production, true), state).toBeNull();
    }
    expect(trialGateRedirect({ state: "error" }, "/dashboard", true, false)).toBe("/account-check");
  });

  it("production is NODE_ENV === production and nothing else", () => {
    expect(isProductionRuntime({ NODE_ENV: "production" })).toBe(true);
    for (const NODE_ENV of ["development", "test", undefined]) expect(isProductionRuntime({ NODE_ENV })).toBe(false);
  });

  it("keeps the always-allowed list, so no state can redirect /billing to itself", () => {
    expect([...ALWAYS_ALLOWED]).toEqual(["/billing", "/trial-expired", "/settings"]);
    for (const state of ["no_trial", "expired", "past_due", "lapsed", "error"]) {
      for (const p of ["/billing", "/billing/x", "/settings"]) expect(trialGateRedirect({ state } as never, p, true), `${state} ${p}`).toBeNull();
    }
    expect(trialGateRedirect({ state: "past_due", subscriptionStatus: "past_due" }, "/billingx", true)).toBe("/billing");
  });
});

describe("fetchTrialStatus", () => {
  type Result = { data: unknown; error: { message: string } | null };
  function client(tables: Record<string, Result | Error>) {
    const asked: [string, string, unknown][] = [];
    return {
      asked,
      from(table: string) {
        const q = {
          select: () => q,
          eq: (column: string, value: unknown) => { asked.push([table, column, value]); return q; },
          maybeSingle: async () => { const r = tables[table]; if (r instanceof Error) throw r; return r; },
        };
        return q;
      },
    };
  }
  const ok = (data: unknown): Result => ({ data, error: null });
  const failed: Result = { data: null, error: { message: "synthetic failure" } };
  const run = (c: ReturnType<typeof client>) => fetchTrialStatus(c as never, "user-1", NOW);

  it("reads only the caller's own two rows and applies the paid rule", async () => {
    const c = client({ profiles: ok(trialOver), subscriptions: ok({ status: "active" }) });
    expect((await run(c)).state).toBe("paid");
    expect(c.asked.sort()).toEqual([["profiles", "id", "user-1"], ["subscriptions", "user_id", "user-1"]]);
  });

  it("no profile row is no_trial, not an error", async () => {
    expect((await run(client({ profiles: ok(null), subscriptions: ok(null) }))).state).toBe("no_trial");
  });

  it("a query error or exception on either table is error, even when the other row would pass", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const c of [
      client({ profiles: failed, subscriptions: ok({ status: "active" }) }),
      client({ profiles: ok(inTrial), subscriptions: failed }),
      client({ profiles: new Error("network"), subscriptions: ok(null) }),
      client({ profiles: ok(inTrial), subscriptions: new Error("network") }),
    ]) expect((await run(c)).state).toBe("error");
    warn.mockRestore();
  });
});
