/**
 * Counts of filed formation names in the Bone Spring interval (Delaware Basin counties), for registering the
 * Bone Spring discrepancy protocol. Counts names only: no depth, map value or error is computed here.
 *
 *   npx tsx scripts/survey-bone-spring-names.ts [bulk-store-dir] > names.tsv
 */
import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import type { StoreManifest } from "../lib/geology/bulk/store";
import { loadRegional } from "../lib/geology/regional/layers";

const dir = process.argv[2] ?? path.join(os.homedir(), "Mineral-ai-worktrees/bulk-store");
const manifest = JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf8")) as StoreManifest;
const regional = loadRegional()!;
const bs = regional.layers.filter(l => l.meta.zip.startsWith("BoneSping"));
const bbox = bs.reduce((e, l) => [Math.min(e[0], l.meta.bbox[0]), Math.min(e[1], l.meta.bbox[1]), Math.max(e[2], l.meta.bbox[2]), Math.max(e[3], l.meta.bbox[3])], [Infinity, Infinity, -Infinity, -Infinity]);
const counties = Object.entries(manifest.counties).filter(([, c]) => c.extent && c.extent[0] <= bbox[2] && c.extent[2] >= bbox[0] && c.extent[1] <= bbox[3] && c.extent[3] >= bbox[1]).map(([k]) => k).sort();
const RX = /BONE|AVALON|BSPG|LEONARD|\bB\.?S\.?\b|\bBS\b/i;
const counts = new Map<string, { packet: number; fw: number; wells: Set<string> }>();
const add = (name: string, kind: "packet" | "fw", api: string) => { const n = name.toUpperCase().replace(/\s+/g, " ").trim(); if (!RX.test(n)) return; const c = counts.get(n) ?? { packet: 0, fw: 0, wells: new Set() }; c[kind]++; c.wells.add(api); counts.set(n, c); };
for (const c of counties) {
  for (const kind of ["completions", "wellbore"] as const) {
    const p = path.join(dir, kind, `${c}.ndjson.gz`);
    if (!existsSync(p)) continue;
    for (const line of gunzipSync(readFileSync(p)).toString("utf8").split("\n")) {
      if (!line) continue;
      const r = JSON.parse(line) as { api10: string; formations?: { name: string }[]; completions?: { formations?: { name: string }[] }[] };
      if (kind === "completions") for (const f of r.formations ?? []) add(f.name ?? "", "packet", r.api10);
      else for (const x of r.completions ?? []) for (const f of x.formations ?? []) add(f.name ?? "", "fw", r.api10);
    }
  }
}
console.log(`# counties: ${counties.join(" ")}`);
console.log("name\tpacket_rows\tfw_rows\twells");
for (const [n, c] of [...counts].sort((a, b) => b[1].wells.size - a[1].wells.size)) console.log(`${n}\t${c.packet}\t${c.fw}\t${c.wells.size}`);
