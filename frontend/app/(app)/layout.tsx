import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { fetchTrialStatus, type TrialStatus } from "@/lib/trial/trial-status";
import { isProductionRuntime, trialGateRedirect } from "@/lib/trial/trial-gate";
import { isInternalStaff } from "@/lib/auth/internal-staff";
import { Sidebar } from "../components/Sidebar";
import { TrialBanner } from "../components/TrialBanner";

export const dynamic = "force-dynamic";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const headersList = await headers();
  const pathname = headersList.get("x-pathname") ?? "/";

  const supabase = await createClient();
  const timeout = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error("auth timeout")), 4000)
  );
  let user = null;
  try {
    const { data } = await Promise.race([supabase.auth.getUser(), timeout]);
    user = data.user;
  } catch {
    redirect("/login");
  }

  // Middleware handles unauthenticated → /login, but guard here too
  if (!user) redirect("/login");

  // Internal staff (MFAI_INTERNAL_USER_IDS; unset or empty means nobody) skip the trial and billing gate entirely,
  // so their account is not even read here.
  const staff = isInternalStaff(user.id);
  const trialStatus: TrialStatus = staff ? { state: "paid" } : await fetchTrialStatus(supabase, user.id);

  // no_trial → /onboarding, expired → /trial-expired, past_due/lapsed → /billing, and in production an
  // unverifiable account ("error") → /account-check. ALWAYS_ALLOWED paths are never redirected.
  const target = trialGateRedirect(trialStatus, pathname, isProductionRuntime(), staff);
  if (target) redirect(target);

  const daysLeft =
    trialStatus.state === "active" ? trialStatus.daysLeft : null;
  const isPaid = trialStatus.state === "paid";

  return (
    <div className="app-shell">
      <Sidebar />
      <main className="app-main">
        {!isPaid && daysLeft !== null && <TrialBanner daysLeft={daysLeft} />}
        {children}
      </main>
    </div>
  );
}
