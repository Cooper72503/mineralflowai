/**
 * Validate the regional geology layer against operator-filed formation tops.
 *
 *   npx tsx scripts/validate-regional.ts <out-dir> [select|fetch|score|all] [--basin "Midland Basin"]
 *
 * Design (fixed before any result is seen):
 *  - Sample: a stratified random sample of recent wells across the basin. The
 *    basin polygon (EIA sub-basins, 2017) is divided into 0.15° cells; in each
 *    cell, up to PER_CELL wells are drawn (seeded) from the most recent API
 *    numbers of their county (the top RECENT_FRACTION of the county's API
 *    sequence range). Every draw and every failure is kept.
 *  - Truth: the operator's Form W-2 formation record (TVD) and filed elevation
 *    with its datum. Filed subsea = filed elevation − TVD, the same arithmetic
 *    the EIA maps define. A top is matched to a map only by name (exact or
 *    interpretive, reported separately).
 *  - Independence: the maps' control wells are not published. A well spudded
 *    after the map's publication date cannot have contributed; a well spudded
 *    before it may have. Both groups are scored and compared. For the 2017
 *    Permian-wide map the control wells are published and matched by location.
 *  - Screening (declared in advance): a top is excluded when the filing has no
 *    elevation, the TVD is ≤ 0, the TVD exceeds the filed total depth by more
 *    than 100 ft, or the top is marked not encountered. Every exclusion is listed.
 *    Statistics are reported for all scored tops and, separately, after removing
 *    gross errors (|error − median| > 5 × MAD); both are shown.
 *  - Stages: stage 1 drew from the top 12% of each county's API range. It yielded
 *    too few wells spudded after the maps' publication, so stage 2 (--stage 2)
 *    draws again, with a new seed, from the top 6% (newer permits), excluding
 *    every well already drawn. Only the recency of the draw changes; the
 *    independence test, matching, screening and statistics are the same.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { discoverCompletionFilings } from "../lib/geology/discovery/trrc-completions";
import { GIS, mapLimit, request, countyName } from "../lib/geology/discovery/trrc-wells";
import type { W2Record } from "../lib/geology/discovery/w2";
import { decodeLine, insideRings, loadRegional, valueAt, KM_PER_DEG_LAT, kmPerDegLng, type IndexedLayer, type LngLat } from "../lib/geology/regional/layers";
import { epqsElevation, matchFiledName, type SurfaceElevation } from "../lib/geology/regional/query";
// Registered run: the filed-name rule as it was when this protocol was registered (no Bone Spring member rule).
const REGISTERED = { ignoreMember: true };

const STAGE = (() => { const i = process.argv.indexOf("--stage"); return i > 0 ? Number(process.argv[i + 1]) : 1; })();
const SEED = STAGE === 1 ? 20261130 : 20261130 + STAGE, CELL_DEG = 0.15, PER_CELL = 4, RECENT_FRACTION = STAGE === 1 ? 0.12 : 0.06, CONCURRENCY = Number(process.env.VALIDATE_CONCURRENCY ?? 2);
const candidatesFile = (stage: number) => path.join(outDir, stage === 1 ? "candidates.json" : `candidates-stage${stage}.json`);
const allCandidates = (): (Candidate & { stage: number })[] => [1, 2, 3].filter(s => existsSync(candidatesFile(s))).flatMap(s => (JSON.parse(readFileSync(candidatesFile(s), "utf8")).candidates as Candidate[]).map(c => ({ ...c, stage: s })));
const COUNTIES: Record<string, string[]> = {
  "Midland Basin": ["003", "033", "081", "103", "105", "115", "135", "165", "169", "173", "227", "235", "305", "317", "329", "335", "383", "413", "415", "431", "445", "451", "461"],
};

const [outDir, stage = "all"] = process.argv.slice(2).filter((a, k, all) => !a.startsWith("--") && !(k > 0 && ["--stage", "--basin", "--only-stage"].includes(all[k - 1])));
const basin = (() => { const i = process.argv.indexOf("--basin"); return i > 0 ? process.argv[i + 1] : "Midland Basin"; })();
if (!outDir) { console.error("usage: validate-regional.ts <out-dir> [select|fetch|score|all] [--basin NAME]"); process.exit(1); }
mkdirSync(path.join(outDir, "wells"), { recursive: true });
const regional = loadRegional()!;

function rng(seed: number) { return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const shuffle = <T,>(xs: T[], r: () => number) => { const a = [...xs]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

async function gis(layer: 1 | 9, params: Record<string, string>): Promise<{ attributes: Record<string, string | number | null> }[]> {
  const body = new URLSearchParams({ f: "json", returnGeometry: "false", ...params });
  const r = await request(fetch, `${GIS}/${layer}/query`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
  const d = (await r.json()) as { features?: { attributes: Record<string, string | number | null> }[]; error?: { message: string } };
  if (d.error || !d.features) throw Error(`GIS layer ${layer}: ${d.error?.message ?? "no features"}`);
  return d.features;
}

interface Candidate { api10: string; county: string; lat: number; lng: number; symbol: string; gisLayer: 1 | 9; cell: string }

async function select() {
  const poly = regional.file.framework.subBasins.find(s => s.name === basin);
  if (!poly) throw Error(`No sub-basin named ${basin}.`);
  const rings = poly.rings.map(decodeLine);
  const thresholds: Record<string, number> = {};
  for (const c of COUNTIES[basin]) {
    let max = 0;
    for (const layer of [1, 9] as const) {
      const f = await gis(layer, { where: `API LIKE '${c}%' AND API < '${c}70000'`, outFields: "API", orderByFields: "API DESC", resultRecordCount: "1" });
      if (f[0]) max = Math.max(max, Number(String(f[0].attributes.API).slice(3)));
    }
    thresholds[c] = Math.floor(max * (1 - RECENT_FRACTION));
    console.log(`county ${c}: max sequence ${max}, recent ≥ ${thresholds[c]}`);
  }
  const where = Object.entries(thresholds).map(([c, t]) => `(API >= '${c}${String(t).padStart(5, "0")}' AND API < '${c}70000')`).join(" OR ");
  const lngs = rings.flat().map(p => p[0]), lats = rings.flat().map(p => p[1]);
  const cells: { key: string; box: [number, number, number, number] }[] = [];
  for (let x = Math.min(...lngs); x < Math.max(...lngs); x += CELL_DEG) for (let y = Math.min(...lats); y < Math.max(...lats); y += CELL_DEG)
    if (insideRings(rings, x + CELL_DEG / 2, y + CELL_DEG / 2)) cells.push({ key: `${x.toFixed(2)},${y.toFixed(2)}`, box: [x, y, x + CELL_DEG, y + CELL_DEG] });
  const r = rng(SEED), out: Candidate[] = [], seen = new Set<string>(STAGE > 1 ? allCandidates().map(c => c.api10) : []);
  for (const cell of cells) {
    const geometry = JSON.stringify({ xmin: cell.box[0], ymin: cell.box[1], xmax: cell.box[2], ymax: cell.box[3], spatialReference: { wkid: 4326 } });
    const found: Candidate[] = [];
    for (const layer of [1, 9] as const) {
      const f = await gis(layer, { where, geometry, geometryType: "esriGeometryEnvelope", inSR: "4326", spatialRel: "esriSpatialRelIntersects", outFields: "API,GIS_LAT83,GIS_LONG83,GIS_SYMBOL_DESCRIPTION" });
      for (const { attributes: a } of f) {
        const api8 = String(a.API ?? ""), lat = Number(a.GIS_LAT83), lng = Number(a.GIS_LONG83);
        if (!/^\d{8}$/.test(api8) || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        if (!insideRings(rings, lng, lat)) continue;
        found.push({ api10: `42${api8}`, county: api8.slice(0, 3), lat, lng, symbol: String(a.GIS_SYMBOL_DESCRIPTION ?? ""), gisLayer: layer, cell: cell.key });
      }
    }
    const unique = [...new Map(found.map(w => [w.api10, w])).values()].filter(w => !seen.has(w.api10));
    for (const w of shuffle(unique, r).slice(0, PER_CELL)) { out.push(w); seen.add(w.api10); }
    process.stdout.write(`cell ${cell.key}: ${unique.length} recent wells, drew ${Math.min(PER_CELL, unique.length)}\n`);
  }
  writeFileSync(candidatesFile(STAGE), JSON.stringify({ stage: STAGE, basin, seed: SEED, cellDeg: CELL_DEG, perCell: PER_CELL, recentFraction: RECENT_FRACTION, thresholds, cells: cells.length, drawnAt: new Date().toISOString(), candidates: out }, null, 1));
  console.log(`${out.length} candidates from ${cells.length} cells`);
}

interface WellFile { candidate: Candidate; retrievedAt: string; status: string; detail: string; filings: { packetId: string; url: string; sha256: string; error: string | null; record: W2Record | null; text: string }[]; surface: SurfaceElevation | null; surfaceError: string | null }

async function fetchAll() {
  const only = (() => { const i = process.argv.indexOf("--only-stage"); return i > 0 ? Number(process.argv[i + 1]) : null; })();
  // Seeded random order, so a run cut short by TRRC leaves a geographically unbiased subset rather than the western cells only.
  const candidates = shuffle(allCandidates().filter(c => only === null || c.stage === only), rng(SEED + 99));
  let done = 0;
  await mapLimit(candidates, CONCURRENCY, async c => {
    const file = path.join(outDir, "wells", `${c.api10}.json`);
    if (existsSync(file)) { const prev = JSON.parse(readFileSync(file, "utf8")) as WellFile; if (prev.status !== "failed") { done++; return; } }
    const d = await discoverCompletionFilings(c.api10, fetch, 3);
    let surface: SurfaceElevation | null = null, surfaceError: string | null = null;
    try { surface = await epqsElevation(c.lat, c.lng); } catch (e) { surfaceError = e instanceof Error ? e.message : String(e); }
    const w: WellFile = { candidate: c, retrievedAt: new Date().toISOString(), status: d.status, detail: d.detail, surface, surfaceError,
      filings: d.filings.map(f => ({ packetId: f.packetId, url: f.url, sha256: f.sha256, error: f.error, record: f.record, text: f.text })) };
    writeFileSync(file, JSON.stringify(w));
    done++;
    if (done % 10 === 0) console.log(`${done}/${candidates.length} wells retrieved`);
  });
}

// ── scoring ─────────────────────────────────────────────────────────────────
interface Scored {
  stage: number; api10: string; county: string; countyName: string | null; lat: number; lng: number; horizontal: boolean;
  layer: string; formation: string; filedName: string; match: "exact" | "interpretive";
  spudOn: string | null; filedOn: string | null; independence: "independent" | "pre_publication" | "unknown"; control2017: boolean;
  elevationFt: number; datum: string; tvdFt: number; filedSubseaFt: number; mapSubseaFt: number; status: string; nearestContourKm: number | null;
  errorFt: number; surfaceFt: number | null; predictedDepthFt: number | null; depthErrorFt: number | null; packetUrl: string; packetSha256: string;
}

function stats(xs: number[]) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), abs = xs.map(Math.abs).sort((a, b) => a - b), n = xs.length, q = (a: number[], p: number) => a[Math.min(a.length - 1, Math.floor(p * a.length))];
  const mean = xs.reduce((a, b) => a + b, 0) / n, mae = abs.reduce((a, b) => a + b, 0) / n, rmse = Math.sqrt(xs.reduce((a, b) => a + b * b, 0) / n);
  const r = rng(SEED + n), boot = (f: (v: number[]) => number) => { const vals: number[] = []; for (let k = 0; k < 1000; k++) { const smp = Array.from({ length: n }, () => xs[Math.floor(r() * n)]); vals.push(f(smp)); } vals.sort((a, b) => a - b); return [Math.round(vals[25]), Math.round(vals[974])]; };
  return { n, maeFt: Math.round(mae), rmseFt: Math.round(rmse), medianAbsFt: Math.round(q(abs, 0.5)), biasFt: Math.round(mean), p90AbsFt: Math.round(q(abs, 0.9)), maxAbsFt: Math.round(abs[n - 1]), medianFt: Math.round(q(s, 0.5)),
    maeCi95: boot(v => v.reduce((a, b) => a + Math.abs(b), 0) / v.length), biasCi95: boot(v => v.reduce((a, b) => a + b, 0) / v.length) };
}
const robust = (xs: number[]) => { if (xs.length < 5) return { kept: xs, removed: [] as number[] }; const s = [...xs].sort((a, b) => a - b), med = s[s.length >> 1], mad = [...xs.map(x => Math.abs(x - med))].sort((a, b) => a - b)[xs.length >> 1] || 1; return { kept: xs.filter(x => Math.abs(x - med) <= 5 * mad), removed: xs.filter(x => Math.abs(x - med) > 5 * mad) }; };

async function score() {
  const stage1 = JSON.parse(readFileSync(candidatesFile(1), "utf8")) as { thresholds: Record<string, number>; cells: number };
  const cand = { candidates: allCandidates(), thresholds: stage1.thresholds, cells: stage1.cells };
  const control = regional.file.framework.controlWells.rows;
  const structure = regional.layers.filter(l => l.meta.quantity === "top_subsea_ft");
  const countyNames = new Map<string, string | null>();
  const scored: Scored[] = [];
  const excluded: { api10: string; filedName: string; reason: string }[] = [];
  const wellOutcomes: { api10: string; outcome: string }[] = [];
  const unmatchedNames = new Map<string, number>();
  const outside: { api10: string; layer: string; reason: string }[] = [];
  const datum: { api10: string; datum: string; filedFt: number; demFt: number; diffFt: number; horizontal: boolean }[] = [];
  const mapToMap: { api10: string; permian2017: number; wcA2020: number; diff: number }[] = [];

  for (const c of cand.candidates) {
    const file = path.join(outDir, "wells", `${c.api10}.json`);
    if (!existsSync(file)) { wellOutcomes.push({ api10: c.api10, outcome: "not retrieved" }); continue; }
    const w = JSON.parse(readFileSync(file, "utf8")) as WellFile;
    // "None on file" is trusted only from the Completions search, which says so explicitly; the fallback route
    // cannot tell an empty answer from TRRC's hourly session limit page, which it hit during this run.
    if (w.status !== "found") { wellOutcomes.push({ api10: c.api10, outcome: w.status === "none_on_file" ? (/Completions search by API/.test(w.detail) ? "no electronic completion filing" : "none on file per fallback route (unverified)") : "not retrieved: TRRC session limit or no answer" }); continue; }
    const recs = w.filings.filter(f => f.record && f.record.formationTops.some(t => t.tvdFt !== null));
    if (!recs.length) { wellOutcomes.push({ api10: c.api10, outcome: w.filings.some(f => f.record) ? "W-2 has no formation tops with TVD" : "no readable W-2" }); continue; }
    const pick = recs.sort((a, b) => b.record!.formationTops.length - a.record!.formationTops.length || String(b.record!.filedOn).localeCompare(String(a.record!.filedOn)))[0];
    const rec = pick.record!;
    if (!countyNames.has(c.county)) countyNames.set(c.county, await countyName(c.county).catch(() => null));
    const horizontal = c.gisLayer === 9 || /horizontal/i.test(c.symbol) || (rec.totalDepthMdFt !== null && rec.totalDepthTvdFt !== null && rec.totalDepthMdFt - rec.totalDepthTvdFt > 1000);
    if (rec.elevation && w.surface) datum.push({ api10: c.api10, datum: rec.elevation.datum, filedFt: rec.elevation.ft, demFt: Math.round(w.surface.elevationFt * 10) / 10, diffFt: Math.round((rec.elevation.ft - w.surface.elevationFt) * 10) / 10, horizontal });
    const kx = kmPerDegLng(c.lat), isControl = control.some(r => Math.hypot(((r[0] as number) - c.lng) * kx, ((r[1] as number) - c.lat) * KM_PER_DEG_LAT) < 0.05);
    let matchedAny = false;
    for (const t of rec.formationTops) {
      const layers = structure.map(ix => ({ ix, m: matchFiledName(t.formation, ix.meta, REGISTERED) })).filter((x): x is { ix: IndexedLayer; m: "exact" | "interpretive" } => !!x.m);
      if (!layers.length) { const k = t.formation.toUpperCase(); unmatchedNames.set(k, (unmatchedNames.get(k) ?? 0) + 1); continue; }
      const reason = !rec.elevation ? "filing has no elevation" : t.tvdFt === null || t.tvdFt <= 0 ? "TVD missing or ≤ 0" : t.encountered === false ? "marked not encountered"
        : rec.totalDepthTvdFt !== null && t.tvdFt > rec.totalDepthTvdFt + 100 ? `TVD ${t.tvdFt} exceeds total depth TVD ${rec.totalDepthTvdFt}` : null;
      if (reason) { excluded.push({ api10: c.api10, filedName: t.formation, reason }); continue; }
      for (const { ix, m } of layers) {
        const v = valueAt(ix, c.lng, c.lat);
        if (v.value === null) { outside.push({ api10: c.api10, layer: ix.meta.id, reason: v.reason }); continue; }
        matchedAny = true;
        const pub = ix.meta.publishedOn, asOf = ix.meta.dataAsOf ? `${ix.meta.dataAsOf}-31` : pub;
        const independence = !rec.spudOn ? "unknown" : rec.spudOn > pub ? "independent" : rec.spudOn <= asOf ? "pre_publication" : "unknown";
        const filedSubsea = rec.elevation!.ft - t.tvdFt!;
        const predicted = w.surface ? w.surface.elevationFt - v.value : null;
        scored.push({ stage: (c as Candidate & { stage: number }).stage, api10: c.api10, county: c.county, countyName: countyNames.get(c.county) ?? null, lat: c.lat, lng: c.lng, horizontal, layer: ix.meta.id, formation: ix.meta.formation, filedName: t.formation, match: m,
          spudOn: rec.spudOn, filedOn: rec.filedOn, independence, control2017: isControl, elevationFt: rec.elevation!.ft, datum: rec.elevation!.datum, tvdFt: t.tvdFt!, filedSubseaFt: filedSubsea,
          mapSubseaFt: Math.round(v.value), status: v.status, nearestContourKm: v.nearestContour ? Math.round(v.nearestContour.km * 100) / 100 : null, errorFt: Math.round(v.value - filedSubsea),
          surfaceFt: w.surface ? Math.round(w.surface.elevationFt) : null, predictedDepthFt: predicted === null ? null : Math.round(predicted), depthErrorFt: predicted === null ? null : Math.round(predicted - t.tvdFt!), packetUrl: pick.url, packetSha256: pick.sha256 });
      }
    }
    const a = regional.layers.find(l => l.meta.id === "eia-permian-wolfcamp-structure-2017")!, b = regional.layers.find(l => l.meta.id === "eia-midland-wolfcamp-a-structure-2020")!;
    const va = valueAt(a, c.lng, c.lat), vb = valueAt(b, c.lng, c.lat);
    if (va.status === "interpolated" && vb.status === "interpolated") mapToMap.push({ api10: c.api10, permian2017: Math.round(va.value!), wcA2020: Math.round(vb.value!), diff: Math.round(va.value! - vb.value!) });
    wellOutcomes.push({ api10: c.api10, outcome: matchedAny ? "scored" : "W-2 tops name no mapped formation (or all excluded/outside)" });
  }

  const group = <K extends string>(rows: Scored[], key: (s: Scored) => K) => { const m = new Map<K, Scored[]>(); rows.forEach(r => { const k = key(r); m.set(k, [...(m.get(k) ?? []), r]); }); return m; };
  const summarise = (rows: Scored[]) => { const e = rows.map(r => r.errorFt), rb = robust(e); return { all: stats(e), screened: stats(rb.kept), grossErrorsRemoved: rb.removed.length, depthError: stats(rows.map(r => r.depthErrorFt).filter((x): x is number => x !== null)), wells: new Set(rows.map(r => r.api10)).size }; };
  const byLayer: Record<string, unknown> = {};
  for (const [layer, rows] of group(scored, s => s.layer)) {
    const sub: Record<string, unknown> = {};
    for (const [k, rs] of group(rows, s => `${s.independence}|${s.match}`)) sub[k] = summarise(rs);
    byLayer[layer] = { formation: rows[0].formation, contourIntervalFt: regional.layers.find(l => l.meta.id === layer)!.meta.contourIntervalFt, publishedOn: regional.layers.find(l => l.meta.id === layer)!.meta.publishedOn,
      all: summarise(rows), independentExact: summarise(rows.filter(r => r.independence === "independent" && r.match === "exact")), independentAll: summarise(rows.filter(r => r.independence === "independent")),
      prePublicationAll: summarise(rows.filter(r => r.independence === "pre_publication")), groups: sub,
      byStatus: Object.fromEntries([...group(rows.filter(r => r.independence === "independent"), s => s.status)].map(([k, v]) => [k, summarise(v)])),
      byWellType: Object.fromEntries([...group(rows.filter(r => r.independence === "independent"), s => (s.horizontal ? "horizontal" : "vertical"))].map(([k, v]) => [k, summarise(v)])),
      byCounty: Object.fromEntries([...group(rows.filter(r => r.independence === "independent"), s => s.countyName ?? s.county)].map(([k, v]) => [k, summarise(v)])),
      control2017: layer.includes("2017") ? { controlWells: summarise(rows.filter(r => r.control2017)), notControl: summarise(rows.filter(r => !r.control2017)) } : undefined };
  }
  const datumBy = Object.fromEntries([...new Set(datum.map(d => d.datum))].map(k => [k, stats(datum.filter(d => d.datum === k).map(d => d.diffFt))]));
  const worst = [...scored].filter(s => s.independence === "independent").sort((a, b) => Math.abs(b.errorFt) - Math.abs(a.errorFt)).slice(0, 15);
  const result = {
    basin, scoredAt: new Date().toISOString(), design: { stages: [1, 2, 3].filter(s => existsSync(candidatesFile(s))).map(s => { const d = JSON.parse(readFileSync(candidatesFile(s), "utf8")); return { stage: s, seed: d.seed, recentFraction: d.recentFraction, perCell: d.perCell, cells: d.cells, candidates: d.candidates.length, thresholds: d.thresholds, drawnAt: d.drawnAt }; }), cellDeg: CELL_DEG },
    wells: { candidates: cand.candidates.length, outcomes: wellOutcomes.reduce<Record<string, number>>((m, o) => (m[o.outcome] = (m[o.outcome] ?? 0) + 1, m), {}), scored: new Set(scored.map(s => s.api10)).size,
      independentWells: new Set(scored.filter(s => s.independence === "independent").map(s => s.api10)).size, prePublicationWells: new Set(scored.filter(s => s.independence === "pre_publication").map(s => s.api10)).size },
    tops: { scored: scored.length, excluded: excluded.length, outsideCoverage: outside.length },
    byLayer, datumConsistency: { byDatum: datumBy, note: "Filed elevation minus USGS 3DEP ground elevation at the GIS surface location." },
    mapToMap: { n: mapToMap.length, diff: stats(mapToMap.map(m => m.diff)), note: "2017 Permian-wide Wolfcamp top minus 2020 Midland Wolfcamp A top at each sampled well (both interpolated)." },
    worstIndependent: worst, unmatchedNames: [...unmatchedNames].sort((a, b) => b[1] - a[1]).slice(0, 40), excluded, outside: outside.slice(0, 200), wellOutcomes,
  };
  writeFileSync(path.join(outDir, "results.json"), JSON.stringify(result, null, 1));
  writeFileSync(path.join(outDir, "scored-tops.json"), JSON.stringify(scored, null, 1));
  console.log(JSON.stringify({ wells: result.wells, tops: result.tops }, null, 1));
  for (const [layer, v] of Object.entries(byLayer)) { const x = v as { independentExact: ReturnType<typeof summarise>; independentAll: ReturnType<typeof summarise>; prePublicationAll: ReturnType<typeof summarise> }; console.log(layer, "indep-exact", JSON.stringify(x.independentExact.all), "| indep-all", JSON.stringify(x.independentAll.all), "| pre", JSON.stringify(x.prePublicationAll.all)); }
}

/**
 * The validated error per map, for the Brain's regional_geology answers: tops from wells spudded after the
 * map's publication only, all scored tops (no screening), and only for maps with at least MIN_TOPS of them.
 */
const MIN_TOPS = 15;
function summary() {
  const res = JSON.parse(readFileSync(path.join(outDir, "results.json"), "utf8")) as { scoredAt: string; byLayer: Record<string, { independentAll: { all: { n: number; maeFt: number; rmseFt: number; medianAbsFt: number; biasFt: number; p90AbsFt: number } | null; wells: number } }> };
  const layers = Object.entries(res.byLayer).filter(([, v]) => (v.independentAll.all?.n ?? 0) >= MIN_TOPS).map(([layer, v]) => {
    const a = v.independentAll.all!;
    return { layer, wells: v.independentAll.wells, tops: a.n, independence: "wells spudded after the map's publication date", maeFt: a.maeFt, rmseFt: a.rmseFt, medianAbsFt: a.medianAbsFt, biasFt: a.biasFt, p90AbsFt: a.p90AbsFt, validatedOn: res.scoredAt.slice(0, 10),
      report: "Map minus operator-filed subsea top (Form W-2: filed elevation minus TVD) at the well's TRRC surface location; unscreened." };
  });
  const out = path.join(__dirname, "../lib/geology/regional/data/regional-validation.json");
  writeFileSync(out, JSON.stringify({ basin, minTops: MIN_TOPS, layers }, null, 1));
  console.log(`wrote ${out}: ${layers.map(l => `${l.layer} (${l.tops} tops)`).join(", ") || "no map has enough independent tops"}`);
}

(async () => {
  if (stage === "summary") return summary();
  if (stage === "select" || stage === "all") await select();
  if (stage === "fetch" || stage === "all") await fetchAll();
  if (stage === "score" || stage === "all") await score();
})().catch(e => { console.error(e); process.exit(1); });
