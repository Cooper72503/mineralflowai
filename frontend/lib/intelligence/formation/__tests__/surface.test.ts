import { describe, expect, it } from "vitest";
import {
  BLOCK_MILES, ControlIndex, MI_PER_DEG_LAT, MIN_N, bandLabel, bandOf, blockCrossValidate, blockOf, checkPick, errorStats, estimateAt, localSurface, lookupUncertainty, subBasinOf, surfaceEstimate, uncertaintyNote,
  type Control, type UncertaintyTable,
} from "../surface";

const LAT0 = 32.0, LNG0 = -102.0;
const miLng = MI_PER_DEG_LAT * Math.cos((LAT0 * Math.PI) / 180);
/** A control at (x, y) miles east/north of the origin on the plane z = −6000 + 20·x − 10·y (ft). */
const at = (id: number, x: number, y: number, dz = 0, county = "329"): Control => ({ api10: `42329${String(id).padStart(5, "0")}`, lat: LAT0 + y / MI_PER_DEG_LAT, lng: LNG0 + x / miLng, z: -6000 + 20 * x - 10 * y + dz, datum: "rig", county });
const ring = (n: number, r: number, start = 0) => Array.from({ length: n }, (_, k) => at(start + k, r * Math.cos((2 * Math.PI * k) / n + 0.3), r * Math.sin((2 * Math.PI * k) / n + 0.3)));

describe("localSurface", () => {
  it("recovers a plane exactly from six or more controls", () => {
    const ix = new ControlIndex([...ring(8, 1), ...ring(6, 2, 100)]);
    const fit = estimateAt(ix, LAT0, LNG0)!;
    expect(fit.method).toBe("robust_plane");
    expect(fit.n).toBe(14);
    expect(fit.subseaFt).toBeCloseTo(-6000, 3);
    expect(fit.rejected).toEqual([]);
  });

  it("is not dragged by a mispick: the outlier is rejected and named", () => {
    const pts = [...ring(10, 1.5)];
    pts[3] = { ...pts[3], z: pts[3].z - 500 };
    const fit = estimateAt(new ControlIndex(pts), LAT0, LNG0)!;
    expect(fit.subseaFt).toBeCloseTo(-6000, 3);
    expect(fit.rejected).toEqual([{ api10: pts[3].api10, residualFt: -500 }]);
    expect(fit.limitFt).toBe(40);
  });

  it("falls back to an inverse-distance mean with fewer than six controls", () => {
    const pts = [at(1, 1, 0), at(2, -1, 0), at(3, 0, 2)];
    const fit = estimateAt(new ControlIndex(pts), LAT0, LNG0)!;
    expect(fit.method).toBe("idw");
    expect(fit.limitFt).toBeNull();
    const w = [1, 1, 1 / 4], z = pts.map(p => p.z);
    expect(fit.subseaFt).toBeCloseTo((w[0] * z[0] + w[1] * z[1] + w[2] * z[2]) / (w[0] + w[1] + w[2]), 1);
  });

  it("gives nothing beyond the 10-mile radius, and nothing from no neighbours", () => {
    expect(estimateAt(new ControlIndex([at(1, 11, 0)]), LAT0, LNG0)).toBeNull();
    expect(localSurface([])).toBeNull();
  });

  it("skips the controls a caller excludes (the subject well, a held-out block)", () => {
    const pts = ring(8, 1);
    const fit = estimateAt(new ControlIndex(pts), LAT0, LNG0, c => c.api10 === pts[0].api10)!;
    expect(fit.n).toBe(7);
  });
});

describe("ControlIndex.near", () => {
  it("returns the k nearest within the radius, nearest first", () => {
    const pts = [at(1, 3, 0), at(2, 0.5, 0), at(3, 0, 1), at(4, 9.5, 0), at(5, 12, 0)];
    const near = new ControlIndex(pts).near(LAT0, LNG0, 3, 10);
    expect(near.map(n => n.c.api10)).toEqual([pts[1].api10, pts[2].api10, pts[0].api10]);
    expect(near[0].d).toBeCloseTo(0.5, 3);
    expect(new ControlIndex(pts).near(LAT0, LNG0, 16, 10).map(n => n.c.api10)).not.toContain(pts[4].api10);
  });
});

describe("block cross-validation", () => {
  it("never uses controls of the predicted well's own block", () => {
    // Two clusters of wells at the centres of two blocks 6 miles apart; one cluster sits 100 ft above the other.
    const kx = MI_PER_DEG_LAT * Math.cos((31 * Math.PI) / 180);
    const [bx, by] = blockOf(LAT0, LNG0).split(":").map(Number);
    const cluster = (start: number, blockX: number, dz: number) => Array.from({ length: 8 }, (_, k): Control => {
      const x = (blockX + 0.5) * BLOCK_MILES + 0.25 * ((k % 4) - 1.5), y = (by + 0.5) * BLOCK_MILES + 0.3 * (Math.floor(k / 4) - 0.5);
      return { api10: `42329${String(start + k).padStart(5, "0")}`, lat: y / MI_PER_DEG_LAT, lng: x / kx, z: -6000 + dz, datum: "rig", county: "329" };
    });
    const a = cluster(0, bx, 0), b = cluster(50, bx + 2, 100);
    expect(new Set(a.map(c => blockOf(c.lat, c.lng))).size).toBe(1);
    expect(blockOf(a[0].lat, a[0].lng)).not.toBe(blockOf(b[0].lat, b[0].lng));
    const errs = blockCrossValidate([...a, ...b]);
    expect(errs).toHaveLength(16);
    for (const e of errs) expect(Math.abs(Math.abs(e.errorFt) - 100)).toBeLessThan(1e-6);
    expect(errs.every(e => e.nearestMiles > 3)).toBe(true);
  });

  it("summarises errors by nearest rank: P50, P90 of the absolute error and the median signed error", () => {
    expect(errorStats([])).toBeNull();
    expect(errorStats([-10, 20, -30, 40, 50, -60, 70, 80, 90, -100])).toEqual({ n: 10, p50: 50, p90: 90, bias: 20 });
    expect(BLOCK_MILES).toBe(3);
  });

  it("bands distance to the nearest control", () => {
    expect([0.5, 1, 1.9, 3, 7.99, 8, 20].map(bandOf)).toEqual([0, 1, 1, 2, 3, 4, 4]);
    expect([0, 1, 2, 3, 4].map(bandLabel)).toEqual(["<1 mi", "1–2 mi", "2–4 mi", "4–8 mi", "≥8 mi"]);
  });
});

describe("the uncertainty table", () => {
  const cell = (n: number, p50: number, p90: number): [number, number, number, number] => [n, p50, p90, 0];
  const table: UncertaintyTable = {
    version: 1, builtAt: "2026-12-03T00:00:00Z", method: "test cv", surfaceMethod: "test", blockMiles: 3, bands: [1, 2, 4, 8], minN: MIN_N,
    store: { builtAt: "t", datasets: [] }, counties: { "329": "Midland" },
    formations: {
      Spraberry: {
        "county:329": { all: cell(40, 30, 90), bands: [cell(25, 20, 60), cell(5, 1, 1), null, null, null] },
        "basin:Midland Basin": { all: cell(400, 35, 120), bands: [null, cell(30, 40, 140), null, null, null] },
        state: { all: cell(4000, 50, 300), bands: [null, null, cell(500, 90, 500), null, null] },
      },
      Dean: { "county:329": { all: cell(12, 10, 20), bands: [null, null, null, null, null] } },
    },
  };
  it("takes the most local area with at least MIN_N in the distance band, then the area overall", () => {
    expect(lookupUncertainty(table, "Spraberry", { county: "329", basin: "Midland Basin", nearestMiles: 0.4 })).toMatchObject({ p50Ft: 20, p90Ft: 60, n: 25, area: "Spraberry, Midland County, nearest control <1 mi" });
    expect(lookupUncertainty(table, "Spraberry", { county: "329", basin: "Midland Basin", nearestMiles: 1.5 })).toMatchObject({ p90Ft: 140, area: "Spraberry, Midland Basin, nearest control 1–2 mi" });
    expect(lookupUncertainty(table, "Spraberry", { county: "329", basin: null, nearestMiles: 3 })).toMatchObject({ p90Ft: 500, area: "Spraberry, Texas (statewide), nearest control 2–4 mi" });
    expect(lookupUncertainty(table, "Spraberry", { county: "329", basin: null, nearestMiles: 9 })).toMatchObject({ p90Ft: 90, area: "Spraberry, Midland County, all distances" });
  });
  it("gives no uncertainty below MIN_N anywhere, or for an unknown formation", () => {
    expect(lookupUncertainty(table, "Dean", { county: "329", basin: null, nearestMiles: 0.5 })).toBeNull();
    expect(lookupUncertainty(table, "Ellenburger", { county: "329", basin: null, nearestMiles: 0.5 })).toBeNull();
  });
  it("carries the cell's median signed error and the table's citation, and states them without adjusting the estimate", () => {
    const t: UncertaintyTable = { ...table, formations: { ...table.formations, "Third Bone Spring": { state: { all: [300, 260, 1500, -8], bands: [null, null, null, null, null] } } } };
    const u = lookupUncertainty(t, "Spraberry", { county: "329", basin: null, nearestMiles: 9 })!;
    expect(u).toMatchObject({ biasFt: 0, citation: "frontend/lib/intelligence/formation/data/surface-uncertainty.json (built 2026-12-03 from the TRRC bulk store of t)" });
    expect(uncertaintyNote("Spraberry", u)).toBe("Cross-validated error 30 ft P50 / 90 ft P90, median +0 ft (surface − filed; Spraberry, Midland County, all distances, n 40; frontend/lib/intelligence/formation/data/surface-uncertainty.json (built 2026-12-03 from the TRRC bulk store of t)). The estimate is not adjusted by it.");
    const bs = lookupUncertainty(t, "Third Bone Spring", { county: null, basin: null, nearestMiles: 1 })!;
    expect(bs).toMatchObject({ p50Ft: 260, p90Ft: 1500, n: 300, biasFt: -8 });
    expect(uncertaintyNote("Third Bone Spring", bs)).toMatch(/median -8 ft[\s\S]*carbonate member or at the sand[\s\S]*bone-spring-discrepancy-results-2026-12-03\.md/);
    expect(uncertaintyNote("Bone Spring", bs)).not.toMatch(/carbonate member/);
  });
  it("surfaceEstimate returns an offset_analog SurfaceEstimate with its measured error, or null with the reason", () => {
    const ix = new ControlIndex(ring(8, 0.5));
    const s = surfaceEstimate("Spraberry", LAT0, LNG0, ix, { county: "329", basin: null, table, datasets: [{ dataset: "d", ref: "r", asOf: null }] });
    if (s.value === null) throw new Error(s.reason);
    expect(s.value.subseaFt).toBe(-6000);
    expect(s.value.uncertainty.p90Ft).toBe(60);
    expect(s.value.provenance.class).toBe("offset_analog");
    expect(s.value.control).toEqual({ n: 8, nearestMiles: 0.5 });
    const none = surfaceEstimate("Dean", LAT0, LNG0, ix, { county: "329", basin: null, table, datasets: [] });
    expect(none.value).toBeNull();
    expect(surfaceEstimate("Spraberry", LAT0, LNG0, ix, { county: "329", basin: null, table: null, datasets: [] })).toEqual({ value: null, reason: "The surface-uncertainty table is not available." });
    expect(surfaceEstimate("Spraberry", LAT0 + 1, LNG0, ix, { county: "329", basin: null, table, datasets: [] }).value).toBeNull();
  });
});

describe("checkPick", () => {
  it("flags a pick beyond the neighbours' inlier limit, leaving the well itself out, and scores alternatives", () => {
    const pts = ring(10, 1);
    const subject = { ...at(999, 0, 0), z: -6300 };
    const ix = new ControlIndex([...pts, subject]);
    const c = checkPick({ api10: subject.api10, lat: subject.lat, lng: subject.lng, subseaFt: -6300, alternatives: [{ depthFt: 8800, subseaFt: -6010 }, { depthFt: 9000, subseaFt: null }] }, ix)!;
    expect(c.predictedFt).toBe(-6000);
    expect(c.residualFt).toBe(-300);
    expect(c.outlier).toBe(true);
    expect(c.control).toBe(10);
    expect(c.alternatives).toEqual([{ depthFt: 8800, residualFt: -10 }, { depthFt: 9000, residualFt: null }]);
    expect(checkPick({ api10: "x", lat: subject.lat, lng: subject.lng, subseaFt: -6020 }, new ControlIndex(pts))!.outlier).toBe(false);
    expect(checkPick({ api10: "x", lat: null, lng: null, subseaFt: -6000 }, ix)).toBeNull();
  });
  it("calls nothing an outlier without a robust fit", () => {
    const c = checkPick({ api10: "x", lat: LAT0, lng: LNG0, subseaFt: -9000 }, new ControlIndex(ring(4, 1)))!;
    expect(c.method).toBe("idw");
    expect(c.outlier).toBe(false);
  });
});

describe("subBasinOf", () => {
  it("finds the polygon containing a point", () => {
    const basins = [{ name: "Midland Basin", rings: [[[-103, 31], [-101, 31], [-101, 33], [-103, 33], [-103, 31]] as [number, number][]] }];
    expect(subBasinOf(basins, 32, -102)).toBe("Midland Basin");
    expect(subBasinOf(basins, 34, -102)).toBeNull();
  });
});
