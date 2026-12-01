import { describe, expect, it } from "vitest";
import { add, ctxFor, fails, out, published, R } from "./engineering-fixtures";

const logEval = (ctx: ReturnType<typeof ctxFor>, api10: string, top: number, base: number, net: number) =>
  add(ctx, { tool: "evaluate_log_interval", kind: "calculated", scope: { level: "well", subject: api10 }, units: { "interval.grossFt": "ft", "interval.topFt": "ft", "interval.baseFt": "ft", "netPay.netFt": "ft" }, data: { interval: { formation: "SAN ANDRES", topFt: top, baseFt: base, grossFt: base - top }, netPay: { netFt: net } } });
const args = (values: { kind: string; evidence: string; path: string }[], subject = "Test unit") => ({ subject, formation: "San Andres", values });

describe("reservoir_thickness", () => {
  it("averages one value per well with the 90% interval of the mean, the spread and net-to-gross; chains into volumetrics", async () => {
    const ctx = ctxFor();
    const nets = [100, 120, 90, 110, 130], grosses = [150, 160, 140, 155, 170];
    const ev = nets.map((n, k) => logEval(ctx, `421650000${k}`, 5000, 5000 + grosses[k], n));
    const r = await out(ctx, "reservoir_thickness", args(ev.flatMap(e => [{ kind: "net", evidence: e.id, path: "netPay.netFt" }, { kind: "gross", evidence: e.id, path: "interval.grossFt" }])));
    const net = r.calc.value.net;
    expect(net.n).toBe(5); expect(net.central).toBe(110);
    expect(net.sd).toBeCloseTo(Math.sqrt(250), 9);
    expect(net.low).toBeCloseTo(110 - 2.132 * Math.sqrt(250) / Math.sqrt(5), 9);
    expect(net.min).toBe(90); expect(net.max).toBe(130); expect(net.pct10).toBeCloseTo(94, 9);
    expect(r.calc.value.netToGross.n).toBe(5);
    expect(r.group).toBe("thickness");
    const phi = published(ctx, 0.1, "fraction"), sw = published(ctx, 0.3, "fraction"), bo = published(ctx, 1.25, "rb/stb"), a = published(ctx, 640, "acres");
    const v = await out(ctx, "volumetric_oil_in_place", { subject: "Test unit", inputs: [{ name: "area", ...R(a.id) }, { name: "net_pay", evidence: r.evidence, path: "calc.value.net.central" }, { name: "porosity", ...R(phi.id) }, { name: "water_saturation", ...R(sw.id) }, { name: "fvf", ...R(bo.id) }], saturation_basis: "initial", requester_assumptions: [] });
    expect(v.calc.value.low).toBeCloseTo(7758 * 640 * net.low * 0.1 * 0.7 / 1.25, 3);
  });

  it("sums non-overlapping log intervals of one well, refuses overlapping ones, and never takes net pay from a map", async () => {
    const ctx = ctxFor();
    const upper = logEval(ctx, "4216500001", 5000, 5100, 40), lower = logEval(ctx, "4216500001", 5100, 5250, 60), overlap = logEval(ctx, "4216500001", 5050, 5150, 30);
    const r = await out(ctx, "reservoir_thickness", args([{ kind: "net", evidence: upper.id, path: "netPay.netFt" }, { kind: "net", evidence: lower.id, path: "netPay.netFt" }]));
    expect(r.calc.value.net.central).toBe(100);
    expect(await fails(ctx, "reservoir_thickness", args([{ kind: "net", evidence: upper.id, path: "netPay.netFt" }, { kind: "net", evidence: overlap.id, path: "netPay.netFt" }]))).toMatch(/do not overlap/);
    const map = add(ctx, { tool: "regional_geology", scope: { level: "regional", subject: "map" }, units: { "thickness.thicknessFt": "ft" }, data: { thickness: { thicknessFt: 300 } } });
    expect(await fails(ctx, "reservoir_thickness", args([{ kind: "net", evidence: map.id, path: "thickness.thicknessFt" }]))).toMatch(/regional map reading/);
    const g = await out(ctx, "reservoir_thickness", args([{ kind: "gross", evidence: map.id, path: "thickness.thicknessFt" }]));
    expect(g.calc.flags.join(" ")).toMatch(/regional map reading at one location/);
  });

  it("stops with no values and refuses reserves framing", async () => {
    const ctx = ctxFor();
    expect((await out(ctx, "reservoir_thickness", args([]))).calc.status).toBe("stopped");
    expect(await fails(ctx, "reservoir_thickness", args([], "3P reserves interval"))).toMatch(/never classifies/);
  });
});
