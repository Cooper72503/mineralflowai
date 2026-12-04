import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseFromRouteRequest } from "@/lib/supabase/from-route-request";
import { LIMITS, MAP_AREA, parseCampaignRequest, QUERY_MAX, type MapArea } from "@/lib/intelligence/discovery/parse";

/**
 * Discovery campaigns: start one from a plain-language request (parsed here, deterministically, exactly as the page
 * previews it) and list the signed-in user's campaigns. The screening and deep investigations run on the worker;
 * this route only validates and queues. Access is granted per account (brain_operators.discovery_campaigns, migration
 * 050, checked by the database); DISCOVERY_CAMPAIGNS_ENABLED=false switches campaigns off for the whole deployment.
 */
export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const revalidate = 0;
const headers = { "Cache-Control": "private, no-store" };
const switchedOff = () => process.env.DISCOVERY_CAMPAIGNS_ENABLED === "false";
const coord = z.number().finite();
const Area = z.union([
  z.object({ kind: z.literal("circle"), lat: coord, lng: coord, radiusMiles: z.number().finite().positive().max(MAP_AREA.maxRadiusMiles) }).strict(),
  z.object({ kind: z.literal("polygon"), ring: z.array(z.tuple([coord, coord])).min(3).max(MAP_AREA.maxVertices) }).strict(),
]);
const Input = z.object({
  requestKey: z.string().uuid(),
  query: z.string().trim().min(1).max(QUERY_MAX),
  mapArea: Area.nullable().optional(),
  limits: z.object({
    candidates: z.number().int().min(1).max(LIMITS.candidates.max).optional(),
    deepInvestigations: z.number().int().min(0).max(LIMITS.deepInvestigations.max).optional(),
  }).strict().optional(),
}).strict();

export async function POST(request: NextRequest) {
  const db = await createSupabaseFromRouteRequest(request);
  const { data: { user }, error } = await db.auth.getUser();
  if (error || !user) return NextResponse.json({ error: "Not authenticated" }, { status: 401, headers });
  if (switchedOff()) return NextResponse.json({ error: "Discovery campaigns are not enabled on this deployment." }, { status: 503, headers });
  const parsed = Input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Provide a valid campaign request." }, { status: 400, headers });
  const i = parsed.data;
  const r = parseCampaignRequest(i.query, { mapArea: (i.mapArea ?? null) as MapArea | null, limits: i.limits });
  if (!r.ok) return NextResponse.json({ error: r.message, reason: r.reason, draft: r.draft, used: r.used }, { status: 400, headers });
  const q = await db.rpc("enqueue_discovery_campaign", { p_key: i.requestKey, p_query: i.query, p_spec: r.spec });
  if (q.error || !q.data) {
    const m = q.error?.message ?? "";
    const status = /not enabled for this account/.test(m) ? 403 : /already in progress|already used/.test(m) ? 409 : /Invalid campaign/.test(m) ? 400 : 503;
    return NextResponse.json({ error: status === 503 ? `The campaign could not be queued. Retry; if it persists, confirm migrations 049 and 050 are applied. ${m}` : m }, { status, headers });
  }
  return NextResponse.json({ id: q.data, spec: r.spec }, { status: 202, headers });
}

export async function GET(request: NextRequest) {
  const db = await createSupabaseFromRouteRequest(request);
  const { data: { user }, error } = await db.auth.getUser();
  if (error || !user) return NextResponse.json({ error: "Not authenticated" }, { status: 401, headers });
  const enabled = !switchedOff();
  // Without migration 050 the access check fails, and the account is treated as not granted.
  const access = enabled ? await db.rpc("discovery_access") : { data: false, error: null };
  const r = await db.from("discovery_campaigns").select("id,query,status,phase,stage,deep_planned,deep_done,budget_usd,spent_usd,created_at,finished_at")
    .eq("user_id", user.id).order("created_at", { ascending: false }).limit(25);
  if (r.error) return NextResponse.json({ enabled, operator: false, data: [], error: enabled ? "Campaign history unavailable; confirm migration 049 is applied." : undefined }, { headers });
  return NextResponse.json({ enabled, operator: access.data === true, data: r.data }, { headers });
}
