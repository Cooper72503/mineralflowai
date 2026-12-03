/**
 * Coverage of the formation dictionary (lib/geology/formations.ts) on the TRRC bulk store.
 *
 *   npx tsx scripts/formation-coverage.ts [bulk-store-dir] [--json out.json] [--top 60] [--wellbore]
 *
 * Reads every completions/*.ndjson.gz record's formation tops (W-2/G-1 formation rows, bulk daily
 * completion files) and runs normaliseFormation on each filed name. With --wellbore, also the
 * Full Wellbore (dbf900) formation records. Reports the share matched (a canonical unit at any
 * level) by count of filed tops, by level, the share of distinct names, and the most frequent
 * unmatched names. Read-only: the store is never modified.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { gunzipSync } from "node:zlib";
import { normaliseFormation } from "../lib/geology/formations";

const args = process.argv.slice(2);
const flag = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const dir = args.find((a, k) => !a.startsWith("--") && !["--json", "--top"].includes(args[k - 1] ?? "")) ?? path.join(os.homedir(), "Mineral-ai-worktrees/bulk-store");
const TOP = Number(flag("--top") ?? 60), jsonOut = flag("--json"), withWellbore = args.includes("--wellbore");

type Tally = { tops: number; matched: number; byLevel: Record<string, number>; flagged: number; base: number; names: Map<string, { n: number; matched: boolean }> };
const tally = (): Tally => ({ tops: 0, matched: 0, byLevel: {}, flagged: 0, base: 0, names: new Map() });
const cache = new Map<string, ReturnType<typeof normaliseFormation>>();
const norm = (s: string) => { let r = cache.get(s); if (!r) { r = normaliseFormation(s); cache.set(s, r); } return r; };

function add(t: Tally, name: string) {
  const n = norm(name), k = name.toUpperCase().replace(/\s+/g, " ").trim();
  t.tops++;
  if (n.canonical) { t.matched++; t.byLevel[n.match ?? "none"] = (t.byLevel[n.match ?? "none"] ?? 0) + 1; }
  if (n.flags.length) t.flagged++;
  if (n.boundary === "base") t.base++;
  const e = t.names.get(k) ?? { n: 0, matched: !!n.canonical }; e.n++; t.names.set(k, e);
}

function report(label: string, t: Tally) {
  const distinct = [...t.names.values()], unmatched = [...t.names].filter(([, v]) => !v.matched).sort((a, b) => b[1].n - a[1].n);
  const pct = (a: number, b: number) => Math.round((1000 * a) / Math.max(1, b)) / 10;
  const out = { label, tops: t.tops, matched: t.matched, matchedPct: pct(t.matched, t.tops), byLevel: t.byLevel, flaggedTops: t.flagged, baseTops: t.base,
    distinctNames: distinct.length, distinctMatched: distinct.filter(d => d.matched).length, distinctMatchedPct: pct(distinct.filter(d => d.matched).length, distinct.length),
    unmatchedTops: t.tops - t.matched, topUnmatched: unmatched.slice(0, TOP).map(([name, v]) => ({ name, n: v.n })) };
  console.log(`\n== ${label} ==\nfiled tops ${t.tops}; matched ${t.matched} (${out.matchedPct}%) — exact ${t.byLevel.exact ?? 0}, alias ${t.byLevel.alias ?? 0}, interpretive ${t.byLevel.interpretive ?? 0}; base picks ${t.base}; with qualifier flags ${t.flagged}`);
  console.log(`distinct names ${out.distinctNames}; matched ${out.distinctMatched} (${out.distinctMatchedPct}%)`);
  console.log(`top ${TOP} unmatched:`); for (const u of out.topUnmatched) console.log(`  ${String(u.n).padStart(7)}  ${u.name}`);
  return out;
}

const comp = tally(), wb = tally();
for (const f of readdirSync(path.join(dir, "completions")).filter(f => f.endsWith(".ndjson.gz")).sort()) {
  for (const line of gunzipSync(readFileSync(path.join(dir, "completions", f))).toString("utf8").split("\n")) {
    if (!line) continue;
    const r = JSON.parse(line) as { formations?: { name: string }[] };
    for (const x of r.formations ?? []) if (x.name?.trim()) add(comp, x.name);
  }
}
const results = [report("bulk completion packets (W-2/G-1 formation rows)", comp)];
if (withWellbore) {
  for (const f of readdirSync(path.join(dir, "wellbore")).filter(f => f.endsWith(".ndjson.gz")).sort()) {
    for (const line of gunzipSync(readFileSync(path.join(dir, "wellbore", f))).toString("utf8").split("\n")) {
      if (!line) continue;
      const r = JSON.parse(line) as { formations?: { name: string }[] };
      for (const x of r.formations ?? []) if (x.name?.trim()) add(wb, x.name);
    }
  }
  results.push(report("Full Wellbore (dbf900) formation records", wb));
}
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ measuredAt: new Date().toISOString(), store: dir, results }, null, 1));
