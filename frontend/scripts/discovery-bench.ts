/**
 * Discovery campaign benchmark: stages 0 and 1 on a TRRC bulk store, measured, with a golden output for before/after
 * comparisons (scripts/discovery-golden.ts). No database, no deep investigations, no model calls, no downloads.
 *
 *   npx tsx scripts/discovery-bench.ts --store <bulk store dir> ["<request>"] [--circle lat,lng,miles]
 *       [--concurrency N] [--report <out.json>] [--golden <out.json.gz>] [--label <name>] [--no-golden-profiles]
 *
 * For a CPU profile run it under node directly:
 *   node --cpu-prof --cpu-prof-dir=<dir> --import tsx scripts/discovery-bench.ts --store …
 * and summarise with scripts/perf/cpuprofile-top.ts. A constrained run (the 1 vCPU / 1.6 GB droplet) adds
 * --max-old-space-size and taskpolicy/cpulimit on the outside; see docs/infrastructure/discovery-capacity-2026-12-03.md.
 *
 * It runs stage 0 and stage 1 exactly as scripts/discovery-campaign.ts and the worker do (formation profiles on this
 * store through formationProfiler(), cited development costs, the Permian sub-basin), and reports per phase: wall
 * time, CPU time, GC, gunzip, every bulk-store file read and how often, the store calls the profiles made, per-profile
 * time, peak RSS and heap.
 */
import { delta, finalMemory, setStoreDir, snapshot, countCalls } from "./perf/instrument";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { bulkStore, type StoreManifest } from "../lib/geology/bulk/store";
import * as profileModule from "../lib/intelligence/formation/profile";
const { formationProfiler } = profileModule;
import { basinOf, developmentCost } from "../lib/intelligence/discovery/wiring";
import { parseCampaignRequest } from "../lib/intelligence/discovery/parse";
import { runStage0 } from "../lib/intelligence/discovery/stage0";
import { runStage1 } from "../lib/intelligence/discovery/stage1";
import type { Subject, SubjectFormationProfile } from "../lib/intelligence/contracts";

const args = process.argv.slice(2);
const flag = (k: string) => { const i = args.indexOf(k); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v; };
const bool = (k: string) => { const i = args.indexOf(k); if (i < 0) return false; args.splice(i, 1); return true; };
const dir = flag("--store"), circle = flag("--circle"), reportOut = flag("--report"), goldenOut = flag("--golden"), label = flag("--label") ?? "run";
const concurrency = Number(flag("--concurrency") ?? process.env.DISCOVERY_PROFILE_CONCURRENCY ?? 4);
const noGoldenProfiles = bool("--no-golden-profiles");
const query = args[0] ?? "Find overlooked conventional oil opportunities in Fisher County.";
if (!dir) { console.error("--store <bulk store dir> is required"); process.exit(2); }
setStoreDir(path.resolve(dir));

const c = circle?.split(",").map(Number);
const parsed = parseCampaignRequest(query, c?.length === 3 ? { mapArea: { kind: "circle", lat: c[0], lng: c[1], radiusMiles: c[2] } } : {});
if (!parsed.ok) { console.error(parsed.message); process.exit(2); }
const spec = parsed.spec;

/** Timing-free canonical form: runtimes and profile build times are dropped, everything else kept. */
export function canonical(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(canonical);
  if (x && typeof x === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(x)) if (k !== "runtimeMs" && k !== "builtAt") out[k] = canonical(v);
    return out;
  }
  return x;
}
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

async function main() {
  const store = bulkStore(path.resolve(dir!))!;
  const storeRef = { dir: store.dir, manifest: JSON.parse(readFileSync(path.join(store.dir, "manifest.json"), "utf8")) as StoreManifest };
  const storeCalls: Record<string, { n: number; ms: number }> = {};
  const counted = countCalls(store, storeCalls);
  const inner = formationProfiler(counted)!;
  const perProfile: number[] = [];
  const profile = async (s: Subject): Promise<SubjectFormationProfile> => { const t = performance.now(); try { return await inner(s); } finally { perProfile.push(performance.now() - t); } };

  // GC entries reach the observer asynchronously: let them in before each snapshot.
  const settle = () => new Promise(r => setTimeout(r, 20));
  await settle();
  const a = snapshot();
  const s0 = await runStage0(spec, { store: storeRef });
  await settle();
  const b = snapshot();
  const s1 = await runStage1(s0, { profile, cost: developmentCost, basinOf, concurrency });
  await settle();
  const d = snapshot();
  const mem = finalMemory();

  const sorted = [...perProfile].sort((x, y) => x - y), q = (p: number) => sorted.length ? Math.round(sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)]) : null;
  const tally = <T extends string>(xs: T[]) => xs.reduce((m, x) => ({ ...m, [x]: (m[x] ?? 0) + 1 }), {} as Record<string, number>);
  const topFiles = (files: Record<string, { reads: number; bytes: number; ms: number }>) => Object.entries(files).filter(([k]) => k.startsWith("store:")).sort((x, y) => y[1].reads - x[1].reads || y[1].bytes - x[1].bytes).slice(0, 25).map(([k, v]) => ({ file: k.slice(6), ...v, MB: Math.round(v.bytes / 2 ** 18) / 4 }));
  const p0 = delta(a, b), p1 = delta(b, d), all = delta(a, d);
  const report = {
    label, query, area: s0.area, concurrency, node: process.version, platform: `${os.platform()} ${os.arch()} ${os.cpus()[0]?.model ?? ""} x${os.cpus().length}`, totalMemGB: Math.round(os.totalmem() / 2 ** 30),
    execArgv: process.execArgv, env: Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(MINERALFLOW_|DISCOVERY_)/.test(k))),
    result: { stage0Candidates: s0.candidates.length + s0.beyondCeiling, profiled: s0.candidates.length, subjects: perProfile.length, classes: s1.counts, rockTiers: tally(s1.candidates.map(x => x.assessment!.rock.tier)), profiles: s1.profiles },
    phases: {
      stage0: { ...p0, files: undefined, topFiles: topFiles(p0.files) },
      stage1: { ...p1, files: undefined, topFiles: topFiles(p1.files), profileMs: { n: perProfile.length, sum: Math.round(perProfile.reduce((s, x) => s + x, 0)), p50: q(0.5), p90: q(0.9), max: q(1) }, storeCalls: Object.fromEntries(Object.entries(storeCalls).map(([k, v]) => [k, { n: v.n, ms: Math.round(v.ms) }])) },
      total: { ...all, files: undefined },
    },
    memory: mem,
    profileCaches: (profileModule as { profileCacheStats?: (s: unknown) => unknown }).profileCacheStats?.(counted) ?? null,
  };
  console.log(JSON.stringify(report, null, 1));
  if (reportOut) writeFileSync(reportOut, JSON.stringify(report, null, 1));
  if (goldenOut) {
    const g = canonical({ spec, stage0: s0, stage1: noGoldenProfiles ? { ...s1, candidates: s1.candidates.map(x => ({ ...x, profile: null })) } : s1 }) as { stage0: unknown; stage1: { candidates: { id: string; profile: unknown }[] } };
    const text = JSON.stringify(g);
    const hashes = {
      all: sha(text), stage0: sha(JSON.stringify(g.stage0)),
      ranking: sha(JSON.stringify(g.stage1.candidates.map(x => ({ ...x, profile: null })))),
      profiles: sha(JSON.stringify(g.stage1.candidates.map(x => x.profile))),
    };
    writeFileSync(goldenOut, gzipSync(text));
    writeFileSync(goldenOut.replace(/\.json\.gz$/, "") + ".sha256.json", JSON.stringify(hashes, null, 1));
    console.log(JSON.stringify({ golden: goldenOut, ...hashes }, null, 1));
  }
}
main().catch(e => { console.error(e); process.exit(1); });
