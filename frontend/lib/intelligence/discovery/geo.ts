/** Small plane-geometry helpers for screening (distances in miles, WGS84/NAD83 treated alike at this scale). */
import { milesBetween } from "../../geology/bulk/store";
import type { CampaignArea } from "../contracts";

export { milesBetween };
export interface Pt { lat: number; lng: number }

/** Ray casting; the ring is [lng, lat] pairs (GeoJSON order). */
export function inPolygon(p: Pt, ring: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > p.lat) !== (yj > p.lat) && p.lng < ((xj - xi) * (p.lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Bounding box [west, south, east, north] of a drawn area. */
export function areaBox(a: Extract<CampaignArea, { kind: "circle" } | { kind: "polygon" }>): [number, number, number, number] {
  if (a.kind === "polygon") return [Math.min(...a.ring.map(p => p[0])), Math.min(...a.ring.map(p => p[1])), Math.max(...a.ring.map(p => p[0])), Math.max(...a.ring.map(p => p[1]))];
  const dLat = a.radiusMiles / 69, dLng = a.radiusMiles / (69 * Math.cos((a.lat * Math.PI) / 180));
  return [a.lng - dLng, a.lat - dLat, a.lng + dLng, a.lat + dLat];
}
export const expandBox = (b: [number, number, number, number], miles: number): [number, number, number, number] => {
  const dLat = miles / 69, dLng = miles / (69 * Math.cos((((b[1] + b[3]) / 2) * Math.PI) / 180));
  return [b[0] - dLng, b[1] - dLat, b[2] + dLng, b[3] + dLat];
};
export const boxesTouch = (a: [number, number, number, number], b: [number, number, number, number]) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];

/** Points bucketed in cells of about `cellMiles`, for radius searches. */
export class Grid<T extends Pt> {
  // Cells by row, then column (number keys: no key strings built per lookup).
  private cells = new Map<number, Map<number, T[]>>();
  constructor(readonly cellMiles = 1) {}
  add(p: T) {
    const d = this.cellMiles / 69, i = Math.floor(p.lat / d), j = Math.floor(p.lng / d);
    let row = this.cells.get(i); if (!row) this.cells.set(i, (row = new Map()));
    const c = row.get(j); if (c) c.push(p); else row.set(j, [p]);
  }
  /** Every point within `miles` of `at`, with its distance, nearest first. */
  near(at: Pt, miles: number): { p: T; d: number }[] {
    const d = this.cellMiles / 69, cos = Math.max(0.2, Math.cos((at.lat * Math.PI) / 180));
    const rLat = Math.ceil(miles / this.cellMiles) + 1, rLng = Math.ceil(miles / (this.cellMiles * cos)) + 1;
    const i0 = Math.floor(at.lat / d), j0 = Math.floor(at.lng / d), out: { p: T; d: number }[] = [];
    for (let i = i0 - rLat; i <= i0 + rLat; i++) {
      const row = this.cells.get(i);
      if (row) for (let j = j0 - rLng; j <= j0 + rLng; j++) for (const p of row.get(j) ?? []) {
        const dist = milesBetween(at, p);
        if (dist <= miles) out.push({ p, d: dist });
      }
    }
    return out.sort((a, b) => a.d - b.d);
  }
}

/** Local plane coordinates (miles east, miles north of an origin). */
export function projector(origin: Pt) {
  const cos = Math.cos((origin.lat * Math.PI) / 180);
  return { to: (p: Pt): [number, number] => [(p.lng - origin.lng) * 69 * cos, (p.lat - origin.lat) * 69], from: ([x, y]: [number, number]): Pt => ({ lat: origin.lat + y / 69, lng: origin.lng + x / (69 * cos) }) };
}

/** Convex hull (Andrew's monotone chain) of plane points, counter-clockwise. */
export function convexHull(points: [number, number][]): [number, number][] {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: [number, number][] = [], upper: [number, number][] = [];
  for (const q of p) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q); }
  for (const q of [...p].reverse()) { while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q); }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}
/** Point in a convex polygon given counter-clockwise. */
export function inConvex(hull: [number, number][], q: [number, number]): boolean {
  if (hull.length < 3) return false;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i], b = hull[(i + 1) % hull.length];
    if ((b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0]) < 0) return false;
  }
  return true;
}

/**
 * Distance from a plane point (miles) to the nearest of a set of points, optionally skipping one of them by index:
 * the least Math.hypot(x - q[0], y - q[1]), exactly as scanning every point computes it, found by searching a grid
 * of cells ring by ring until no nearer point can remain (performance, 2026-12-03). Infinity when there is none.
 */
export class PlaneIndex {
  private cells = new Map<number, Map<number, number[]>>();
  private scan = false;
  private lo = [Infinity, Infinity]; private hi = [-Infinity, -Infinity];
  constructor(readonly points: [number, number][], readonly cell = 0.25) {
    for (let k = 0; k < points.length; k++) {
      const [x, y] = points[k];
      if (!Number.isFinite(x) || !Number.isFinite(y)) { this.scan = true; return; }
      const i = Math.floor(x / cell), j = Math.floor(y / cell);
      this.lo = [Math.min(this.lo[0], i), Math.min(this.lo[1], j)]; this.hi = [Math.max(this.hi[0], i), Math.max(this.hi[1], j)];
      let row = this.cells.get(i); if (!row) this.cells.set(i, (row = new Map()));
      const c = row.get(j); if (c) c.push(k); else row.set(j, [k]);
    }
  }
  nearest(x: number, y: number, skip = -1): number {
    if (this.scan || !Number.isFinite(x) || !Number.isFinite(y)) return Math.min(...this.points.filter((_, k) => k !== skip).map(q => Math.hypot(x - q[0], y - q[1])));
    const ci = Math.floor(x / this.cell), cj = Math.floor(y / this.cell);
    const rings = Math.max(Math.abs(ci - this.lo[0]), Math.abs(ci - this.hi[0]), Math.abs(cj - this.lo[1]), Math.abs(cj - this.hi[1]));
    let best = Infinity;
    // A point r rings out is more than (r - 1) cells away; one ring more is searched for rounding at cell edges.
    for (let r = 0; r <= rings && (r - 2) * this.cell <= best; r++) {
      for (let i = ci - r; i <= ci + r; i++) {
        const row = this.cells.get(i);
        if (!row) continue;
        const edge = i === ci - r || i === ci + r;
        for (let j = cj - r; j <= cj + r; j += edge ? 1 : 2 * r || 1) {
          const c = row.get(j);
          if (c) for (const k of c) { if (k === skip) continue; const q = this.points[k], d = Math.hypot(x - q[0], y - q[1]); if (d < best) best = d; }
        }
      }
    }
    return best;
  }
}

/** Single-linkage clusters of points closer than `linkMiles`. */
export function clusters<T extends Pt>(points: T[], linkMiles: number): T[][] {
  const grid = new Grid<T & { i: number }>(Math.max(0.25, linkMiles));
  points.forEach((p, i) => grid.add({ ...p, i }));
  const seen = new Uint8Array(points.length), out: T[][] = [];
  for (let s = 0; s < points.length; s++) {
    if (seen[s]) continue;
    const group: T[] = [], stack = [s]; seen[s] = 1;
    while (stack.length) {
      const k = stack.pop()!; group.push(points[k]);
      for (const { p } of grid.near(points[k], linkMiles)) if (!seen[p.i]) { seen[p.i] = 1; stack.push(p.i); }
    }
    out.push(group);
  }
  return out;
}

export const round = (x: number, d = 2) => Math.round(x * 10 ** d) / 10 ** d;
