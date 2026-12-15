import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { fetchTrialStatus } from "@/lib/trial/trial-status";
import { OnboardingClient } from "./OnboardingClient";

export const dynamic = "force-dynamic";

export default async function OnboardingPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/login");

  const trialStatus = await fetchTrialStatus(supabase, user.id);

  // Already has an active trial or paid plan — send to dashboard
  if (trialStatus.state === "active" || trialStatus.state === "paid") {
    redirect("/dashboard");
  }

  // A paid plan whose payment failed or that ended: update payment or resubscribe, never a new MFAI trial.
  if (trialStatus.state === "past_due" || trialStatus.state === "lapsed") {
    redirect("/billing");
  }

  return <OnboardingClient email={user.email ?? ""} />;
}
