/**
 * Formation-top surfaces from filed tops, and their uncertainty measured by spatial block cross-validation.
 *
 * Method ("robust local plane", fixed before the statewide cross-validation was run):
 *  - Control: the reconciled surface-control picks of one canonical formation (picks.ts, R4), subsea as filed.
 *  - At a point, the NEIGHBOURS nearest control wells within RADIUS_MILES (distances on a local equirectangular
 *    projection, 68.94 miles per degree of latitude as the Brain's structure tools use).
 *  - Six or more: a least-median-of-squares plane over every triple of them (the Brain's
 *    reconcile_formation_picks rule), robust scale 1.4826·(1 + 5/(n − 3))·√median, inliers within
 *    max(2.5·scale, 40 ft); then a distance-weighted least-squares plane on the inliers (weight 1/(d² + 0.25),
 *    d in miles) evaluated at the point. A filed top on another convention, a mispick or a datum slip cannot drag
 *    the plane; nearby wells dominate the local trend.
 *  - One to five: the inverse-distance-squared mean (no trend), and the method says so.
 *  - None: no estimate.
 * Datums are as filed: a ground-level elevation leaves the rig height (10–30 ft) in the subsea value; the
 * cross-validation measures the error with that mixture in it, and reports it by datum class.
 *
 * Uncertainty: spatial block cross-validation. Every control pick is predicted from controls outside its own
 * BLOCK_MILES square block (a fixed statewide grid), so the wells of its pad, lease and section never help
 * predict it. Absolute errors are summarised (P50, P90, n) by formation × county, × Permian sub-basin (EIA
 * polygons) and statewide, overall and by the distance from the predicted point to its nearest usable control,
 * because the error grows with that distance. The table is built by scripts/build-formation-surfaces.ts and
 * committed as data/surface-uncertainty.json.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Provenance, SurfaceEstimate } from "../contracts";
import type { DatumClass } from "./picks";

export const MI_PER_DEG_LAT = 364_000 / 5280;
export const NEIGHBOURS = 16;
export const RADIUS_MILES = 10;
export const BLOCK_MILES = 3;
/** Upper edges of the nearest-control distance bands (miles); the last band is open. */
export const DISTANCE_BANDS = [1, 2, 4, 8];
export const MIN_ROBUST = 6;
export const SURFACE_METHOD = `robust local plane: least-median-of-squares plane over every triple of the ${NEIGHBOURS} nearest control wells within ${RADIUS_MILES} mi, inliers within max(2.5 robust deviations, 40 ft), distance-weighted least squares on the inliers; inverse-distance mean with fewer than ${MIN_ROBUST} wells`;
export const CV_METHOD = `spatial block cross-validation: each control pick predicted from controls outside its ${BLOCK_MILES}-mile block; absolute error of the predicted subsea against the filed subsea`;

export interface Control { api10: string; lat: number; lng: number; z: number; datum: DatumClass; county: string }
export interface Neighbour { c: Control; d: number; dx: number; dy: number }

/** Grid index of control points (cells of 0.05°). */
export class ControlIndex {
  private cells = new Map<number, Control[]>();
  static readonly CELL = 0.05;
  constructor(readonly points: Control[]) {
    for (const p of points) { const k = ControlIndex.key(Math.floor(p.lat / ControlIndex.CELL), Math.floor(p.lng / ControlIndex.CELL)); const l = this.cells.get(k); if (l) l.push(p); else this.cells.set(k, [p]); }
  }
  private static key(i: number, j: number) { return (i + 2000) * 10_000 + (j + 5000); }
  /** The k nearest controls within maxMiles of (lat, lng), nearest first, skipping those `skip` rejects. */
  near(lat: number, lng: number, k = NEIGHBOURS, maxMiles = RADIUS_MILES, skip?: (c: Control) => boolean): Neighbour[] {
    const miLng = MI_PER_DEG_LAT * Math.cos((lat * Math.PI) / 180);
    const cellMin = ControlIndex.CELL * Math.min(miLng, MI_PER_DEG_LAT);
    const i0 = Math.floor(lat / ControlIndex.CELL), j0 = Math.floor(lng / ControlIndex.CELL);
    const best: Neighbour[] = [];
    for (let r = 0; ; r++) {
      const bound = (r - 1) * cellMin;
      if (bound > maxMiles || (best.length >= k && bound > best[best.length - 1].d)) break;
      for (let i = i0 - r; i <= i0 + r; i++) for (let j = j0 - r; j <= j0 + r; j++) {
        if (Math.max(Math.abs(i - i0), Math.abs(j - j0)) !== r) continue;
        const cell = this.cells.get(ControlIndex.key(i, j));
        if (!cell) continue;
        for (const c of cell) {
          if (skip?.(c)) continue;
          const dx = (c.lng - lng) * miLng, dy = (c.lat - lat) * MI_PER_DEG_LAT, d = Math.hypot(dx, dy);
          if (d > maxMiles || (best.length >= k && d >= best[best.length - 1].d)) continue;
          let at = best.length; while (at > 0 && best[at - 1].d > d) at--;
          best.splice(at, 0, { c, d, dx, dy });
          if (best.length > k) best.pop();
        }
      }
      if (r > 400) break;
    }
    return best;
  }
}

export interface LocalFit {
  subseaFt: number;
  method: "robust_plane" | "idw";
  n: number;
  inliers: number;
  /** Robust scale of the neighbours about their plane, and the inlier limit (ft); null for IDW. */
  scaleFt: number | null;
  limitFt: number | null;
  nearestMiles: number;
  /** Neighbours outside the inlier limit (api10 and residual, ft). */
  rejected: { api10: string; residualFt: number }[];
}

/** Plane z = a + b·x + c·y through three points, or null when collinear. */
function plane3(p: Neighbour, q: Neighbour, r: Neighbour): [number, number, number] | null {
  const x1 = q.dx - p.dx, y1 = q.dy - p.dy, z1 = q.c.z - p.c.z, x2 = r.dx - p.dx, y2 = r.dy - p.dy, z2 = r.c.z - p.c.z;
  const det = x1 * y2 - x2 * y1;
  if (Math.abs(det) < 1e-6) return null;
  const b = (z1 * y2 - z2 * y1) / det, c = (x1 * z2 - x2 * z1) / det;
  return [p.c.z - b * p.dx - c * p.dy, b, c];
}
/** Weighted least-squares plane, or null when singular. */
function wplane(ns: Neighbour[], w: number[]): [number, number, number] | null {
  const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], r = [0, 0, 0];
  ns.forEach((n, k) => { const v = [1, n.dx, n.dy]; for (let i = 0; i < 3; i++) { r[i] += w[k] * v[i] * n.c.z; for (let j = 0; j < 3; j++) A[i][j] += w[k] * v[i] * v[j]; } });
  const M = A.map((row, i) => [...row, r[i]]);
  for (let c = 0; c < 3; c++) {
    let p = c; for (let k = c + 1; k < 3; k++) if (Math.abs(M[k][c]) > Math.abs(M[p][c])) p = k;
    if (Math.abs(M[p][c]) < 1e-9 * Math.max(1, Math.abs(M[0][0]))) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let k = 0; k < 3; k++) if (k !== c) { const f = M[k][c] / M[c][c]; for (let j = c; j < 4; j++) M[k][j] -= f * M[c][j]; }
  }
  return [M[0][3] / M[0][0], M[1][3] / M[1][1], M[2][3] / M[2][2]];
}

/** The surface at the point the neighbours' offsets (dx, dy) are measured from. */
export function localSurface(ns: Neighbour[]): LocalFit | null {
  const n = ns.length;
  if (!n) return null;
  const nearestMiles = ns[0].d;
  const idw = (set: Neighbour[]): number => { let s = 0, w = 0; for (const q of set) { const k = 1 / Math.max(q.d, 0.1) ** 2; s += k * q.c.z; w += k; } return s / w; };
  if (n < MIN_ROBUST) return { subseaFt: idw(ns), method: "idw", n, inliers: n, scaleFt: null, limitFt: null, nearestMiles, rejected: [] };
  let best: { p: [number, number, number]; med: number } | null = null;
  const sq = new Float64Array(n), z = new Float64Array(n), dx = new Float64Array(n), dy = new Float64Array(n);
  for (let k = 0; k < n; k++) { z[k] = ns[k].c.z; dx[k] = ns[k].dx; dy[k] = ns[k].dy; }
  // The plane with the least median squared residual (the first such triple on ties). A triple can beat the best so
  // far only when more than half of its squared residuals (m + 1 of them) are below the best median, so its residuals
  // stop as soon as n - m are not, and only a triple that beats the best is sorted for its median: the same plane is
  // chosen as by sorting every triple's residuals (performance, 2026-12-03).
  const m = Math.floor((n - 1) / 2), notBelow = n - m;
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) for (let c = b + 1; c < n; c++) {
    const p = plane3(ns[a], ns[b], ns[c]);
    if (!p) continue;
    let k = 0;
    if (best) {
      const bm = best.med;
      for (let above = 0; k < n; k++) { const r = (z[k] - (p[0] + p[1] * dx[k] + p[2] * dy[k])) ** 2; sq[k] = r; if (!(r < bm) && ++above >= notBelow) break; }
      if (k < n) continue;
    } else for (; k < n; k++) sq[k] = (z[k] - (p[0] + p[1] * dx[k] + p[2] * dy[k])) ** 2;
    sq.sort();
    const med = sq[m];
    if (!best || med < best.med) best = { p, med };
  }
  if (!best) return { subseaFt: idw(ns), method: "idw", n, inliers: n, scaleFt: null, limitFt: null, nearestMiles, rejected: [] };
  const scale = 1.4826 * (1 + 5 / Math.max(1, n - 3)) * Math.sqrt(best.med), limit = Math.max(2.5 * scale, 40);
  const res = (p: [number, number, number], q: Neighbour) => q.c.z - (p[0] + p[1] * q.dx + p[2] * q.dy);
  let inl = ns.filter(q => Math.abs(res(best!.p, q)) <= limit);
  if (inl.length < 3) inl = ns;
  const fit = wplane(inl, inl.map(q => 1 / (q.d * q.d + 0.25)));
  const rejected = ns.filter(q => !inl.includes(q)).map(q => ({ api10: q.c.api10, residualFt: Math.round(res(best!.p, q)) }));
  if (!fit) return { subseaFt: idw(inl), method: "idw", n, inliers: inl.length, scaleFt: Math.round(scale), limitFt: Math.round(limit), nearestMiles, rejected };
  return { subseaFt: fit[0], method: "robust_plane", n, inliers: inl.length, scaleFt: Math.round(scale), limitFt: Math.round(limit), nearestMiles, rejected };
}

/** Surface at (lat, lng) from an index, skipping controls `skip` rejects (the subject well itself, a held-out block). */
export function estimateAt(index: ControlIndex, lat: number, lng: number, skip?: (c: Control) => boolean): LocalFit | null {
  return localSurface(index.near(lat, lng, NEIGHBOURS, RADIUS_MILES, skip));
}

// ── cross-validation ──────────────────────────────────────────────────────

/** Fixed statewide block id of a point (BLOCK_MILES squares on a single equirectangular grid at 31° N). */
export function blockOf(lat: number, lng: number, blockMiles = BLOCK_MILES): string {
  const x = lng * MI_PER_DEG_LAT * Math.cos((31 * Math.PI) / 180), y = lat * MI_PER_DEG_LAT;
  return `${Math.floor(x / blockMiles)}:${Math.floor(y / blockMiles)}`;
}
export interface CvError { api10: string; county: string; datum: DatumClass; lat: number; lng: number; errorFt: number; nearestMiles: number; method: LocalFit["method"] }
/** Predict every control from the controls outside its block. Controls with no other control within the radius are not scored. */
export function blockCrossValidate(controls: Control[], blockMiles = BLOCK_MILES, index = new ControlIndex(controls)): CvError[] {
  const block = new Map<Control, string>(controls.map(c => [c, blockOf(c.lat, c.lng, blockMiles)]));
  const out: CvError[] = [];
  for (const c of controls) {
    const b = block.get(c)!;
    const fit = estimateAt(index, c.lat, c.lng, q => block.get(q) === b);
    if (fit) out.push({ api10: c.api10, county: c.county, datum: c.datum, lat: c.lat, lng: c.lng, errorFt: fit.subseaFt - c.z, nearestMiles: fit.nearestMiles, method: fit.method });
  }
  return out;
}

/** P50/P90 of absolute values and the median signed value; quantiles by the nearest-rank rule. */
export function errorStats(errors: number[]): { n: number; p50: number; p90: number; bias: number } | null {
  if (!errors.length) return null;
  const abs = errors.map(Math.abs).sort((a, b) => a - b), s = [...errors].sort((a, b) => a - b);
  const q = (a: number[], p: number) => a[Math.min(a.length - 1, Math.max(0, Math.ceil(p * a.length) - 1))];
  return { n: errors.length, p50: Math.round(q(abs, 0.5)), p90: Math.round(q(abs, 0.9)), bias: Math.round(q(s, 0.5)) };
}
export const bandOf = (miles: number) => { const i = DISTANCE_BANDS.findIndex(b => miles < b); return i < 0 ? DISTANCE_BANDS.length : i; };
export const bandLabel = (i: number) => (i === 0 ? `<${DISTANCE_BANDS[0]} mi` : i < DISTANCE_BANDS.length ? `${DISTANCE_BANDS[i - 1]}–${DISTANCE_BANDS[i]} mi` : `≥${DISTANCE_BANDS[DISTANCE_BANDS.length - 1]} mi`);

// ── the committed table ───────────────────────────────────────────────────

/** [n, P50, P90, median signed error] in ft; per band the same, or null when the band is empty. */
export type Cell = { all: [number, number, number, number]; bands: ([number, number, number, number] | null)[] };
export interface UncertaintyTable {
  version: 1; builtAt: string; method: string; surfaceMethod: string; blockMiles: number; bands: number[]; minN: number;
  store: { builtAt: string; datasets: { name: string; asOf: string }[] };
  counties: Record<string, string>;
  /** formation → area ("state", "basin:<EIA sub-basin>", "county:<TRRC code>") → cell. */
  formations: Record<string, Record<string, Cell>>;
}
export const MIN_N = 20;
export const UNCERTAINTY_TABLE = "frontend/lib/intelligence/formation/data/surface-uncertainty.json";
const BONE_SPRING_DOC = "docs/validation/bone-spring-discrepancy-results-2026-12-03.md";

/**
 * The measured error of a surface estimate as a sentence: P50/P90, the median signed error, the area and n, cited.
 * For the First–Third Bone Spring it adds that filed tops of these cycles follow two member conventions.
 */
export function uncertaintyNote(formation: string, u: SurfaceEstimate["uncertainty"]): string {
  const bs = /^(First|Second|Third) Bone Spring$/.test(formation)
    ? ` Its control is tops filed under the cycle's own name, bare or as the sand; operators file these cycles' tops at the carbonate member or at the sand, hundreds of feet apart, and the bare cycle name does not say which (${BONE_SPRING_DOC}), so this error includes that mixture.`
    : "";
  return `Cross-validated error ${u.p50Ft} ft P50 / ${u.p90Ft} ft P90, median ${u.biasFt >= 0 ? "+" : ""}${u.biasFt} ft (surface − filed; ${u.area}, n ${u.n}; ${u.citation}). The estimate is not adjusted by it.${bs}`;
}

let cachedTable: UncertaintyTable | null | undefined;
/** The committed table (data/surface-uncertainty.json), or null when absent. */
export function loadUncertaintyTable(explicit?: string): UncertaintyTable | null {
  if (!explicit && cachedTable !== undefined) return cachedTable;
  const p = [explicit, process.env.MINERALFLOW_SURFACE_UNCERTAINTY_PATH, path.join(process.cwd(), "lib/intelligence/formation/data/surface-uncertainty.json"), path.join(process.cwd(), "frontend/lib/intelligence/formation/data/surface-uncertainty.json"),
    path.join(process.cwd(), "dist/data/surface-uncertainty.json")]
    .filter((x): x is string => !!x).find(x => existsSync(x));
  const t = p ? (JSON.parse(readFileSync(p, "utf8")) as UncertaintyTable) : null;
  if (!explicit) cachedTable = t;
  return t;
}

/**
 * Cross-validated error for a formation at a place: the most local area with at least MIN_N scored picks in the
 * nearest-control distance band, then the area overall; county before sub-basin before statewide.
 */
export function lookupUncertainty(table: UncertaintyTable, formation: string, at: { county: string | null; basin: string | null; nearestMiles: number }): SurfaceEstimate["uncertainty"] | null {
  const f = table.formations[formation];
  if (!f) return null;
  const areas = [at.county ? `county:${at.county}` : null, at.basin ? `basin:${at.basin}` : null, "state"].filter((x): x is string => !!x);
  const b = bandOf(at.nearestMiles);
  const name = (a: string) => a === "state" ? "Texas (statewide)" : a.startsWith("county:") ? `${table.counties[a.slice(7)] ?? a.slice(7)} County` : a.slice(6);
  const citation = `${UNCERTAINTY_TABLE} (built ${table.builtAt.slice(0, 10)} from the TRRC bulk store of ${table.store.builtAt.slice(0, 10)})`;
  for (const a of areas) { const c = f[a]?.bands[b]; if (c && c[0] >= table.minN) return { p50Ft: c[1], p90Ft: c[2], n: c[0], biasFt: c[3], area: `${formation}, ${name(a)}, nearest control ${bandLabel(b)}`, method: table.method, citation }; }
  for (const a of areas) { const c = f[a]?.all; if (c && c[0] >= table.minN) return { p50Ft: c[1], p90Ft: c[2], n: c[0], biasFt: c[3], area: `${formation}, ${name(a)}, all distances`, method: table.method, citation }; }
  return null;
}

/** A SurfaceEstimate for a formation at a point, or null with the reason. */
export function surfaceEstimate(formation: string, lat: number, lng: number, index: ControlIndex, o: { county: string | null; basin: string | null; table: UncertaintyTable | null; skip?: (c: Control) => boolean; datasets: Provenance["sources"];
  /** estimateAt or an equivalent (profile.ts passes one that remembers fits by their exact inputs). */
  estimate?: typeof estimateAt }):
  { value: SurfaceEstimate; fit: LocalFit } | { value: null; reason: string } {
  const fit = (o.estimate ?? estimateAt)(index, lat, lng, o.skip);
  if (!fit) return { value: null, reason: `No ${formation} control top within ${RADIUS_MILES} mi.` };
  const unc = o.table ? lookupUncertainty(o.table, formation, { county: o.county, basin: o.basin, nearestMiles: fit.nearestMiles }) : null;
  if (!unc) return { value: null, reason: o.table ? `${formation} has fewer than ${o.table.minN} cross-validated picks in this county, sub-basin and statewide, so its surface error is unmeasured.` : "The surface-uncertainty table is not available." };
  return {
    fit,
    value: {
      formation, subseaFt: Math.round(fit.subseaFt), uncertainty: unc, control: { n: fit.n, nearestMiles: Math.round(fit.nearestMiles * 100) / 100 },
      provenance: { class: "offset_analog", sources: o.datasets, note: `${SURFACE_METHOD}; ${fit.n} control wells (${fit.inliers} inliers), nearest ${fit.nearestMiles.toFixed(2)} mi; subsea as filed (elevation − filed depth), datums not normalised.` },
    },
  };
}

// ── picks against their neighbours ───────────────────────────────────────

export interface SurfaceCheck {
  predictedFt: number; residualFt: number; limitFt: number | null; outlier: boolean; control: number; nearestMiles: number; method: LocalFit["method"];
  alternatives: { depthFt: number; residualFt: number | null }[];
}
/**
 * A pick against the robust local surface of the other wells (the well itself left out). An outlier is a pick
 * further from that surface than the neighbours' own inlier limit (max(2.5 robust deviations, 40 ft)); with fewer
 * than six neighbours there is no robust limit and nothing is called an outlier. Flagged, never dropped.
 */
export function checkPick(p: { api10: string; lat: number | null; lng: number | null; subseaFt: number | null; alternatives?: { depthFt: number; subseaFt: number | null }[] }, index: ControlIndex): SurfaceCheck | null {
  if (p.lat === null || p.lng === null || p.subseaFt === null) return null;
  const fit = estimateAt(index, p.lat, p.lng, c => c.api10 === p.api10);
  if (!fit) return null;
  const r = p.subseaFt - fit.subseaFt;
  return { predictedFt: Math.round(fit.subseaFt), residualFt: Math.round(r), limitFt: fit.limitFt, outlier: fit.limitFt !== null && Math.abs(r) > fit.limitFt, control: fit.n, nearestMiles: Math.round(fit.nearestMiles * 100) / 100, method: fit.method,
    alternatives: (p.alternatives ?? []).map(a => ({ depthFt: a.depthFt, residualFt: a.subseaFt === null ? null : Math.round(a.subseaFt - fit.subseaFt) })) };
}

/** EIA Permian sub-basin containing a point (framework polygons of the regional data file), or null. */
export function subBasinOf(subBasins: { name: string; rings: [number, number][][] }[], lat: number, lng: number): string | null {
  for (const b of subBasins) {
    let inside = false;
    for (const r of b.rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [xi, yi] = r[i], [xj, yj] = r[j];
      if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
    if (inside) return b.name;
  }
  return null;
}
