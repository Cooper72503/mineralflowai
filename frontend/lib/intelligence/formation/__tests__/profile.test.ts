import { describe, expect, it } from "vitest";
import type { FormationAtSubject, SubjectFormationProfile } from "../../contracts";
import type { BulkStore } from "../../../geology/bulk/store";
import { clearProfileCaches, fieldFormation, formationProfiler, profileCacheStats, profileSubject } from "../profile";
import { fakeStore, offsetWells, tableOf, where, type FakeWell } from "./fake-store";

const SUBJECT = "4232900001";
const table = tableOf({ Spraberry: [40, 100], Dean: [40, 100], Wolfcamp: [50, 150] });
const subjectWell = (o: Partial<FakeWell> = {}): FakeWell => ({
  api10: SUBJECT, x: 0, y: 0, tdFt: 8600, tops: [["SPRABERRY", 6800], ["BASE SPRABERRY", 7800], ["DEAN", 8010]], perfs: [[7100, 7200]], oilBopd: 30, ...o,
});
const opts = { table, builtAt: "2026-12-03T00:00:00Z" };
const f = (p: SubjectFormationProfile, name: string): FormationAtSubject => { const x = p.formations.find(y => y.formation === name); if (!x) throw Error(`no ${name}`); return x; };

describe("profileSubject: a well", () => {
  it("profiles every formation the well or its offsets filed, in stratigraphic order, deterministically", async () => {
    const store = fakeStore([subjectWell(), ...offsetWells()]);
    const p = await profileSubject(store, { kind: "well", api10: SUBJECT }, opts);
    expect(p.formations.map(x => x.formation)).toEqual(["Spraberry", "Dean", "Wolfcamp"]);
    expect(p.wells).toEqual([{ api10: SUBJECT, status: null, tdFt: 8600, ...where(subjectWell()) }]);
    expect(p.builtAt).toBe("2026-12-03T00:00:00Z");
    expect(JSON.stringify(await profileSubject(store, { kind: "well", api10: SUBJECT }, opts))).toBe(JSON.stringify(p));
    expect(p.datasets.map(d => d.name)).toContain("MineralFlow surface-uncertainty table (block cross-validation of filed tops)");
  });

  it("a filed top is measured: penetration, depths, base, thickness and completion from the subject's own filings", async () => {
    const p = await profileSubject(fakeStore([subjectWell(), ...offsetWells()]), { kind: "well", api10: SUBJECT }, opts);
    const s = f(p, "Spraberry");
    expect(s.penetration.status).toBe("penetrated");
    expect(s.penetration.provenance.class).toBe("measured");
    expect(s.topTvdFt).toMatchObject({ value: 6800, provenance: { class: "measured" } });
    expect(s.subseaTopFt).toMatchObject({ value: -4000, provenance: { class: "measured" } });
    expect(s.subseaTopFt.value !== null && s.subseaTopFt.provenance.note).toContain("Ground-level elevation");
    expect(s.baseTvdFt.value).toBe(7800);
    expect(s.thicknessFt).toMatchObject({ value: 1000, provenance: { class: "calculated" } });
    expect(s.penetration.basis).toBe("Spraberry top filed at 6800 ft (SPRABERRY; W-2 packet P4232900001)");
    expect(s.completion.status).toBe("completed");
    expect(s.completion.intervals).toEqual([{ fromFt: 7100, toFt: 7200, result: "potential test 2021-12-15: 30 BOPD, 60 MCFD, 200 BWPD" }]);
  });

  it("states structure against the surface's cross-validated P90 and turns a high into a hypothesis with its test", async () => {
    const p = await profileSubject(fakeStore([subjectWell(), ...offsetWells()]), { kind: "well", api10: SUBJECT }, opts);
    const s = f(p, "Spraberry");
    expect(s.structure).toMatchObject({ value: { residualFt: 200, position: "high", uncertaintyFt: 100 }, provenance: { class: "calculated" } });
    expect(s.hypotheses.some(h => h.statement.includes("structurally high") && h.tests.length > 0)).toBe(true);
  });

  it("finds a penetrated, never-completed formation that offsets produce from, and proposes the deciding log test", async () => {
    const p = await profileSubject(fakeStore([subjectWell(), ...offsetWells()]), { kind: "well", api10: SUBJECT }, opts);
    const d = f(p, "Dean");
    expect(d.penetration.status).toBe("penetrated");
    expect(d.completion.status).toBe("never_completed");
    expect(d.hydrocarbons.filter(h => h.kind === "potential_test").every(h => h.provenance.class === "offset_analog" && h.where.api10 !== SUBJECT)).toBe(true);
    expect(d.hydrocarbons.filter(h => h.kind === "potential_test")).toHaveLength(10);
    expect(d.continuity).toMatchObject({ value: { offsetsWithTop: 10, offsetsCompleted: 10, radiusMiles: 1.5 }, provenance: { class: "offset_analog" } });
    const h = d.hypotheses.find(x => x.statement.includes("bypassed pay"));
    expect(h?.tests).toContain("evaluate_log_interval");
  });

  it("without a filed top, places the formation by the offsets' surface and its P90: not reached, uncertain, penetrated", async () => {
    const offs = offsetWells();
    const status = async (tdFt: number) => f(await profileSubject(fakeStore([subjectWell({ tdFt }), ...offs]), { kind: "well", api10: SUBJECT }, opts), "Wolfcamp");
    const short = await status(8600);
    expect(short.penetration.status).toBe("not_reached");
    expect(short.penetration.provenance.class).toBe("offset_analog");
    expect(short.topTvdFt).toMatchObject({ value: 9000, provenance: { class: "offset_analog" } });
    expect(short.subseaTopFt.value).toBe(-6200);
    const close = await status(9100);
    expect(close.penetration.status).toBe("uncertain");
    expect(close.hypotheses.some(h => h.statement.includes("may have reached"))).toBe(true);
    expect((await status(9300)).penetration.status).toBe("penetrated");
    expect(short.structure.value).toBeNull();
  });

  it("never infers reservoir quality or remaining potential from proximity", async () => {
    const p = await profileSubject(fakeStore([subjectWell(), ...offsetWells()]), { kind: "well", api10: SUBJECT }, opts);
    for (const x of p.formations) {
      expect(x.reservoirQuality.value).toBeNull();
      expect(x.remainingPotential.value).toBeNull();
      if (x.remainingPotential.value === null) expect(x.remainingPotential.reason).toContain("proximity is not evidence");
    }
  });

  it("reports offset field production as offset_analog, field-wide", async () => {
    const p = await profileSubject(fakeStore([subjectWell(), ...offsetWells()]), { kind: "well", api10: SUBJECT }, opts);
    const s = f(p, "Spraberry");
    expect(s.offsetProduction).toMatchObject({ value: { fields: [{ name: "SPRABERRY (TREND AREA)", number: "85279200", cumulativeOilBbl: 1_000_000, lastYearOilBbl: 50_000, distanceMiles: 0 }] }, provenance: { class: "offset_analog" } });
    expect(s.depletion).toMatchObject({ value: { cumulativeOilBbl: 1_000_000 }, provenance: { class: "offset_analog" } });
    expect(f(p, "Dean").offsetProduction.value).toBeNull();
  });

  it("gives no surface estimate and says why when the uncertainty table is absent", async () => {
    const p = await profileSubject(fakeStore([subjectWell(), ...offsetWells()]), { kind: "well", api10: SUBJECT }, { ...opts, table: null });
    expect(p.gaps[0]).toContain("surface-uncertainty table is not available");
    const w = f(p, "Wolfcamp");
    expect(w.penetration).toMatchObject({ status: "uncertain", provenance: { class: "hypothesis" } });
    expect(w.topTvdFt.value).toBeNull();
  });

  it("carries what the filing noted about a formation (hazards, injection) into the basis", async () => {
    const p = await profileSubject(fakeStore([subjectWell({ tops: [["SPRABERRY", 6800], ["DEAN - H2S", 8010]] }), ...offsetWells()]), { kind: "well", api10: SUBJECT }, opts);
    expect(f(p, "Dean").penetration.basis).toContain("noted on the filing: h2s");
  });

  it("limits the profile to the formations asked for", async () => {
    const p = await profileSubject(fakeStore([subjectWell(), ...offsetWells()]), { kind: "well", api10: SUBJECT }, { ...opts, formations: ["DEAN"] });
    expect(p.formations.map(x => x.formation)).toEqual(["Dean"]);
  });

  it("takes reservoir quality from a published core analysis of the subject (measured)", async () => {
    const api = "4235702062";
    const p = await profileSubject(fakeStore([{ api10: api, x: 0, y: 0, tdFt: 8200, tops: [["MORROW", 7600]] }]), { kind: "well", api10: api }, opts);
    const m = f(p, "Morrow");
    if (m.reservoirQuality.value === null) throw Error(m.reservoirQuality.reason);
    expect(m.reservoirQuality.provenance.class).toBe("measured");
    expect(m.reservoirQuality.value.summary).toContain("9 samples");
    expect(m.continuity.value).toBeNull();
  });
});

describe("profileSubject: leases, locations and fields", () => {
  it("aggregates a lease's wells without giving it a single structural position", async () => {
    const two = [subjectWell({ lease: "77" }), subjectWell({ api10: "4232900002", x: 0.1, y: 0, tops: [["SPRABERRY", 7000], ["DEAN", 8000]], perfs: [[8100, 8150]], lease: "77" })];
    const p = await profileSubject(fakeStore([...two, ...offsetWells()], { leases: { "08-77": ["4232900002", SUBJECT] } }), { kind: "lease", district: "08", lease: "77", leaseType: "oil" }, opts);
    expect(p.wells.map(w => w.api10)).toEqual([SUBJECT, "4232900002"]);
    const s = f(p, "Spraberry");
    expect(s.topTvdFt).toMatchObject({ value: 6800, provenance: { class: "measured" } });
    expect(s.structure.value).toBeNull();
    expect(f(p, "Dean").completion.status).toBe("partly_completed");
  });

  it("gives a location a subsea top from the surface, and no wellbore depth", async () => {
    const p = await profileSubject(fakeStore(offsetWells()), { kind: "location", lat: 32.0, lng: -102.0, radiusMiles: 0.5 }, opts);
    expect(p.wells).toEqual([]);
    const w = f(p, "Wolfcamp");
    expect(w.subseaTopFt).toMatchObject({ value: -6200, provenance: { class: "offset_analog" } });
    expect(w.topTvdFt.value).toBeNull();
  });

  it("says when a field name matches no TRRC field", async () => {
    const p = await profileSubject(fakeStore(offsetWells(), { fields: [] }), { kind: "field", fieldName: "NO SUCH FIELD", fieldNumber: null, county: null }, opts);
    expect(p.wells).toEqual([]);
    expect(p.gaps).toContain('No TRRC field is named "NO SUCH FIELD".');
  });
});

describe("formationProfiler (discovery stage 1's ProfileSubject)", () => {
  it("binds a store, and is null when none is installed", async () => {
    const run = formationProfiler(fakeStore([subjectWell(), ...offsetWells()]), opts)!;
    expect((await run({ kind: "well", api10: SUBJECT })).formations.length).toBe(3);
    const saved = process.env.MINERALFLOW_BULK_DIR;
    process.env.MINERALFLOW_BULK_DIR = "/nonexistent-bulk-store";
    try { expect(formationProfiler(undefined)).toBeNull(); } finally { if (saved === undefined) delete process.env.MINERALFLOW_BULK_DIR; else process.env.MINERALFLOW_BULK_DIR = saved; }
  });
});

describe("fieldFormation", () => {
  it("reads the unit a TRRC field name denotes", () => {
    expect(fieldFormation("SPRABERRY (TREND AREA)")).toBe("Spraberry");
    expect(fieldFormation("PHANTOM (WOLFCAMP)")).toBe("Wolfcamp");
    expect(fieldFormation("AMACKER-TIPPETT (WOLFCAMP 9800)")).toBe("Wolfcamp");
    expect(fieldFormation("WOLFBONE")).toBeNull();
    expect(fieldFormation(null)).toBeNull();
  });

  it("reads abbreviated rock words after the unit's name, and keeps parts and zones out", () => {
    // Fisher County's own Canyon-sand fields (TRRC field names).
    for (const f of ["KEELER-WIMBERLY (CANYON SD.)", "WEST LAKE (CANYON SD.)", "CLAYTONVILLE (CANYON SD. 5200)", "CELOTEX (CANYON SD)", "ELSIE MAE (CANYON SD.)", "PICNIC (CANYON SD.)", "ROYSTON, S. (CANYON SD)", "RAVEN CREEK (CANYON SAND)"])
      expect(fieldFormation(f), f).toBe("Canyon");
    expect(fieldFormation("ROUND TOP (PALO PINTO REEF)")).toBe("Palo Pinto");
    expect(fieldFormation("ANY (NOODLE CREEK)")).toBe("Noodle Creek");
    expect(fieldFormation("ANY (FLIPPEN LIME)")).toBe("Flippen");
    expect(fieldFormation("ANY (GUNSITE)")).toBe("Gunsight");
    // Interpretive: a part of the unit, a bench or zone letter, a unit this dictionary does not hold.
    for (const f of ["SANDY HILL, W. (CANYON SD., LO.)", "PAUL HUNTER (CANYON REEF B)", "PAUL HUNTER (UPPER CANYON SAND)", "ROUND TOP (UPPER CANYON)", "PARDUE (SWASTIKA)", "ANY (COTTON VALLEY LM)"])
      expect(fieldFormation(f), f).toBeNull();
  });
});

describe("profile caches", () => {
  /** The same store with the bulk store's wellsNear (the wells with a filed top within the radius, nearest first). */
  const withWellsNear = (store: BulkStore): BulkStore => Object.assign(Object.create(store), {
    wellsNear: async (lat: number, lng: number, r: number) => {
      const seen = new Map<string, { api10: string; lat: number; lng: number; distanceMiles: number }>();
      for (const p of await store.picksNear(lat, lng, r) as unknown as { api10: string; lat: number; lng: number; distanceMiles: number }[]) if (!seen.has(p.api10)) seen.set(p.api10, { api10: p.api10, lat: p.lat, lng: p.lng, distanceMiles: p.distanceMiles });
      return [...seen.values()].sort((a, b) => a.distanceMiles - b.distanceMiles || a.api10.localeCompare(b.api10));
    },
  });
  const subjects = [
    { kind: "well", api10: SUBJECT },
    { kind: "well", api10: "4232900002" },
    { kind: "location", lat: 32.0, lng: -102.0, radiusMiles: 0.5 },
    { kind: "lease", district: "08", lease: "77", leaseType: "oil" },
  ] as const;
  const wells = () => [subjectWell({ lease: "77" }), subjectWell({ api10: "4232900002", x: 0.1, y: 0, tops: [["SPRABERRY", 7000], ["DEAN", 8000]], perfs: [[8100, 8150]], lease: "77" }), ...offsetWells()];
  const leases = { "08-77": ["4232900002", SUBJECT] };

  it("a warm store, shared surface fits and the wellsNear path give the profiles a cold scan gives", async () => {
    const cold: string[] = [];
    for (const subject of subjects) { clearProfileCaches(); cold.push(JSON.stringify(await profileSubject(fakeStore(wells(), { leases }), subject, opts))); }
    const store = withWellsNear(fakeStore(wells(), { leases }));
    for (let round = 0; round < 2; round++)
      for (const [i, subject] of subjects.entries()) expect(JSON.stringify(await profileSubject(store, subject, opts)), `${subject.kind} round ${round}`).toBe(cold[i]);
    const stats = profileCacheStats(store)!;
    expect(stats.fits.hits).toBeGreaterThan(0);
  });

  it("a profile's caller cannot change what the caches hold", async () => {
    clearProfileCaches();
    const store = fakeStore(wells(), { leases });
    const a = await profileSubject(store, { kind: "well", api10: SUBJECT }, opts);
    const before = JSON.stringify(a);
    a.formations.forEach(x => { (x as { topTvdFt: unknown }).topTvdFt = null; });
    a.wells.length = 0;
    expect(JSON.stringify(await profileSubject(store, { kind: "well", api10: SUBJECT }, opts))).toBe(before);
  });
});
