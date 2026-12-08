/**
 * Internal MineralFlow staff: the only viewers who may see mineral-owner names and mailing data from the county
 * appraisal-district rolls (Cooper, 2026-12-04: owner names and mailing addresses are internal only, no customer
 * access).
 *
 * ASSUMPTION, to be confirmed by Cooper: staff are listed by Supabase user id in the server environment variable
 * MFAI_INTERNAL_USER_IDS (comma-separated UUIDs). It is not set anywhere by this change. Unset, empty or malformed
 * means nobody is staff: the check fails closed. Server-side only; the variable is never exposed to the browser.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The configured staff user ids; entries that are not UUIDs are ignored. */
export function internalStaffIds(env: Record<string, string | undefined> = process.env): Set<string> {
  const raw = env.MFAI_INTERNAL_USER_IDS ?? "";
  return new Set(raw.split(",").map(s => s.trim().toLowerCase()).filter(s => UUID.test(s)));
}

/** True only when userId is a UUID listed in MFAI_INTERNAL_USER_IDS. */
export function isInternalStaff(userId: string | null | undefined, env: Record<string, string | undefined> = process.env): boolean {
  if (!userId || !UUID.test(userId.trim())) return false;
  return internalStaffIds(env).has(userId.trim().toLowerCase());
}
