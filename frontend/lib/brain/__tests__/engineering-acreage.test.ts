import { describe, expect, it } from "vitest";
import { add, ctxFor, fails, noRange, offset, out, R, wellList } from "./engineering-fixtures";
import { reservesLanguage } from "../tools-engineering";
import { bufferedArea, convexHull, polygonArea, polygonPerimeter } from "../../engineering/acreage";

const LAT = 32.75, LNG = -102.65, S = 1320; // a 5 × 5 pattern on 40-acre spacing (1,320 ft)
const grid = (n = 5, status = "oil") => Array.from({ length: n * n }, (_, k) => { const x = (k % n) - (n - 1) / 2, y = Math.floor(k / n) - (n - 1) / 2; return { api10: `42165${String(10000 + k).padStart(5, "0")}`, ...offset(LAT, LNG, x * S, y * S), status }; });
const base = { subject: "Test San Andres unit", published_area: noRange, wells_evidence: [] as string[], api10s: [] as string[], include_statuses: [] as string[], drainage_radius: noRange, requester_assumptions: [] as unknown[] };

describe("acreage geometry (independent check)", () => {
  it("hull, area and perimeter of a square, and the exact buffered area", () => {
    const h = convexHull([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 5, y: 5 }, { x: 5, y: 0 }]);
    expect(h).toHaveLength(4);
    expect(polygonArea(h)).toBe(100); expect(polygonPerimeter(h)).toBe(40);
    expect(bufferedArea(100, 40, 1)).toBeCloseTo(100 + 40 + Math.PI, 12);
    // Two points: a stadium of length L and radius r.
    expect(polygonPerimeter(convexHull([{ x: 0, y: 0 }, { x: 3, y: 4 }]))).toBe(10);
  });
});

describe("reservoir_acreage", () => {
  it("builds the hull of a 40-acre pattern and grows it by half the well spacing; the result matches wells × spacing²", async () => {
    const ctx = ctxFor();
    const w = wellList(ctx, grid());
    const r = await out(ctx, "reservoir_acreage", { ...base, wells_evidence: [w.id] });
    expect(r.group).toBe("acreage"); expect(r.classification).toBe("in_place");
    const v = r.calc.value;
    const ft2 = (rad: number) => (4 * S) ** 2 + 16 * S * rad + Math.PI * rad * rad;
    expect(v.method).toBe("well_hull");
    expect(v.low).toBeCloseTo((4 * S) ** 2 / 43560, 0); // 640 acres enclosed
    expect(v.central).toBeCloseTo(ft2(S / 2) / 43560, 0); // ≈ 991 acres
    expect(v.high).toBeCloseTo(ft2(S) / 43560, 0);
    expect(v.hull.medianSpacingFt).toBe(S);
    expect(v.hull.countTimesSpacingAcres).toBe(1000);
    expect(Math.abs(v.central - 1000) / 1000).toBeLessThan(0.01);
    expect(r.assumptions[0]).toMatchObject({ name: "drainage radius", value: 660, unit: "ft", basis: "evidence" });
    expect(r.applicability.join(" ")).toMatch(/cannot follow a concave reservoir edge/);
    const e = ctx.ledger.evidence.get(r.evidence)!;
    expect(e.derivedFrom).toEqual([w.id]);
    expect(e.units["calc.value.central"]).toBe("acres");
  });

  it("excludes dry holes and permitted locations unless asked, and honours a status filter", async () => {
    const ctx = ctxFor();
    const far = { api10: "4216599999", ...offset(LAT, LNG, 20_000, 0), status: "dry" };
    const w = wellList(ctx, [...grid(), far]);
    const a = await out(ctx, "reservoir_acreage", { ...base, wells_evidence: [w.id] });
    expect(a.calc.value.hull.wellsUsed).toBe(25);
    const b = await out(ctx, "reservoir_acreage", { ...base, wells_evidence: [w.id], include_statuses: ["oil", "dry"] });
    expect(b.calc.value.hull.wellsUsed).toBe(26);
    expect(b.calc.value.central).toBeGreaterThan(a.calc.value.central);
  });

  it("flags a paged well list that does not cover the field", async () => {
    const ctx = ctxFor();
    const w = wellList(ctx, grid(), 60);
    const r = await out(ctx, "reservoir_acreage", { ...base, wells_evidence: [w.id] });
    expect(r.calc.flags.join(" ")).toMatch(/lists 25 of 60 wells/);
  });

  it("uses a published area as the result (square miles converted) and checks it against the hull", async () => {
    const ctx = ctxFor();
    const pub = add(ctx, { tool: "search_published_studies", units: { value: "mi2", low: "mi2", high: "mi2" }, data: { value: 1.5, low: null, high: null, unit: "mi2" } });
    const w = wellList(ctx, grid());
    const r = await out(ctx, "reservoir_acreage", { ...base, published_area: R(pub.id), wells_evidence: [w.id] });
    expect(r.calc.value.method).toBe("published_area");
    expect(r.calc.value.central).toBe(960);
    expect(r.calc.value.low).toBeNull();
    expect(r.calc.flags.join(" ")).toMatch(/converted from square miles/);
    expect(r.table.rows.map((x: unknown[]) => x[0])).toContain("Published area");
  });

  it("reads the registered DOE field area through search_published_studies", async () => {
    const ctx = ctxFor();
    const s = await out(ctx, "search_published_studies", { terms: "Seminole area", field_name: "", county: "" });
    const area = s.measurements.find((m: { measurement: string }) => m.measurement === "doe-seminole-field-area");
    const r = await out(ctx, "reservoir_acreage", { ...base, subject: "Seminole field", published_area: R(area.evidence) });
    expect(r.calc.value.central).toBe(23_700);
    expect(r.assumptions[0].source).toMatch(/DOE|Kuuskraa/);
  });

  it("stops and names what is missing: no area and no wells, or a single well without a radius", async () => {
    const ctx = ctxFor();
    const none = await out(ctx, "reservoir_acreage", base);
    expect(none.calc.status).toBe("stopped");
    expect(none.calc.missing[0]).toMatch(/published area .* or located wells/);
    const one = wellList(ctx, [grid()[0]]);
    const r = await out(ctx, "reservoir_acreage", { ...base, wells_evidence: [one.id] });
    expect(r.calc.status).toBe("stopped");
    expect(r.calc.missing[0]).toMatch(/drainage radius/);
  });

  it("accepts a drainage spacing only from evidence or the requester's own words", async () => {
    const ctx = ctxFor("Assess the unit; assume 20 acre spacing per well.");
    const w = wellList(ctx, grid());
    const r = await out(ctx, "reservoir_acreage", { ...base, wells_evidence: [w.id], requester_assumptions: [{ name: "drainage_radius", value: 20, unit: "acres", quote: "20 acre spacing" }] });
    expect(r.calc.value.hull.radiusFt).toBe(Math.round(Math.sqrt(20 * 43560) / 2));
    expect(r.assumptions[0].basis).toBe("requester");
    expect(await fails(ctx, "reservoir_acreage", { ...base, wells_evidence: [w.id], requester_assumptions: [{ name: "drainage_radius", value: 80, unit: "acres", quote: "80 acre spacing" }] })).toMatch(/not in the requester's question/);
  });

  it("refuses a regional map reading or comparison-only value as an area, and refuses reserves framing", async () => {
    const ctx = ctxFor();
    const map = add(ctx, { tool: "regional_geology", units: { value: "acres" }, data: { value: 5000 } });
    expect(await fails(ctx, "reservoir_acreage", { ...base, published_area: R(map.id) })).toMatch(/regional map reading/);
    const cmp = add(ctx, { units: { value: "acres" }, comparisonOnly: true, data: { value: 5000 } });
    expect(await fails(ctx, "reservoir_acreage", { ...base, published_area: R(cmp.id) })).toMatch(/comparison-only/);
    expect(await fails(ctx, "reservoir_acreage", { ...base, subject: "proved reserves area of the unit" })).toMatch(/never classifies an estimate as proved, probable or possible reserves/);
  });

  it("detects reserves wording but allows the standard disclaimers", () => {
    expect(reservesLanguage("Screening values from lease-level production, not certified reserves or an appraisal.")).toBeNull();
    expect(reservesLanguage("A technically recoverable resource for the stated process, not reserves: reserves need a defined development project, costs, prices and commerciality (SPE-PRMS).")).toBeNull();
    expect(reservesLanguage("Proved reserves of 2 MMbbl.")).toMatch(/Proved reserves/);
  });
});
