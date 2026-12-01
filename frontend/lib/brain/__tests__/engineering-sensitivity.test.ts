import { beforeAll, describe, expect, it } from "vitest";
import { add, ctxFor, fails, leaseProduction, out, published, R } from "./engineering-fixtures";

beforeAll(() => { delete process.env.EIA_API_KEY; });
const sens = (calculation: string, o: Record<string, unknown> = {}) => ({ calculation, target: "", extra_ranges: [], requester_ranges: [], ...o });

describe("sensitivity_analysis", () => {
  it("tornado over the documented ranges of an OOIP, with the corner envelope equal to the volumetric envelope", async () => {
    const ctx = ctxFor("Test water saturation between 25% and 40%.");
    const a = published(ctx, 640, "acres", { low: 480, high: 800 }), h = published(ctx, 100, "ft", { low: 90, high: 110 }), phi = published(ctx, 0.10, "fraction"), sw = published(ctx, 30, "percent"), bo = published(ctx, 1.25, "rb/stb");
    const v = await out(ctx, "volumetric_oil_in_place", { subject: "Test unit", inputs: [{ name: "area", ...R(a.id) }, { name: "net_pay", ...R(h.id) }, { name: "porosity", ...R(phi.id) }, { name: "water_saturation", ...R(sw.id) }, { name: "fvf", ...R(bo.id) }], saturation_basis: "initial", requester_assumptions: [] });
    const N = (A: number, hh: number, s: number) => 7758 * A * hh * 0.1 * (1 - s) / 1.25;
    const r = await out(ctx, "sensitivity_analysis", sens(v.evidence));
    const t = r.calc.value.tornado;
    expect(t.map((x: { input: string }) => x.input)).toEqual(["area", "netPay"]);
    expect(t[0].outputAtLow).toBeCloseTo(N(480, 100, 0.3), 3);
    expect(t[1].outputAtHigh).toBeCloseTo(N(640, 110, 0.3), 3);
    expect(r.calc.value.envelope.low).toBeCloseTo(v.calc.value.low, 3);
    expect(r.calc.value.envelope.high).toBeCloseTo(v.calc.value.high, 3);
    expect(r.calc.value.notVaried).toEqual(["porosity", "waterSaturation", "fvf"]);
    expect(r.group).toBe("sensitivity"); expect(r.classification).toBe("in_place");
    // A requester-stated range adds an input; saturation swings the volume the other way.
    const q = await out(ctx, "sensitivity_analysis", sens(v.evidence, { requester_ranges: [{ input: "waterSaturation", low: 25, high: 40, unit: "percent", quote: "water saturation between 25% and 40%" }] }));
    const swRow = q.calc.value.tornado.find((x: { input: string }) => x.input === "waterSaturation");
    expect(swRow.outputAtHigh).toBeCloseTo(N(640, 100, 0.4), 3);
    expect(swRow.outputAtLow).toBeGreaterThan(swRow.outputAtHigh);
    expect(q.assumptions[0].basis).toBe("requester");
  });

  it("varies the price and the basin operating-cost range of an economic screening", async () => {
    const ctx = ctxFor("Screen at $70 oil and $3 gas.");
    const oil = Array.from({ length: 60 }, (_, t) => 3_000 * Math.exp(-0.015 * t));
    const p = leaseProduction(ctx, "2020-01", oil, "8A-1", oil.map(q => q * 0.8));
    const w = add(ctx, { tool: "list_field_wells", kind: "index", units: {}, data: { statuses: { oil: 4 }, wells: [] } });
    const econ = await out(ctx, "economic_screening", { subject: "Test lease", production_evidence: [p.id], producing_wells: { evidence: w.id, path: "statuses.oil" }, interest_type: "gross_8_8ths", county: "MIDLAND", field_name: "", assumptions: [],
      requester_assumptions: [{ name: "oilPriceUsdBbl", value: 70, unit: "USD/bbl", quote: "$70 oil" }, { name: "gasPriceUsdMcf", value: 3, unit: "USD/mcf", quote: "$3 gas" }] });
    const r = await out(ctx, "sensitivity_analysis", sens(econ.evidence));
    const by = (k: string) => r.calc.value.tornado.find((x: { input: string }) => x.input === k);
    expect(by("oilPriceUsdBbl").low).toBeCloseTo(52.5, 6);
    expect(by("oilPriceUsdBbl").outputAtLow).toBeLessThan(by("oilPriceUsdBbl").outputAtHigh);
    expect(by("loeUsdPerBoe").low).toBe(7.5);
    expect(by("loeUsdPerBoe").outputAtLow).toBeGreaterThan(by("loeUsdPerBoe").outputAtHigh);
    expect(r.calc.value.output.central).toBeCloseTo(econ.calc.value.scenarios.base.presentValueUsd, -1);
    expect(r.classification).toBe("economic_screening");
  });

  it("stops without any documented range, and refuses non-engineering evidence", async () => {
    const ctx = ctxFor();
    const phi = published(ctx, 0.1, "fraction"), so = published(ctx, 0.3, "fraction"), bo = published(ctx, 1.2, "rb/stb");
    const v = await out(ctx, "volumetric_oil_in_place", { subject: "x", inputs: [{ name: "porosity", ...R(phi.id) }, { name: "oil_saturation", ...R(so.id) }, { name: "fvf", ...R(bo.id) }], saturation_basis: "present", requester_assumptions: [] });
    const r = await out(ctx, "sensitivity_analysis", sens(v.evidence));
    expect(r.calc.status).toBe("stopped");
    expect(r.calc.missing[0]).toMatch(/documented low\/high for at least one input/);
    const range = add(ctx, { units: { lo: "fraction", hi: "fraction" }, data: { lo: 0.08, hi: 0.12 } });
    const x = await out(ctx, "sensitivity_analysis", sens(v.evidence, { extra_ranges: [{ input: "porosity", evidence: range.id, low_path: "lo", high_path: "hi" }] }));
    expect(x.calc.value.tornado[0].outputAtHigh).toBeCloseTo(7758 * 0.12 * 0.3 / 1.2, 6);
    expect(await fails(ctx, "sensitivity_analysis", sens(phi.id))).toMatch(/not an engineering result/);
  });
});
