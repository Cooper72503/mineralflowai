/**
 * Does a campaign's screen hold up the rest of the worker? Runs one campaign step through the worker's own bundle
 * (worker/dist/discovery-engine.mjs, runCampaignStep: the code the worker runs) against an in-memory database, while a
 * 20 ms timer stands in for the worker's other work (Brain turns, heartbeats, lease renewals, polls) and records how
 * late it fires, with the event-loop delay histogram. Run it twice: DISCOVERY_SCREEN_ISOLATION=inline (screening in
 * the worker process, as before 2026-12-04) and =process (the child process at lower priority, the default).
 *
 * Plain JavaScript so it runs on Linux beside the bundle. A one-CPU, 1.6 GB machine like the droplet, on the Mac's
 * Colima Docker VM (an already present Node image; nothing is downloaded):
 *   docker run --rm --cpuset-cpus=0 --memory=1600m -v <worker/dist>:/work/dist:ro -v <bulk store>:/store:ro \
 *     -v <frontend/scripts/perf>:/bench:ro -e MINERALFLOW_BULK_DIR=/store -e DISCOVERY_SCREEN_ISOLATION=inline \
 *     --entrypoint node <image with node> /bench/isolation-bench.mjs /bench/specs/fisher.json
 * Prints one JSON line: wall time, timer lateness (p50/p99/max, count over 100 ms and 1 s), event-loop delay, the
 * screen's outcome and a hash of the stored candidates (identical in both modes).
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { monitorEventLoopDelay } from "node:perf_hooks";

const spec = JSON.parse(readFileSync(process.argv[2], "utf8"));
const engine = process.argv[3] ?? "/work/dist/discovery-engine.mjs";
const { runCampaignStep } = await import(engine);

/** A Supabase client double holding one campaign: writes recorded, reads answered from them. */
function client() {
  const rows = new Map(), campaign = {}, batches = [];
  const from = table => {
    let op = "select", payload = null;
    const reply = () => {
      if (table === "discovery_campaigns" && op === "update") { Object.assign(campaign, payload); return { data: [{ id: "bench" }], error: null }; }
      if (table === "discovery_campaigns" && op === "select") return { data: { screen_json: campaign.screen_json ?? null }, error: null };
      if (table === "discovery_screen_batches" && op === "upsert") { batches.push(payload); return { data: null, error: null }; }
      if (table === "discovery_screen_batches" && op === "select") return { data: [], error: null };
      if (table === "discovery_screen_batches" && op === "delete") { batches.length = 0; return { data: null, error: null }; }
      if (table === "discovery_candidates" && op === "upsert") { for (const r of payload) rows.set(r.candidate_key, { ...r, id: `c${rows.size}`, investigation_id: null, deep_status: "none" }); return { data: null, error: null }; }
      if (table === "discovery_candidates" && op === "select") return { data: [...rows.values()].sort((a, b) => a.rank - b.rank), error: null };
      if (table === "discovery_candidates" && op === "update") return { data: null, error: null };
      return { data: [], error: null };
    };
    const q = {
      update: p => { op = "update"; payload = p; return q; }, upsert: p => { op = "upsert"; payload = p; return q; }, delete: () => { op = "delete"; return q; },
      select: () => q, eq: () => q, in: () => q, order: () => q, single: () => q,
      then: (ok, bad) => Promise.resolve(reply()).then(ok, bad),
    };
    return q;
  };
  return { db: { from, rpc: async () => ({ data: null, error: null }) }, rows, campaign };
}

const late = [];
let due = performance.now() + 20;
const tick = setInterval(() => { const t = performance.now(); late.push(t - due); due = t + 20; }, 20);
const eld = monitorEventLoopDelay({ resolution: 10 }); eld.enable();
const c = client();
const job = { id: "bench", user_id: "u", query: spec.query, spec_json: spec, phase: "screen", deep_planned: 0, budget_usd: 0, spent_usd: 0, notes_json: [], claim_token: "t" };
const t0 = performance.now();
const log = [];
const r = await runCampaignStep({ db: c.db, job, deepEnabled: false, log: line => log.push(line) });
const wallS = (performance.now() - t0) / 1000;
clearInterval(tick); eld.disable();
const s = late.sort((a, b) => a - b), pct = q => Math.round(s[Math.min(s.length - 1, Math.floor(q * s.length))] ?? 0);
const canonical = x => Array.isArray(x) ? x.map(canonical) : x && typeof x === "object" ? Object.fromEntries(Object.keys(x).filter(k => k !== "runtimeMs" && k !== "builtAt").sort().map(k => [k, canonical(x[k])])) : x;
const stored = [...c.rows.values()].sort((a, b) => a.rank - b.rank).map(({ id: _, ...x }) => x);
console.log(JSON.stringify({
  isolation: process.env.DISCOVERY_SCREEN_ISOLATION ?? "process", node: process.version, cpus: (await import("node:os")).availableParallelism(), status: r.status, stage: r.stage,
  wallS: Math.round(wallS * 10) / 10, workerCpuS: Math.round((process.cpuUsage().user + process.cpuUsage().system) / 1e5) / 10, workerMaxRssMB: Math.round(process.resourceUsage().maxRSS / 1024),
  timer: { everyMs: 20, fired: s.length, lateP50Ms: pct(0.5), lateP99Ms: pct(0.99), lateMaxMs: Math.round(s.at(-1) ?? 0), over100Ms: s.filter(x => x > 100).length, over1s: s.filter(x => x > 1000).length },
  eventLoopDelay: { p50Ms: Math.round(eld.percentile(50) / 1e6), p99Ms: Math.round(eld.percentile(99) / 1e6), maxMs: Math.round(eld.max / 1e6) },
  child: log.find(l => l.startsWith("Screening process:")) ?? null,
  stage1: c.campaign.stage1_json ? { counts: c.campaign.stage1_json.counts, profiles: c.campaign.stage1_json.profiles } : null,
  candidates: stored.length, candidatesSha256: createHash("sha256").update(JSON.stringify(canonical(stored))).digest("hex"),
}));
