import { describe, expect, it } from "vitest";
import { profileSubject } from "../profile";
import { fakeStore, tableOf, type FakeWell } from "./fake-store";

/**
 * Measured rock across a multi-well subject: every subject well with core analyses counts (pooled, with each well's
 * figures), and when the subject has more wells than are profiled, wells with core data are kept first. The API
 * numbers are Farnsworth Unit wells whose published core plugs MineralFlow holds (NETL EDX, ODC-BY); the wells,
 * positions and tops here are synthetic.
 */
const opts = { table: tableOf({}), builtAt: "2026-12-04T00:00:00Z" };
const morrow = (api10: string, x: number): FakeWell => ({ api10, x, y: 0, tdFt: 8000, tops: [["MORROW", 7600]], perfs: [[7610, 7640]], oilBopd: 20, lease: "2959" });
const CORED = ["4235700776", "4235700795", "4235730186"];
const UNCORED = ["4235799001", "4235799002", "4235799003", "4235799004"];

describe("reservoir quality from core analyses of a multi-well subject", () => {
  it("pools every cored subject well and keeps each well's own figures", async () => {
    const wells = [...CORED, ...UNCORED].map((a, i) => morrow(a, i * 0.2));
    const store = fakeStore(wells, { leases: { "10-2959": wells.map(w => w.api10) } });
    const p = await profileSubject(store, { kind: "lease", district: "10", lease: "2959", leaseType: "oil" } as never, opts);
    const rq = p.formations.find(f => f.formation === "Morrow")!.reservoirQuality;
    expect(rq.value).not.toBeNull();
    const v = rq.value as { porosity: number; permeabilityMd: number | null; summary: string };
    expect(v.summary).toMatch(/^Core plugs of 3 subject wells, \d+ samples pooled/);
    for (const a of CORED) expect(v.summary).toContain(`${a}:`);
    expect(v.porosity).toBeGreaterThan(0.05);
    expect(v.porosity).toBeLessThan(0.3);
    expect((rq as { provenance: { class: string; note?: string } }).provenance.class).toBe("measured");
    expect((rq as { provenance: { note?: string } }).provenance.note).toMatch(/pooled without depth or facies weighting/);
  });

  it("keeps wells with core data first when the subject has more wells than are profiled, and says so", async () => {
    // The cored wells sort after the uncored ones by API number; a plain API-order cut would drop them.
    const apis = ["4235600001", "4235600002", "4235600003", ...CORED];
    const wells = apis.map((a, i) => morrow(a, i * 0.2));
    const store = fakeStore(wells, { leases: { "10-2959": apis } });
    const p = await profileSubject(store, { kind: "lease", district: "10", lease: "2959", leaseType: "oil" } as never, { ...opts, maxWells: 3 });
    expect(p.wells.map(w => w.api10).sort()).toEqual([...CORED].sort());
    expect(p.gaps.join(" ")).toMatch(/the 3 with core data first/);
  });
});
