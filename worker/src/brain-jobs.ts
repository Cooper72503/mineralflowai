import type { SupabaseClient } from "@supabase/supabase-js";
import { readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkedQuery } from "./persistence.js";

/**
 * Deep geological investigations by the MineralFlow Brain. One at a time: the
 * investigation reasons through the configured inference provider (credentials
 * in this worker's environment only), behind a spending meter capped at the
 * investigation's limit ($5) less whatever an interrupted earlier attempt spent.
 * Progress is written after every turn; documents go to private storage under
 * the owner's folder; the finished result is published through a fenced RPC.
 */
const url = new URL("../dist/brain-engine.mjs", import.meta.url).href;
type Engine = (o: Record<string, unknown>) => Promise<{ outcome: string; model: string; turns: number; costUsd: number; audit: string; documentsDir: string; documents: { name: string; sha256: string; bytes: number; contentType: string; label: string; evidence: string[]; url: string | null }[]; result: Record<string, unknown> }>;
const defaultEngine: Engine = async o => (await import(url)).runBrainJob(o);
const HARD_CAP_USD = 5;

export async function processBrainInvestigation(db: SupabaseClient, engine: Engine = defaultEngine): Promise<void> {
  const { data } = await checkedQuery(db.rpc("claim_brain_investigation"), "Brain claim");
  const job = data?.[0];
  if (!job) return;
  const controller = new AbortController();
  const fenced = async (patch: Record<string, unknown>) => {
    const { data: rows } = await checkedQuery(db.from("brain_investigations").update({ ...patch, updated_at: new Date().toISOString() })
      .eq("id", job.id).eq("claim_token", job.claim_token).eq("status", "running").select("id"), "Brain fenced update");
    if (!rows?.length) { controller.abort(); throw Error("Brain investigation claim lost"); }
  };
  const lease = () => new Date(Date.now() + 10 * 60_000).toISOString();
  let heartbeatError: unknown = null;
  const timer = setInterval(() => { fenced({ lease_until: lease() }).catch(e => { heartbeatError = e; controller.abort(); }); }, 60_000);
  const priorCost = Number(job.cost_usd ?? 0);
  const cap = Math.min(HARD_CAP_USD, Number(process.env.MINERALFLOW_BRAIN_MAX_USD ?? HARD_CAP_USD), Number(job.max_usd ?? HARD_CAP_USD));
  const outDir = path.join(os.tmpdir(), "mineralflow-brain", job.id);
  let lastWrite = 0, latestCost = priorCost;
  try {
    const out = await engine({
      request: job.request_json, db, outDir, ownerId: job.user_id ?? null, maxUsd: cap - priorCost, priorCostUsd: priorCost, signal: controller.signal,
      log: (line: string) => console.log(`[brain ${job.id.slice(0, 8)}] ${line}`),
      onProgress: async (p: { stage: string; turn: number; costUsd: number; events: unknown[] }) => {
        latestCost = p.costUsd;
        // Every turn is written; the cost column always reflects what has been spent so far.
        if (Date.now() - lastWrite < 1500) await new Promise(r => setTimeout(r, 1500 - (Date.now() - lastWrite)));
        lastWrite = Date.now();
        await fenced({ stage: p.stage, turns: p.turn, cost_usd: Math.round(p.costUsd * 1e4) / 1e4, progress_json: p.events, lease_until: lease() });
      },
    });
    if (heartbeatError) throw heartbeatError;
    const stored: Record<string, unknown>[] = [];
    for (const d of out.documents) {
      const key = `${job.user_id}/${job.id}/${d.name}`;
      const { error } = await db.storage.from("brain-documents").upload(key, readFileSync(path.join(out.documentsDir, d.name)), { contentType: d.contentType, upsert: true });
      stored.push({ ...d, storagePath: error ? null : key, uploadError: error?.message ?? null });
    }
    const { data: saved } = await checkedQuery(db.rpc("finish_brain_investigation", { p_id: job.id, p_token: job.claim_token, p_outcome: out.outcome, p_result: out.result, p_audit: out.audit,
      p_documents: stored, p_cost: Math.round(out.costUsd * 1e4) / 1e4, p_turns: out.turns, p_model: out.model }), "Brain publication");
    if (!saved) throw Error("Brain publication rejected: expired or replaced claim");
    console.log(`[brain ${job.id}] ${out.outcome} after ${out.turns} turns; $${out.costUsd.toFixed(2)}; ${stored.length} documents`);
  } catch (error) {
    console.error(`[brain ${job.id}]`, error);
    await fenced({ status: "failed", stage: "Investigation failed; partial progress is kept", error_summary: error instanceof Error ? error.message : String(error),
      cost_usd: Math.round(latestCost * 1e4) / 1e4, claim_token: null, lease_until: null, finished_at: new Date().toISOString() }).catch(() => undefined);
  } finally {
    clearInterval(timer);
    rmSync(outDir, { recursive: true, force: true });
  }
}
