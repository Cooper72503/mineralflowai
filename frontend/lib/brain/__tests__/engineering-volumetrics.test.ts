import { describe, expect, it } from "vitest";
import { add, ctxFor, fails, noRange, offset, out, published, R, wellList } from "./engineering-fixtures";
import { GAINES_ROZ_PARTITIONS, ROZ_SOURCE } from "../../geology/san-andres-roz";

const vol = (subject: string, inputs: { name: string; evidence: string; path: string }[], saturation_basis: "initial" | "present", requester_assumptions: unknown[] = []) => ({ subject, inputs, saturation_basis, requester_assumptions });
const doeLabel = `${ROZ_SOURCE.report} (test transcription)`;

describe("volumetric_oil_in_place — validation against DOE/NETL-2020/2627 (Gaines County ROZ)", () => {
  it("reproduces every published oil-in-place-per-acre-foot figure from the study's own inputs, through the Brain tool", async () => {
    const ctx = ctxFor();
    let checked = 0;
    for (const p of GAINES_ROZ_PARTITIONS) for (const [label, u] of [["ROZ 1 higher", p.roz1.higher], ["ROZ 1 lower", p.roz1.lower], ["ROZ 2 higher", p.roz2.higher], ["ROZ 2 lower", p.roz2.lower]] as const) {
      const where = { label: doeLabel, level: "regional" as const, subject: `Partition #${p.id} ${label}` };
      const phi = published(ctx, u.porosity, "fraction", where), so = published(ctx, u.oilSaturation, "fraction", where), bo = published(ctx, u.fvf, "rb/stb", where);
      const r = await out(ctx, "volumetric_oil_in_place", vol(`Partition #${p.id} ${label}`, [{ name: "porosity", ...R(phi.id) }, { name: "oil_saturation", ...R(so.id) }, { name: "fvf", ...R(bo.id) }], "present"));
      expect(r.calc.quantity).toBe("oil in place per acre-foot at the measured saturation");
      expect(Math.abs(r.calc.value.central - u.oipBblPerAcreFt)).toBeLessThan(1.5);
      expect(r.calc.flags.join(" ")).toMatch(/regional analog/);
      checked++;
    }
    expect(checked).toBe(20);
  });

  it("reads the DOE partition figures straight from the ROZ context evidence (units from the published definitions) and flags them as analogs", async () => {
    const ctx = ctxFor();
    const s = await out(ctx, "search_published_studies", { terms: "zzzz", field_name: "SEMINOLE (SAN ANDRES)", county: "GAINES" });
    const id = s.rozContext.evidence;
    const r = await out(ctx, "volumetric_oil_in_place", vol("Partition 3 upper ROZ, higher quality", [{ name: "porosity", evidence: id, path: "partition.roz1.higher.porosity" }, { name: "oil_saturation", evidence: id, path: "partition.roz1.higher.oilSaturation" }, { name: "fvf", evidence: id, path: "partition.roz1.higher.fvf" }], "present"));
    expect(Math.abs(r.calc.value.central - GAINES_ROZ_PARTITIONS[2].roz1.higher.oipBblPerAcreFt)).toBeLessThan(1.5);
    expect(r.assumptions.every((a: { basis: string }) => a.basis === "evidence")).toBe(true);
  });
});

describe("volumetric_oil_in_place — full volume from area and thickness evidence", () => {
  it("chains the acreage result (its low/high read automatically) with net pay, porosity, saturation and FVF", async () => {
    const ctx = ctxFor();
    const S = 1320, grid = Array.from({ length: 25 }, (_, k) => ({ api10: `42165${String(20000 + k)}`, ...offset(32.7, -102.6, ((k % 5) - 2) * S, (Math.floor(k / 5) - 2) * S), status: "oil" }));
    const a = await out(ctx, "reservoir_acreage", { subject: "Test unit", published_area: noRange, wells_evidence: [wellList(ctx, grid).id], api10s: [], include_statuses: [], drainage_radius: noRange, requester_assumptions: [] });
    const h = published(ctx, 100, "ft", { low: 80, high: 120 }), phi = published(ctx, 12, "percent"), sw = published(ctx, 0.3, "fraction"), bo = published(ctx, 1.25, "rb/stb");
    const r = await out(ctx, "volumetric_oil_in_place", vol("Test unit", [{ name: "area", evidence: a.evidence, path: "calc.value.central" }, { name: "net_pay", ...R(h.id) }, { name: "porosity", ...R(phi.id) }, { name: "water_saturation", ...R(sw.id) }, { name: "fvf", ...R(bo.id) }], "initial"));
    const A = a.calc.value;
    const N = (area: number, net: number) => 7758 * area * net * 0.12 * 0.7 / 1.25;
    expect(r.calc.quantity).toBe("original oil in place");
    expect(r.calc.value.central).toBeCloseTo(N(A.central, 100), 0);
    expect(r.calc.value.low).toBeCloseTo(N(A.low, 80), 0);
    expect(r.calc.value.high).toBeCloseTo(N(A.high, 120), 0);
    expect(r.calc.value.hcpvRb.central).toBeCloseTo(N(A.central, 100) * 1.25, 0);
    expect(r.calc.value.perAcreFt.central).toBeCloseTo(7758 * 0.12 * 0.7 / 1.25, 6);
    expect(r.classification).toBe("in_place");
    expect(r.table.rows[0][0]).toBe("original oil in place");
    const e = ctx.ledger.evidence.get(r.evidence)!;
    expect(e.derivedFrom).toContain(a.evidence);
    expect(e.units["calc.value.mmstb.central"]).toBe("MMstb");
    expect((e.data as { recipe: { engine: string } }).recipe.engine).toBe("oil_in_place");
  });

  it("stops and lists what is missing rather than assume an FVF (Seminole ROZ published values)", async () => {
    const ctx = ctxFor();
    const s = await out(ctx, "search_published_studies", { terms: "Seminole net pay porosity saturation", field_name: "", county: "" });
    const m = (id: string) => s.measurements.find((x: { measurement: string }) => x.measurement === id).evidence;
    const r = await out(ctx, "volumetric_oil_in_place", vol("Seminole field upper ROZ", [{ name: "net_pay", ...R(m("doe-seminole-roz-net-pay")) }, { name: "porosity", ...R(m("doe-seminole-roz-porosity")) }, { name: "oil_saturation", ...R(m("doe-seminole-roz-oil-saturation")) }], "present"));
    expect(r.calc.status).toBe("stopped");
    expect(r.calc.missing).toEqual(["reservoir area (acres)", "oil formation volume factor (rb/stb)"]);
    // The published ROZ saturation is a present-day one; calling it initial is refused.
    expect(await fails(ctx, "volumetric_oil_in_place", vol("Seminole field upper ROZ", [{ name: "oil_saturation", ...R(m("doe-seminole-roz-oil-saturation")) }], "initial"))).toMatch(/present-day saturation in its source/);
  });

  it("refuses regional map readings, comparison-only values and wrong units; refuses reserves framing", async () => {
    const ctx = ctxFor();
    const map = add(ctx, { tool: "regional_geology", units: { "thickness.thicknessFt": "ft" }, data: { thickness: { thicknessFt: 300 } } });
    expect(await fails(ctx, "volumetric_oil_in_place", vol("x", [{ name: "net_pay", evidence: map.id, path: "thickness.thicknessFt" }], "initial"))).toMatch(/regional map reading/);
    const ooip = published(ctx, 1100, "Mstb", { comparisonOnly: true });
    expect(await fails(ctx, "volumetric_oil_in_place", vol("x", [{ name: "area", ...R(ooip.id) }], "initial"))).toMatch(/is in Mstb|comparison-only/);
    const phi = published(ctx, 0.12, "ft");
    expect(await fails(ctx, "volumetric_oil_in_place", vol("x", [{ name: "porosity", ...R(phi.id) }], "initial"))).toMatch(/porosity needs fraction or percent/);
    expect(await fails(ctx, "volumetric_oil_in_place", vol("Probable reserves", [], "initial"))).toMatch(/never classifies/);
  });
});
