import type { SupabaseClient } from "@supabase/supabase-js";
import { checkedQuery } from "./persistence.js";

/**
 * Discovery campaigns (migration 049). One campaign step per poll: stages 0 and 1 screen the TRRC bulk store and
 * rank the candidates rock first (no model); stage 2 queues deep investigations one at a time as ordinary Brain
 * investigations and releases the claim while each runs; stage 3 ranks again. The step logic is the frontend's
 * (lib/intelligence/discovery), bundled as dist/discovery-engine.mjs. Enabled only with DISCOVERY_CAMPAIGNS_ENABLED.
 */
const url = new URL("../dist/discovery-engine.mjs", import.meta.url).href;
type StepResult = { status: "waiting"; stage: string; nextCheck: Date } | { status: "complete"; stage: string } | { status: "failed"; stage: string; error: string };
type Engine = (o: { db: SupabaseClient; job: any; deepEnabled: boolean; log: (line: string) => void }) => Promise<StepResult>;
const defaultEngine: Engine = async o => (await import(url)).runCampaignStep(o);
/**
 * The claim's lease, renewed every minute while a step runs (DISCOVERY_LEASE_MINUTES, default 5, at least 2). When the
 * worker restarts mid-step, the campaign can be claimed again once the lease runs out, and the screen resumes from its
 * saved progress (migration 060). The claim itself sets 15 minutes (049); the first renewal shortens it.
 */
export function leaseMinutes(): number {
  const v = Number(process.env.DISCOVERY_LEASE_MINUTES);
  return Number.isFinite(v) && v >= 2 ? v : 5;
}

export async function processDiscoveryCampaign(db: SupabaseClient, engine: Engine = defaultEngine): Promise<void> {
  const { data } = await checkedQuery(db.rpc("claim_discovery_campaign"), "Campaign claim");
  const job = data?.[0];
  if (!job) return;
  const fenced = async (patch: Record<string, unknown>) => {
    const { data: rows } = await checkedQuery(db.from("discovery_campaigns").update({ ...patch, updated_at: new Date().toISOString() })
      .eq("id", job.id).eq("claim_token", job.claim_token).eq("status", "running").select("id"), "Campaign fenced update");
    if (!rows?.length) throw Error("Campaign claim lost");
  };
  let heartbeatActive = false;
  const timer = setInterval(() => {
    if (heartbeatActive) return;
    heartbeatActive = true;
    fenced({ lease_until: new Date(Date.now() + leaseMinutes() * 60_000).toISOString() }).catch(e => console.error(`[campaign ${job.id}] heartbeat`, e)).finally(() => { heartbeatActive = false; });
  }, 60_000);
  const finish = async (status: string, stage: string, nextCheck: Date | null) => {
    const { data: ok } = await checkedQuery(db.rpc("finish_discovery_campaign", { p_id: job.id, p_token: job.claim_token, p_status: status, p_stage: stage.slice(0, 500), p_next_check: nextCheck?.toISOString() ?? null }), "Campaign step");
    if (!ok) throw Error("Campaign step rejected: expired or replaced claim");
  };
  try {
    // Deep investigations need the Brain worker; without it they would wait forever.
    const r = await engine({ db, job, deepEnabled: process.env.MINERALFLOW_BRAIN_ENABLED === "true", log: line => console.log(`[campaign ${job.id.slice(0, 8)}] ${line}`) });
    if (r.status === "failed") {
      await fenced({ error_summary: r.error });
      await finish("failed", r.stage, null);
    } else await finish(r.status, r.stage, r.status === "waiting" ? r.nextCheck : null);
    console.log(`[campaign ${job.id}] ${r.status}: ${r.stage}`);
  } catch (error) {
    console.error(`[campaign ${job.id}]`, error);
    await fenced({ error_summary: error instanceof Error ? error.message : String(error) }).catch(() => undefined);
    await finish("failed", "Campaign failed; the stages completed so far are kept", null).catch(() => undefined);
  } finally {
    clearInterval(timer);
  }
}
