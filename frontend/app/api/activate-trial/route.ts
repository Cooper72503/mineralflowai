/**
 * POST /api/activate-trial
 *
 * Starts the signed-in user's 7-day MFAI trial, once (Phase 0 P0-B R3). The user is identified from their own
 * session; the write uses the service role, because since migration 068 users cannot write their own `profiles` row.
 *
 * Two atomic statements, so repeated or parallel calls leave exactly one timestamp:
 *  1. insert the profile row if it is missing (on conflict do nothing);
 *  2. start the trial only where trial_started_at is null and subscription_status is null or 'none'.
 * An existing trial_started_at is never moved, and any other status (active, past_due, expired, cancelled, ...) is
 * never touched. `subscriptions`, which decides paid access, is not written here.
 *
 * Response: { ok: true, trial_started_at, already_active }. already_active is true when this call changed nothing.
 */
import { NextResponse } from "next/server";
import { createSupabaseFromRouteRequest } from "@/lib/supabase/from-route-request";
import { createServiceRoleClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function activationFailed(step: string, message: string) {
  console.error(`[activate-trial] ${step} failed:`, message);
  return NextResponse.json(
    { ok: false, error: "Failed to activate trial. Please try again." },
    { status: 500 }
  );
}

export async function POST(request: Request) {
  try {
    const supabase = await createSupabaseFromRouteRequest(request);
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ ok: false, error: "Not authenticated." }, { status: 401 });
    }

    const admin = createServiceRoleClient();
    if (!admin) return activationFailed("setup", "service role is not configured");

    const now = new Date().toISOString();

    // 1. Make sure the row exists. Never changes an existing row.
    const { error: insertError } = await admin
      .from("profiles")
      .upsert(
        { id: user.id, subscription_status: "none", updated_at: now },
        { onConflict: "id", ignoreDuplicates: true }
      );
    if (insertError) return activationFailed("profile insert", insertError.message);

    // 2. One conditional UPDATE: of two parallel calls, the second finds trial_started_at already set.
    const { data: started, error: updateError } = await admin
      .from("profiles")
      .update({ trial_started_at: now, subscription_status: "trialing", updated_at: now })
      .eq("id", user.id)
      .is("trial_started_at", null)
      .or("subscription_status.is.null,subscription_status.eq.none")
      .select("id");
    if (updateError) return activationFailed("trial start", updateError.message);

    const { data: profile, error: readError } = await admin
      .from("profiles")
      .select("trial_started_at")
      .eq("id", user.id)
      .maybeSingle();
    if (readError || !profile) return activationFailed("read back", readError?.message ?? "no profile row");

    return NextResponse.json({
      ok: true,
      trial_started_at: profile.trial_started_at,
      already_active: (started ?? []).length === 0,
    });
  } catch (err) {
    return activationFailed("request", err instanceof Error ? err.message : String(err));
  }
}
