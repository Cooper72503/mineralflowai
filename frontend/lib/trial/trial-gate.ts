/**
 * The (app) layout's trial and billing redirect decision (Phase 0 P0-B R2, R6), kept pure so it is table-testable.
 *
 *  - no_trial          → /onboarding
 *  - expired           → /trial-expired  (MFAI trial over, never paid)
 *  - past_due, lapsed  → /billing        (a paid plan whose payment failed or that ended: update payment or resubscribe)
 *  - error             → /account-check in production (fail closed); passes only when NODE_ENV !== "production"
 *  - active, paid      → no redirect
 * Paths on ALWAYS_ALLOWED are never redirected (they do not need a trial). /account-check lives outside (app), so
 * this decision never runs on it. Internal staff (MFAI_INTERNAL_USER_IDS, lib/auth/internal-staff.ts) are never
 * redirected at all (Cooper, 2026-12-17).
 */
import type { TrialStatus } from "./trial-status";

/** Routes reachable even when the trial is over or payment is failing. */
export const ALWAYS_ALLOWED: readonly string[] = ["/billing", "/trial-expired", "/settings"];

export const ACCOUNT_CHECK_PATH = "/account-check";

/** Production means a production build: `next build` (Vercel production and preview deployments) sets this. */
export function isProductionRuntime(env: { NODE_ENV?: string } = process.env): boolean {
  return env.NODE_ENV === "production";
}

export function isAlwaysAllowed(pathname: string): boolean {
  return ALWAYS_ALLOWED.some(p => pathname === p || pathname.startsWith(`${p}/`));
}

/** Where the (app) layout sends this user, or null to render the page. Staff skip the gate entirely. */
export function trialGateRedirect(status: TrialStatus, pathname: string, production: boolean, staff = false): string | null {
  if (staff || isAlwaysAllowed(pathname)) return null;
  switch (status.state) {
    case "no_trial": return "/onboarding";
    case "expired": return "/trial-expired";
    case "past_due":
    case "lapsed": return "/billing";
    case "error": return production ? ACCOUNT_CHECK_PATH : null;
    case "active":
    case "paid": return null;
  }
}
