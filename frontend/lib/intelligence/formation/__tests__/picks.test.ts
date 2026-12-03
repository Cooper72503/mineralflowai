import { describe, expect, it } from "vitest";
import type { BulkCompletion, BulkFormationTop } from "../../../geology/discovery/trrc-bulk-completions";
import type { BulkWellbore } from "../../../geology/bulk/full-wellbore";
import type { WellLocation } from "../../../geology/bulk/store";
import type { DatumShiftFit } from "../../../geology/regional/datum-shift";
import { AGREEMENT_TOLERANCE_FT, basePicksOf, bestLocation, datumClassOf, filingOrder, observationsOf, reconcileWell } from "../picks";

const API = "4232900001";
let row = 0;
const top = (name: string, tvdFt: number | null, o: Partial<BulkFormationTop> = {}): BulkFormationTop => ({ row: ++row, name, tvdFt, mdFt: null, encountered: true, remark: "", isolated: null, ...o });
const packet = (packetId: string, formations: BulkFormationTop[], o: Partial<BulkCompletion> = {}): BulkCompletion => ({
  status: "Approved", trackingNo: packetId, packetId, submittedOn: "2022-01-01", approvedOn: "2022-02-01", api10: API, district: "08", county: "329", fieldNo: "85279200", fieldName: "SPRABERRY (TREND AREA)",
  leaseNo: "1", wellNo: "1", purpose: null, wellboreProfile: "vertical", spudOn: "2021-10-01", completedOn: "2021-12-01", form: "W-2", elevationFt: 2800, elevationDatum: "GL", mdFt: 10000, tvdFt: 10000,
  formations, problems: [], ...o,
});
const wellbore = (o: Partial<BulkWellbore> = {}): BulkWellbore => ({
  api10: API, county: "329", totalDepthFt: 10000, originalCompletionDate: null, plugDate: null, elevations: [], formations: [], completions: [], plugging: null,
  source: { dataset: "TRRC Full Wellbore (dbf900)", file: "dbf900", sha256: "x", asOf: "2026-11-24" }, plugged: false, leases: [], location: null, plugs: [], ...o,
}) as BulkWellbore;
const fwFiling = (filedOn: string, formations: { name: string; depthFt: number }[], o: Record<string, unknown> = {}) =>
  ({ date: filedOn, fieldNo: null, leaseNo: null, wellType: "OIL", perforations: [], potential: null, district: "08", wellNo: "1", filedOn, plugBackFt: null, elevationFt: 2810, elevationDatum: "KB", formations, ...o }) as BulkWellbore["completions"][number];
const here = { lat: 32.0, lng: -102.0, source: "test" };

describe("observationsOf", () => {
  it("normalises every recognised top row and leaves out base picks, unknown names and zero depths", () => {
    const obs = observationsOf(API, [packet("P1", [top("SPRABERRY", 7000), top("BASE SPRABERRY", 7900), top("VILLAGE BEND", 5000), top("DEAN", 0), top("WOLFCAMP", 9000, { remark: "H2S" })])], null);
    expect(obs.map(o => [o.formation, o.depthFt, o.depthKind, o.dataset])).toEqual([["Spraberry", 7000, "tvd", "completions"], ["Wolfcamp", 9000, "tvd", "completions"]]);
    expect(obs[0].elevationDatum).toBe("GL");
    expect(obs[1].flags.length).toBeGreaterThan(0);
  });
  it("reads Full Wellbore filings and its unattached formation records once", () => {
    const wb = wellbore({ completions: [fwFiling("2019-05-01", [{ name: "SPRABERRY", depthFt: 7010 }])], formations: [{ name: "SPRABERRY", depthFt: 7010, date: "2019-05-01" }, { name: "DEAN", depthFt: 8000, date: "2019-05-01" }] });
    const obs = observationsOf(API, [], wb);
    expect(obs.map(o => [o.formation, o.depthFt, o.depthKind, o.elevationFt])).toEqual([["Spraberry", 7010, "as_filed", 2810], ["Dean", 8000, "as_filed", null]]);
  });
});

describe("reconcileWell (R1–R4)", () => {
  it("R1: within a filing the unit's own name outranks an interpretive name, then the shallowest wins", () => {
    const obs = observationsOf(API, [packet("P1", [top("LOWER SPRABERRY", 7600), top("SPRABERRY", 7100), top("SPRABERRY", 7050)])], null);
    const w = reconcileWell(API, obs, here);
    const s = w.picks.find(p => p.formation === "Spraberry")!;
    expect(s.depthFt).toBe(7050);
    expect(s.agreement.status).toBe("single");
  });

  it("R2: a filing with an elevation first, then a packet over Full Wellbore, then approved, then latest", () => {
    const noElev = packet("P0", [top("SPRABERRY", 6990)], { elevationFt: null, approvedOn: "2024-01-01" });
    const older = packet("P1", [top("SPRABERRY", 7000)], { approvedOn: "2021-01-01" });
    const newer = packet("P2", [top("SPRABERRY", 7020)], { approvedOn: "2023-01-01" });
    const submitted = packet("P3", [top("SPRABERRY", 7030)], { status: "Submitted", approvedOn: null, submittedOn: "2025-01-01" });
    const wb = wellbore({ completions: [fwFiling("2026-01-01", [{ name: "SPRABERRY", depthFt: 7040 }])] });
    const w = reconcileWell(API, observationsOf(API, [noElev, older, newer, submitted], wb), here);
    const s = w.picks.find(p => p.formation === "Spraberry")!;
    expect(s.ref).toBe("W-2 packet P2");
    expect(s.subseaFt).toBe(2800 - 7020);
    expect(s.agreement).toEqual({ status: "consistent", filings: 5, spreadFt: 50, toleranceFt: AGREEMENT_TOLERANCE_FT });
    const sorted = observationsOf(API, [noElev, older, newer, submitted], wb).sort(filingOrder).map(o => o.ref);
    expect(sorted).toEqual(["W-2 packet P2", "W-2 packet P1", "W-2 packet P3", "Full Wellbore filing of 2026-01-01", "W-2 packet P0"]);
  });

  it("R3: filings more than 50 ft apart are a conflict; every distinct depth is kept, none resolved", () => {
    const a = packet("P1", [top("DEAN", 8000)], { approvedOn: "2023-01-01" });
    const b = packet("P2", [top("DEAN", 8300)], { approvedOn: "2022-01-01" });
    const c = packet("P3", [top("DEAN", 8320)], { approvedOn: "2021-01-01" });
    const d = packet("P4", [top("DEAN", 8030)], { approvedOn: "2020-12-01" });
    const s = reconcileWell(API, observationsOf(API, [a, b, c, d], null), here).picks[0];
    expect(s.depthFt).toBe(8000);
    expect(s.agreement.status).toBe("conflict");
    expect(s.agreement.spreadFt).toBe(320);
    expect(s.alternatives.map(x => x.depthFt)).toEqual([8300]);
  });

  it("R4: only the unit's own name with an elevation and a location is surface control; the rest say why", () => {
    const w = reconcileWell(API, observationsOf(API, [packet("P1", [top("SPRABERRY", 7000), top("LOWER SPRABERRY", 7600), top("WOLFCAMP B", 9400), top("DEAN", 8000)])], null), here);
    const by = Object.fromEntries(w.picks.map(p => [p.formation, p]));
    expect(by.Spraberry.control).toBe(true);
    expect(by.Dean.control).toBe(true);
    expect(by["Lower Spraberry"].control).toBe(true);
    const interp = reconcileWell(API, observationsOf(API, [packet("P1", [top("HOLT", 5000)])], null), here).picks[0];
    expect([interp.formation, interp.match, interp.control]).toEqual(["San Andres", "interpretive", false]);
    expect(interp.notControl).toContain("interpretive name");
    const noLoc = reconcileWell(API, observationsOf(API, [packet("P1", [top("SPRABERRY", 7000)])], null), null).picks[0];
    expect(noLoc.control).toBe(false);
    expect(noLoc.notControl).toBe("well location unknown");
    const noElev = reconcileWell(API, observationsOf(API, [packet("P1", [top("SPRABERRY", 7000)], { elevationFt: null })], null), here).picks[0];
    expect(noElev.notControl).toBe("no elevation filed");
    expect(noElev.subseaFt).toBeNull();
  });

  it("keeps rows marked not encountered apart, never as a top, and reports failed filing checks", () => {
    const w = reconcileWell(API, observationsOf(API, [packet("P1", [top("ELLENBURGER", 12000, { encountered: false }), top("WOLFCAMP", 10500, { mdFt: 10200 })])], null), here);
    expect(w.notEncountered).toEqual([{ formation: "Ellenburger", filedName: "ELLENBURGER", depthFt: 12000, ref: "W-2 packet P1" }]);
    expect(w.picks.map(p => p.formation)).toEqual(["Wolfcamp"]);
    expect(w.picks[0].checks).toEqual(["top 10500 ft is below the filed total depth 10000 ft", "MD 10200 ft is shallower than TVD 10500 ft"]);
    expect(w.tdFt).toBe(10000);
  });

  it("carries the datum class of the reference filing", () => {
    expect(datumClassOf("GL")).toBe("ground");
    expect(datumClassOf("RKB")).toBe("rig");
    expect(datumClassOf("unknown")).toBe("unknown");
    const p = reconcileWell(API, observationsOf(API, [packet("P1", [top("SPRABERRY", 7000)], { elevationDatum: "RKB" })], null), here).picks[0];
    expect(p.datumClass).toBe("rig");
  });
});

describe("bestLocation", () => {
  const layer: WellLocation = { api10: API, lat: 32.1, lng: -102.1, datum: "NAD83", conversion: "as filed", symnum: null, reliab: null, bottoms: [], source: { file: "well329.zip", sha256: "x" } };
  const shift: DatumShiftFit = { method: "test", source: "test", degree: 0, origin: [-102, 32], extent: [-103, 31, -101, 33], dLat: [0.0001], dLng: [-0.0002], points: 10, residualM: { rms: 0.93, p95: 1.5, max: 2 } };
  it("takes the county well layer, then Full Wellbore, then filed NAD83/WGS84, then shifted NAD27", () => {
    const wb = wellbore({ location: { lat: 32.2, lng: -102.2, datum: "WGS84", verified: true } });
    const n83 = packet("P1", [], { lat: 32.3, lng: -102.3, latLongDatum: "NAD83" });
    const n27 = packet("P2", [], { lat: 32.4, lng: -102.4, latLongDatum: "NAD27" });
    expect(bestLocation(layer, wb, [n83], shift)?.lat).toBe(32.1);
    expect(bestLocation(null, wb, [n83], shift)?.lat).toBe(32.2);
    expect(bestLocation(null, null, [n27, n83], shift)?.lat).toBe(32.3);
    const shifted = bestLocation(null, null, [n27], shift)!;
    expect(shifted.lat).toBeCloseTo(32.4001, 6);
    expect(shifted.lng).toBeCloseTo(-102.4002, 6);
    expect(shifted.source).toContain("NAD27, shifted to NAD83");
  });
  it("refuses NAD27 without a fitted shift or outside its extent", () => {
    const n27 = packet("P2", [], { lat: 32.4, lng: -102.4, latLongDatum: "NAD27" });
    expect(bestLocation(null, null, [n27], null)).toBeNull();
    expect(bestLocation(null, null, [packet("P3", [], { lat: 35, lng: -97, latLongDatum: "NAD27" })], shift)).toBeNull();
  });
});

describe("basePicksOf", () => {
  it("returns one base per unit from the reference filing (elevation, packet, latest), shallowest within it", () => {
    const a = packet("P1", [top("SPRABERRY", 7000), top("BASE SPRABERRY", 7900), top("BASE SPRABERRY", 7950)], { approvedOn: "2021-01-01" });
    const b = packet("P2", [top("BASE SPRABERRY", 7920)], { approvedOn: "2023-01-01" });
    const c = packet("P3", [top("BASE SPRABERRY", 7800)], { approvedOn: "2024-01-01", elevationFt: null });
    expect(basePicksOf([a, b, c], null)).toEqual([{ formation: "Spraberry", depthFt: 7920, ref: "W-2 packet P2", filedName: "BASE SPRABERRY" }]);
    expect(basePicksOf([packet("P4", [top("BASE SPRABERRY", 7900, { encountered: false })])], null)).toEqual([]);
  });
});
