/**
 * Database calls of a discovery campaign, per phase, through the job's CampaignDb (lib/intelligence/discovery/job.ts
 * maps each call to Supabase requests). Runs the campaign step by step (stepCampaign, as the worker does) against an
 * in-memory database that counts every call, its Supabase round trips and the bytes it reads or writes. Deep
 * investigations are simulated: each runs for --polls worker polls, then concludes ("investigate further", no log
 * evaluation, $1.50). Stage 1's profiles come from a golden file of scripts/discovery-bench.ts (--golden), so the
 * screen is the real one without re-profiling; without it, profiles are built on the store.
 *
 * Screening progress (CampaignDb.screen, migration 051) is kept in memory as Postgres jsonb would return it: a JSON
 * round trip with object keys in jsonb's order (shorter first, then bytewise), so a resumed screen sees what the
 * database would give it. --interrupt-after N makes the screen step fail right after saving its Nth batch, as a worker
 * restart would, and the next step resumes. --rows writes the campaign's outcome in canonical JSON (stored candidates
 * in rank order, the campaign's stage summaries and notes; run times and build times left out) for comparison with
 * another run (an engine without screening progress ignores the in-memory store).
 *
 *   npx tsx scripts/discovery-bench-db.ts --store <dir> [--golden <file.json.gz>] ["<request>"] [--circle lat,lng,mi] [--polls 10]
 *     [--interrupt-after N] [--rows out.json] [--report out.json] [--isolate]
 *
 * --isolate screens in a child process at lower priority, as the worker does (screen-process.ts); without it the
 * screen runs in this process. Either way a 20 ms timer runs throughout and its lateness is reported (timer), with the
 * event-loop delay histogram (memory.eventLoop): how long other work in the worker would wait while a campaign screens.
 */
import { finalMemory } from "./perf/instrument";
import { processRunner } from "../lib/intelligence/discovery/screen-process";
import { getHeapStatistics } from "node:v8";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { bulkStore, type StoreManifest } from "../lib/geology/bulk/store";
import { formationProfiler } from "../lib/intelligence/formation/profile";
import { basinOf, developmentCost } from "../lib/intelligence/discovery/wiring";
import { parseCampaignRequest } from "../lib/intelligence/discovery/parse";
import { stepCampaign, type CampaignDb, type CampaignRow, type CandidateRow, type EnqueueOutcome, type InvestigationRow } from "../lib/intelligence/discovery/campaign";
import type { Subject, SubjectFormationProfile } from "../lib/intelligence/contracts";

const args = process.argv.slice(2);
const flag = (k: string) => { const i = args.indexOf(k); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v; };
const dir = flag("--store"), golden = flag("--golden"), circle = flag("--circle"), reportOut = flag("--report"), rowsOut = flag("--rows");
const polls = Number(flag("--polls") ?? 10);
const interruptAfter = Number(flag("--interrupt-after") ?? 0);
const isolateAt = args.indexOf("--isolate"), isolate = isolateAt >= 0; if (isolate) args.splice(isolateAt, 1);
const query = args[0] ?? "Find overlooked conventional oil opportunities in Fisher County.";
if (!dir) { console.error("--store is required"); process.exit(2); }
const c = circle?.split(",").map(Number);
const parsed = parseCampaignRequest(query, c?.length === 3 ? { mapArea: { kind: "circle", lat: c[0], lng: c[1], radiusMiles: c[2] } } : {});
if (!parsed.ok) { console.error(parsed.message); process.exit(2); }
const spec = parsed.spec;

/** A subject's identity whatever its key order (a resumed screen reads subjects back from jsonb). */
const subjectKey = (s: Subject) => JSON.stringify(Object.fromEntries(Object.entries(s).sort(([a], [b]) => (a < b ? -1 : 1))));
type Count = { calls: number; roundTrips: number; readBytes: number; writeBytes: number };
const phases: Record<string, Record<string, Count>> = {};
let phase = "screen";
const tick = (method: string, roundTrips: number, readBytes = 0, writeBytes = 0) => {
  const p = (phases[phase] ??= {}); const x = (p[method] ??= { calls: 0, roundTrips: 0, readBytes: 0, writeBytes: 0 });
  x.calls++; x.roundTrips += roundTrips; x.readBytes += readBytes; x.writeBytes += writeBytes;
};
const size = (x: unknown) => Buffer.byteLength(JSON.stringify(x ?? null));

/** A value as Postgres jsonb returns it: JSON, object keys shorter first then bytewise. */
function jsonb(x: unknown): any {
  const order = (v: any): any => Array.isArray(v) ? v.map(order) : v && typeof v === "object"
    ? Object.fromEntries(Object.keys(v).sort((a, b) => Buffer.byteLength(a) - Buffer.byteLength(b) || Buffer.compare(Buffer.from(a), Buffer.from(b))).map(k => [k, order(v[k])])) : v;
  return order(JSON.parse(JSON.stringify(x)));
}
/** Canonical JSON (sorted keys), without run and build times. */
function canonical(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(canonical);
  if (x && typeof x === "object") return Object.fromEntries(Object.keys(x).filter(k => k !== "runtimeMs" && k !== "builtAt").sort().map(k => [k, canonical((x as any)[k])]));
  return x;
}
class Interrupted extends Error {}

/** Counts calls as supabaseCampaignDb (job.ts) issues them: fenced writes add one request each. */
class CountingDb implements CampaignDb {
  campaign: CampaignRow & Record<string, unknown>;
  rows: CandidateRow[] = [];
  invs = new Map<string, InvestigationRow & { polls: number }>();
  extra: Record<string, unknown> = {};
  progress: { stage0: unknown; batches: any[] } = { stage0: null, batches: [] };
  saves = 0; interrupts = 0;
  /** Screening progress as job.ts stores it (migration 051); ignored by an engine without it. */
  screen = {
    load: async () => { const out = jsonb(this.progress); tick("screen.load (campaign + batches)", 2, size(out)); return out; },
    saveStage0: async (s0: unknown) => { tick("screen.saveStage0 (fenced)", 1, 0, size(s0)); this.progress.stage0 = jsonb(s0); this.campaign.attempts = 0; },
    saveBatch: async (b: { batch: number }) => {
      tick("screen.saveBatch (fence + upsert)", 2, 0, size(b));
      this.progress.batches = [...this.progress.batches.filter(x => x.batch !== b.batch), jsonb(b)].sort((x, y) => x.batch - y.batch);
      this.campaign.attempts = 0;
      if (interruptAfter && ++this.saves === interruptAfter && !this.interrupts++) throw new Interrupted(`interrupted after batch ${b.batch}`);
    },
    clear: async () => { tick("screen.clear (delete + fenced)", 2); this.progress = { stage0: null, batches: [] }; },
  };
  constructor() { this.campaign = { id: "bench", user_id: "u", query, spec_json: spec, phase: "screen", deep_planned: spec.limits.deepInvestigations, budget_usd: spec.limits.budgetUsd, spent_usd: 0, notes_json: [] }; }
  async update(p: Record<string, unknown>) { tick("update (fenced)", 1, 0, size(p)); Object.assign(this.campaign, p); }
  async insertCandidates(rows: Omit<CandidateRow, "id" | "investigation_id" | "deep_status">[]) {
    tick("insertCandidates", 1 + Math.ceil(rows.length / 50), 0, size(rows));
    rows.forEach((r, i) => this.rows.push({ ...structuredClone(r), id: `cand-${this.rows.length + i}`, investigation_id: null, deep_status: "none" }));
  }
  async candidates() { const out = this.rows.map(r => structuredClone(r)); tick("candidates (read all)", 1, size(out)); return out; }
  async updateCandidate(id: string, p: Partial<CandidateRow>) { tick("updateCandidate (fenced)", 2, 0, size(p)); Object.assign(this.rows.find(r => r.id === id)!, structuredClone(p)); }
  async investigations(ids: string[]) { const out = ids.map(id => this.invs.get(id)!).filter(Boolean).map(({ polls: _, ...i }) => structuredClone(i)); tick("investigations", 1, size(out)); return out; }
  async enqueueInvestigation(a: { candidateId: string }): Promise<EnqueueOutcome> {
    tick("enqueueInvestigation (rpc)", 1);
    if ([...this.invs.values()].some(i => i.status === "queued" || i.status === "running")) return { outcome: "busy" };
    const id = `00000000-0000-0000-0000-${String(this.invs.size + 1).padStart(12, "0")}`;
    this.invs.set(id, { id, status: "queued", outcome: null, cost_usd: 0, result_json: null, error_summary: null, polls: 0 });
    const r = this.rows.find(x => x.id === a.candidateId)!; r.investigation_id = id; r.deep_status = "queued";
    return { outcome: "queued", investigationId: id };
  }
  /** The Brain worker between two campaign polls. */
  advance() {
    for (const i of this.invs.values()) {
      if (i.status === "queued") i.status = "running";
      else if (i.status === "running" && ++i.polls >= polls)
        Object.assign(i, { status: "complete", outcome: "concluded", cost_usd: 1.5, result_json: { finding: { recommendation: "investigate_further", recommendationReasoning: "Simulated conclusion for the database benchmark.", assessment: { components: [] } }, ledger: { evidence: [] } } });
    }
  }
}

async function main() {
  const store = bulkStore(path.resolve(dir!))!;
  const storeRef = { dir: store.dir, manifest: JSON.parse(readFileSync(path.join(store.dir, "manifest.json"), "utf8")) as StoreManifest };
  let profile = formationProfiler(store)!;
  if (golden) {
    const g = JSON.parse(gunzipSync(readFileSync(golden)).toString("utf8")) as { stage1: { candidates: { subject: Subject; profile: SubjectFormationProfile | null }[] } };
    const m = new Map(g.stage1.candidates.filter(x => x.profile).map(x => [subjectKey(x.subject), x.profile!]));
    profile = async s => { const p = m.get(subjectKey(s)); if (!p) throw Error(`no golden profile for ${subjectKey(s)}`); return { ...p, builtAt: "golden" }; };
  }
  const db = new CountingDb();
  // A timer like the worker's heartbeat and poll loops: how late does it fire while the campaign runs?
  const late: number[] = [];
  let due = performance.now() + 20;
  const tick20 = setInterval(() => { const t = performance.now(); late.push(t - due); due = t + 20; }, 20);
  const runner = isolate ? processRunner() : undefined;
  const steps: { phase: string; status: string; stage: string }[] = [];
  for (let i = 0; i < 500; i++) {
    phase = db.campaign.phase === "screen" ? "screen" : db.campaign.phase === "deep" ? "deep (per poll)" : "rank";
    tick("claim + finish (worker rpc)", 2);
    let r;
    const progress = async (stage: string) => { if (phase === "screen") console.error(`${(performance.now() / 1000).toFixed(1)} s, heap ${Math.round(process.memoryUsage().heapUsed / 2 ** 20)} MB: ${stage}`); };
    try { r = await stepCampaign(db.campaign, { db, store: storeRef, profile, cost: developmentCost, basinOf, deepEnabled: true, progress, runner: phase === "screen" ? runner : undefined }); }
    catch (e) {
      if (!(e instanceof Interrupted)) throw e;
      steps.push({ phase, status: "interrupted", stage: e.message });
      continue;
    }
    steps.push({ phase, status: r.status, stage: r.stage });
    if (r.status !== "waiting") break;
    db.advance();
  }
  clearInterval(tick20); runner?.close();
  const sorted = late.sort((a, b) => a - b), pct = (q: number) => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0);
  const timer = { everyMs: 20, fired: sorted.length, lateP50Ms: pct(0.5), lateP99Ms: pct(0.99), lateMaxMs: Math.round(sorted.at(-1) ?? 0), lateOver100Ms: sorted.filter(x => x > 100).length };
  const sum = (o: Record<string, Count>) => Object.values(o).reduce((s, x) => ({ calls: s.calls + x.calls, roundTrips: s.roundTrips + x.roundTrips, readKB: s.readKB + x.readBytes / 1024, writeKB: s.writeKB + x.writeBytes / 1024 }), { calls: 0, roundTrips: 0, readKB: 0, writeKB: 0 });
  const report = {
    query, isolate, timer, polls, steps: steps.length, deepPolls: steps.filter(s => s.phase.startsWith("deep")).length, final: steps.at(-1),
    perPhase: Object.fromEntries(Object.entries(phases).map(([k, v]) => [k, { total: sum(v), methods: Object.fromEntries(Object.entries(v).map(([m, x]) => [m, { ...x, readBytes: undefined, writeBytes: undefined, readKB: Math.round(x.readBytes / 1024), writeKB: Math.round(x.writeBytes / 1024) }])) }])),
    rows: db.rows.length, interrupts: db.interrupts, progressLeft: db.progress.stage0 !== null || db.progress.batches.length > 0,
    heapLimitMB: Math.round(getHeapStatistics().heap_size_limit / 2 ** 20), memory: finalMemory(),
    env: Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(DISCOVERY_|MINERALFLOW_BULK_COUNTIES|MINERALFLOW_BULK_INDEX)/.test(k))),
  };
  if (rowsOut) {
    const { stage: _s, attempts: _a, ...campaign } = db.campaign;
    writeFileSync(rowsOut, JSON.stringify(canonical({ campaign, rows: [...db.rows].sort((a, b) => a.rank - b.rank) })));
  }
  console.log(JSON.stringify(report, null, 1));
  if (reportOut) writeFileSync(reportOut, JSON.stringify(report, null, 1));
}
main().catch(e => { console.error(e); process.exit(1); });
