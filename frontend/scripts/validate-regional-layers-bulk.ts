/**
 * EIA structure layers against W-2/G-1 tops filed after each layer's publication, from the TRRC bulk store.
 * Implements docs/validation/regional-layer-bulk-protocol-2026-12-02.md (registered before this script was run).
 *
 *   NODE_OPTIONS=--max-old-space-size=8192 npx tsx scripts/validate-regional-layers-bulk.ts [bulk-store-dir] --json out.json --md tables.md
 *
 * Read-only on the store; no TRRC query app is contacted. Output holds aggregates and the listed outliers only.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import type { StoredCompletion, StoreManifest, WellLocation } from "../lib/geology/bulk/store";
import type { BulkWellbore } from "../lib/geology/bulk/full-wellbore";
import { datumOf } from "../lib/geology/depth";
import { normaliseFormation } from "../lib/geology/formations";
import { loadRegional, valueAt, KM_PER_DEG_LAT, kmPerDegLng, type IndexedLayer } from "../lib/geology/regional/layers";
import { matchFiledName } from "../lib/geology/regional/sources";
import { AGREEMENT_TOLERANCE_FT, bestLocation, datumClassOf, type DatumClass } from "../lib/intelligence/formation/picks";
import { COUNTY_DISTRICTS } from "../lib/trrc/county-districts";
// Registered run: the filed-name rule as it was when this protocol was registered (no Bone Spring member rule).
const REGISTERED = { ignoreMember: true };

const args = process.argv.slice(2);
const flag = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const dir = args.find((a, k) => !a.startsWith("--") && !["--json", "--md"].includes(args[k - 1] ?? "")) ?? path.join(os.homedir(), "Mineral-ai-worktrees/bulk-store");
const manifest = JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf8")) as StoreManifest;
const regional = loadRegional();
if (!regional) throw Error("regional-layers.json.gz not found");
const SEED = 20261202;

// ── rows of a well's filings ──────────────────────────────────────────────
interface Row { name: string; depthFt: number | null; encountered: boolean | null; elevationFt: number | null; datum: DatumClass; datumCode: string; dataset: "completions" | "wellbore"; ref: string; date: string | null; approved: boolean }
function rowsOf(comps: StoredCompletion[], wb: BulkWellbore | null): Row[] {
  const out: Row[] = [];
  const pos = (v: number | null | undefined) => (typeof v === "number" && v > 0 ? v : null), elev = (v: number | null | undefined) => (typeof v === "number" && v !== 0 ? v : null);
  for (const c of comps) for (const f of c.formations ?? []) if (f.name?.trim()) {
    const d = datumOf(c.elevationDatum);
    out.push({ name: f.name.trim(), depthFt: pos(f.tvdFt), encountered: f.encountered, elevationFt: elev(c.elevationFt), datum: datumClassOf(d), datumCode: d, dataset: "completions", ref: `packet ${c.packetId}`, date: c.submittedOn ?? c.approvedOn ?? null, approved: c.status === "Approved" });
  }
  for (const f of wb?.completions ?? []) for (const x of f.formations ?? []) if (x.name?.trim()) {
    const d = f.elevationDatum ?? "unknown";
    out.push({ name: x.name.trim(), depthFt: pos(x.depthFt), encountered: null, elevationFt: elev(f.elevationFt), datum: datumClassOf(d), datumCode: d, dataset: "wellbore", ref: `Full Wellbore filing ${f.filedOn ?? f.date ?? "?"}`, date: f.filedOn ?? f.date ?? null, approved: true });
  }
  return out;
}
const order = (a: Row, b: Row) => Number(b.elevationFt !== null) - Number(a.elevationFt !== null) || Number(b.dataset === "completions") - Number(a.dataset === "completions") || Number(b.approved) - Number(a.approved) || (b.date ?? "").localeCompare(a.date ?? "") || a.ref.localeCompare(b.ref);

// ── layers ────────────────────────────────────────────────────────────────
const structure = regional.layers.filter(l => l.meta.quantity === "top_subsea_ft");
const byId = new Map(regional.layers.map(l => [l.meta.id, l]));
const isoOf = (s: IndexedLayer) => regional.layers.find(l => l.meta.quantity === "thickness_ft" && l.meta.basin === s.meta.basin && l.meta.formation === s.meta.formation && l.meta.zip === s.meta.zip) ?? null;
const SEQ: [string, string][] = [["Wolfcamp A", "Wolfcamp B"], ["Wolfcamp B", "Wolfcamp C"], ["Wolfcamp C", "Wolfcamp D"], ["Spraberry Upper", "Spraberry Middle"], ["Spraberry Middle", "Spraberry Lower"]].map(([a, b]) => [a, b] as [string, string]);
const isoPairs: { upper: IndexedLayer; lower: IndexedLayer; iso: IndexedLayer }[] = [];
for (const [basin, seq] of [["Midland Basin", SEQ], ["Delaware Basin", [["Wolfcamp A", "Wolfcamp B"], ["Avalon (Bone Spring)", "First Bone Spring"], ["First Bone Spring", "Second Bone Spring"], ["Second Bone Spring", "Third Bone Spring"]]]] as [string, [string, string][]][]) {
  for (const [a, b] of seq) {
    const upper = structure.find(l => l.meta.basin === basin && l.meta.formation === a), lower = structure.find(l => l.meta.basin === basin && l.meta.formation === b);
    const iso = upper ? isoOf(upper) : null;
    if (upper && lower && iso) isoPairs.push({ upper, lower, iso });
  }
}
const bbox = structure.reduce((e, l) => [Math.min(e[0], l.meta.bbox[0]), Math.min(e[1], l.meta.bbox[1]), Math.max(e[2], l.meta.bbox[2]), Math.max(e[3], l.meta.bbox[3])], [Infinity, Infinity, -Infinity, -Infinity]);
const counties = Object.entries(manifest.counties).filter(([, c]) => c.extent && c.extent[0] <= bbox[2] + 0.2 && c.extent[2] >= bbox[0] - 0.2 && c.extent[1] <= bbox[3] + 0.2 && c.extent[3] >= bbox[1] - 0.2).map(([k]) => k).sort();

// ── scoring ───────────────────────────────────────────────────────────────
type SetName = "A" | "B" | "C";
interface Rec { set: SetName; layer: string; api10: string; county: string; errorFt: number; status: string; datum: DatumClass; datumCode: string; match: "exact" | "interpretive"; dataset: string; profile: string; conflict: boolean; lat: number; lng: number; filedName: string; depthFt: number; elevationFt: number; mapFt: number }
const recs: Rec[] = [], iso: { layer: string; api10: string; county: string; errorFt: number; status: string }[] = [];
const excl: Record<string, Record<string, number>> = {};
const ex = (layer: string, why: string) => { (excl[layer] ??= {})[why] = (excl[layer][why] ?? 0) + 1; };
const locSources: Record<string, number> = {};
const read = <T extends { api10: string }>(kind: string, c: string) => { const m = new Map<string, T[]>(), p = path.join(dir, kind, `${c}.ndjson.gz`); if (existsSync(p)) for (const l of gunzipSync(readFileSync(p)).toString("utf8").split("\n")) { if (!l) continue; const r = JSON.parse(l) as T; const a = m.get(r.api10); if (a) a.push(r); else m.set(r.api10, [r]); } return m; };

for (const c of counties) {
  const comps = read<StoredCompletion>("completions", c), wbs = read<BulkWellbore>("wellbore", c), locs = read<WellLocation>("locations", c);
  for (const api10 of new Set([...comps.keys(), ...wbs.keys()])) {
    const cs = comps.get(api10) ?? [], wb = wbs.get(api10)?.[0] ?? null;
    const rows = rowsOf(cs, wb);
    if (!rows.length) continue;
    const spud = cs.map(x => x.spudOn).find(Boolean) ?? null;
    const profile = cs.map(x => x.wellboreProfile).find(p => p && p !== "unknown") ?? "unknown";
    let loc: ReturnType<typeof bestLocation> | undefined;
    for (const layer of structure) {
      const id = layer.meta.id, pub = layer.meta.publishedOn;
      const m = rows.map(r => ({ r, k: matchFiledName(r.name, layer.meta, REGISTERED) })).filter((x): x is { r: Row; k: "exact" | "interpretive" } => !!x.k);
      if (!m.length) continue;
      const usable = m.filter(({ r }) => {
        if (/^\s*BASE\b/i.test(r.name) || normaliseFormation(r.name).boundary === "base") { ex(id, "base pick"); return false; }
        if (r.depthFt === null) { ex(id, "depth zero or missing"); return false; }
        if (r.encountered === false) { ex(id, "marked not encountered"); return false; }
        return true;
      });
      for (const set of ["A", "B", "C"] as SetName[]) {
        const inSet = usable.filter(({ r }) => (set === "C" ? !!r.date && r.date <= pub : !!r.date && r.date > pub) && (set !== "B" || (!!spud && spud > pub)));
        if (!inSet.length) { if (set === "B" && usable.some(({ r }) => !!r.date && r.date > pub) && !spud) ex(id, "B: no spud date"); continue; }
        // R1 per filing.
        const perFiling = new Map<string, { r: Row; k: "exact" | "interpretive" }>();
        for (const x of inSet) { const key = `${x.r.dataset}|${x.r.ref}`, cur = perFiling.get(key); if (!cur || (x.k === "exact" && cur.k !== "exact") || (x.k === cur.k && x.r.depthFt! < cur.r.depthFt!)) perFiling.set(key, x); }
        const cands = [...perFiling.values()].sort((a, b) => order(a.r, b.r));
        const pick = cands[0];
        if (pick.r.elevationFt === null) { ex(id, `${set}: no filed elevation`); continue; }
        loc ??= bestLocation(locs.get(api10)?.[0] ?? null, wb, cs, manifest.datumShift);
        if (!loc) { ex(id, `${set}: no location`); continue; }
        if (set === "A") { const s = loc.source.replace(/ well\d+\.zip| packet \d+|[(;].*$/g, "").trim(); locSources[s] = (locSources[s] ?? 0) + 1; }
        const v = valueAt(layer, loc.lng, loc.lat);
        if (v.value === null) { ex(id, `${set}: outside the map`); continue; }
        const depths = cands.map(x => x.r.depthFt!), conflict = Math.max(...depths) - Math.min(...depths) > AGREEMENT_TOLERANCE_FT;
        recs.push({ set, layer: id, api10, county: c, errorFt: v.value - (pick.r.elevationFt - pick.r.depthFt!), status: v.status, datum: pick.r.datum, datumCode: pick.r.datumCode, match: pick.k, dataset: pick.r.dataset, profile, conflict, lat: loc.lat, lng: loc.lng,
          filedName: pick.r.name, depthFt: pick.r.depthFt!, elevationFt: pick.r.elevationFt, mapFt: Math.round(v.value) });
      }
    }
    // Secondary: isopachs, set A, both tops exact in the same chosen filing.
    for (const p of isoPairs) {
      const pub = p.upper.meta.publishedOn;
      const byFiling = new Map<string, { up?: Row; lo?: Row; any: Row }>();
      for (const r of rows) {
        if (!r.date || r.date <= pub || r.depthFt === null || r.encountered === false || /^\s*BASE\b/i.test(r.name)) continue;
        const key = `${r.dataset}|${r.ref}`, e = byFiling.get(key) ?? { any: r };
        if (matchFiledName(r.name, p.upper.meta, REGISTERED) === "exact" && (!e.up || r.depthFt < e.up.depthFt!)) e.up = r;
        if (matchFiledName(r.name, p.lower.meta, REGISTERED) === "exact" && (!e.lo || r.depthFt < e.lo.depthFt!)) e.lo = r;
        byFiling.set(key, e);
      }
      const both = [...byFiling.values()].filter(e => e.up && e.lo).sort((a, b) => order(a.any, b.any));
      if (!both.length) continue;
      loc ??= bestLocation(locs.get(api10)?.[0] ?? null, wb, cs, manifest.datumShift);
      if (!loc) continue;
      const v = valueAt(p.iso, loc.lng, loc.lat);
      if (v.value === null) continue;
      iso.push({ layer: p.iso.meta.id, api10, county: c, errorFt: v.value - (both[0].lo!.depthFt! - both[0].up!.depthFt!), status: v.status });
    }
  }
  process.stdout.write(`${c} `);
}
console.log();

// ── statistics ────────────────────────────────────────────────────────────
const q = (a: number[], p: number) => a[Math.min(a.length - 1, Math.max(0, Math.ceil(p * a.length) - 1))];
function stats(xs: number[]) {
  if (!xs.length) return null;
  const abs = xs.map(Math.abs).sort((a, b) => a - b), s = [...xs].sort((a, b) => a - b), n = xs.length, r = Math.round;
  return { n, meanBiasFt: r(xs.reduce((a, b) => a + b, 0) / n), medianBiasFt: r(q(s, 0.5)), maeFt: r(abs.reduce((a, b) => a + b, 0) / n), rmseFt: r(Math.sqrt(xs.reduce((a, b) => a + b * b, 0) / n)),
    p50AbsFt: r(q(abs, 0.5)), p90AbsFt: r(q(abs, 0.9)), maxAbsFt: r(abs[n - 1]), over500: xs.filter(x => Math.abs(x) > 500).length, over1000: xs.filter(x => Math.abs(x) > 1000).length };
}
function screened(xs: number[]) {
  if (xs.length < 5) return null;
  const s = [...xs].sort((a, b) => a - b), med = q(s, 0.5), mad = [...xs.map(x => Math.abs(x - med))].sort((a, b) => a - b)[Math.ceil(0.5 * xs.length) - 1] || 1;
  const kept = xs.filter(x => Math.abs(x - med) <= 5 * mad);
  return { removed: xs.length - kept.length, ...stats(kept)! };
}
function declustered(rs: Rec[]) {
  const cells = new Map<string, number[]>();
  for (const r of rs) { const k = `${Math.floor(r.lat * KM_PER_DEG_LAT)}:${Math.floor(r.lng * kmPerDegLng(r.lat))}`; const l = cells.get(k) ?? []; l.push(r.errorFt); cells.set(k, l); }
  return stats([...cells.values()].map(l => q([...l].sort((a, b) => a - b), 0.5)));
}
function bootstrap(xs: number[]) {
  if (xs.length < 10) return null;
  let seed = SEED; const rnd = () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const medAbs: number[] = [], medS: number[] = [], b = new Array<number>(xs.length);
  for (let i = 0; i < 1000; i++) { for (let k = 0; k < xs.length; k++) b[k] = xs[Math.floor(rnd() * xs.length)]; const s = [...b].sort((x, y) => x - y), a = b.map(Math.abs).sort((x, y) => x - y); medS.push(q(s, 0.5)); medAbs.push(q(a, 0.5)); }
  medAbs.sort((x, y) => x - y); medS.sort((x, y) => x - y);
  return { medianAbsCi95: [Math.round(q(medAbs, 0.025)), Math.round(q(medAbs, 0.975))], medianBiasCi95: [Math.round(q(medS, 0.025)), Math.round(q(medS, 0.975))] };
}
const group = <K extends string>(rs: Rec[], key: (r: Rec) => K) => { const m = new Map<K, Rec[]>(); for (const r of rs) { const k = key(r); const l = m.get(k) ?? []; l.push(r); m.set(k, l); } return m; };
const err = (rs: Rec[]) => rs.map(r => r.errorFt);

const layers: Record<string, unknown> = {};
for (const l of structure) {
  const id = l.meta.id, mine = recs.filter(r => r.layer === id);
  const set = (s: SetName) => mine.filter(r => r.set === s);
  const sets = Object.fromEntries((["A", "B", "C"] as SetName[]).map(s => {
    const all = set(s), ip = all.filter(r => r.status === "interpolated"), xp = all.filter(r => r.status === "extrapolated");
    return [s, { interpolated: stats(err(ip)), extrapolated: stats(err(xp)), conflictingFilingsWells: ip.filter(r => r.conflict).length }];
  }));
  const A = set("A").filter(r => r.status === "interpolated");
  const by = (key: (r: Rec) => string, min = 1) => Object.fromEntries([...group(A, key)].filter(([, v]) => v.length >= min).sort((a, b) => b[1].length - a[1].length).map(([k, v]) => [k, stats(err(v))]));
  layers[id] = {
    formation: l.meta.formation, basin: l.meta.basin, publishedOn: l.meta.publishedOn, contourIntervalFt: l.meta.contourIntervalFt, sets,
    A: {
      byCounty: Object.fromEntries(Object.entries(by(r => r.county, 10)).map(([k, v]) => [`${k} ${COUNTY_DISTRICTS[k]?.county ?? ""}`.trim(), v])),
      byDatum: by(r => r.datum), byDatumCode: by(r => r.datumCode), byMatch: by(r => r.match), byDataset: by(r => r.dataset), byProfile: by(r => r.profile),
      screened: screened(err(A)), declustered1km: declustered(A), bootstrap: bootstrap(err(A)),
      outliers: [...A].sort((a, b) => Math.abs(b.errorFt) - Math.abs(a.errorFt)).slice(0, 10).map(r => ({ api10: r.api10, county: `${r.county} ${COUNTY_DISTRICTS[r.county]?.county ?? ""}`.trim(), filedName: r.filedName, depthFt: r.depthFt, elevationFt: r.elevationFt, datum: r.datumCode, mapFt: r.mapFt, status: r.status, errorFt: Math.round(r.errorFt), conflictingFilings: r.conflict, dataset: r.dataset })),
    },
    excluded: excl[id] ?? {},
  };
}
const isoOut = Object.fromEntries([...group(iso.filter(r => r.status === "interpolated") as unknown as Rec[], r => r.layer)].map(([k, v]) => [k, stats(err(v))]));
const result = { scoredAt: new Date().toISOString(), protocol: "docs/validation/regional-layer-bulk-protocol-2026-12-02.md", store: { builtAt: manifest.builtAt, completions: manifest.datasets.completions?.coverage, wellbore: manifest.datasets.wellbore?.coverage, locations: manifest.datasets.locations?.asOf },
  countiesRead: counties.length, locationSourcesSetA: locSources, layers, isopachSecondary: isoOut, isopachPairs: isoPairs.map(p => `${p.upper.meta.formation} → ${p.lower.meta.formation} (${p.upper.meta.basin}; ${p.iso.meta.id})`) };
const jsonOut = flag("--json");
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(result, null, 1));

// ── markdown tables ───────────────────────────────────────────────────────
type S = ReturnType<typeof stats>;
const rowOf = (label: string, s: S) => s ? `| ${label} | ${s.n} | ${s.meanBiasFt} | ${s.medianBiasFt} | ${s.maeFt} | ${s.rmseFt} | ${s.p50AbsFt} | ${s.p90AbsFt} | ${s.maxAbsFt} | ${s.over500} | ${s.over1000} |` : `| ${label} | 0 | | | | | | | | | |`;
const HEAD = "| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |";
const md: string[] = [];
for (const [id, L] of Object.entries(layers) as [string, any][]) {
  md.push(`### ${L.formation} — ${L.basin} (\`${id}\`, published ${L.publishedOn}, contour interval ${L.contourIntervalFt ?? "n/a"} ft)\n`, HEAD);
  for (const s of ["A", "B", "C"]) { md.push(rowOf(`Set ${s}, interpolated`, L.sets[s].interpolated)); md.push(rowOf(`Set ${s}, extrapolated`, L.sets[s].extrapolated)); }
  md.push("", `Set A interpolated, wells with conflicting filings: ${L.sets.A.conflictingFilingsWells}. Screened (5 MAD): ${L.A.screened ? `${L.A.screened.removed} removed; n ${L.A.screened.n}, median bias ${L.A.screened.medianBiasFt}, P50 ${L.A.screened.p50AbsFt}, P90 ${L.A.screened.p90AbsFt}, MAE ${L.A.screened.maeFt}` : "n/a"}. Declustered (1-km cells): ${L.A.declustered1km ? `n ${L.A.declustered1km.n}, median bias ${L.A.declustered1km.medianBiasFt}, P50 ${L.A.declustered1km.p50AbsFt}, P90 ${L.A.declustered1km.p90AbsFt}` : "n/a"}. Bootstrap 95%: ${L.A.bootstrap ? `median abs ${L.A.bootstrap.medianAbsCi95.join("–")}, median bias ${L.A.bootstrap.medianBiasCi95.join(" to ")}` : "n/a"}.`, "");
  md.push("Set A, interpolated, by datum class, name match, dataset and profile:\n", HEAD);
  for (const [k, s] of Object.entries(L.A.byDatum)) md.push(rowOf(`datum ${k}`, s as S));
  for (const [k, s] of Object.entries(L.A.byDatumCode)) md.push(rowOf(`datum code ${k}`, s as S));
  for (const [k, s] of Object.entries(L.A.byMatch)) md.push(rowOf(`name ${k}`, s as S));
  for (const [k, s] of Object.entries(L.A.byDataset)) md.push(rowOf(`dataset ${k}`, s as S));
  for (const [k, s] of Object.entries(L.A.byProfile)) md.push(rowOf(`profile ${k}`, s as S));
  md.push("", "Set A, interpolated, by county (n ≥ 10):\n", HEAD);
  for (const [k, s] of Object.entries(L.A.byCounty)) md.push(rowOf(k, s as S));
  md.push("", "Ten largest absolute errors (set A, interpolated):\n", "| API | county | filed name | depth ft | elevation ft | datum | map ft | map status | error ft | conflicting filings | dataset |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const o of L.A.outliers) md.push(`| ${o.api10} | ${o.county} | ${o.filedName} | ${o.depthFt} | ${o.elevationFt} | ${o.datum} | ${o.mapFt} | ${o.status} | ${o.errorFt} | ${o.conflictingFilings ? "yes" : "no"} | ${o.dataset} |`);
  md.push("", `Excluded: ${Object.entries(L.excluded).map(([k, v]) => `${k} ${v}`).join("; ") || "none"}.`, "");
}
md.push("### Secondary: isopachs (set A, interpolated, both tops exact in one filing)\n", HEAD);
for (const [k, s] of Object.entries(isoOut)) md.push(rowOf(k, s as S));
if (flag("--md")) writeFileSync(flag("--md")!, md.join("\n") + "\n");
console.log(JSON.stringify(Object.fromEntries(Object.entries(layers).map(([k, v]: [string, any]) => [k, { A: v.sets.A.interpolated, B: v.sets.B.interpolated }])), null, 1));
