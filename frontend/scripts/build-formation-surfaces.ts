/**
 * Statewide formation-top surfaces: reconciled picks from the bulk store, spatial block cross-validation, and the
 * committed uncertainty table.
 *
 *   NODE_OPTIONS=--max-old-space-size=8192 npx tsx scripts/build-formation-surfaces.ts [bulk-store-dir] [--out lib/intelligence/formation/data] [--summary run.json] [--counties 003,165]
 *
 * Reads every county of the store (read-only) through lib/intelligence/formation/picks.ts, keeps the surface-control
 * picks (R4), predicts each from the controls outside its block (surface.ts) and writes
 *  - surface-uncertainty.json: P50/P90/n of the absolute error by formation × county, × Permian sub-basin and
 *    statewide, overall and by nearest-control distance band (cells with fewer than 10 scored picks omitted);
 *  - surface-uncertainty-summary.csv: one row per formation × area (overall);
 *  - a run summary on stdout (picks, conflicts, outliers against the neighbours, errors by datum class and method).
 * No well-level values are written: the committed files hold only aggregates.
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { countyWellPicks } from "../lib/intelligence/formation/picks";
import { BLOCK_MILES, CV_METHOD, ControlIndex, DISTANCE_BANDS, MIN_N, SURFACE_METHOD, bandOf, blockCrossValidate, checkPick, errorStats, subBasinOf, type Cell, type Control, type UncertaintyTable } from "../lib/intelligence/formation/surface";
import { loadRegional, decodeLine } from "../lib/geology/regional/layers";
import { COUNTY_DISTRICTS } from "../lib/trrc/county-districts";
import type { StoreManifest } from "../lib/geology/bulk/store";

const args = process.argv.slice(2);
const flag = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const dir = args.find((a, k) => !a.startsWith("--") && !["--out", "--summary", "--counties"].includes(args[k - 1] ?? "")) ?? path.join(os.homedir(), "Mineral-ai-worktrees/bulk-store");
const out = flag("--out") ?? "lib/intelligence/formation/data";
const MIN_CELL = 10, MIN_FORMATION = 30;
const manifest = JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf8")) as StoreManifest;
const regional = loadRegional();
const subBasins = regional ? regional.file.framework.subBasins.map(s => ({ name: s.name, rings: s.rings.map(decodeLine) })) : [];
const t0 = Date.now(), log = (s: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${s}`);

// ── 1. picks ──────────────────────────────────────────────────────────────
const only = flag("--counties")?.split(",") ?? null;
const counties = [...new Set(["completions", "wellbore"].flatMap(k => readdirSync(path.join(dir, k)).filter(f => f.endsWith(".ndjson.gz")).map(f => f.slice(0, 3))))].filter(c => !only || only.includes(c)).sort();
const controls = new Map<string, Control[]>();
const alts = new Map<string, Map<string, { depthFt: number; subseaFt: number | null }[]>>();
const tally = { wells: 0, located: 0, picks: 0, control: 0, single: 0, consistent: 0, conflict: 0, conflictControl: 0, notEncountered: 0, checks: {} as Record<string, number>, notControl: {} as Record<string, number>, datum: {} as Record<string, number>, dataset: {} as Record<string, number> };
const inc = (o: Record<string, number>, k: string) => { o[k] = (o[k] ?? 0) + 1; };
for (const c of counties) {
  for (const w of countyWellPicks(dir, c, manifest.datumShift)) {
    tally.wells++; if (w.location) tally.located++; tally.notEncountered += w.notEncountered.length;
    for (const p of w.picks) {
      tally.picks++; tally[p.agreement.status]++;
      for (const k of p.checks) inc(tally.checks, k.replace(/\d+/g, "N"));
      if (!p.control) { inc(tally.notControl, (p.notControl ?? "").replace(/"[^"]*"/, '"…"').replace(/\([^)]*\)/, "(…)")); continue; }
      tally.control++; inc(tally.datum, p.datumClass); inc(tally.dataset, p.dataset);
      if (p.agreement.status === "conflict") { tally.conflictControl++; const m = alts.get(p.formation) ?? new Map(); m.set(p.api10, p.alternatives.map(a => ({ depthFt: a.depthFt, subseaFt: a.subseaFt }))); alts.set(p.formation, m); }
      const l = controls.get(p.formation) ?? []; l.push({ api10: p.api10, lat: p.lat!, lng: p.lng!, z: p.subseaFt!, datum: p.datumClass, county: w.api10.slice(2, 5) }); controls.set(p.formation, l);
    }
  }
}
log(`picks: ${JSON.stringify(tally)}`);

// ── 2. cross-validation and checks ────────────────────────────────────────
type Acc = { all: number[]; bands: number[][] };
const acc = new Map<string, Map<string, Acc>>();
const add = (f: string, area: string, e: number, band: number) => {
  const m = acc.get(f) ?? new Map<string, Acc>(); acc.set(f, m);
  const a = m.get(area) ?? { all: [], bands: DISTANCE_BANDS.concat([Infinity]).map(() => []) }; m.set(area, a);
  a.all.push(e); a.bands[band].push(e);
};
const basinCache = new Map<string, string | null>();
const basinAt = (lat: number, lng: number) => { const k = `${lat.toFixed(2)},${lng.toFixed(2)}`; if (!basinCache.has(k)) basinCache.set(k, subBasinOf(subBasins, lat, lng)); return basinCache.get(k)!; };
const byDatum: Record<string, number[]> = {}, byMethod: Record<string, number[]> = {}, allErr: number[] = [];
let scored = 0, unscored = 0, outliers = 0, checked = 0, altCloser = 0, altChecked = 0;
const formations = [...controls].filter(([, l]) => l.length >= MIN_FORMATION).sort((a, b) => b[1].length - a[1].length);
for (const [f, list] of formations) {
  const index = new ControlIndex(list);
  const errs = blockCrossValidate(list, BLOCK_MILES, index);
  scored += errs.length; unscored += list.length - errs.length;
  for (const e of errs) {
    const b = bandOf(e.nearestMiles), basin = basinAt(e.lat, e.lng);
    add(f, "state", e.errorFt, b); add(f, `county:${e.county}`, e.errorFt, b); if (basin) add(f, `basin:${basin}`, e.errorFt, b);
    (byDatum[e.datum] ??= []).push(e.errorFt); (byMethod[e.method] ??= []).push(e.errorFt); allErr.push(e.errorFt);
  }
  // Each control against its neighbours (the well itself left out): outliers flagged, conflicts' alternatives compared.
  const a = alts.get(f);
  for (const c of list) {
    const ck = checkPick({ api10: c.api10, lat: c.lat, lng: c.lng, subseaFt: c.z, alternatives: a?.get(c.api10) }, index);
    if (!ck) continue;
    checked++; if (ck.outlier) outliers++;
    for (const al of ck.alternatives) if (al.residualFt !== null) { altChecked++; if (Math.abs(al.residualFt) < Math.abs(ck.residualFt)) altCloser++; }
  }
  log(`${f}: ${list.length} controls, ${errs.length} scored`);
}

// ── 3. table ──────────────────────────────────────────────────────────────
const cell = (xs: number[]): [number, number, number, number] | null => { const s = errorStats(xs); return s ? [s.n, s.p50, s.p90, s.bias] : null; };
const table: UncertaintyTable = {
  version: 1, builtAt: new Date().toISOString(), method: CV_METHOD, surfaceMethod: SURFACE_METHOD, blockMiles: BLOCK_MILES, bands: DISTANCE_BANDS, minN: MIN_N,
  store: { builtAt: manifest.builtAt, datasets: Object.values(manifest.datasets).filter(d => !!d).map(d => ({ name: d!.name, asOf: d!.asOf })) },
  counties: {}, formations: {},
};
const csv = ["formation,area,n,p50_ft,p90_ft,median_signed_error_ft"];
for (const [f, m] of [...acc].sort((a, b) => a[0].localeCompare(b[0]))) {
  const cells: Record<string, Cell> = {};
  for (const [area, a] of [...m].sort((x, y) => x[0].localeCompare(y[0]))) {
    if (a.all.length < MIN_CELL) continue;
    cells[area] = { all: cell(a.all)!, bands: a.bands.map(b => (b.length >= MIN_CELL ? cell(b) : null)) };
    if (area.startsWith("county:")) table.counties[area.slice(7)] = COUNTY_DISTRICTS[area.slice(7)]?.county ?? area.slice(7);
    csv.push([JSON.stringify(f), JSON.stringify(area.startsWith("county:") ? `county:${area.slice(7)} ${table.counties[area.slice(7)]}` : area), ...cells[area].all].join(","));
  }
  table.formations[f] = cells;
}
mkdirSync(out, { recursive: true });
writeFileSync(path.join(out, "surface-uncertainty.json"), JSON.stringify(table));
writeFileSync(path.join(out, "surface-uncertainty-summary.csv"), csv.join("\n") + "\n");

// ── 4. summary ────────────────────────────────────────────────────────────
const med = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : null; };
const cellsOf = (pre: string) => Object.values(table.formations).flatMap(m => Object.entries(m).filter(([k, c]) => k.startsWith(pre) && c.all[0] >= MIN_N).map(([, c]) => c.all));
const summary = {
  counties: counties.length, formationsScored: formations.length, controls: tally.control, scored, unscoredNoControlWithinRadius: unscored,
  checkedAgainstNeighbours: checked, outliersAgainstNeighbours: outliers, conflictAlternativesChecked: altChecked, conflictAlternativeCloserToSurface: altCloser,
  overall: errorStats(allErr), byDatum: Object.fromEntries(Object.entries(byDatum).map(([k, v]) => [k, errorStats(v)])), byMethod: Object.fromEntries(Object.entries(byMethod).map(([k, v]) => [k, errorStats(v)])),
  cells: Object.fromEntries(["county:", "basin:", "state"].map(p => { const c = cellsOf(p); return [p, { cells: c.length, medianP50: med(c.map(x => x[1])), medianP90: med(c.map(x => x[2])) }]; })),
  statewideByFormation: Object.fromEntries(Object.entries(table.formations).map(([f, m]) => [f, m.state?.all ?? null]).filter(([, v]) => v).sort((a, b) => (b[1] as number[])[0] - (a[1] as number[])[0]).slice(0, 40)),
  picks: tally,
};
if (flag("--summary")) writeFileSync(flag("--summary")!, JSON.stringify(summary, null, 1));
console.log(JSON.stringify(summary, null, 1));
log("done");
