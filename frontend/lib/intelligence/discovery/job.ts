/**
 * One discovery-campaign step as a worker job: the Supabase side of campaign.ts. Bundled into the worker as
 * dist/discovery-engine.mjs (worker/scripts/build-report-engine.mjs) and called by worker/src/campaign-jobs.ts.
 *
 * Every write is fenced by the claim token of the campaign the worker holds. Deep investigations are queued only
 * through enqueue_campaign_investigation (migration 049), which applies the Brain's rules for the campaign's owner.
 * No model is called here.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { StoreManifest } from "../../geology/bulk/store";
import type { StoreRef } from "./area";
import { stepCampaign, type CampaignDb, type CampaignRow, type CandidateRow, type InvestigationRow, type StepResult } from "./campaign";
import { discoveryWiring } from "./wiring";

export interface CampaignJob extends CampaignRow { claim_token: string }

/** The bulk store mirrored on this worker (MINERALFLOW_BULK_DIR), or null. */
export function storeFromEnv(dir = process.env.MINERALFLOW_BULK_DIR): StoreRef | null {
  if (!dir || !existsSync(path.join(dir, "manifest.json"))) return null;
  return { dir, manifest: JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf8")) as StoreManifest };
}

export function supabaseCampaignDb(db: SupabaseClient, job: CampaignJob): CampaignDb {
  const fenced = async (patch: Record<string, unknown>) => {
    const { data, error } = await db.from("discovery_campaigns").update({ ...patch, updated_at: new Date().toISOString() })
      .eq("id", job.id).eq("claim_token", job.claim_token).eq("status", "running").select("id");
    if (error) throw Error(`Campaign update failed: ${error.message}`);
    if (!data?.length) throw Error("Campaign claim lost");
  };
  return {
    update: fenced,
    async insertCandidates(rows) {
      await fenced({});
      for (let i = 0; i < rows.length; i += 50) {
        const { error } = await db.from("discovery_candidates").upsert(rows.slice(i, i + 50).map(r => ({ ...r, campaign_id: job.id, user_id: job.user_id })), { onConflict: "campaign_id,candidate_key" });
        if (error) throw Error(`Candidates not stored: ${error.message}`);
      }
    },
    async candidates() {
      const { data, error } = await db.from("discovery_candidates").select("id,candidate_key,rank,opportunity_type,formation,classification,rock_tier,cost_tier,economics_status,subject_json,candidate_json,investigation_id,deep_status")
        .eq("campaign_id", job.id).order("rank");
      if (error) throw Error(`Candidates not read: ${error.message}`);
      return (data ?? []) as CandidateRow[];
    },
    async updateCandidate(id, patch) {
      await fenced({});
      const { error } = await db.from("discovery_candidates").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id).eq("campaign_id", job.id);
      if (error) throw Error(`Candidate not updated: ${error.message}`);
    },
    async investigations(ids) {
      const { data, error } = await db.from("brain_investigations").select("id,status,outcome,cost_usd,result_json,error_summary,title").in("id", ids).eq("user_id", job.user_id);
      if (error) throw Error(`Investigations not read: ${error.message}`);
      return (data ?? []) as InvestigationRow[];
    },
    async enqueueInvestigation(a) {
      const { data, error } = await db.rpc("enqueue_campaign_investigation", { p_campaign: job.id, p_token: job.claim_token, p_candidate: a.candidateId, p_kind: a.kind, p_request: a.request, p_title: a.title.slice(0, 200), p_max_usd: a.maxUsd });
      if (error) throw Error(`Deep investigation not queued: ${error.message}`);
      const r = (Array.isArray(data) ? data[0] : data) as { outcome: string; investigation_id: string | null; retry_at: string | null } | null;
      if (r?.outcome === "queued" && r.investigation_id) return { outcome: "queued", investigationId: r.investigation_id };
      if (r?.outcome === "busy") return { outcome: "busy" };
      if (r?.outcome === "daily_limit") return { outcome: "daily_limit", retryAt: r.retry_at };
      if (r?.outcome === "not_operator") return { outcome: "not_operator" };
      throw Error("Deep investigation not queued: unexpected reply");
    },
  };
}

/** Run the claimed campaign's next step. */
export async function runCampaignStep(o: { db: SupabaseClient; job: CampaignJob; deepEnabled: boolean; log?: (line: string) => void }): Promise<StepResult> {
  const cdb = supabaseCampaignDb(o.db, o.job);
  const { profile, cost, basinOf } = discoveryWiring();
  return stepCampaign(o.job, {
    db: cdb, store: storeFromEnv(), profile, cost, basinOf, deepEnabled: o.deepEnabled,
    progress: async stage => { o.log?.(stage); await cdb.update({ stage }); },
  });
}
