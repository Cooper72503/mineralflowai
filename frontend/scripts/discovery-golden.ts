/**
 * Compare two golden outputs of scripts/discovery-bench.ts (--golden): candidate ids and order, ranks, classes, rock,
 * cost and economics tiers, every assessment field, and every formation-profile field. Exit 0 when identical,
 * 1 with the differences listed otherwise.
 *
 *   npx tsx scripts/discovery-golden.ts <before.json.gz> <after.json.gz> [--max 20]
 */
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { createHash } from "node:crypto";

const args = process.argv.slice(2);
const mi = args.indexOf("--max"); const max = mi >= 0 ? Number(args.splice(mi, 2)[1]) : 20;
const load = (p: string) => JSON.parse(gunzipSync(readFileSync(p)).toString("utf8")) as { spec: unknown; stage0: Record<string, unknown> & { candidates: { id: string }[] }; stage1: Record<string, unknown> & { candidates: Cand[] } };
interface Cand { id: string; rank: number; classification: string; assessment: { rock: { tier: string }; cost: { tier: string }; economics: { status: string } }; profile: unknown }
const [a, b] = [load(args[0]), load(args[1])];
const sha = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex").slice(0, 16);
const diffs: string[] = [];
const say = (s: string) => { if (diffs.length < max) console.log(`  ${s}`); diffs.push(s); };

/** First differing path between two values. */
function firstDiff(x: unknown, y: unknown, at = ""): string | null {
  if (x === y) return null;
  if (typeof x !== typeof y || x === null || y === null || typeof x !== "object") return `${at || "/"}: ${JSON.stringify(x)?.slice(0, 160)} ≠ ${JSON.stringify(y)?.slice(0, 160)}`;
  if (Array.isArray(x) !== Array.isArray(y)) return `${at}: array vs object`;
  const keys = [...new Set([...Object.keys(x as object), ...Object.keys(y as object)])];
  if (Array.isArray(x) && (x as unknown[]).length !== (y as unknown[]).length) return `${at}: length ${(x as unknown[]).length} ≠ ${(y as unknown[]).length}`;
  for (const k of keys) { const d = firstDiff((x as Record<string, unknown>)[k], (y as Record<string, unknown>)[k], `${at}/${k}`); if (d) return d; }
  return null;
}

console.log(`before ${args[0]}\nafter  ${args[1]}`);
const sd = firstDiff(a.spec, b.spec); if (sd) say(`spec differs: ${sd}`);
const s0a = { ...a.stage0, candidates: undefined }, s0b = { ...b.stage0, candidates: undefined };
const d0 = firstDiff(s0a, s0b); if (d0) say(`stage 0 summary differs: ${d0}`);
const c0 = firstDiff(a.stage0.candidates, b.stage0.candidates); if (c0) say(`stage 0 candidates differ: ${c0}`);
const ca = a.stage1.candidates, cb = b.stage1.candidates;
if (ca.length !== cb.length) say(`stage 1: ${ca.length} ≠ ${cb.length} candidates`);
const ib = new Map(cb.map(c => [c.id, c]));
let profilesCompared = 0;
for (const [i, x] of ca.entries()) {
  const y = ib.get(x.id);
  if (!y) { say(`candidate ${x.id} missing after`); continue; }
  if (cb[i]?.id !== x.id) say(`order: position ${i + 1} is ${x.id} before, ${cb[i]?.id} after`);
  for (const [k, va, vb] of [["rank", x.rank, y.rank], ["class", x.classification, y.classification], ["rock", x.assessment.rock.tier, y.assessment.rock.tier], ["cost", x.assessment.cost.tier, y.assessment.cost.tier], ["economics", x.assessment.economics.status, y.assessment.economics.status]] as const)
    if (va !== vb) say(`${x.id}: ${k} ${va} ≠ ${vb}`);
  const rest = firstDiff({ ...x, profile: null }, { ...y, profile: null }); if (rest) say(`${x.id}: assessment ${rest}`);
  const pd = firstDiff(x.profile, y.profile); if (pd) say(`${x.id}: profile ${pd}`);
  if (x.profile) profilesCompared++;
}
const s1a = { ...a.stage1, candidates: undefined }, s1b = { ...b.stage1, candidates: undefined };
const d1 = firstDiff(s1a, s1b); if (d1) say(`stage 1 summary differs: ${d1}`);
console.log(`${ca.length} candidates, ${profilesCompared} with profiles compared; ranking ${sha(ca.map(c => ({ ...c, profile: null })))} vs ${sha(cb.map(c => ({ ...c, profile: null })))}; profiles ${sha(ca.map(c => c.profile))} vs ${sha(cb.map(c => c.profile))}`);
console.log(diffs.length ? `DIFFERENT: ${diffs.length} difference(s)` : "IDENTICAL");
process.exit(diffs.length ? 1 : 0);
