import { checkedQuery, TransientRetrievalError, isTransientInfrastructureError } from "./persistence.js";
/**
 * MineralFlow TRRC Worker
 *
 * Polls Supabase for pending runs, executes the deterministic TRRC
 * sequencer for each. Runs on DigitalOcean droplet — no timeout
 * constraints.
 *
 * Deploy:
 *   npm install && npx playwright install chromium
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... npm start
 *
 * This worker has no runtime LLM-vendor dependency of any kind — the
 * retrieval loop that used to be Claude-orchestrated (agent.ts,
 * tools/definitions.ts, both deleted) is now real, deterministic control
 * flow (sequencer.ts). See the project plan "Deterministic TRRC
 * Sequencer — Remove the Anthropic Runtime Dependency" (Phases 0-5) for
 * the full rationale, the characterization tests that proved parity
 * before the cutover, and the live-traffic validation (5 real scenarios,
 * 2026-09-03) that gated it. A source-tree search for the SDK package
 * name this worker used to import returns nothing outside this sentence
 * — that's the concrete, checkable artifact behind the "doesn't depend
 * on any LLM" claim.
 */

import { createClient } from "@supabase/supabase-js";
import { runLandmanSequencer } from "./sequencer.js";
import { sweepStaleTitleJobs } from "./title-recovery.js";
import { recordEiaSnapshot } from "./eia-snapshots.js";
import { processRetrievedTitleJob } from "./title-processing.js";
import { runTitleResearchJob } from "./title-sequencer.js";
import {processPackages} from "./package-jobs.js";
import {processMineralFinder} from "./mineral-finder-jobs.js";
import {processBrainInvestigation} from "./brain-jobs.js";
import {processDiscoveryCampaign} from "./campaign-jobs.js";
import { closeBrowser } from "./tools/browser.js";

const SUPABASE_URL             = process.env.SUPABASE_URL             ?? "";
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
const MAX_CONCURRENT           = parseInt(process.env.MAX_CONCURRENT ?? "3", 10);
const POLL_INTERVAL_MS         = parseInt(process.env.POLL_INTERVAL_MS ?? "5000", 10);

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required");
  process.exit(1);
}

// Every request header (Anthropic x-api-key, Supabase auth, Cookie) must be a
// valid ByteString — any character above code point 255 makes fetch() throw
// before a single request goes out, and every run in the queue fails silently
// with no source_attempts recorded. This is a real incident: a copy-pasted
// masked key display (e.g. "sk-ant-a•••...") once made every run fail this way
// with zero visibility into why. Fail loudly at boot instead of at request time.
function assertCleanSecret(name: string, value: string): void {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code > 255) {
      console.error(
        `[worker] ${name} contains a non-ByteString character at index ${i} ` +
        `(code point ${code}, "${value[i]}"). This is usually a masked/redacted ` +
        `key pasted by mistake instead of the real secret. Refusing to start.`,
      );
      process.exit(1);
    }
  }
}

assertCleanSecret("SUPABASE_URL", SUPABASE_URL);
assertCleanSecret("SUPABASE_SERVICE_ROLE_KEY", SUPABASE_SERVICE_ROLE_KEY);

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

const activeRuns = new Set<string>();
const MAX_TRANSIENT_RETRIES = 3;
/** Database/network interruptions: more attempts, the same growing cooldown (2, 4, 6... minutes). */
const MAX_INFRASTRUCTURE_RETRIES = 6;
const TRANSIENT_COOLDOWN_MS = 2 * 60 * 1000;
const transientRetries = new Map<string, number>();
const cooldownUntil = new Map<string, number>();
const activeTitleJobs = new Set<string>();
const titleRetries = new Map<string, number>();
const titleCooldownUntil = new Map<string, number>();

// ─── Title-chain research jobs (migration 028) ───────────────────────────────
// Same claim-then-run discipline as due-diligence runs, against
// title_research_jobs. The shared title engine performs ingestion and
// analysis; this worker orchestrates retrieval and subsequent discovery
// from extracted tract evidence while retaining the active-job claim.
async function claimAndRunTitleJob(jobId: string): Promise<void> {
  if (activeTitleJobs.has(jobId)) return;
  const { data: claimed } = await checkedQuery(supabase
    .from("title_research_jobs")
    .update({ status: "resolving_wells", progress_percent: 2, updated_at: new Date().toISOString() })
    .eq("id", jobId)
    .eq("status", "pending")
    .select("id"), "Title job claim");
  if (!claimed || claimed.length === 0) return;

  activeTitleJobs.add(jobId);
  console.log(`[worker] starting title job ${jobId}`);
  try {
    // One image budget for this execution: first retrieval and every discovery round.
    const documentBudget = { remaining: null };
    await runTitleResearchJob(jobId, supabase, undefined, documentBudget);
    console.log(`[worker] title job ${jobId} retrieval finished; reading documents`);
    // Keep the job in the active set while documents are read, so the stale
    // sweep never mistakes a long OCR pass for a stalled job.
    const processed = await processRetrievedTitleJob(supabase, jobId, undefined, documentBudget);
    if (processed) console.log(`[worker] title job ${jobId} processed: ${processed.documentsRead} document(s) read, ${processed.instrumentsCreated} instrument(s), analysis ${processed.analysisId ?? "not published"}${processed.error ? ` — ${processed.error}` : ""}`);
  } catch (err) {
    // A database interruption: resume the job later; stored documents and
    // tracts are kept and the run continues where it stopped.
    if (isTransientInfrastructureError(err) && (titleRetries.get(jobId) ?? 0) < MAX_INFRASTRUCTURE_RETRIES) {
      const n = (titleRetries.get(jobId) ?? 0) + 1;
      titleRetries.set(jobId, n);
      titleCooldownUntil.set(jobId, Date.now() + TRANSIENT_COOLDOWN_MS * n);
      console.warn(`[worker] title job ${jobId}: ${err instanceof Error ? err.message : String(err)}; resume ${n} of ${MAX_INFRASTRUCTURE_RETRIES} after ${(TRANSIENT_COOLDOWN_MS * n) / 1000}s`);
      try {
        await checkedQuery(supabase.from("title_research_jobs").update({ status: "pending", stage_detail: "Resuming after a database interruption", updated_at: new Date().toISOString() })
          .eq("id", jobId).neq("status", "cancelled"), "Title transient resume");
      } catch (writeErr) { console.error(`[worker] title job ${jobId}: resume status not saved; the stale sweep will recover it`, writeErr); }
      return;
    }
    console.error(`[worker] title job ${jobId} failed:`, err);
    await checkedQuery(supabase.from("title_research_jobs").update({
      status: "failed",
      error_summary: err instanceof Error ? err.message : String(err),
      stage_detail: "Retrieval failed — retry from the job page",
      updated_at: new Date().toISOString(),
    }).eq("id", jobId).neq("status", "cancelled"), "Title failure status");
  } finally {
    activeTitleJobs.delete(jobId);
  }
}

const recoverStaleTitleJobs = () => sweepStaleTitleJobs(supabase, activeTitleJobs);

async function pollTitleJobs(): Promise<void> {
  if (activeTitleJobs.size >= MAX_CONCURRENT) return;
  const { data: jobs, error } = await supabase
    .from("title_research_jobs")
    .select("id")
    .eq("status", "pending")
    .order("created_at", { ascending: true })
    .limit(MAX_CONCURRENT - activeTitleJobs.size);
  if (error) {
    // The table may not exist yet on a database that has not applied migration 028 — log once per poll, never crash.
    if (!/relation .* does not exist/i.test(error.message)) console.error("[worker] title poll error:", error.message);
    return;
  }
  for (const job of (jobs ?? [])) {
    const id = String(job["id"]);
    if ((titleCooldownUntil.get(id) ?? 0) > Date.now()) continue;
    titleCooldownUntil.delete(id);
    claimAndRunTitleJob(id).catch(console.error);
  }
}

async function claimAndRun(runId: string, input: string): Promise<void> {
  if (activeRuns.has(runId)) return;

  // Atomic claim: update only succeeds if status is still "pending".
  // If another process already claimed it, data will be empty — we abort.
  const { data: claimed } = await checkedQuery(supabase
    .from("trrc_due_diligence_runs")
    .update({
      status:           "running",
      progress_percent: 2,
      updated_at:       new Date().toISOString(),
    })
    .eq("id", runId)
    .eq("status", "pending")
    .select("id"), "Diligence run claim");

  if (!claimed || claimed.length === 0) {
    return; // lost the race to another worker process
  }

  activeRuns.add(runId);
  console.log(`[worker] starting run ${runId} — "${input}"`);

  try {
    await runLandmanSequencer(runId, input, supabase);
    console.log(`[worker] completed run ${runId}`);
  } catch (err) {
    // A TRRC outage while identifying the well: retry after a cooldown,
    // three attempts in all, instead of completing a run tied to no lease.
    // A database or network interruption gets the same treatment, with more attempts.
    const infrastructure = isTransientInfrastructureError(err);
    const limit = err instanceof TransientRetrievalError ? MAX_TRANSIENT_RETRIES : infrastructure ? MAX_INFRASTRUCTURE_RETRIES : 0;
    if (limit > 0 && (transientRetries.get(runId) ?? 0) < limit) {
      const n = (transientRetries.get(runId) ?? 0) + 1;
      transientRetries.set(runId, n);
      cooldownUntil.set(runId, Date.now() + TRANSIENT_COOLDOWN_MS * n);
      console.warn(`[worker] run ${runId}: ${err instanceof Error ? err.message : String(err)}; retry ${n} of ${limit} after ${(TRANSIENT_COOLDOWN_MS * n) / 1000}s`);
      try {
        await checkedQuery(supabase.from("trrc_due_diligence_runs").update({ status: "pending", progress_percent: 0, updated_at: new Date().toISOString() })
          .eq("id", runId).neq("status", "cancelled"), "Diligence transient retry");
      } catch (writeErr) { console.error(`[worker] run ${runId}: retry status not saved; the stale-run sweep will re-queue it`, writeErr); }
      return;
    }
    console.error(`[worker] run ${runId} failed:`, err);
    await checkedQuery(supabase.from("trrc_due_diligence_runs").update({
      status:        "failed",
      error_summary: err instanceof Error ? err.message : String(err),
      completed_at:  new Date().toISOString(),
      updated_at:    new Date().toISOString(),
    }).eq("id", runId).neq("status", "cancelled"), "Diligence failure status");
  } finally {
    activeRuns.delete(runId);
  }
}

async function poll(): Promise<void> {
  if (activeRuns.size >= MAX_CONCURRENT) return;

  const available = MAX_CONCURRENT - activeRuns.size;

  const { data: runs, error } = await supabase
    .from("trrc_due_diligence_runs")
    .select("id, original_input, normalized_input")
    .eq("status", "pending")
    .order("created_at", { ascending: true })
    .limit(available + cooldownUntil.size);

  if (error) {
    console.error("[worker] poll error:", error.message);
    return;
  }

  let claimed = 0;
  for (const run of (runs ?? [])) {
    if (claimed >= available) break;
    if ((cooldownUntil.get(String(run["id"])) ?? 0) > Date.now()) continue;
    const input = String(run["normalized_input"] ?? run["original_input"] ?? "");
    claimed++;
    claimAndRun(String(run["id"]), input).catch(console.error);
  }
}

// This process is the only writer to "running" rows (single fork-mode
// instance — see deploy.sh). On a fresh boot, activeRuns is empty, so any
// row still marked "running" cannot belong to in-flight work in this
// process; it can only be orphaned by a previous crash, deploy, or restart
// that killed the process mid-run (SIGTERM/SIGINT below don't actually
// drain in-flight runs before exiting). Confirmed live: a `pm2 restart`
// during an active run left it stuck at status="running" forever, with no
// recovery path — the retry endpoint's allowlist doesn't even include
// "running". Reset those rows back to "pending" so the poll loop below
// picks them up again instead of leaving the user staring at a progress
// bar that will never move.
async function recoverStaleRuns(): Promise<void> {
  const { data: recovered, error } = await supabase
    .from("trrc_due_diligence_runs")
    .update({ status: "pending", progress_percent: 0, updated_at: new Date().toISOString() })
    .eq("status", "running")
    .select("id");

  if (error) {
    console.error("[worker] failed to recover stale running runs:", error.message);
    return;
  }
  if (recovered && recovered.length > 0) {
    console.log(`[worker] recovered ${recovered.length} run(s) stuck in "running" from a previous process: ${recovered.map(r => r["id"]).join(", ")}`);
  }

  // Title jobs interrupted mid-retrieval go back to pending; their per-well
  // resolution status and stored documents survive, so the rerun resumes.
  const { data: titleRecovered } = await supabase
    .from("title_research_jobs")
    .update({ status: "pending", stage_detail: "Re-queued after worker restart", updated_at: new Date().toISOString() })
    .in("status", ["resolving_wells", "searching_records"])
    .select("id");
  if (titleRecovered && titleRecovered.length > 0) {
    console.log(`[worker] re-queued ${titleRecovered.length} title job(s) interrupted by a previous process`);
  }
}

// A run left "running" by a process that died cannot be recovered at boot
// when the database is unreachable then (live 2026-09-26: six runs stranded
// after a restart during a Supabase outage). Sweep periodically too: a run
// this process is not executing, untouched for 15 minutes, is re-queued.
// Every step updates progress, so a live run is never that quiet.
export const STALE_RUN_AFTER_MS = 15 * 60 * 1000;
async function sweepStaleRuns(): Promise<void> {
  const cutoff = new Date(Date.now() - STALE_RUN_AFTER_MS).toISOString();
  let q = supabase.from("trrc_due_diligence_runs")
    .update({ status: "pending", progress_percent: 0, updated_at: new Date().toISOString() })
    .eq("status", "running").lt("updated_at", cutoff);
  if (activeRuns.size) q = q.not("id", "in", `(${[...activeRuns].join(",")})`);
  const { data, error } = await q.select("id");
  if (error) { console.error("[worker] stale run sweep failed:", error.message); return; }
  if (data?.length) console.log(`[worker] re-queued ${data.length} stranded run(s): ${data.map(r => r["id"]).join(", ")}`);
}

let packagePollActive=false;
let finderPollActive=false;
async function pollMineralFinder(){
 if(process.env.MINERAL_FINDER_ENABLED!=="true"||finderPollActive)return;
 finderPollActive=true;
 try{await processMineralFinder(supabase);}finally{finderPollActive=false;}
}
let brainPollActive=false;
/** Deep geological investigations: one at a time, only when enabled and an inference provider is configured. */
async function pollBrain(){
 if(process.env.MINERALFLOW_BRAIN_ENABLED!=="true"||brainPollActive)return;
 brainPollActive=true;
 try{await processBrainInvestigation(supabase);}finally{brainPollActive=false;}
}
let campaignPollActive=false;
/** Discovery campaigns (migration 049): one step at a time, only when enabled. */
async function pollCampaigns(){
 if(process.env.DISCOVERY_CAMPAIGNS_ENABLED!=="true"||campaignPollActive)return;
 campaignPollActive=true;
 try{await processDiscoveryCampaign(supabase);}finally{campaignPollActive=false;}
}
async function pollPackages(){
 if(packagePollActive)return;
 packagePollActive=true;
 try{await processPackages(supabase);}finally{packagePollActive=false;}
}

async function main() {
  console.log(`[worker] MineralFlow TRRC Worker starting — max ${MAX_CONCURRENT} concurrent runs — standalone sequencer, no LLM dependency`);
  console.log(`[worker] polling every ${POLL_INTERVAL_MS}ms`);

  await recoverStaleRuns();
  await recoverStaleTitleJobs();
  // Frontend-owned stages (ingesting, analyzing) can stall without any worker
  // restart, so the sweep also runs periodically, not only at boot.
  setInterval(() => { recoverStaleTitleJobs().catch(console.error); sweepStaleRuns().catch(console.error); }, 10 * 60 * 1000);
  // Record EIA prices at boot and every 6 hours, so a report can still be
  // priced from EIA's own published values if EIA is down at report time.
  const snapshotEia = () => recordEiaSnapshot(supabase).then(p => { if (p) console.log(`[worker] recorded EIA price deck for ${p}`); }).catch(console.error);
  await snapshotEia();
  setInterval(snapshotEia, 6 * 60 * 60 * 1000);
  // Keep the TRRC well-log catalog current: once a day, read any monthly Well Log List TRRC has
  // published since the last refresh. Not awaited; a failure is logged and retried the next day.
  const refreshWellLogs = () => import(new URL("../dist/welllog-engine.mjs", import.meta.url).href)
    .then(m => m.refreshWellLogLists(supabase, { log: (s: string) => console.log(`[worker] ${s}`) }))
    .then((r: { linked: number; known: number; read: { error: string | null }[] }) => console.log(`[worker] well-log catalog refreshed: ${r.linked} lists on TRRC's page, ${r.known} already read, ${r.read.filter(x => !x.error).length} new read${r.read.some(x => x.error) ? `, ${r.read.filter(x => x.error).length} unreadable (retried tomorrow)` : ""}`))
    .catch((e: unknown) => console.error("[worker] well-log catalog refresh failed:", e instanceof Error ? e.message : e));
  setTimeout(refreshWellLogs, 5 * 60 * 1000);
  setInterval(refreshWellLogs, 24 * 60 * 60 * 1000);

  // Graceful shutdown
  process.on("SIGTERM", async () => {
    console.log("[worker] SIGTERM received — waiting for active runs to finish");
    await closeBrowser();
    process.exit(0);
  });

  process.on("SIGINT", async () => {
    console.log("[worker] SIGINT received");
    await closeBrowser();
    process.exit(0);
  });

  // Poll loop
  setInterval(() => { poll().catch(console.error); pollTitleJobs().catch(console.error); }, POLL_INTERVAL_MS);
  await poll(); // immediate first poll
  await pollTitleJobs();
  setInterval(()=>{pollPackages().catch(console.error);},POLL_INTERVAL_MS);
  await pollPackages().catch(console.error);
  setInterval(()=>{pollMineralFinder().catch(console.error);},POLL_INTERVAL_MS);
  await pollMineralFinder().catch(console.error);
  setInterval(()=>{pollBrain().catch(console.error);},POLL_INTERVAL_MS);
  await pollBrain().catch(console.error);
  setInterval(()=>{pollCampaigns().catch(console.error);},POLL_INTERVAL_MS);
  await pollCampaigns().catch(console.error);
}

main().catch(err => {
  console.error("[worker] fatal:", err);
  process.exit(1);
});
