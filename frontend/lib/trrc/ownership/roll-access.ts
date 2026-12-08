/**
 * The only way the app reads the county mineral rolls (mineral_roll_imports / mineral_roll_interests, migration 038).
 *
 * Since migration 067 the roll tables are server-only: anon and authenticated have no privileges on them, so a
 * user-scoped client gets "permission denied", never rows. Every read therefore goes through a MineralRollReader:
 * the service-role client (frontend/lib/supabase/admin.ts pattern; SUPABASE_SERVICE_ROLE_KEY is never sent to the
 * browser) plus the viewer the result is for. loadLeaseOwnership (mineral-roll.ts) reads with reader.client and
 * returns the result through redactLeaseOwnership (redact.ts) for reader.viewer, so owner names and mailing data
 * reach a customer-facing response, page, PDF, XLSX or JSON only when the viewer is internal staff.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceRoleClient } from "../../supabase/admin";
import { isInternalStaff } from "../../auth/internal-staff";

export interface OwnerDataViewer {
  /** The signed-in user the ownership is being prepared for (the report or package owner), or null. */
  userId: string | null;
  /** Internal staff (MFAI_INTERNAL_USER_IDS) see owner names; everyone else sees ordinal labels. */
  internal: boolean;
}

export interface MineralRollReader {
  /** A service-role client. A user-scoped client is refused by the database (42501) since migration 067. */
  readonly client: SupabaseClient;
  readonly viewer: OwnerDataViewer;
}

/**
 * The roll reader for one viewer, using the server's service-role client (or the service-role client a server
 * process already holds, e.g. an operator script). Null when the server has no service-role credentials, in which
 * case ownership is reported as unavailable rather than as "no owners".
 */
export function mineralRollReader(viewerUserId: string | null, serviceRoleClient?: SupabaseClient | null): MineralRollReader | null {
  if (typeof window !== "undefined") throw new Error("The mineral roll is read only on the server.");
  const client = serviceRoleClient === undefined ? createServiceRoleClient() : serviceRoleClient;
  if (!client) return null;
  return { client, viewer: { userId: viewerUserId, internal: isInternalStaff(viewerUserId) } };
}
