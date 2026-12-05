/**
 * Validate the regional layer against TRRC's bulk completion data (no use of the public query system).
 *
 *   npx tsx scripts/validate-regional-bulk.ts <completions.ndjson.gz> <well-shapefile-dir> <out-dir> [--dem N]
 *
 * Design, fixed before results:
 *  - Population: every well in the shapefile counties with an approved W-2 or G-1 packet carrying formation
 *    rows in the bulk files (approvals 2020-08-31 onward). No sampling.
 *  - Reference filing: the well's latest approved packet with formation rows and a filed elevation (well-record-only
 *    filings often leave the elevation blank). Every other packet is kept to
 *    test consistency; a formation whose TVD differs by more than 50 ft between a well's filings is flagged
 *    "conflicting filings" and reported separately, never dropped.
 *  - Location: TRRC's surface location (NAD83 attributes of the county well layer). For horizontal wells the
 *    map is also read 10% of the way along the lateral, to measure trajectory sensitivity.
 *  - Filed subsea = filed elevation − TVD. Error = map − filed subsea.
 *  - Separations: interpolated vs extrapolated map values; exact vs common-usage (assumed) name matches;
 *    independent (spud after the map's publication) vs possibly contributing (spud on or before its data date)
 *    vs unknown; for the 2017 map, wells within 50 m of a published control pick are "original control".
 *  - Filing checks reported, not excluded: MD shallower than TVD (impossible), top below total depth.
 *  - Exclusions (declared): no elevation, TVD ≤ 0, top marked not encountered.
 *  - Statistics by well-level bootstrap (all tops of a well resampled together) and, to discount pads, again on
 *    1-km cells (median error per cell).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { gunzipSync } from "node:zlib";
import { readShapefile } from "../lib/geology/regional/shapefile";
import { loadRegional, valueAt, KM_PER_DEG_LAT, kmPerDegLng, type IndexedLayer } from "../lib/geology/regional/layers";
import { matchFiledName } from "../lib/geology/regional/sources";
import { epqsElevation } from "../lib/geology/regional/query";
import type { BulkCompletion } from "../lib/geology/discovery/trrc-bulk-completions";
// Registered run: the filed-name rule as it was when this protocol was registered (no Bone Spring member rule).
const REGISTERED = { ignoreMember: true };

const [ndjson, shpDir, outDir] = process.argv.slice(2).filter((a, k, all) => !a.startsWith("--") && all[k - 1] !== "--dem");
const DEM_N = (() => { const i = process.argv.indexOf("--dem"); return i > 0 ? Number(process.argv[i + 1]) : 0; })();
if (!ndjson || !shpDir || !outDir) { console.error("usage: validate-regional-bulk.ts <ndjson.gz> <shp-dir> <out-dir> [--dem N]"); process.exit(1); }
mkdirSync(outDir, { recursive: true });
const SEED = 20261201;
function rng(seed: number) { return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// ── locations from the county well layers ─────────────────────────────────────
interface Loc { lat: number; lng: number; bh: { lat: number; lng: number } | null; symbol: number | null }
function loadLocations(): Map<string, Loc> {
  const locs = new Map<string, Loc>();
  const tmp = path.join(outDir, "shp");
  mkdirSync(tmp, { recursive: true });
  for (const z of readdirSync(shpDir).filter(f => /^well\d{3}\.zip$/.test(f))) {
    const c = z.slice(4, 7), d = path.join(tmp, c);
    if (!existsSync(d)) { mkdirSync(d, { recursive: true }); execFileSync("unzip", ["-o", "-q", path.join(shpDir, z), "-d", d]); }
    const s = path.join(d, `well${c}s`), b = path.join(d, `well${c}b`);
    if (!existsSync(`${s}.shp`)) continue;
    for (const r of readShapefile(readFileSync(`${s}.shp`), readFileSync(`${s}.dbf`))) {
      const a = r.attributes, api = String(a.API ?? "");
      if (!/^\d{8}$/.test(api) || typeof a.LAT83 !== "number" || typeof a.LONG83 !== "number") continue;
      locs.set(`42${api}`, { lat: a.LAT83, lng: a.LONG83, bh: null, symbol: typeof a.SYMNUM === "number" ? a.SYMNUM : null });
    }
    if (existsSync(`${b}.shp`)) for (const r of readShapefile(readFileSync(`${b}.shp`), readFileSync(`${b}.dbf`))) {
      const a = r.attributes, api = String(a.API ?? ""), l = locs.get(`42${api}`);
      if (l && !l.bh && typeof a.LAT83 === "number" && typeof a.LONG83 === "number") l.bh = { lat: a.LAT83, lng: a.LONG83 };
    }
  }
  return locs;
}

// ── statistics ────────────────────────────────────────────────────────────────
function stats(xs: number[]) {
  if (!xs.length) return null;
  const abs = xs.map(Math.abs).sort((a, b) => a - b), s = [...xs].sort((a, b) => a - b), n = xs.length, q = (a: number[], p: number) => a[Math.min(a.length - 1, Math.floor(p * a.length))];
  return { n, maeFt: Math.round(abs.reduce((a, b) => a + b, 0) / n), rmseFt: Math.round(Math.sqrt(xs.reduce((a, b) => a + b * b, 0) / n)), medianAbsFt: Math.round(q(abs, 0.5)),
    biasFt: Math.round(xs.reduce((a, b) => a + b, 0) / n), medianFt: Math.round(q(s, 0.5)), p90AbsFt: Math.round(q(abs, 0.9)), maxAbsFt: Math.round(abs[n - 1]),
    grossOver1000Ft: xs.filter(x => Math.abs(x) > 1000).length, screened: screened(xs) };
}
/** The same statistics after removing gross errors (|e − median| > 5 × MAD); reported beside, never instead of, the full set. */
function screened(xs: number[]) {
  if (xs.length < 5) return null;
  const s = [...xs].sort((a, b) => a - b), med = s[s.length >> 1], mad = [...xs.map(x => Math.abs(x - med))].sort((a, b) => a - b)[xs.length >> 1] || 1;
  const k = xs.filter(x => Math.abs(x - med) <= 5 * mad), abs = k.map(Math.abs).sort((a, b) => a - b);
  return { n: k.length, removed: xs.length - k.length, maeFt: Math.round(abs.reduce((a, b) => a + b, 0) / k.length), rmseFt: Math.round(Math.sqrt(k.reduce((a, b) => a + b * b, 0) / k.length)), biasFt: Math.round(k.reduce((a, b) => a + b, 0) / k.length), p90AbsFt: Math.round(abs[Math.floor(0.9 * abs.length)]) };
}
/** Well-level bootstrap of MAE and bias: all tops of a well are resampled together. */
function bootstrap(rows: { api10: string; e: number }[]) {
  const byWell = new Map<string, number[]>(); rows.forEach(r => byWell.set(r.api10, [...(byWell.get(r.api10) ?? []), r.e]));
  const wells = [...byWell.values()]; if (wells.length < 5) return null;
  const r = rng(SEED + wells.length), mae: number[] = [], bias: number[] = [];
  for (let k = 0; k < 1000; k++) { const smp = Array.from({ length: wells.length }, () => wells[Math.floor(r() * wells.length)]).flat(); mae.push(smp.reduce((a, b) => a + Math.abs(b), 0) / smp.length); bias.push(smp.reduce((a, b) => a + b, 0) / smp.length); }
  mae.sort((a, b) => a - b); bias.sort((a, b) => a - b);
  return { maeCi95: [Math.round(mae[25]), Math.round(mae[974])], biasCi95: [Math.round(bias[25]), Math.round(bias[974])] };
}
/** One value per 1-km cell (median), so a pad of ten wells counts once. */
function declustered(rows: { lat: number; lng: number; e: number }[]) {
  const cells = new Map<string, number[]>();
  for (const r of rows) { const k = `${Math.floor((r.lat * KM_PER_DEG_LAT))},${Math.floor(r.lng * kmPerDegLng(r.lat))}`; cells.set(k, [...(cells.get(k) ?? []), r.e]); }
  const med = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s[s.length >> 1]; };
  return stats([...cells.values()].map(med));
}

// ── main ──────────────────────────────────────────────────────────────────────
(async () => {
  const regional = loadRegional()!;
  const structure = regional.layers.filter(l => l.meta.quantity === "top_subsea_ft");
  const isopachs = regional.layers.filter(l => l.meta.quantity === "thickness_ft");
  const control = regional.file.framework.controlWells.rows;
  const locs = loadLocations();
  console.log(`locations: ${locs.size} wells`);

  const recs = gunzipSync(readFileSync(ndjson)).toString("utf8").split("\n").filter(Boolean).map(l => JSON.parse(l) as BulkCompletion & { source: { file: string; sha256: string } });
  const byApi = new Map<string, typeof recs>();
  for (const r of recs) if (r.status === "Approved" && locs.has(r.api10)) byApi.set(r.api10, [...(byApi.get(r.api10) ?? []), r]);
  console.log(`approved packets with tops in these counties: ${[...byApi.values()].flat().length} across ${byApi.size} wells`);

  type Row = { api10: string; county: string; lat: number; lng: number; layer: string; formation: string; basin: string; filedName: string; match: "exact" | "interpretive"; status: string; nearestKm: number | null;
    independence: "independent" | "possibly_contributing" | "unknown"; control2017: boolean; spudOn: string | null; profile: string | null; elevationFt: number; datum: string; tvdFt: number; mdFt: number | null;
    filedSubseaFt: number; mapSubseaFt: number; errorFt: number; lateralSensitivityFt: number | null; flags: string[]; packetId: string; sourceFile: string };
  const rows: Row[] = [], excluded: Record<string, number> = {}, isoRows: { api10: string; layer: string; formation: string; filedFt: number; mapFt: number; errorFt: number; status: string; independence: string }[] = [];
  const nameCounts = new Map<string, number>();
  const conflicts: { api10: string; formation: string; depths: number[] }[] = [];

  for (const [api, packets] of byApi) {
    const sorted = [...packets].sort((a, b) => String(b.approvedOn).localeCompare(String(a.approvedOn)));
    const ref = sorted.find(p => p.elevationFt !== null) ?? sorted[0];
    const loc = locs.get(api)!;
    const kx = kmPerDegLng(loc.lat);
    const isControl = control.some(c => Math.abs((c[1] as number) - loc.lat) < 0.001 && Math.hypot(((c[0] as number) - loc.lng) * kx, ((c[1] as number) - loc.lat) * KM_PER_DEG_LAT) < 0.05);
    // Filings that disagree about the same formation.
    const byName = new Map<string, Set<number>>();
    for (const p of packets) for (const f of p.formations) if (f.tvdFt && f.encountered !== false) { const k = f.name.toUpperCase().replace(/\s+-\s+.*$/, "").trim(); byName.set(k, (byName.get(k) ?? new Set()).add(f.tvdFt)); }
    const conflicted = new Set<string>();
    for (const [k, d] of byName) if (d.size > 1 && Math.max(...d) - Math.min(...d) > 50) { conflicted.add(k); conflicts.push({ api10: api, formation: k, depths: [...d].sort((a, b) => a - b) }); }
    const tops: Record<string, number> = {};
    for (const f of ref.formations) {
      nameCounts.set(f.name.toUpperCase().replace(/\s+-\s+.*$/, "").trim(), (nameCounts.get(f.name.toUpperCase().replace(/\s+-\s+.*$/, "").trim()) ?? 0) + 1);
      const why = ref.elevationFt === null ? "no filed elevation" : !f.tvdFt || f.tvdFt <= 0 ? "TVD missing or ≤ 0" : f.encountered === false ? "marked not encountered" : null;
      const matches = structure.map(ix => ({ ix, m: matchFiledName(f.name, ix.meta, REGISTERED) })).filter((x): x is { ix: IndexedLayer; m: "exact" | "interpretive" } => !!x.m);
      if (!matches.length) continue;
      if (why) { excluded[why] = (excluded[why] ?? 0) + 1; continue; }
      const flags: string[] = [];
      if (f.mdFt !== null && f.mdFt < f.tvdFt! - 5) flags.push("MD shallower than TVD");
      if (ref.tvdFt && f.tvdFt! > ref.tvdFt + 100) flags.push("top below total depth");
      if (conflicted.has(f.name.toUpperCase().replace(/\s+-\s+.*$/, "").trim())) flags.push("conflicting filings");
      for (const { ix, m } of matches) {
        const v = valueAt(ix, loc.lng, loc.lat);
        if (v.value === null) { excluded["outside map coverage"] = (excluded["outside map coverage"] ?? 0) + 1; continue; }
        let sens: number | null = null;
        if (loc.bh && ref.wellboreProfile === "horizontal") { const w = valueAt(ix, loc.lng + 0.1 * (loc.bh.lng - loc.lng), loc.lat + 0.1 * (loc.bh.lat - loc.lat)); if (w.value !== null) sens = Math.round(w.value - v.value); }
        const pub = ix.meta.publishedOn, asOf = ix.meta.dataAsOf ? `${ix.meta.dataAsOf}-31` : pub;
        const independence = !ref.spudOn ? "unknown" : ref.spudOn > pub ? "independent" : ref.spudOn <= asOf ? "possibly_contributing" : "unknown";
        const filedSub = ref.elevationFt! - f.tvdFt!;
        rows.push({ api10: api, county: ref.county, lat: loc.lat, lng: loc.lng, layer: ix.meta.id, formation: ix.meta.formation, basin: ix.meta.basin, filedName: f.name, match: m, status: v.status, nearestKm: v.nearestContour ? Math.round(v.nearestContour.km * 100) / 100 : null,
          independence, control2017: ix.meta.id.includes("2017") && isControl, spudOn: ref.spudOn, profile: ref.wellboreProfile, elevationFt: ref.elevationFt!, datum: ref.elevationDatum ?? "?", tvdFt: f.tvdFt!, mdFt: f.mdFt,
          filedSubseaFt: filedSub, mapSubseaFt: Math.round(v.value), errorFt: Math.round(v.value - filedSub), lateralSensitivityFt: sens, flags, packetId: ref.packetId, sourceFile: ref.source.file });
        tops[`${ix.meta.basin}|${ix.meta.formation}|${m}`] = f.tvdFt!;
      }
    }
    // Isopachs: a unit's top and the next unit's top both filed by exact name.
    for (const iso of isopachs) {
      const order: Record<string, string> = { "Wolfcamp A": "Wolfcamp B", "Wolfcamp B": "Wolfcamp C", "Wolfcamp C": "Wolfcamp D", "Spraberry Upper": "Spraberry Middle", "Spraberry Middle": "Spraberry Lower" };
      const next = order[iso.meta.formation]; if (!next) continue;
      const a = tops[`${iso.meta.basin}|${iso.meta.formation}|exact`], b = tops[`${iso.meta.basin}|${next}|exact`];
      if (a === undefined || b === undefined || b <= a) continue;
      const v = valueAt(iso, loc.lng, loc.lat); if (v.value === null) continue;
      isoRows.push({ api10: api, layer: iso.meta.id, formation: iso.meta.formation, filedFt: b - a, mapFt: Math.round(v.value), errorFt: Math.round(v.value - (b - a)), status: v.status, independence: !ref.spudOn ? "unknown" : ref.spudOn > iso.meta.publishedOn ? "independent" : "possibly_contributing" });
    }
  }
  console.log(`scored tops: ${rows.length} from ${new Set(rows.map(r => r.api10)).size} wells`);

  // ── ground elevation on a seeded sample, for datum consistency ──
  const demRows: { api10: string; datum: string; filedFt: number; demFt: number; diffFt: number }[] = [];
  if (DEM_N > 0) {
    const r = rng(SEED), wells = [...new Map(rows.map(x => [x.api10, x])).values()];
    for (let i = wells.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [wells[i], wells[j]] = [wells[j], wells[i]]; }
    for (const w of wells.slice(0, DEM_N)) {
      try { const e = await epqsElevation(w.lat, w.lng); if (e) demRows.push({ api10: w.api10, datum: w.datum, filedFt: w.elevationFt, demFt: Math.round(e.elevationFt * 10) / 10, diffFt: Math.round((w.elevationFt - e.elevationFt) * 10) / 10 }); } catch { /* recorded as missing */ }
      await new Promise(res => setTimeout(res, 250));
    }
  }

  // ── summaries ──
  const sum = (rs: Row[]) => { const s = stats(rs.map(r => r.errorFt)); return s ? { ...s, wells: new Set(rs.map(r => r.api10)).size, bootstrap: bootstrap(rs.map(r => ({ api10: r.api10, e: r.errorFt }))), declustered1km: declustered(rs.map(r => ({ lat: r.lat, lng: r.lng, e: r.errorFt }))) } : null; };
  const group = <K extends string>(rs: Row[], key: (r: Row) => K) => { const m = new Map<K, Row[]>(); rs.forEach(r => m.set(key(r), [...(m.get(key(r)) ?? []), r])); return m; };
  const byLayer: Record<string, unknown> = {};
  for (const [layer, rs] of group(rows, r => r.layer)) {
    const ix = regional.layers.find(l => l.meta.id === layer)!;
    const ind = rs.filter(r => r.independence === "independent");
    const clean = (x: Row[]) => x.filter(r => !r.flags.length);
    byLayer[layer] = { formation: ix.meta.formation, basin: ix.meta.basin, contourIntervalFt: ix.meta.contourIntervalFt, publishedOn: ix.meta.publishedOn,
      independent: { all: sum(ind), exactInterpolated: sum(ind.filter(r => r.match === "exact" && r.status === "interpolated")), exactExtrapolated: sum(ind.filter(r => r.match === "exact" && r.status === "extrapolated")),
        assumedInterpolated: sum(ind.filter(r => r.match === "interpretive" && r.status === "interpolated")), assumedExtrapolated: sum(ind.filter(r => r.match === "interpretive" && r.status === "extrapolated")),
        filingsWithoutFlags: sum(clean(ind)), filingsWithFlags: sum(ind.filter(r => r.flags.length)) },
      possiblyContributing: sum(rs.filter(r => r.independence === "possibly_contributing")), unknownSpud: sum(rs.filter(r => r.independence === "unknown")),
      originalControl2017: layer.includes("2017") ? sum(rs.filter(r => r.control2017)) : undefined,
      byCounty: Object.fromEntries([...group(ind, r => r.county)].map(([k, v]) => [k, sum(v)])),
      byFiledName: Object.fromEntries([...group(ind, r => r.filedName.toUpperCase().replace(/\s+-\s+.*$/, "").trim())].sort((a, b) => b[1].length - a[1].length).slice(0, 12).map(([k, v]) => [k, { match: v[0].match, ...stats(v.map(r => r.errorFt)) }])),
      lateralSensitivity: stats(rs.map(r => r.lateralSensitivityFt).filter((x): x is number => x !== null)),
      withinOneIntervalPct: ind.length ? Math.round((100 * ind.filter(r => Math.abs(r.errorFt) <= (ix.meta.contourIntervalFt ?? 0)).length) / ind.length) : null };
  }
  const isopach = Object.fromEntries([...new Set(isoRows.map(r => r.layer))].map(l => [l, { all: stats(isoRows.filter(r => r.layer === l).map(r => r.errorFt)), independent: stats(isoRows.filter(r => r.layer === l && r.independence === "independent").map(r => r.errorFt)) }]));
  const datum = Object.fromEntries([...new Set(demRows.map(d => d.datum))].map(k => [k, stats(demRows.filter(d => d.datum === k).map(d => d.diffFt))]));
  const flagsCount = rows.reduce<Record<string, number>>((m, r) => { r.flags.forEach(f => (m[f] = (m[f] ?? 0) + 1)); return m; }, {});
  const worst = rows.filter(r => r.independence === "independent").sort((a, b) => Math.abs(b.errorFt) - Math.abs(a.errorFt)).slice(0, 25);
  const result = { scoredAt: new Date().toISOString(), source: "TRRC Completion Information in Data Format (bulk daily files); TRRC Well Layers by County (bulk shapefiles)", population: { wells: byApi.size, scoredWells: new Set(rows.map(r => r.api10)).size, scoredTops: rows.length },
    excluded, flags: flagsCount, conflictsWells: new Set(conflicts.map(c => c.api10)).size, byLayer, isopach, datumConsistency: { sample: demRows.length, byDatum: datum }, worstIndependent: worst,
    namesOnReferenceFilings: [...nameCounts].sort((a, b) => b[1] - a[1]).slice(0, 120) };
  writeFileSync(path.join(outDir, "bulk-results.json"), JSON.stringify(result, null, 1));
  writeFileSync(path.join(outDir, "bulk-scored-tops.json"), JSON.stringify(rows));
  writeFileSync(path.join(outDir, "bulk-isopach.json"), JSON.stringify(isoRows));
  writeFileSync(path.join(outDir, "bulk-conflicts.json"), JSON.stringify(conflicts));
  writeFileSync(path.join(outDir, "bulk-dem.json"), JSON.stringify(demRows));
  for (const [l, v] of Object.entries(byLayer)) { const x = v as { independent: { all: unknown }; possiblyContributing: unknown }; console.log(l, JSON.stringify(x.independent.all)?.slice(0, 160)); }
})().catch(e => { console.error(e); process.exit(1); });
