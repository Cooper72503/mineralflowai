/**
 * Measurement hooks for the discovery benchmarks (scripts/discovery-bench.ts). Imported first, before any engine
 * module, so every bulk-store file read goes through the counters. Nothing here changes what the engine computes.
 *
 *  - file reads: fs.readFileSync wrapped; count, bytes and time per path (relative to the store when under it)
 *  - gunzip: zlib.gunzipSync wrapped; count, compressed and inflated bytes, time
 *  - GC: PerformanceObserver "gc" entries; count and pause time by kind
 *  - memory: process.memoryUsage() sampled every 25 ms (rss, heapUsed) and process.resourceUsage().maxRSS
 *  - CPU: process.cpuUsage() per phase
 *  - event loop: the longest time the loop was blocked (monitorEventLoopDelay, and a 100 ms timer's worst lateness):
 *    what the worker's other jobs (heartbeats, Brain streams, Playwright) wait while a campaign screens
 */
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { PerformanceObserver, constants as perfConstants, monitorEventLoopDelay } from "node:perf_hooks";
import zlib from "node:zlib";

export interface IoCounter { reads: number; bytes: number; ms: number }
export const io = new Map<string, IoCounter>();
export const gunzip = { calls: 0, inBytes: 0, outBytes: 0, ms: 0 };
export const gc = { count: 0, ms: 0, byKind: {} as Record<string, { count: number; ms: number }> };
export const mem = { peakRss: 0, peakHeapUsed: 0, samples: 0, phasePeakRss: 0, phasePeakHeapUsed: 0 };
let storeDir = "";
export function setStoreDir(dir: string) { storeDir = dir.replace(/\/+$/, ""); }

const origRead = fs.readFileSync;
(fs as { readFileSync: typeof fs.readFileSync }).readFileSync = function patched(this: unknown, p: unknown, ...rest: unknown[]) {
  const t = performance.now();
  const out = (origRead as (...a: unknown[]) => unknown).call(this, p, ...rest) as Buffer | string;
  const key = typeof p === "string" ? (storeDir && p.startsWith(storeDir) ? `store:${p.slice(storeDir.length + 1)}` : p) : "<fd>";
  const c = io.get(key) ?? { reads: 0, bytes: 0, ms: 0 };
  c.reads++; c.bytes += typeof out === "string" ? out.length : out.byteLength; c.ms += performance.now() - t;
  io.set(key, c);
  return out;
} as typeof fs.readFileSync;
const origGunzip = zlib.gunzipSync;
(zlib as { gunzipSync: typeof zlib.gunzipSync }).gunzipSync = function patched(buf: zlib.InputType, opts?: zlib.ZlibOptions) {
  const t = performance.now();
  const out = origGunzip(buf, opts);
  gunzip.calls++; gunzip.inBytes += (buf as Buffer).byteLength ?? 0; gunzip.outBytes += out.byteLength; gunzip.ms += performance.now() - t;
  return out;
} as typeof zlib.gunzipSync;
syncBuiltinESMExports();

const kinds: Record<number, string> = {
  [perfConstants.NODE_PERFORMANCE_GC_MAJOR]: "major", [perfConstants.NODE_PERFORMANCE_GC_MINOR]: "minor",
  [perfConstants.NODE_PERFORMANCE_GC_INCREMENTAL]: "incremental", [perfConstants.NODE_PERFORMANCE_GC_WEAKCB]: "weakcb",
};
new PerformanceObserver(list => {
  for (const e of list.getEntries()) {
    const k = kinds[(e as unknown as { detail?: { kind?: number } }).detail?.kind ?? -1] ?? "other";
    gc.count++; gc.ms += e.duration;
    const b = (gc.byKind[k] ??= { count: 0, ms: 0 }); b.count++; b.ms += e.duration;
  }
}).observe({ entryTypes: ["gc"] });

const eld = monitorEventLoopDelay({ resolution: 10 }); eld.enable();
/** Worst lateness of a 100 ms timer: the longest stretch with no macrotask turn. */
export const loop = { worstLateMs: 0, over1s: 0 };
let expected = performance.now() + 100;
const lag = setInterval(() => { const late = performance.now() - expected; loop.worstLateMs = Math.max(loop.worstLateMs, late); if (late > 1000) loop.over1s++; expected = performance.now() + 100; }, 100); lag.unref();
export function eventLoop() { return { maxBlockedMs: Math.round(Math.max(eld.max / 1e6, loop.worstLateMs)), p99Ms: Math.round(eld.percentile(99) / 1e6), timerLateOver1s: loop.over1s }; }

const sample = () => {
  const m = process.memoryUsage(); mem.samples++;
  mem.peakRss = Math.max(mem.peakRss, m.rss); mem.peakHeapUsed = Math.max(mem.peakHeapUsed, m.heapUsed);
  mem.phasePeakRss = Math.max(mem.phasePeakRss, m.rss); mem.phasePeakHeapUsed = Math.max(mem.phasePeakHeapUsed, m.heapUsed);
};
const timer = setInterval(sample, 25); timer.unref();
export { sample };

/** A snapshot of the counters, for differences between phases. */
export function snapshot() {
  sample();
  const files = new Map([...io].map(([k, v]) => [k, { ...v }]));
  // Peaks since the previous snapshot (sampled every 25 ms), then reset for the next phase.
  const peak = { rss: mem.phasePeakRss, heapUsed: mem.phasePeakHeapUsed };
  mem.phasePeakRss = 0; mem.phasePeakHeapUsed = 0; sample();
  return { t: performance.now(), cpu: process.cpuUsage(), files, gunzip: { ...gunzip }, gc: { count: gc.count, ms: gc.ms }, peak };
}
export type Snapshot = ReturnType<typeof snapshot>;

const r = (x: number, d = 1) => Math.round(x * 10 ** d) / 10 ** d;
/** What happened between two snapshots. */
export function delta(a: Snapshot, b: Snapshot) {
  const files: Record<string, IoCounter> = {};
  for (const [k, v] of b.files) {
    const o = a.files.get(k) ?? { reads: 0, bytes: 0, ms: 0 };
    if (v.reads > o.reads) files[k] = { reads: v.reads - o.reads, bytes: v.bytes - o.bytes, ms: r(v.ms - o.ms) };
  }
  const storeFiles = Object.entries(files).filter(([k]) => k.startsWith("store:"));
  return {
    wallMs: r(b.t - a.t), cpuUserMs: r((b.cpu.user - a.cpu.user) / 1000), cpuSystemMs: r((b.cpu.system - a.cpu.system) / 1000),
    /** Peaks between the two snapshots when they are consecutive (snapshot() resets them). */
    peakRssMB: r(b.peak.rss / 2 ** 20), peakHeapUsedMB: r(b.peak.heapUsed / 2 ** 20),
    gc: { count: b.gc.count - a.gc.count, ms: r(b.gc.ms - a.gc.ms) },
    gunzip: { calls: b.gunzip.calls - a.gunzip.calls, inMB: r((b.gunzip.inBytes - a.gunzip.inBytes) / 2 ** 20, 2), outMB: r((b.gunzip.outBytes - a.gunzip.outBytes) / 2 ** 20, 2), ms: r(b.gunzip.ms - a.gunzip.ms) },
    storeReads: { files: storeFiles.length, reads: storeFiles.reduce((s, [, v]) => s + v.reads, 0), MB: r(storeFiles.reduce((s, [, v]) => s + v.bytes, 0) / 2 ** 20, 2), rereadFiles: storeFiles.filter(([, v]) => v.reads > 1).length },
    files,
  };
}

export function finalMemory() {
  sample();
  return { eventLoop: eventLoop(), peakRssMB: r(Math.max(mem.peakRss, process.resourceUsage().maxRSS * 1024) / 2 ** 20), sampledPeakRssMB: r(mem.peakRss / 2 ** 20), peakHeapUsedMB: r(mem.peakHeapUsed / 2 ** 20), samples: mem.samples,
    gcByKind: Object.fromEntries(Object.entries(gc.byKind).map(([k, v]) => [k, { count: v.count, ms: r(v.ms) }])) };
}

/** Wrap every method of an object: calls and synchronous time per method (store methods do their work before the promise). */
export function countCalls<T extends object>(o: T, calls: Record<string, { n: number; ms: number }>): T {
  return new Proxy(o, {
    get(target, k, recv) {
      const v = Reflect.get(target, k, recv);
      if (typeof v !== "function" || typeof k !== "string") return v;
      return (...args: unknown[]) => {
        const t = performance.now();
        try { return v.apply(target, args); }
        finally { const c = (calls[k] ??= { n: 0, ms: 0 }); c.n++; c.ms += performance.now() - t; }
      };
    },
  });
}
