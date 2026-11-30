/**
 * Regional geology layers: loading, spatial indexing and point queries of
 * published contour maps.
 *
 * A value at a point is read from the two nearest contour lines that bracket it
 * (linear in distance between them). A point that no pair of contours brackets
 * (beyond the last contour, inside a closed contour, past the map's data) is
 * never silently interpolated: it is returned as an extrapolation, capped at one
 * contour interval beyond the nearest line, or not at all when it is far from
 * any contour.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import type { LayerSource } from "./sources";

export type LngLat = [number, number];

export interface BuiltLayer extends LayerSource {
  crs: string; zipSha256: string; extentZipSha256: string | null; extentCrs: string | null;
  levels: number[]; contourIntervalFt: number | null; lineCount: number; pointsRaw: number; pointsKept: number;
  bbox: [number, number, number, number]; hull: LngLat[];
  extentRings: number[][] | null;
  lines: { v: number; c: number[] }[];
}

export interface RegionalDataFile {
  version: 1; builtAt: string; simplifyToleranceM: number; note: string;
  layers: BuiltLayer[];
  framework: {
    source: { publisher: string; url: string; zipSha256: string; publishedOn: string; note: string };
    subBasins: { name: string; rings: number[][] }[];
    basinExtent: number[][];
    faults: number[][];
    controlWells: { title: string; fields: string[]; note: string; rows: (number | null)[][] };
  };
}

// ── encoding ────────────────────────────────────────────────────────────────
export function encodeLine(pts: LngLat[]): number[] {
  const out: number[] = []; let px = 0, py = 0;
  for (const [x, y] of pts) { const ix = Math.round(x * 1e5), iy = Math.round(y * 1e5); out.push(ix - px, iy - py); px = ix; py = iy; }
  return out;
}
export function decodeLine(c: number[]): LngLat[] {
  const out: LngLat[] = []; let x = 0, y = 0;
  for (let i = 0; i + 1 < c.length; i += 2) { x += c[i]; y += c[i + 1]; out.push([x / 1e5, y / 1e5]); }
  return out;
}

// ── geometry ────────────────────────────────────────────────────────────────
export function convexHull(points: LngLat[]): LngLat[] {
  const p = [...new Map(points.map(q => [`${q[0]},${q[1]}`, q])).values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o: LngLat, a: LngLat, b: LngLat) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: LngLat[] = [], upper: LngLat[] = [];
  for (const q of p) { while (lower.length >= 2 && cross(lower.at(-2)!, lower.at(-1)!, q) <= 0) lower.pop(); lower.push(q); }
  for (const q of [...p].reverse()) { while (upper.length >= 2 && cross(upper.at(-2)!, upper.at(-1)!, q) <= 0) upper.pop(); upper.push(q); }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

/** Even–odd point-in-polygon over all rings (holes count as holes). */
export function insideRings(rings: LngLat[][], lng: number, lat: number): boolean {
  let inside = false;
  for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export const KM_PER_DEG_LAT = 110.574;
export const kmPerDegLng = (lat: number) => 111.32 * Math.cos((lat * Math.PI) / 180);
export const FT_PER_KM = 3280.84;

/** Distance (km) from the origin of a local plane to segment ab, and the nearest point. */
function segDist(ax: number, ay: number, bx: number, by: number): [number, number, number] {
  const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
  const t = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
  const x = ax + t * dx, y = ay + t * dy;
  return [Math.hypot(x, y), x, y];
}

// ── layer index ─────────────────────────────────────────────────────────────
const CELL = 0.02;
export interface IndexedLayer {
  meta: Omit<BuiltLayer, "lines" | "extentRings">;
  lines: { v: number; pts: LngLat[] }[];
  extent: LngLat[][] | null;
  hull: LngLat[];
  buckets: Map<string, [number, number][]>; // [line, segment start]
}

export function indexLayer(l: BuiltLayer): IndexedLayer {
  const lines = l.lines.map(x => ({ v: x.v, pts: decodeLine(x.c) }));
  const buckets = new Map<string, [number, number][]>();
  lines.forEach((ln, li) => {
    for (let s = 0; s + 1 < ln.pts.length; s++) {
      const [x1, y1] = ln.pts[s], [x2, y2] = ln.pts[s + 1];
      for (let cx = Math.floor(Math.min(x1, x2) / CELL); cx <= Math.floor(Math.max(x1, x2) / CELL); cx++)
        for (let cy = Math.floor(Math.min(y1, y2) / CELL); cy <= Math.floor(Math.max(y1, y2) / CELL); cy++) {
          const k = `${cx},${cy}`; let b = buckets.get(k); if (!b) buckets.set(k, (b = [])); b.push([li, s]);
        }
    }
  });
  const { lines: _l, extentRings, ...meta } = l;
  return { meta, lines, extent: extentRings?.map(decodeLine) ?? null, hull: l.hull, buckets };
}

interface Hit { v: number; km: number; dx: number; dy: number }

/** Nearest point on each contour level within radiusKm (exact for every level whose nearest line lies within the radius). */
function nearestByLevel(ix: IndexedLayer, lng: number, lat: number, radiusKm: number): Map<number, Hit> {
  const kx = kmPerDegLng(lat), ky = KM_PER_DEG_LAT;
  const rx = radiusKm / kx, ry = radiusKm / ky;
  const best = new Map<number, Hit>();
  const seen = new Set<string>();
  for (let cx = Math.floor((lng - rx) / CELL); cx <= Math.floor((lng + rx) / CELL); cx++)
    for (let cy = Math.floor((lat - ry) / CELL); cy <= Math.floor((lat + ry) / CELL); cy++) {
      const b = ix.buckets.get(`${cx},${cy}`); if (!b) continue;
      for (const [li, s] of b) {
        const key = `${li}:${s}`; if (seen.has(key)) continue; seen.add(key);
        const ln = ix.lines[li], [x1, y1] = ln.pts[s], [x2, y2] = ln.pts[s + 1];
        const [d, dx, dy] = segDist((x1 - lng) * kx, (y1 - lat) * ky, (x2 - lng) * kx, (y2 - lat) * ky);
        const cur = best.get(ln.v);
        if (!cur || d < cur.km) best.set(ln.v, { v: ln.v, km: d, dx, dy });
      }
    }
  for (const [v, h] of best) if (h.km > radiusKm) best.delete(v);
  return best;
}

export type ValueStatus = "interpolated" | "extrapolated" | "outside";
export interface PointValue {
  value: number | null;
  status: ValueStatus;
  /** Contour levels the value lies between (interpolated), or the nearest level it lies beyond (extrapolated). */
  between: [number, number] | null;
  nearestContour: { level: number; km: number } | null;
  insideDataHull: boolean;
  insidePublishedExtent: boolean | null;
  reason: string;
}

export const EXTRAPOLATION_LIMIT_KM = 10;
const SEARCH_KM = [3, 8, 20, 40];

export function valueAt(ix: IndexedLayer, lng: number, lat: number): PointValue {
  const insideDataHull = insideRings([ix.hull], lng, lat);
  const insidePublishedExtent = ix.extent ? insideRings(ix.extent, lng, lat) : null;
  let hits = new Map<number, Hit>(), r = 0;
  for (r of SEARCH_KM) { hits = nearestByLevel(ix, lng, lat, r); if (hits.size >= 2) break; }
  const sorted = [...hits.values()].sort((a, b) => a.km - b.km);
  const n1 = sorted[0];
  if (!n1) return { value: null, status: "outside", between: null, nearestContour: null, insideDataHull, insidePublishedExtent, reason: `No contour of this map within ${r} km.` };
  const nearestContour = { level: n1.v, km: n1.km };
  if (n1.km < 1e-4) return { value: n1.v, status: insideDataHull ? "interpolated" : "extrapolated", between: [n1.v, n1.v], nearestContour, insideDataHull, insidePublishedExtent, reason: "On a contour line." };
  // Candidates on either side in value: the nearest higher and the nearest lower level.
  const higher = sorted.find(h => h.v > n1.v), lower = sorted.find(h => h.v < n1.v);
  const brackets = (h: Hit | undefined) => !!h && h.dx * n1.dx + h.dy * n1.dy < 0;
  const pair = [higher, lower].filter(brackets).sort((a, b) => a!.km - b!.km)[0];
  const interval = ix.meta.contourIntervalFt ?? null;
  if (pair && insideDataHull) {
    const v = n1.v + ((pair.v - n1.v) * n1.km) / (n1.km + pair.km);
    const skipped = interval && Math.abs(pair.v - n1.v) > interval * 1.01 ? ` The bracketing lines are ${Math.abs(pair.v - n1.v)} ft apart (more than one ${interval}-ft interval): a steep or faulted gradient, or a gap in the map.` : "";
    return { value: v, status: "interpolated", between: [Math.min(n1.v, pair.v), Math.max(n1.v, pair.v)], nearestContour, insideDataHull, insidePublishedExtent, reason: `Between the ${n1.v} and ${pair.v} contours (${n1.km.toFixed(2)} and ${pair.km.toFixed(2)} km away).${skipped}` };
  }
  if (n1.km > EXTRAPOLATION_LIMIT_KM) return { value: null, status: "outside", between: null, nearestContour, insideDataHull, insidePublishedExtent, reason: `Nearest contour is ${n1.km.toFixed(1)} km away, beyond the ${EXTRAPOLATION_LIMIT_KM} km extrapolation limit.` };
  // Beyond the nearest contour: continue the local gradient from the nearest other level, capped at one interval.
  const other = sorted.find(h => h.v !== n1.v);
  if (!other || !interval) return { value: n1.v, status: "extrapolated", between: [n1.v, n1.v], nearestContour, insideDataHull, insidePublishedExtent, reason: `Only the ${n1.v} contour is nearby; the value is beyond it by an unknown amount.` };
  const grad = (n1.v - other.v) / Math.max(other.km - n1.km, 1e-3);
  const step = Math.sign(n1.v - other.v) * Math.min(Math.abs(grad * n1.km), interval);
  return { value: n1.v + step, status: "extrapolated", between: [Math.min(n1.v, n1.v + step), Math.max(n1.v, n1.v + step)], nearestContour, insideDataHull, insidePublishedExtent,
    reason: `${insideDataHull ? "Not bracketed by two contours" : "Outside the map's data hull"}: beyond the ${n1.v} contour (${n1.km.toFixed(2)} km), continued from the ${other.v} contour and capped at one ${interval}-ft interval.` };
}

/** Local gradient (ft per km east and north) from values 0.5 km around the point; null when any is missing. */
export function gradientAt(ix: IndexedLayer, lng: number, lat: number, hKm = 0.5): { dzdx: number; dzdy: number; allInterpolated: boolean } | null {
  const dlng = hKm / kmPerDegLng(lat), dlat = hKm / KM_PER_DEG_LAT;
  const e = valueAt(ix, lng + dlng, lat), w = valueAt(ix, lng - dlng, lat), n = valueAt(ix, lng, lat + dlat), s = valueAt(ix, lng, lat - dlat);
  if ([e, w, n, s].some(p => p.value === null)) return null;
  return { dzdx: (e.value! - w.value!) / (2 * hKm), dzdy: (n.value! - s.value!) / (2 * hKm), allInterpolated: [e, w, n, s].every(p => p.status === "interpolated") };
}

// ── loading ─────────────────────────────────────────────────────────────────
export const DATA_FILE = "data/regional-layers.json.gz";
let cached: { file: RegionalDataFile; layers: IndexedLayer[]; where: string } | null = null;

export function loadRegional(explicit?: string): { file: RegionalDataFile; layers: IndexedLayer[]; where: string } | null {
  if (cached && !explicit) return cached;
  const candidates = [explicit, process.env.MINERALFLOW_REGIONAL_LAYERS_PATH, path.join(process.cwd(), "lib/geology/regional", DATA_FILE), path.join(process.cwd(), "frontend/lib/geology/regional", DATA_FILE),
    path.join(process.cwd(), "dist", DATA_FILE), path.join(process.cwd(), DATA_FILE)].filter((p): p is string => !!p);
  for (const p of candidates) if (existsSync(p)) {
    const file = JSON.parse(gunzipSync(readFileSync(p)).toString("utf8")) as RegionalDataFile;
    const out = { file, layers: file.layers.map(indexLayer), where: p };
    if (!explicit) cached = out;
    return out;
  }
  return null;
}
