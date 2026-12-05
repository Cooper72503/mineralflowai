/**
 * Summarise a V8 .cpuprofile (node --cpu-prof): self time per function and per file, and inclusive time of the
 * functions named on the command line.
 *
 *   npx tsx scripts/perf/cpuprofile-top.ts <file.cpuprofile> [--top 40] [--inclusive fnA,fnB]
 */
import { readFileSync } from "node:fs";

interface Node { id: number; callFrame: { functionName: string; url: string; lineNumber: number }; hitCount?: number; children?: number[] }
interface Profile { nodes: Node[]; startTime: number; endTime: number; samples: number[]; timeDeltas: number[] }

const args = process.argv.slice(2);
const flag = (k: string) => { const i = args.indexOf(k); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v; };
const top = Number(flag("--top") ?? 40), inclusive = (flag("--inclusive") ?? "").split(",").filter(Boolean);
const p = JSON.parse(readFileSync(args[0], "utf8")) as Profile;

// Time per sample: the delta to the next sample.
const self = new Map<number, number>();
for (let i = 0; i < p.samples.length; i++) self.set(p.samples[i], (self.get(p.samples[i]) ?? 0) + (p.timeDeltas[i + 1] ?? 0));
const byId = new Map(p.nodes.map(n => [n.id, n]));
const parent = new Map<number, number>();
for (const n of p.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
const total = [...self.values()].reduce((a, b) => a + b, 0);
const short = (u: string) => u.replace(/^.*\/(frontend|node_modules)\//, "$1/").replace(/^file:\/\//, "");
const name = (n: Node) => `${n.callFrame.functionName || "(anonymous)"} ${short(n.callFrame.url)}:${n.callFrame.lineNumber + 1}`;

const fn = new Map<string, number>(), file = new Map<string, number>();
for (const [id, t] of self) { const n = byId.get(id)!; fn.set(name(n), (fn.get(name(n)) ?? 0) + t); const f = short(n.callFrame.url) || `(${n.callFrame.functionName})`; file.set(f, (file.get(f) ?? 0) + t); }
const pct = (t: number) => `${((100 * t) / total).toFixed(1)}%`.padStart(6);
const ms = (t: number) => `${(t / 1000).toFixed(0)} ms`.padStart(10);
console.log(`total sampled ${(total / 1e6).toFixed(1)} s over ${p.samples.length} samples`);
console.log("\n── self time by function ──");
for (const [k, t] of [...fn].sort((a, b) => b[1] - a[1]).slice(0, top)) console.log(`${pct(t)} ${ms(t)}  ${k}`);
console.log("\n── self time by file ──");
for (const [k, t] of [...file].sort((a, b) => b[1] - a[1]).slice(0, 20)) console.log(`${pct(t)} ${ms(t)}  ${k}`);
if (inclusive.length) {
  console.log("\n── inclusive time (sample stacks containing the function, counted once) ──");
  for (const want of inclusive) {
    let t = 0;
    for (const [id, s] of self) { let cur: number | undefined = id; while (cur !== undefined) { if (byId.get(cur)!.callFrame.functionName === want) { t += s; break; } cur = parent.get(cur); } }
    console.log(`${pct(t)} ${ms(t)}  ${want}`);
  }
}
