import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * Where the (app) layout sends a signed-in user, in production, when their trial or subscription could not be read
 * (Phase 0 P0-B R2). It needs a session but no trial, and it sits outside (app), so it never redirects to itself.
 * The retry link goes back through the (app) layout, which checks again.
 */
export default async function AccountCheckPage() {
  let signedIn = false;
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.getUser();
    signedIn = !error && !!data.user;
  } catch {
    signedIn = false;
  }
  if (!signedIn) redirect("/login");

  return (
    <div style={{
      width: "100%",
      maxWidth: 460,
      background: "#ffffff",
      borderRadius: 16,
      padding: "2.5rem 2rem",
      boxShadow: "0 25px 60px rgba(0,0,0,0.4)",
      textAlign: "center",
    }}>
      <h1 style={{ fontSize: "1.5rem", fontWeight: 800, color: "#0f172a", marginBottom: "0.5rem" }}>
        We can&apos;t verify your account right now
      </h1>
      <p style={{ fontSize: "0.9rem", color: "#6b7280", lineHeight: 1.6, marginBottom: "1.75rem" }}>
        Your trial or subscription status could not be checked. This is usually temporary. Please try again in a moment.
      </p>

      <a
        href="/dashboard"
        style={{
          display: "block",
          padding: "0.85rem",
          borderRadius: 10,
          background: "#2563eb",
          color: "#fff",
          fontSize: "1rem",
          fontWeight: 700,
          textDecoration: "none",
          marginBottom: "0.85rem",
        }}
      >
        Try again
      </a>

      <p style={{ fontSize: "0.82rem", color: "#6b7280", marginBottom: "1.25rem" }}>
        If this keeps happening, email us at{" "}
        <a href="mailto:support@mineralflowai.com" style={{ color: "#2563eb" }}>
          support@mineralflowai.com
        </a>
      </p>

      <a href="/api/auth/signout" style={{ fontSize: "0.8rem", color: "#9ca3af", textDecoration: "underline" }}>
        Sign out
      </a>
    </div>
  );
}
