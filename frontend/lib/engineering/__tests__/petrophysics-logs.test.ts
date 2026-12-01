import { describe, expect, it } from "vitest";
import type { Calc, Input, SourceRef } from "../evidence";
import { apparentDensityPorosity, archieVariableM, assignFormations, completionStatus, gammaRayIndex, hydrocarbonIntervals, indonesiaSaturation, lithologyFromLogs, netReservoirAndPay, neutronDensityPorosity, neutronPorosity, oilSaturation, separateVugPorosity, shaleVolume, simandouxSaturation, sonicPorosity, variableCementationExponent, type Endmember } from "../petrophysics-logs";

const pub: SourceRef = { kind: "published_study", citation: "Test study", locator: "Table 9" };
const log: SourceRef = { kind: "well_log", citation: "Test log", locator: "run 1" };
const q = (value: number, unit: Input["unit"], source: SourceRef = pub): Input => ({ value, unit, source });
const val = <T>(c: Calc<T>): T => { if (c.status !== "calculated") throw Error(c.reason); return c.value; };
const cut = (value: number) => ({ value, source: pub, basis: "test cutoff" });

describe("shale volume", () => {
  const g = { gr: q(60, "dimensionless", log), grClean: q(20, "dimensionless"), grShale: q(120, "dimensionless") }; // IGR 0.4
  it("computes IGR and each published model", () => {
    expect(val(gammaRayIndex(g))).toBeCloseTo(0.4, 9);
    expect(val(shaleVolume({ ...g, model: "linear" })).vsh).toBeCloseTo(0.4, 9);
    expect(val(shaleVolume({ ...g, model: "larionov_older" })).vsh).toBeCloseTo(0.33 * (2 ** 0.8 - 1), 9);
    expect(val(shaleVolume({ ...g, model: "larionov_tertiary" })).vsh).toBeCloseTo(0.083 * (2 ** 1.48 - 1), 9);
    expect(val(shaleVolume({ ...g, model: "clavier" })).vsh).toBeCloseTo(1.7 - Math.sqrt(3.38 - 1.21), 9);
    expect(val(shaleVolume({ ...g, model: "steiber" })).vsh).toBeCloseTo(0.4 / 2.2, 9);
  });
  it("clips and flags IGR outside 0–1; stops without baselines or model", () => {
    const r = shaleVolume({ ...g, gr: q(10, "dimensionless", log), model: "steiber" });
    expect(val(r).vsh).toBe(0);
    expect(r.status === "calculated" && r.flags[0]).toMatch(/below the clean baseline/);
    expect(shaleVolume({ gr: g.gr, model: "linear" })).toMatchObject({ status: "stopped", missing: ["clean-rock gamma-ray baseline", "shale gamma-ray baseline"] });
    expect(shaleVolume(g)).toMatchObject({ status: "stopped" });
    expect(gammaRayIndex({ ...g, grShale: q(10, "dimensionless") }).status).toBe("stopped");
  });
});

describe("porosity", () => {
  it("rescales a limestone-scaled neutron to dolomite with Table-9-style values, and refuses a basis mismatch", () => {
    // CNL limestone-scaled dolomite 4 pu, fluid 100 pu: 16 pu → (0.16 − 0.04)/(1 − 0.04) = 0.125
    const base = { reading: q(16, "pu", log), logBasis: "limestone" as const, valuesBasis: "limestone" as const, matrixNeutron: q(4, "pu"), fluidNeutron: q(100, "pu") };
    expect(val(neutronPorosity(base))).toBeCloseTo(0.125, 9);
    expect(neutronPorosity({ ...base, valuesBasis: "sandstone" }).status).toBe("stopped");
    expect(neutronPorosity({ reading: base.reading, logBasis: "limestone" })).toMatchObject({ status: "stopped" });
    expect(val(neutronPorosity({ reading: base.reading, logBasis: "limestone", onLogScale: true }))).toBeCloseTo(0.16, 9);
    expect(neutronPorosity({ reading: base.reading, onLogScale: true }).status).toBe("stopped");
  });
  it("gives negative apparent density porosity in anhydrite instead of stopping", () => {
    const r = apparentDensityPorosity({ matrixDensity: q(2.87, "g/cm3"), bulkDensity: q(2.95, "g/cm3", log), fluidDensity: q(1, "g/cm3") });
    expect(val(r)).toBeCloseTo(-0.08 / 1.87, 9);
    expect(r.status === "calculated" && r.flags[0]).toMatch(/anhydrite/);
  });
  it("averages neutron and density porosity on one matrix and classifies separation only with a tolerance", () => {
    const nd = (d: number, n: number, tol?: number) => neutronDensityPorosity({ densityPorosity: q(d, "fraction"), neutronPorosity: q(n, "fraction"), densityMatrix: "dolomite", neutronMatrix: "dolomite", method: "average", ...(tol !== undefined ? { separationTolerance: q(tol, "fraction") } : {}) });
    expect(val(nd(0.1, 0.14)).phi).toBeCloseTo(0.12, 9);
    expect(val(nd(0.1, 0.14)).indication).toBeNull();
    expect(val(nd(0.2, 0.1, 0.03)).indication).toBe("density_exceeds_neutron");
    expect(val(nd(0.1, 0.16, 0.03)).indication).toBe("neutron_exceeds_density");
    expect(val(neutronDensityPorosity({ densityPorosity: q(0.3, "fraction"), neutronPorosity: q(0.1, "fraction"), densityMatrix: "x", neutronMatrix: "x", method: "root_mean_square" })).phi).toBeCloseTo(Math.sqrt(0.05), 9);
    expect(neutronDensityPorosity({ densityPorosity: q(0.1, "fraction"), neutronPorosity: q(0.1, "fraction"), densityMatrix: "dolomite", neutronMatrix: "limestone", method: "average" }).status).toBe("stopped");
  });
  it("computes Wyllie and Raymer–Hunt–Gardner sonic porosity", () => {
    const s = (model: "wyllie" | "raymer_hunt_gardner", dt: number) => sonicPorosity({ model, transitTime: q(dt, "us/ft", log), matrixTransitTime: q(43.5, "us/ft"), fluidTransitTime: q(150, "us/ft") });
    expect(val(s("wyllie", 54.15))).toBeCloseTo(0.1, 9);
    // RHG: forward model at φ = 0.15 then invert.
    const dt = 1 / ((0.85 ** 2) / 43.5 + 0.15 / 150);
    expect(val(s("raymer_hunt_gardner", dt))).toBeCloseTo(0.15, 9);
    expect(val(s("raymer_hunt_gardner", 43.5))).toBeCloseTo(0, 9);
    expect(sonicPorosity({ model: "wyllie", transitTime: q(60, "us/ft") })).toMatchObject({ status: "stopped", missing: ["matrix transit time", "fluid transit time"] });
  });
});

describe("variable m and saturation models", () => {
  it("computes separate-vug porosity by the published form and m from the vug ratio", () => {
    const sv = separateVugPorosity({ coefficient: q(2.766e-4, "dimensionless"), exponentSlope: q(-0.1526, "dimensionless"), porosityFactor: q(141.5, "dimensionless"), transitTime: q(54, "us/ft", log), totalPorosity: q(0.1, "fraction") });
    expect(val(sv)).toBeCloseTo(2.766e-4 * 10 ** (-0.1526 * (54 - 14.15)), 15);
    expect(sv.status === "calculated" && sv.flags[0]).toMatch(/below 0.1 porosity percent/);
    expect(val(variableCementationExponent({ slope: q(2.14, "dimensionless"), intercept: q(1.76, "dimensionless"), vugRatio: q(0.25, "fraction") }))).toBeCloseTo(2.295, 9);
  });
  it("solves Archie with variable m in the calibration's no-a form, and requires a otherwise", () => {
    const base = { slope: q(2.14, "dimensionless"), intercept: q(1.76, "dimensionless"), vugRatio: q(0.2, "fraction"), n: q(2, "dimensionless"), rw: q(0.2, "ohm-m"), rt: q(50, "ohm-m", log), porosity: q(0.12, "fraction") };
    const m = 2.14 * 0.2 + 1.76;
    const r = val(archieVariableM({ ...base, equationHasNoA: true }));
    expect(r.m).toBeCloseTo(m, 9);
    expect(r.sw).toBeCloseTo(Math.sqrt(0.2 / (0.12 ** m * 50)), 9);
    expect(archieVariableM(base)).toMatchObject({ status: "stopped", missing: ["tortuosity factor a"] });
    expect(archieVariableM({ ...base, a: q(1, "dimensionless"), equationHasNoA: true }).status).toBe("stopped");
  });
  const sh = { a: q(1, "dimensionless"), m: q(2, "dimensionless"), n: q(2, "dimensionless"), rw: q(0.05, "ohm-m"), porosity: q(0.2, "fraction"), rsh: q(2, "ohm-m") };
  it("Simandoux and Indonesia reduce to Archie at Vsh = 0 and satisfy their equations otherwise", () => {
    const rt = q(5, "ohm-m", log), archie = Math.sqrt(0.05 / (0.04 * 5));
    expect(val(simandouxSaturation({ ...sh, rt, vshale: q(0, "fraction") })).sw).toBeCloseTo(archie, 9);
    expect(val(indonesiaSaturation({ ...sh, rt, vshale: q(0, "fraction") })).sw).toBeCloseTo(archie, 9);
    const sw = val(simandouxSaturation({ ...sh, rt, vshale: q(0.3, "fraction") })).sw;
    expect((0.04 / 0.05) * sw ** 2 + (0.3 / 2) * sw).toBeCloseTo(1 / 5, 9);
    const si = val(indonesiaSaturation({ ...sh, rt, vshale: q(0.3, "fraction") })).sw;
    expect((0.3 ** 0.85 / Math.sqrt(2) + 0.2 / Math.sqrt(0.05)) * si).toBeCloseTo(1 / Math.sqrt(5), 9);
    expect(sw).toBeLessThan(archie);
    expect(simandouxSaturation({ ...sh, rt })).toMatchObject({ status: "stopped", missing: ["shale volume Vsh"] });
  });
});

describe("oil saturation, net reservoir and pay, intervals", () => {
  const test = { kind: "test_recovered_oil" as const, description: "potential test 40 BOPD", source: { kind: "production_record" as const, citation: "W-2" }, topFt: 5015, baseFt: 5025 };
  it("reports oil saturation only with overlapping fluid evidence", () => {
    const sw = q(0.3, "fraction", { kind: "calculated", citation: "Archie" });
    expect(oilSaturation({ waterSaturation: sw })).toMatchObject({ status: "stopped" });
    expect(val(oilSaturation({ waterSaturation: sw, fluidEvidence: [test], topFt: 5000, baseFt: 5100 })).so).toBeCloseTo(0.7, 9);
    expect(oilSaturation({ waterSaturation: sw, fluidEvidence: [test], topFt: 6000, baseFt: 6100 }).status).toBe("stopped");
  });
  const samples = Array.from({ length: 40 }, (_, k) => { const d = 5000 + k; return { depthFt: d, porosity: d < 5010 ? 0 : d < 5030 ? 0.12 : 0.15, sw: d < 5010 ? null : d < 5030 ? 0.3 : 0.9, vshale: 0.1 }; });
  const intervals = samples.map(s => ({ topFt: s.depthFt - 0.5, baseFt: s.depthFt + 0.5, porosity: s.porosity, ...(s.sw !== null ? { sw: s.sw } : {}), source: log }));
  it("separates net reservoir from net pay; tight samples need no saturation", () => {
    const r = netReservoirAndPay(intervals, { porosityMin: cut(0.06), swMax: cut(0.5) });
    expect(val(r.netReservoir).netFt).toBe(30);
    expect(val(r.netPay)).toMatchObject({ grossFt: 40, netFt: 20, netToGross: 0.5 });
    expect(val(r.netPay).netSw).toBeCloseTo(0.3, 9);
    expect(netReservoirAndPay(intervals, { porosityMin: cut(0.06) }).netPay.status).toBe("stopped");
    expect(netReservoirAndPay(intervals, { swMax: cut(0.5) }).netReservoir.status).toBe("stopped");
  });
  it("finds contiguous intervals above a minimum thickness and attaches overlapping fluid evidence", () => {
    const r = val(hydrocarbonIntervals(samples, { porosityMin: cut(0.06), swMax: cut(0.5), minThickness: q(5, "ft"), fluidEvidence: [test] }));
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ topFt: 5009.5, baseFt: 5029.5, thicknessFt: 20, samples: 20 });
    expect(r[0].fluidEvidence[0]).toMatch(/40 BOPD/);
    expect(val(hydrocarbonIntervals(samples, { porosityMin: cut(0.06), swMax: cut(0.5), minThickness: q(25, "ft") }))).toHaveLength(0);
    expect(hydrocarbonIntervals(samples, { porosityMin: cut(0.06), swMax: cut(0.5) })).toMatchObject({ status: "stopped", missing: ["minimum interval thickness"] });
  });
});

describe("formations and completions", () => {
  const w2: SourceRef = { kind: "production_record", citation: "W-2" };
  it("assigns depths from tops and stops on conflicting picks", () => {
    const r = val(assignFormations([4400, 4500, 5000, 5900], [{ formation: "SAN ANDRES", depthFt: 4500, source: w2 }, { formation: "GLORIETA", depthFt: 5800, source: w2 }]));
    expect(r.assignments).toEqual([null, "SAN ANDRES", "SAN ANDRES", "GLORIETA"]);
    expect(r.zones[0]).toMatchObject({ topFt: 4500, baseFt: 5800 });
    expect(assignFormations([1], undefined).status).toBe("stopped");
    expect(assignFormations([1], [{ formation: "A", depthFt: 10, source: w2 }, { formation: "A", depthFt: 20, source: w2 }]).status).toBe("stopped");
  });
  it("classifies completed, partly completed and uncompleted intervals", () => {
    const r = val(completionStatus([{ topFt: 5000, baseFt: 5020 }, { topFt: 5040, baseFt: 5060 }, { topFt: 5100, baseFt: 5110 }], [{ topFt: 5000, baseFt: 5020, source: w2 }, { topFt: 5050, baseFt: 5070, source: w2 }]));
    expect(r.map(x => x.status)).toEqual(["completed", "partly_completed", "uncompleted"]);
    expect(r[1]).toMatchObject({ completedFt: 10, uncompletedFt: 10 });
    expect(completionStatus([{ topFt: 1, baseFt: 2 }], undefined).status).toBe("stopped");
    expect(val(completionStatus([{ topFt: 1, baseFt: 2 }], []))[0].status).toBe("uncompleted");
  });
});

describe("lithology mineral solution", () => {
  // Kerans-style end members: dolomite 2.87 g/cm3, 4 pu; anhydrite 2.95, −0.2 pu; fluid 1.0, 100 pu (limestone-scaled CNL).
  const dol: Endmember = { name: "dolomite", density: q(2.87, "g/cm3"), neutron: q(4, "pu") }, anh: Endmember = { name: "anhydrite", density: q(2.95, "g/cm3"), neutron: q(-0.2, "pu") };
  const fluid: Endmember = { name: "fluid", density: q(1, "g/cm3"), neutron: q(100, "pu") };
  const mix = (phi: number, vd: number, va: number) => ({ density: q(phi * 1 + vd * 2.87 + va * 2.95, "g/cm3", log), neutron: q(phi * 100 + vd * 4 + va * -0.2, "pu", log) });
  const basis = { log: "limestone" as const, values: "limestone" as const };
  it("recovers porosity and dolomite–anhydrite fractions from density–neutron", () => {
    const r = val(lithologyFromLogs({ readings: mix(0.1, 0.72, 0.18), minerals: [dol, anh], fluid, neutronBasis: basis }));
    expect(r.porosity).toBeCloseTo(0.1, 9);
    expect(r.fractions.find(f => f.label === "dolomite")!.fraction).toBeCloseTo(0.8, 9);
    expect(r).toMatchObject({ label: "dolomite", feasible: true, confidence: 1 });
    const a = val(lithologyFromLogs({ readings: mix(0.01, 0.1, 0.89), minerals: [dol, anh], fluid, neutronBasis: basis }));
    expect(a.label).toBe("anhydrite");
  });
  it("lowers confidence near a boundary when tolerances are supplied, and stops without end members or basis", () => {
    const r = val(lithologyFromLogs({ readings: mix(0.1, 0.46, 0.44), minerals: [dol, anh], fluid, neutronBasis: basis, tolerances: { density: q(0.02, "g/cm3"), neutron: q(1, "pu") } }));
    expect(r.confidence).toBeLessThan(1);
    expect(r.confidenceBasis).toMatch(/9 readings perturbed/);
    expect(lithologyFromLogs({ readings: mix(0.1, 0.8, 0.1), fluid, neutronBasis: basis }).status).toBe("stopped");
    expect(lithologyFromLogs({ readings: mix(0.1, 0.8, 0.1), minerals: [dol, anh], fluid, neutronBasis: { log: "sandstone", values: "limestone" } }).status).toBe("stopped");
  });
  it("uses PE as U = PE·ρ to resolve three minerals", () => {
    const calc: Endmember = { name: "calcite", density: q(2.71, "g/cm3"), neutron: q(0, "pu"), pe: q(5.08, "dimensionless") };
    const d2 = { ...dol, pe: q(3.14, "dimensionless") }, a2 = { ...anh, pe: q(5.05, "dimensionless") }, f2 = { ...fluid, pe: q(0.36, "dimensionless") };
    const [phi, vc, vd, va] = [0.1, 0.2, 0.6, 0.1];
    const rho = phi + vc * 2.71 + vd * 2.87 + va * 2.95, u = phi * 0.36 + vc * 5.08 * 2.71 + vd * 3.14 * 2.87 + va * 5.05 * 2.95;
    const r = val(lithologyFromLogs({ readings: { density: q(rho, "g/cm3", log), neutron: q(phi * 100 + vd * 4 - va * 0.2, "pu", log), pe: q(u / rho, "dimensionless", log) }, minerals: [calc, d2, a2], fluid: f2, neutronBasis: basis }));
    expect(r.porosity).toBeCloseTo(0.1, 9);
    expect(r.fractions.find(f => f.label === "dolomite")!.fraction).toBeCloseTo(0.6 / 0.9, 9);
  });
});
