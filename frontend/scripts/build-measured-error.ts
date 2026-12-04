/**
 * Builds lib/geology/regional/data/measured-error.json from the committed validation results:
 *  - docs/validation/regional-layer-bulk-results-2026-12-02.json: every EIA structure layer against tops filed after its
 *    publication (set A), interpolated and extrapolated, and by county (interpolated, n ≥ 10);
 *  - docs/validation/bone-spring-discrepancy-results-2026-12-03.json: the three Bone Spring layers by class of filed name
 *    (set A, interpolated; layer-wide n ≥ 30, county n ≥ 10).
 * Numbers are copied, never recomputed or adjusted.
 *
 *   npx tsx scripts/build-measured-error.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { ErrCell, MeasuredErrorFile, NameClass } from "../lib/geology/regional/measured-error";

const root = path.join(__dirname, "..", "..");
const LAYERS_DOC = "docs/validation/regional-layer-bulk-results-2026-12-02.md", BS_DOC = "docs/validation/bone-spring-discrepancy-results-2026-12-03.md";
type Stat = { n: number; medianBiasFt: number; p50AbsFt: number; p90AbsFt: number } | null;
const bulk = JSON.parse(readFileSync(path.join(root, LAYERS_DOC.replace(/\.md$/, ".json")), "utf8")) as { layers: Record<string, { formation: string; basin: string; contourIntervalFt: number | null; publishedOn: string; sets: { A: { interpolated: Stat; extrapolated: Stat } }; A: { byCounty: Record<string, Stat> } }> };
const bs = JSON.parse(readFileSync(path.join(root, BS_DOC.replace(/\.md$/, ".json")), "utf8")) as {
  T1: Record<string, { byClass: Record<string, Record<string, Stat>>; definition: { verdict: string }; nomenclature: { verdict: string } }>;
  byCounty: Record<string, Record<string, Stat>>;
};
const cell = (s: Stat): ErrCell | null => (s ? [s.n, s.p50AbsFt, s.p90AbsFt, s.medianBiasFt] : null);
const BS_LAYERS: Record<string, string> = { "1": "eia-delaware-firstbonespring-structure", "2": "eia-delaware-secondbonespring-structure", "3": "eia-delaware-thirdbonespring-structure" };
const CLASSES: NameClass[] = ["carbonate", "sand", "unqualified", "shale"];

const out: MeasuredErrorFile = {
  version: 1, builtAt: new Date().toISOString(), minN: { layer: 30, county: 10 },
  sign: "map − filed subsea (filed elevation − filed depth), ft; positive when the map is shallower than the filing",
  population: "W-2/G-1 packets and Full Wellbore filings dated after the map's publication (set A), TRRC bulk store built 2026-12-01; datums as filed",
  layers: {},
};
for (const [id, L] of Object.entries(bulk.layers)) {
  const counties: Record<string, { name: string; cell: ErrCell }> = {};
  for (const [k, s] of Object.entries(L.A.byCounty)) { const c = cell(s); const [code, ...name] = k.split(" "); if (c && c[0] >= out.minN.county) counties[code] = { name: name.join(" "), cell: c }; }
  out.layers[id] = { formation: L.formation, basin: L.basin, contourIntervalFt: L.contourIntervalFt, publishedOn: L.publishedOn, citation: LAYERS_DOC, interpolated: cell(L.sets.A.interpolated), extrapolated: cell(L.sets.A.extrapolated), counties };
}
for (const [cycle, id] of Object.entries(BS_LAYERS)) {
  const t1 = bs.T1[cycle], layerWide: Partial<Record<NameClass, ErrCell>> = {}, counties: Record<string, Partial<Record<NameClass, ErrCell>>> = {};
  for (const k of CLASSES) { const c = cell(t1.byClass.A[k]); if (c && c[0] >= out.minN.layer) layerWide[k] = c; }
  for (const [key, s] of Object.entries(bs.byCounty[cycle] ?? {})) {
    const [set, k, place] = key.split("|"), code = place.split(" ")[0], c = cell(s);
    if (set === "A" && CLASSES.includes(k as NameClass) && c && c[0] >= out.minN.county) (counties[code] ??= {})[k as NameClass] = c;
  }
  out.layers[id].byFiledName = { citation: BS_DOC, layerWide, counties, definitionVerdict: t1.definition.verdict, nomenclatureVerdict: t1.nomenclature.verdict };
}
writeFileSync(path.join(root, "frontend/lib/geology/regional/data/measured-error.json"), JSON.stringify(out, null, 1) + "\n");
console.log(`${Object.keys(out.layers).length} layers`);
