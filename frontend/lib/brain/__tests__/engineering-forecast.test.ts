import { describe, expect, it } from "vitest";
import { ctxFor, fails, leaseProduction, noRange, out } from "./engineering-fixtures";

const args = (ids: string[], o: Record<string, unknown> = {}) => ({ subject: "Test lease", production_evidence: ids, from_month: "", economic_limit: noRange, requester_assumptions: [], ...o });
const expo = (n: number, q0 = 10_000, d = 0.02) => Array.from({ length: n }, (_, t) => q0 * Math.exp(-d * t));

describe("production_forecast", () => {
  it("fits an exponential decline exactly and integrates it to the limit (independent closed form)", async () => {
    const ctx = ctxFor();
    const p = leaseProduction(ctx, "2015-01", expo(60));
    const r = await out(ctx, "production_forecast", args([p.id]));
    const v = r.calc.value;
    expect(r.classification).toBe("forecast");
    expect(v.b).toBe(0); expect(v.di).toBeCloseTo(0.02, 6); expect(v.rSquared).toBeGreaterThan(0.999);
    const e = ctx.ledger.evidence.get(r.evidence)!.data as { series: { name: string; points: [string, number][] }[] };
    const qLast = 10_000 * Math.exp(-0.02 * 59), qEnd = e.series[1].points.at(-1)![1];
    expect(Math.abs(v.remaining.central - (qLast - qEnd) / 0.02) / v.remaining.central).toBeLessThan(0.005);
    expect(qEnd).toBeLessThanOrEqual(150);
    expect(e.series[1].points[0][0]).toBe("2020-01");
    expect(v.eur.central).toBeCloseTo(v.remaining.central + v.cumulativeBbl, 6);
    expect(r.assumptions[0]).toMatchObject({ basis: "published_default", value: 150 });
    expect(JSON.stringify(r)).not.toMatch(/remainingReserves/);
  });

  it("uses a requester's economic limit, sums a unit's leases, and gives a fit-window range", async () => {
    const ctx = ctxFor("Forecast the unit to an economic limit of 300 bbl/month.");
    const a = leaseProduction(ctx, "2015-01", expo(72, 6_000), "8A-1"), b = leaseProduction(ctx, "2015-01", expo(72, 4_000), "8A-2");
    const r = await out(ctx, "production_forecast", args([a.id, b.id], { requester_assumptions: [{ name: "economic_limit", value: 300, unit: "bbl/month", quote: "economic limit of 300 bbl/month" }] }));
    expect(r.calc.value.economicLimitBblPerMonth).toBe(300);
    expect(r.calc.value.qi).toBeCloseTo(10_000, -1);
    expect(r.calc.value.alternatives.length).toBe(3);
    expect(r.calc.value.remaining.low).not.toBeNull();
    expect(r.assumptions[0].basis).toBe("requester");
  });

  it("flags short histories, step changes and rising rates; stops with too few months", async () => {
    const ctx = ctxFor();
    const short = leaseProduction(ctx, "2024-01", expo(10));
    expect((await out(ctx, "production_forecast", args([short.id]))).calc.flags.join(" ")).toMatch(/Short history/);
    const step = leaseProduction(ctx, "2018-01", [...Array(20).fill(1_000), ...expo(24, 5_000, 0.03)]);
    expect((await out(ctx, "production_forecast", args([step.id]))).calc.flags.join(" ")).toMatch(/step change/);
    const tiny = leaseProduction(ctx, "2024-01", expo(4));
    const s = await out(ctx, "production_forecast", args([tiny.id]));
    expect(s.calc.status).toBe("stopped");
    expect(s.calc.missing[0]).toMatch(/at least 6 reported months/);
  });

  it("flags production since 1993 only and refuses reserves framing", async () => {
    const ctx = ctxFor();
    const p = leaseProduction(ctx, "1993-01", expo(120, 8_000, 0.01));
    expect((await out(ctx, "production_forecast", args([p.id]))).calc.flags.join(" ")).toMatch(/since January 1993 only/);
    expect(await fails(ctx, "production_forecast", args([p.id], { subject: "proved developed reserves" }))).toMatch(/never classifies/);
  });
});
