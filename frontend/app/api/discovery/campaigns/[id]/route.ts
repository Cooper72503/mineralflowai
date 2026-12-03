import { NextRequest, NextResponse } from "next/server";
import { createSupabaseFromRouteRequest } from "@/lib/supabase/from-route-request";

/** One campaign for its owner: stage progress, stage summaries, the ranked candidates and their deep investigations. */
export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const revalidate = 0;
const headers = { "Cache-Control": "private, no-store" };
const CAMPAIGN = "id,query,spec_json,status,phase,stage,stage0_json,stage1_json,deep_planned,deep_done,budget_usd,spent_usd,notes_json,error_summary,started_at,finished_at,created_at,updated_at";
const CANDIDATE = "id,candidate_key,rank,opportunity_type,formation,classification,rock_tier,cost_tier,economics_status,subject_json,candidate_json,investigation_id,deep_status";

export async function GET(request: NextRequest, { params }: { params: { id: string } }) {
  const db = await createSupabaseFromRouteRequest(request);
  const { data: { user }, error } = await db.auth.getUser();
  if (error || !user) return NextResponse.json({ error: "Not authenticated" }, { status: 401, headers });
  if (!/^[0-9a-f-]{36}$/i.test(params.id)) return NextResponse.json({ error: "Invalid campaign identifier" }, { status: 400, headers });
  const c = await db.from("discovery_campaigns").select(CAMPAIGN).eq("id", params.id).eq("user_id", user.id).maybeSingle();
  if (c.error) return NextResponse.json({ error: "Campaign unavailable" }, { status: 503, headers });
  if (!c.data) return NextResponse.json({ error: "Campaign not found" }, { status: 404, headers });
  const k = await db.from("discovery_candidates").select(CANDIDATE).eq("campaign_id", params.id).eq("user_id", user.id).order("rank");
  if (k.error) return NextResponse.json({ error: "Candidates unavailable" }, { status: 503, headers });
  const ids = (k.data ?? []).map(x => x.investigation_id).filter((x): x is string => !!x);
  const inv = ids.length ? await db.from("brain_investigations").select("id,title,status,stage,cost_usd,recommendation:result_json->finding->>recommendation").in("id", ids).eq("user_id", user.id) : { data: [], error: null };
  return NextResponse.json({ data: { ...c.data, candidates: k.data ?? [], investigations: inv.data ?? [] } }, { headers });
}
