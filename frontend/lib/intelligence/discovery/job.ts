/**
 * One discovery-campaign step as a worker job: the Supabase side of campaign.ts. Bundled into the worker as
 * dist/discovery-engine.mjs (worker/scripts/build-report-engine.mjs) and called by worker/src/campaign-jobs.ts.
 *
 * Every write is fenced by the claim token of the campaign the worker holds. Deep investigations are queued only
 * through enqueue_campaign_investigation (migration 049), which applies the Brain's rules for the campaign's owner.
 * Screening progress (stage 0's candidates, stage 1's batches) is saved in discovery_campaigns.screen_json and
 * discovery_screen_batches (migration 060) so an interrupted screen resumes; saving progress sets attempts back to 0.
 * No model is called here.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { StoreManifest } from "../../geology/bulk/store";
import type { StoreRef } from "./area";
import { stepCampaign, type CampaignDb, type CampaignRow, type CandidateRow, type InvestigationRow, type ScreenBatch, type ScreenStore, type StepResult } from "./campaign";
import { processRunner, processRunnerOptions, screenIsolation } from "./screen-process";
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
  // Until migration 060 is applied the progress column and table are missing: the screen then runs in one step, as
  // before, and an interrupted screen starts again.
  let saving = true;
  const missing = (e: { code?: string; message?: string }) => ["42703", "42P01", "PGRST204", "PGRST205"].includes(e.code ?? "") || /screen_json|discovery_screen_batches/.test(e.message ?? "");
  const screen: ScreenStore = {
    async load() {
      const { data: c, error } = await db.from("discovery_campaigns").select("screen_json").eq("id", job.id).single();
      if (error && missing(error)) { saving = false; return { stage0: null, batches: [] }; }
      if (error) throw Error(`Screening progress not read: ${error.message}`);
      const { data: rows, error: e2 } = await db.from("discovery_screen_batches").select("batch,subject_keys,candidates_json,profiles_built,profiles_failed,runtime_ms").eq("campaign_id", job.id).order("batch");
      if (e2 && missing(e2)) { saving = false; return { stage0: null, batches: [] }; }
      if (e2) throw Error(`Screening progress not read: ${e2.message}`);
      return {
        stage0: (c as { screen_json: unknown } | null)?.screen_json as Awaited<ReturnType<ScreenStore["load"]>>["stage0"] ?? null,
        batches: (rows ?? []).map(r => ({ batch: r.batch, subjects: r.subject_keys, candidates: r.candidates_json, built: r.profiles_built, failed: r.profiles_failed, runtimeMs: r.runtime_ms }) as ScreenBatch),
      };
    },
    async saveStage0(s0) { if (saving) await fenced({ screen_json: s0, attempts: 0 }); },
    async saveBatch(b) {
      if (!saving) return;
      await fenced({ attempts: 0 });
      const { error } = await db.from("discovery_screen_batches").upsert({ campaign_id: job.id, batch: b.batch, subject_keys: b.subjects, candidates_json: b.candidates, profiles_built: b.built, profiles_failed: b.failed, runtime_ms: Math.round(b.runtimeMs) }, { onConflict: "campaign_id,batch" });
      if (error) throw Error(`Screening batch not saved: ${error.message}`);
    },
    async clear() {
      if (!saving) return;
      const { error } = await db.from("discovery_screen_batches").delete().eq("campaign_id", job.id);
      if (error) throw Error(`Screening progress not cleared: ${error.message}`);
      await fenced({ screen_json: null });
    },
  };
  return {
    update: fenced,
    screen,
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
  // Screening runs in a child process at lower priority unless DISCOVERY_SCREEN_ISOLATION=inline (screen-process.ts).
  const runner = o.job.phase === "screen" && screenIsolation() === "process" ? processRunner({ ...processRunnerOptions(), log: o.log }) : undefined;
  try {
    return await stepCampaign(o.job, {
      db: cdb, store: storeFromEnv(), profile, cost, basinOf, deepEnabled: o.deepEnabled, runner,
      progress: async stage => { o.log?.(stage); await cdb.update({ stage }); },
    });
  } finally {
    runner?.close();
  }
}
