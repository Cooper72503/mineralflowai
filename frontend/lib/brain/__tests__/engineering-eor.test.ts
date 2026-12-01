import { describe, expect, it } from "vitest";
import { add, ctxFor, fails, out, published, R } from "./engineering-fixtures";

const args = (process: "waterflood" | "co2_eor", inputs: { name: string; evidence: string; path: string }[], o: Record<string, unknown> = {}) => ({ subject: "Test unit", process, target_name: "residual oil zone", inputs, requester_assumptions: [], ...o });

describe("eor_assessment", () => {
  it("screens Seminole's registered oil gravity and depth, leaving undocumented criteria undetermined rather than passed", async () => {
    const ctx = ctxFor();
    const s = await out(ctx, "search_published_studies", { terms: "Seminole gravity depth", field_name: "", county: "" });
    const m = (id: string) => s.measurements.find((x: { measurement: string }) => x.measurement === id).evidence;
    const r = await out(ctx, "eor_assessment", args("co2_eor", [{ name: "api_gravity", ...R(m("ri116-seminole-oil-gravity")) }, { name: "depth", ...R(m("ri116-seminole-sample-depth")) }]));
    const scr = r.calc.value.parts.screening.value;
    expect(scr.criteria.map((c: { status: string }) => c.status)).toEqual(["meets", "undetermined", "undetermined", "meets"]);
    expect(scr.overall).toBe("undetermined");
    expect(r.classification).toBe("screening");
    expect(r.calc.flags.join(" ")).toMatch(/Not assessed .*displacement — needs Soi and Sor/);
  });

  it("chains miscibility, displacement, sweep and incremental recovery for a target with its own oil in place", async () => {
    const ctx = ctxFor();
    const soi = published(ctx, 0.32, "fraction"), sor = published(ctx, 0.12, "fraction", { low: 0.10, high: 0.14 }), ev = published(ctx, 0.5, "fraction"), n = published(ctx, 100, "MMstb");
    const p = published(ctx, 2000, "psia"), mmp = published(ctx, 1300, "psia");
    const r = await out(ctx, "eor_assessment", args("co2_eor", [{ name: "soi", ...R(soi.id) }, { name: "sor", ...R(sor.id) }, { name: "volumetric_sweep", ...R(ev.id) }, { name: "target_oil", ...R(n.id) }, { name: "reservoir_pressure", ...R(p.id) }, { name: "mmp", ...R(mmp.id) }]));
    const v = r.calc.value;
    expect(v.parts.miscibility.value).toEqual({ miscible: true, marginPsi: 700 });
    expect(v.parts.displacement.value.central).toBeCloseTo(0.625, 9);
    expect(v.recoveryEfficiency.central).toBeCloseTo(0.3125, 9);
    expect(v.recoveryEfficiency.low).toBeCloseTo(0.5625 * 0.5, 9);
    expect(v.parts.incremental.value.central).toBeCloseTo(100e6 * 0.625 * 0.5, 0);
    expect(r.classification).toBe("technically_recoverable");
    expect((ctx.ledger.evidence.get(r.evidence)!.data as { recipe: { engine: string } }).recipe.engine).toBe("incremental_recovery");
  });

  it("reproduces DOE/NETL-2020/2627 CO2 utilization ratios (Exhibits 2-8/2-9, county totals) through the tool", async () => {
    const ctx = ctxFor();
    for (const [co2, unit, oil, pub] of [[86350, "Bcf", 10100, "8.5"], [132190, "Bcf", 12130, "10.9"], [4569, "MMt", 10100, "0.45"]] as const) {
      const c = published(ctx, co2, unit), o = published(ctx, oil, "MMbbl");
      const r = await out(ctx, "eor_assessment", args("co2_eor", [{ name: "purchased_co2", ...R(c.id) }, { name: "oil_recovered", ...R(o.id) }]));
      expect((r.calc.value.parts.utilization.value as number).toFixed(unit === "Bcf" ? 1 : 2)).toBe(pub);
    }
  });

  it("stops listing what it needs with no inputs, refuses map readings and reserves framing", async () => {
    const ctx = ctxFor();
    const r = await out(ctx, "eor_assessment", args("waterflood", []));
    expect(r.calc.status).toBe("stopped");
    expect(r.calc.missing[0]).toMatch(/displacement \(Soi and Sor/);
    const map = add(ctx, { tool: "regional_geology", units: { value: "ft" }, data: { value: 5000 } });
    expect(await fails(ctx, "eor_assessment", args("co2_eor", [{ name: "depth", ...R(map.id) }]))).toMatch(/regional map reading/);
    expect(await fails(ctx, "eor_assessment", args("co2_eor", [], { target_name: "probable reserves" }))).toMatch(/never classifies/);
  });
});
