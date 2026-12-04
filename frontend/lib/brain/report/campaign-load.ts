/**
 * Reads a campaign, its candidates and their linked deep investigations for the report routes, through the signed-in
 * user's own Supabase session (row-level security) and filtered by the user's id as well. Never the service role:
 * a campaign another user owns is simply not found.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CampaignReportInput } from "./campaign";
import type { InvestigationInput } from "./model";

const CAMPAIGN = "id,query,spec_json,status,phase,stage,stage0_json,stage1_json,deep_planned,deep_done,notes_json,error_summary,created_at,finished_at";
const CANDIDATE = "id,rank,classification,deep_status,investigation_id,candidate_json";
const INVESTIGATION = "id,kind,title,status,request_json,result_json,model,cost_usd,turns,started_at,finished_at,outcome,error_summary";
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type Loaded = { ok: true; input: CampaignReportInput } | { ok: false; status: number; error: string };

/** The campaign report's input; with `candidateId`, only that candidate and its investigation. */
export async function loadCampaignReportInput(db: SupabaseClient, userId: string, campaignId: string, o: { candidateId?: string } = {}): Promise<Loaded> {
  const c = await db.from("discovery_campaigns").select(CAMPAIGN).eq("id", campaignId).eq("user_id", userId).maybeSingle();
  if (c.error) return { ok: false, status: 503, error: "Campaign unavailable" };
  if (!c.data) return { ok: false, status: 404, error: "Campaign not found" };
  let q = db.from("discovery_candidates").select(CANDIDATE).eq("campaign_id", campaignId).eq("user_id", userId);
  if (o.candidateId) q = q.eq("id", o.candidateId);
  const k = await q.order("rank");
  if (k.error) return { ok: false, status: 503, error: "Candidates unavailable" };
  const rows = (k.data ?? []) as { id: string; rank: number; classification: string; deep_status: string; investigation_id: string | null; candidate_json: CampaignReportInput["candidates"][number]["data"] }[];
  if (o.candidateId && !rows.length) return { ok: false, status: 404, error: "Candidate not found" };
  const ids = rows.map(r => r.investigation_id).filter((x): x is string => !!x);
  const inv = ids.length ? await db.from("brain_investigations").select(INVESTIGATION).in("id", ids).eq("user_id", userId) : { data: [], error: null };
  if (inv.error) return { ok: false, status: 503, error: "Investigations unavailable" };
  const d = c.data as Record<string, unknown>;
  type InvRow = { id: string; kind: string; title: string; status: string; request_json: InvestigationInput["request"]; result_json: InvestigationInput["result"] | null; model: string | null; cost_usd: number | string; turns: number; started_at: string | null; finished_at: string | null; outcome: string | null; error_summary: string | null };
  return { ok: true, input: {
    campaign: { id: String(d.id), query: String(d.query), spec: d.spec_json as CampaignReportInput["campaign"]["spec"], status: String(d.status), phase: String(d.phase), stage: String(d.stage ?? ""),
      stage0: (d.stage0_json ?? null) as CampaignReportInput["campaign"]["stage0"], stage1: (d.stage1_json ?? null) as CampaignReportInput["campaign"]["stage1"],
      deepPlanned: Number(d.deep_planned ?? 0), deepDone: Number(d.deep_done ?? 0), notes: Array.isArray(d.notes_json) ? (d.notes_json as string[]) : [], errorSummary: (d.error_summary as string | null) ?? null,
      createdAt: String(d.created_at), finishedAt: (d.finished_at as string | null) ?? null },
    candidates: rows.map(r => ({ id: r.id, rank: r.rank, classification: r.classification, deepStatus: r.deep_status, investigationId: r.investigation_id, data: r.candidate_json })),
    investigations: ((inv.data ?? []) as InvRow[]).map(x => ({ id: x.id, title: x.title, status: x.status, outcome: x.outcome, errorSummary: x.error_summary,
      input: x.result_json ? { id: x.id, title: x.title, kind: x.kind, request: x.request_json, model: x.model, costUsd: Number(x.cost_usd), turns: x.turns, startedAt: x.started_at, finishedAt: x.finished_at, outcome: x.outcome, result: x.result_json } : null })),
    preparedAt: new Date().toISOString(),
  } };
}
