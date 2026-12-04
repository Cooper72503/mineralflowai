import { describe, expect, it } from "vitest";
import { Grid, milesBetween, PlaneIndex } from "../geo";

let seed = 3;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const scan = (pts: [number, number][], x: number, y: number, skip = -1) => Math.min(...pts.filter((_, k) => k !== skip).map(q => Math.hypot(x - q[0], y - q[1])));

describe("PlaneIndex", () => {
  it("gives exactly the nearest distance a scan of every point gives", () => {
    for (let t = 0; t < 40; t++) {
      const n = 1 + Math.floor(rand() * 400), spread = [0.3, 3, 30][t % 3];
      const pts: [number, number][] = [];
      for (let k = 0; k < n; k++) {
        if (k && rand() < 0.1) { pts.push([...pts[k - 1]] as [number, number]); continue; }          // twins
        if (rand() < 0.2) { pts.push([0.25 * Math.round(rand() * 40) - 5, 0.25 * Math.round(rand() * 40) - 5]); continue; } // on cell edges
        pts.push([(rand() - 0.5) * spread, (rand() - 0.5) * spread]);
      }
      const ix = new PlaneIndex(pts);
      for (let k = 0; k < n; k++) expect(ix.nearest(pts[k][0], pts[k][1], k)).toBe(scan(pts, pts[k][0], pts[k][1], k));
      for (let q = 0; q < 200; q++) { const x = (rand() - 0.5) * spread * 3, y = (rand() - 0.5) * spread * 3; expect(ix.nearest(x, y)).toBe(scan(pts, x, y)); }
    }
    expect(new PlaneIndex([[1, 1]]).nearest(1, 1, 0)).toBe(Infinity);
    expect(new PlaneIndex([[NaN, 1], [2, 2]]).nearest(0, 0)).toBeNaN();
  });
});

describe("Grid", () => {
  it("finds every point within the radius, nearest first", () => {
    const g = new Grid<{ lat: number; lng: number; id: number }>(1);
    const pts = Array.from({ length: 500 }, (_, id) => ({ lat: 32 + rand() * 0.5, lng: -102 + rand() * 0.5, id }));
    for (const p of pts) g.add(p);
    for (let q = 0; q < 50; q++) {
      const at = { lat: 32 + rand() * 0.5, lng: -102 + rand() * 0.5 }, r = 0.5 + rand() * 5;
      const got = g.near(at, r).map(x => x.p.id);
      expect(new Set(got).size).toBe(got.length);
      expect(g.near(at, r).every((x, i, a) => !i || a[i - 1].d <= x.d)).toBe(true);
      expect([...got].sort((a, b) => a - b)).toEqual(pts.filter(p => milesBetween(at, p) <= r).map(p => p.id));
    }
  });
});
