/**
 * Reservoir area from located wells (additive helper for the Brain's
 * reservoir_acreage tool).
 *
 * The wells' surface locations are projected onto a local plane (equirectangular
 * about their centroid; over a field a few miles across the distortion is far
 * below the uncertainty of the drainage buffer). The area is the convex hull of
 * the locations grown by a drainage radius r — the Minkowski sum of a convex
 * polygon and a disk, whose area is exactly
 *
 *     A(r) = A_hull + P_hull · r + π · r²
 *
 * (P_hull is the hull's perimeter). It holds for one well (A = πr²) and for wells
 * on a line (A = 2·L·r + πr²) as well. A convex hull overstates a reservoir with
 * a concave outline and cannot see undrilled gaps inside it; the tool states both.
 */

/** Mean Earth radius (IUGG, 6,371,008.8 m) in feet. */
export const EARTH_RADIUS_FT = 6_371_008.8 / 0.3048;
export const FT2_PER_ACRE = 43_560;

export interface XY { x: number; y: number }
export interface LatLng { lat: number; lng: number }

/** Equirectangular projection about the points' centroid, in feet. */
export function projectToFeet(points: LatLng[]): { xy: XY[]; origin: LatLng } {
  const lat0 = points.reduce((s, p) => s + p.lat, 0) / points.length, lng0 = points.reduce((s, p) => s + p.lng, 0) / points.length;
  const k = (Math.PI / 180) * EARTH_RADIUS_FT, c = Math.cos((lat0 * Math.PI) / 180);
  return { xy: points.map(p => ({ x: (p.lng - lng0) * k * c, y: (p.lat - lat0) * k })), origin: { lat: lat0, lng: lng0 } };
}

export function unprojectFromFeet(p: XY, origin: LatLng): LatLng {
  const k = (Math.PI / 180) * EARTH_RADIUS_FT, c = Math.cos((origin.lat * Math.PI) / 180);
  return { lat: origin.lat + p.y / k, lng: origin.lng + p.x / (k * c) };
}

/** Points closer than `toleranceFt` to an earlier point are one location (sidetracks, re-entries, twin APIs on one pad). */
export function distinctLocations(pts: XY[], toleranceFt = 1): XY[] {
  const out: XY[] = [];
  for (const p of pts) if (!out.some(q => Math.hypot(p.x - q.x, p.y - q.y) < toleranceFt)) out.push(p);
  return out;
}

const cross = (o: XY, a: XY, b: XY) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

/** Convex hull, counter-clockwise (Andrew's monotone chain). Collinear points are dropped. */
export function convexHull(points: XY[]): XY[] {
  const p = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (p.length < 3) return p;
  const lower: XY[] = [], upper: XY[] = [];
  for (const q of p) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q); }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

/** Shoelace area (ft²); 0 for fewer than three vertices. */
export function polygonArea(h: XY[]): number {
  if (h.length < 3) return 0;
  let s = 0;
  for (let i = 0; i < h.length; i++) { const a = h[i], b = h[(i + 1) % h.length]; s += a.x * b.y - b.x * a.y; }
  return Math.abs(s) / 2;
}

/** Perimeter (ft); for two points it is twice their distance (the degenerate hull is traversed both ways). */
export function polygonPerimeter(h: XY[]): number {
  if (h.length < 2) return 0;
  let s = 0;
  for (let i = 0; i < h.length; i++) { const a = h[i], b = h[(i + 1) % h.length]; s += Math.hypot(b.x - a.x, b.y - a.y); }
  return s;
}

/** Area (ft²) of a convex hull grown by radius r: A + P·r + π·r². */
export const bufferedArea = (hullAreaFt2: number, perimeterFt: number, radiusFt: number) => hullAreaFt2 + perimeterFt * radiusFt + Math.PI * radiusFt * radiusFt;

/** Each location's distance to its nearest neighbour (ft). */
export function nearestNeighbourFt(pts: XY[]): number[] {
  return pts.map((p, i) => Math.min(...pts.filter((_, j) => j !== i).map(q => Math.hypot(p.x - q.x, p.y - q.y))));
}

export function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
