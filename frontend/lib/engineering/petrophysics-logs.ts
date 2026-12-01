/**
 * Log petrophysics beyond density porosity and clean Archie: shale volume,
 * neutron, neutron–density and sonic porosity, mineral (lithology) solution,
 * variable-m and shaly-formation saturation, oil saturation only with fluid
 * evidence, net reservoir versus net pay, contiguous hydrocarbon-bearing
 * intervals, formation assignment from tops and completion status against
 * perforations.
 *
 * Same conventions as petrophysics.ts: every parameter is an evidence-carrying
 * Input; a missing or invalid one STOPS the calculation and names it. A named
 * model's own published constants (Larionov's 0.083 and 3.7, the Indonesia
 * exponent 1 − Vsh/2) are part of that model's equation and are cited with it.
 * No calibration parameter, cutoff, tolerance or thickness is defaulted.
 */
import { asFraction, inUnit, stopped, used, type Calc, type Input, type SourceRef, type UsedInput } from "./evidence";
import { netPay, type Cutoff, type NetPay, type PayInterval } from "./petrophysics";

const ok = <T>(quantity: string, value: T, unit: string, equation: string, method: string, inputs: UsedInput[], flags: string[]): Calc<T> =>
  ({ status: "calculated", quantity, value, unit, equation, method, inputs, flags });
const absent = (i: object, names: Record<string, string>) => Object.keys(names).filter(k => (i as Record<string, unknown>)[k] == null).map(k => names[k]);

// 1 ─ Gamma-ray index and shale volume ─────────────────────────────────────

export type ShaleModel = "linear" | "larionov_older" | "larionov_tertiary" | "clavier" | "steiber";
export const SHALE_MODELS: Record<ShaleModel, { name: string; equation: string; reference: string; f: (igr: number) => number }> = {
  linear: { name: "Linear gamma-ray index", equation: "Vsh = IGR", reference: "Gamma-ray index used directly as shale volume (an upper bound on the non-linear models)", f: x => x },
  larionov_older: { name: "Larionov, older (pre-Tertiary, consolidated) rocks", equation: "Vsh = 0.33·(2^(2·IGR) − 1)", reference: "Larionov (1969), Borehole Radiometry, Nedra, Moscow", f: x => 0.33 * (2 ** (2 * x) - 1) },
  larionov_tertiary: { name: "Larionov, Tertiary (unconsolidated) rocks", equation: "Vsh = 0.083·(2^(3.7·IGR) − 1)", reference: "Larionov (1969), Borehole Radiometry, Nedra, Moscow", f: x => 0.083 * (2 ** (3.7 * x) - 1) },
  clavier: { name: "Clavier", equation: "Vsh = 1.7 − √(3.38 − (IGR + 0.7)²)", reference: "Clavier, Hoyle and Meunier (1971), Journal of Petroleum Technology 23(6)", f: x => 1.7 - Math.sqrt(3.38 - (x + 0.7) ** 2) },
  steiber: { name: "Steiber", equation: "Vsh = IGR / (3 − 2·IGR)", reference: "Steiber (1970), SPE 2961", f: x => x / (3 - 2 * x) },
};
const IGR_EQ = "IGR = (GR − GRclean) / (GRshale − GRclean)";

/** Gamma-ray index; the clean and shale baselines are inputs (picked on this log or from evidence), never assumed. */
export function gammaRayIndex(i: { gr?: Input; grClean?: Input; grShale?: Input }): Calc {
  const missing = absent(i, { gr: "gamma-ray reading", grClean: "clean-rock gamma-ray baseline", grShale: "shale gamma-ray baseline" });
  const invalid: string[] = [];
  const gr = inUnit("gamma ray", i.gr, "dimensionless", invalid, [0, 2000]), c = inUnit("clean baseline", i.grClean, "dimensionless", invalid, [0, 2000]), s = inUnit("shale baseline", i.grShale, "dimensionless", invalid, [0, 2000]);
  if (c !== null && s !== null && !(s > c)) invalid.push(`shale baseline ${s} must exceed the clean baseline ${c}`);
  if (missing.length || invalid.length || gr === null || c === null || s === null) return stopped("gamma-ray index", IGR_EQ, missing, invalid);
  return ok("gamma-ray index", (gr - c) / (s - c), "fraction", IGR_EQ, "Linear gamma-ray index (API units)",
    [used("gamma ray", "GR", i.gr!), used("clean baseline", "GRclean", i.grClean!), used("shale baseline", "GRshale", i.grShale!)], []);
}

/** Shale volume from the gamma-ray index by a named model. IGR outside 0–1 is clipped for Vsh and flagged. */
export function shaleVolume(i: { model?: ShaleModel; gr?: Input; grClean?: Input; grShale?: Input }): Calc<{ igr: number; vsh: number }> {
  const m = i.model ? SHALE_MODELS[i.model] : undefined;
  const g = gammaRayIndex(i);
  const eq = `${IGR_EQ};  ${m?.equation ?? "Vsh = f(IGR)"}`;
  if (!i.model || !m) return stopped("shale volume", eq, [...(i.model ? [] : ["shale-volume model (linear, larionov_older, larionov_tertiary, clavier or steiber)"]), ...(g.status === "stopped" ? g.missing : [])], [...(i.model && !m ? [`unknown shale model ${i.model}`] : []), ...(g.status === "stopped" ? g.invalid : [])]);
  if (g.status === "stopped") return stopped("shale volume", eq, g.missing, g.invalid);
  const flags: string[] = [];
  const x = Math.max(0, Math.min(1, g.value));
  if (g.value < 0) flags.push(`GR is below the clean baseline (IGR ${g.value.toFixed(3)}); Vsh set to 0.`);
  if (g.value > 1) flags.push(`GR is above the shale baseline (IGR ${g.value.toFixed(3)}); Vsh set to 1.`);
  flags.push("Gamma ray responds to potassium, uranium and thorium, not to shale as such: uranium in carbonates or feldspar in sands raises it without shale. A uranium-free (spectral) gamma ray avoids the uranium effect.");
  return ok("shale volume", { igr: g.value, vsh: Math.max(0, Math.min(1, m.f(x))) }, "fraction", eq, `${m.name} — ${m.reference}`, g.inputs, flags);
}

// 2 ─ Porosity: neutron (with matrix basis), density (apparent), neutron–density, sonic ─────────

export type NeutronBasis = "limestone" | "sandstone" | "dolomite";

/** A neutron reading or end-member value as a fraction. Porosity units (pu, percent) are divided by 100; negatives are physical (anhydrite, quartz on a limestone scale). */
export function neutronFraction(name: string, x: Input | undefined, invalid: string[], range: [number, number]): number | null {
  if (!x) return null;
  const v = x.unit === "fraction" ? x.value : x.unit === "percent" || x.unit === "pu" ? x.value / 100 : NaN;
  if (Number.isNaN(v)) { invalid.push(`${name} must be a fraction, percent or porosity units, not ${x.unit}`); return null; }
  if (!Number.isFinite(v) || v < range[0] || v > range[1]) { invalid.push(`${name} ${x.value} ${x.unit} is outside ${range[0]} to ${range[1]} (as a fraction)`); return null; }
  return v;
}

const NEUTRON_EQ = "φN = (N − Nma) / (Nfl − Nma), all on the neutron log's matrix scale";
/**
 * Neutron porosity for a stated matrix. A neutron log reads porosity on the matrix scale it was recorded on (usually
 * limestone); for another rock the matrix and fluid responses ON THAT SCALE are inputs (e.g. Kerans and others 1992,
 * Table 9: CNL dolomite 4 pu, anhydrite −0.2 pu). `onLogScale` evaluates on the log's own scale, valid only where
 * the rock is that matrix. The response is treated as linear between matrix and fluid points.
 */
export function neutronPorosity(i: { reading?: Input; logBasis?: NeutronBasis | null; valuesBasis?: NeutronBasis; matrixNeutron?: Input; fluidNeutron?: Input; onLogScale?: boolean }): Calc {
  const missing = absent(i, { reading: "neutron reading", logBasis: "the neutron log's matrix scale (limestone, sandstone or dolomite)" });
  const invalid: string[] = [];
  const n = neutronFraction("neutron reading", i.reading, invalid, [-0.15, 1]);
  if (i.onLogScale) {
    if (i.matrixNeutron || i.fluidNeutron) invalid.push("matrix or fluid neutron values were supplied together with evaluation on the log's own scale; choose one");
    if (missing.length || invalid.length || n === null) return stopped("neutron porosity", "φN = N (log's own matrix scale)", missing, invalid);
    return ok("neutron porosity", n, "fraction", "φN = N (log's own matrix scale)", `Neutron porosity on the log's ${i.logBasis} scale; valid only where the rock is ${i.logBasis}`, [used("neutron reading", "N", i.reading!, n, "fraction")],
      n < 0 ? [`Apparent neutron porosity below zero on the ${i.logBasis} scale: a mineral with a lower neutron response than ${i.logBasis} (e.g. anhydrite or quartz), not porosity.`] : []);
  }
  missing.push(...absent(i, { valuesBasis: "the matrix scale the matrix and fluid neutron values are stated on", matrixNeutron: "matrix neutron value", fluidNeutron: "fluid neutron value" }));
  const ma = neutronFraction("matrix neutron value", i.matrixNeutron, invalid, [-0.15, 0.6]), fl = neutronFraction("fluid neutron value", i.fluidNeutron, invalid, [0.5, 1.2]);
  if (i.logBasis && i.valuesBasis && i.logBasis !== i.valuesBasis) invalid.push(`the matrix and fluid neutron values are stated on a ${i.valuesBasis} scale but the log is ${i.logBasis}-scaled; use values for the log's scale`);
  if (ma !== null && fl !== null && !(fl > ma)) invalid.push("fluid neutron value must exceed the matrix value");
  if (missing.length || invalid.length || n === null || ma === null || fl === null) return stopped("neutron porosity", NEUTRON_EQ, missing, invalid);
  const phi = (n - ma) / (fl - ma);
  const flags = ["Linear matrix-to-fluid scaling between the stated neutron points; chart-book non-linearity, borehole and salinity corrections are not applied."];
  if (phi < 0) flags.push(`Apparent neutron porosity ${phi.toFixed(3)} is below zero on this matrix: a mineral with a lower neutron response than the stated matrix (e.g. anhydrite against dolomite), not porosity.`);
  return ok("neutron porosity", phi, "fraction", NEUTRON_EQ, `Neutron porosity rescaled from the ${i.logBasis} scale to the stated matrix`,
    [used("neutron reading", "N", i.reading!, n, "fraction"), used("matrix neutron value", "Nma", i.matrixNeutron!, ma, "fraction"), used("fluid neutron value", "Nfl", i.fluidNeutron!, fl, "fraction")], flags);
}

const DENSITY_EQ = "φD = (ρma − ρb) / (ρma − ρf)";
/**
 * Apparent density porosity: the same equation as densityPorosity, but a bulk density above the stated matrix
 * gives a negative apparent porosity (anhydrite in dolomite) instead of stopping, so it can be flagged and counted.
 */
export function apparentDensityPorosity(i: { matrixDensity?: Input; bulkDensity?: Input; fluidDensity?: Input }): Calc {
  const missing = absent(i, { matrixDensity: "matrix density", bulkDensity: "bulk density", fluidDensity: "fluid density" });
  const invalid: string[] = [];
  const ma = inUnit("matrix density", i.matrixDensity, "g/cm3", invalid, [1.5, 3.5]), b = inUnit("bulk density", i.bulkDensity, "g/cm3", invalid, [0.5, 3.5]), f = inUnit("fluid density", i.fluidDensity, "g/cm3", invalid, [0.5, 1.5]);
  if (ma !== null && f !== null && ma <= f) invalid.push("matrix density must exceed fluid density");
  if (missing.length || invalid.length || ma === null || b === null || f === null) return stopped("apparent density porosity", DENSITY_EQ, missing, invalid);
  const phi = (ma - b) / (ma - f);
  return ok("apparent density porosity", phi, "fraction", DENSITY_EQ, "Bulk-density porosity on the stated matrix (negative where the rock is denser than the matrix)",
    [used("matrix density", "ρma", i.matrixDensity!), used("bulk density", "ρb", i.bulkDensity!), used("fluid density", "ρf", i.fluidDensity!)],
    phi < 0 ? [`Bulk density ${b} exceeds the matrix density ${ma}: anhydrite or another mineral denser than the stated matrix, not porosity.`] : []);
}

export type NdMethod = "average" | "root_mean_square";
export type NdIndication = "density_exceeds_neutron" | "neutron_exceeds_density" | "none";
/**
 * Neutron–density porosity from density and neutron porosities computed on the SAME matrix. "average" is the
 * arithmetic mean; "root_mean_square" is the gas-zone form. A separation beyond the stated tolerance is classified:
 * density above neutron (gas or light hydrocarbon, or a lighter matrix than stated) or neutron above density
 * (shale or bound water, or a denser matrix than stated, e.g. anhydrite against dolomite).
 */
export function neutronDensityPorosity(i: { densityPorosity?: Input; neutronPorosity?: Input; densityMatrix?: string; neutronMatrix?: string; method?: NdMethod; separationTolerance?: Input }): Calc<{ phi: number; separation: number; indication: NdIndication | null }> {
  const missing = absent(i, { densityPorosity: "density porosity", neutronPorosity: "neutron porosity", densityMatrix: "matrix the density porosity was computed on", neutronMatrix: "matrix the neutron porosity was computed on", method: "neutron–density method (average or root_mean_square)" });
  const invalid: string[] = [];
  const toFrac = (name: string, x: Input | undefined) => (x ? (x.unit === "fraction" ? x.value : x.unit === "percent" || x.unit === "pu" ? x.value / 100 : (invalid.push(`${name} must be a fraction or percent`), null)) : null);
  const d = toFrac("density porosity", i.densityPorosity), n = toFrac("neutron porosity", i.neutronPorosity);
  if (i.densityMatrix && i.neutronMatrix && i.densityMatrix.toLowerCase() !== i.neutronMatrix.toLowerCase()) invalid.push(`density porosity is on ${i.densityMatrix} but neutron porosity is on ${i.neutronMatrix}; compute both on one matrix`);
  for (const [k, v] of [["density porosity", d], ["neutron porosity", n]] as const) if (v !== null && (v < -0.5 || v > 1)) invalid.push(`${k} ${v} is outside −0.5 to 1`);
  if (i.method === "root_mean_square" && ((d !== null && d < 0) || (n !== null && n < 0))) invalid.push("the root-mean-square form is undefined for a negative apparent porosity; use the average");
  const tol = i.separationTolerance ? asFraction("separation tolerance", i.separationTolerance, invalid, [0, 0.2]) : null;
  const eq = i.method === "root_mean_square" ? "φND = √((φN² + φD²) / 2)" : "φND = (φN + φD) / 2";
  if (missing.length || invalid.length || d === null || n === null) return stopped("neutron–density porosity", eq, missing, invalid);
  const phi = i.method === "root_mean_square" ? Math.sqrt((n * n + d * d) / 2) : (n + d) / 2;
  const sep = n - d;
  const indication: NdIndication | null = tol === null ? null : sep < -tol ? "density_exceeds_neutron" : sep > tol ? "neutron_exceeds_density" : "none";
  const flags = [
    ...(tol === null ? ["Neutron–density separation not classified: no separation tolerance was supplied."] : []),
    ...(indication === "density_exceeds_neutron" ? [`Density porosity exceeds neutron porosity by ${(-sep).toFixed(3)}: gas or light hydrocarbon, or a matrix lighter than ${i.densityMatrix}.`] : []),
    ...(indication === "neutron_exceeds_density" ? [`Neutron porosity exceeds density porosity by ${sep.toFixed(3)}: shale or bound water, or a matrix denser than ${i.densityMatrix} (e.g. anhydrite).`] : []),
  ];
  const inputs = [used("density porosity", "φD", i.densityPorosity!, d, "fraction"), used("neutron porosity", "φN", i.neutronPorosity!, n, "fraction"), ...(i.separationTolerance ? [used("separation tolerance", "tol", i.separationTolerance)] : [])];
  return ok("neutron–density porosity", { phi, separation: sep, indication }, "fraction", eq, `Neutron–density ${i.method === "root_mean_square" ? "root-mean-square (gas form)" : "average"} on ${i.densityMatrix}`, inputs, flags);
}

export type SonicModel = "wyllie" | "raymer_hunt_gardner";
/**
 * Sonic porosity. Wyllie time-average (Wyllie, Gregory and Gardner 1956, Geophysics 21(1)), optionally divided by a
 * compaction factor; Raymer–Hunt–Gardner (1980, SPWLA 21st Annual Logging Symposium), the exact root of
 * 1/Δt = (1 − φ)²/Δtma + φ/Δtf. Matrix and fluid transit times are inputs.
 */
export function sonicPorosity(i: { model?: SonicModel; transitTime?: Input; matrixTransitTime?: Input; fluidTransitTime?: Input; compactionFactor?: Input }): Calc {
  const eq = i.model === "raymer_hunt_gardner" ? "1/Δt = (1 − φ)²/Δtma + φ/Δtf, solved for φ" : `φS = (Δt − Δtma) / (Δtf − Δtma)${i.compactionFactor ? " / Cp" : ""}`;
  const missing = absent(i, { model: "sonic model (wyllie or raymer_hunt_gardner)", transitTime: "transit time", matrixTransitTime: "matrix transit time", fluidTransitTime: "fluid transit time" });
  const invalid: string[] = [];
  const dt = inUnit("transit time", i.transitTime, "us/ft", invalid, [30, 250]), ma = inUnit("matrix transit time", i.matrixTransitTime, "us/ft", invalid, [30, 80]), fl = inUnit("fluid transit time", i.fluidTransitTime, "us/ft", invalid, [100, 250]);
  const cp = i.compactionFactor ? inUnit("compaction factor", i.compactionFactor, "dimensionless", invalid, [1, 3]) : null;
  if (i.compactionFactor && i.model === "raymer_hunt_gardner") invalid.push("a compaction factor applies to the Wyllie equation only");
  if (ma !== null && fl !== null && !(fl > ma)) invalid.push("fluid transit time must exceed matrix transit time");
  if (missing.length || invalid.length || dt === null || ma === null || fl === null) return stopped("sonic porosity", eq, missing, invalid);
  let phi: number;
  if (i.model === "wyllie") phi = (dt - ma) / (fl - ma) / (cp ?? 1);
  else {
    const disc = 1 / fl ** 2 - (4 / ma) * (1 / fl - 1 / dt);
    if (disc < 0) return stopped("sonic porosity", eq, [], [`transit time ${dt} us/ft is beyond the Raymer–Hunt–Gardner solution for Δtma ${ma} and Δtf ${fl}`]);
    phi = 1 - (ma / 2) * (1 / fl + Math.sqrt(disc));
  }
  const flags = ["Sonic porosity largely excludes separate-vug and fracture porosity: in vuggy carbonates it reads below density or neutron porosity."];
  if (phi < 0) flags.push(`Transit time ${dt} is below the matrix value ${ma}: apparent porosity ${phi.toFixed(3)}; the matrix is wrong for this rock or the reading is bad.`);
  if (i.model === "raymer_hunt_gardner" && phi > 0.37) flags.push("Raymer–Hunt–Gardner's transform was published for porosity up to about 37%; this value is beyond it.");
  return ok("sonic porosity", phi, "fraction", eq, i.model === "wyllie" ? `Wyllie time-average${cp ? `, compaction factor ${cp}` : ""}` : "Raymer–Hunt–Gardner",
    [used("transit time", "Δt", i.transitTime!), used("matrix transit time", "Δtma", i.matrixTransitTime!), used("fluid transit time", "Δtf", i.fluidTransitTime!), ...(i.compactionFactor ? [used("compaction factor", "Cp", i.compactionFactor)] : [])], flags);
}

// 3 ─ Variable cementation exponent (published calibration) ──────────────────

const SV_EQ = "φsv = c · 10^(s·(Δt − f·φt))";
/**
 * Separate-vug porosity from transit time and total porosity by a published calibration of the form
 * φsv = c·10^(s·(Δt − f·φt)) (Lucia, Wang and Kerans 1995, p. 24, eq. 1, Seminole San Andres Unit; c, s and f are inputs).
 */
export function separateVugPorosity(i: { coefficient?: Input; exponentSlope?: Input; porosityFactor?: Input; transitTime?: Input; totalPorosity?: Input }): Calc {
  const missing = absent(i, { coefficient: "calibration coefficient c", exponentSlope: "calibration exponent slope s", porosityFactor: "calibration porosity factor f", transitTime: "transit time", totalPorosity: "total porosity" });
  const invalid: string[] = [];
  const c = inUnit("coefficient", i.coefficient, "dimensionless", invalid, [0, Infinity]), s = inUnit("exponent slope", i.exponentSlope, "dimensionless", invalid), f = inUnit("porosity factor", i.porosityFactor, "dimensionless", invalid);
  const dt = inUnit("transit time", i.transitTime, "us/ft", invalid, [30, 250]), phi = asFraction("total porosity", i.totalPorosity, invalid, [0, 0.6]);
  if (missing.length || invalid.length || c === null || s === null || f === null || dt === null || phi === null) return stopped("separate-vug porosity", SV_EQ, missing, invalid);
  const sv = c * 10 ** (s * (dt - f * phi));
  if (!Number.isFinite(sv)) return stopped("separate-vug porosity", SV_EQ, [], ["the calibration overflows at these values"]);
  if (sv > phi) return stopped("separate-vug porosity", SV_EQ, [], [`separate-vug porosity ${sv.toFixed(4)} exceeds total porosity ${phi.toFixed(4)}: the calibration does not fit this rock or reading`]);
  const flags = sv < 0.001 ? [`Separate-vug porosity ${sv.toExponential(2)} is below 0.1 porosity percent: the calibration gives essentially no separate vugs here.`] : [];
  return ok("separate-vug porosity", sv, "fraction", SV_EQ, "Published separate-vug calibration (transit time against total porosity)",
    [used("coefficient", "c", i.coefficient!), used("exponent slope", "s", i.exponentSlope!), used("porosity factor", "f", i.porosityFactor!), used("transit time", "Δt", i.transitTime!), used("total porosity", "φt", i.totalPorosity!, phi, "fraction")], flags);
}

const M_EQ = "m = slope·(φsv/φt) + intercept";
/** Cementation exponent from the separate-vug ratio by a published linear calibration (e.g. Lucia 1995 eq. 2: m = 2.14·(φsv/φt) + 1.76). */
export function variableCementationExponent(i: { slope?: Input; intercept?: Input; vugRatio?: Input }): Calc {
  const missing = absent(i, { slope: "m slope on φsv/φt", intercept: "m intercept", vugRatio: "separate-vug ratio φsv/φt" });
  const invalid: string[] = [];
  const a = inUnit("m slope", i.slope, "dimensionless", invalid, [-10, 10]), b = inUnit("m intercept", i.intercept, "dimensionless", invalid, [1, 4]), r = asFraction("separate-vug ratio", i.vugRatio, invalid, [0, 1]);
  if (missing.length || invalid.length || a === null || b === null || r === null) return stopped("cementation exponent", M_EQ, missing, invalid);
  const m = a * r + b;
  if (m < 1 || m > 5) return stopped("cementation exponent", M_EQ, [], [`m = ${m.toFixed(3)} is outside 1–5`]);
  return ok("cementation exponent", m, "dimensionless", M_EQ, "Published variable-m calibration", [used("m slope", "slope", i.slope!), used("m intercept", "intercept", i.intercept!), used("separate-vug ratio", "φsv/φt", i.vugRatio!, r, "fraction")], []);
}

// 4 ─ Water saturation models ────────────────────────────────────────────────

type SatCore = { a?: Input; n?: Input; rw?: Input; rt?: Input; porosity?: Input };
function satInputs(i: SatCore & { m?: Input }, invalid: string[], needA = true) {
  return {
    a: needA ? inUnit("a", i.a, "dimensionless", invalid, [0.3, 3]) : 1,
    m: i.m ? inUnit("m", i.m, "dimensionless", invalid, [1, 5]) : null,
    n: inUnit("n", i.n, "dimensionless", invalid, [1, 6]),
    rw: inUnit("Rw", i.rw, "ohm-m", invalid, [0.005, 10]),
    rt: inUnit("Rt", i.rt, "ohm-m", invalid, [0.05, 100_000]),
    phi: asFraction("porosity", i.porosity, invalid, [0.005, 0.5]),
  };
}
const SAT_NAMES = { a: "tortuosity factor a", m: "cementation exponent m", n: "saturation exponent n", rw: "formation-water resistivity Rw", rt: "true resistivity Rt", porosity: "porosity" } as const;
const satFlags = (raw: number, rt: Input) => [
  ...(raw > 1 ? [`The model gives Sw = ${raw.toFixed(2)} > 1: water-bearing at these parameters, or the parameters do not fit this rock. Sw is reported as 1.`] : []),
  `Saturation as of the resistivity log run${rt.source.locator ? ` (${rt.source.locator})` : ""}; not initial saturation unless the log predates production.`,
];

/**
 * Archie with m from a published variable-m calibration. When the calibration's own equation has no tortuosity term
 * (Lucia 1995 eq. 2 form: Sw = (Rw/(φ^m·Rt))^(1/n)), pass `equationHasNoA` and no `a`; otherwise `a` is required.
 */
export function archieVariableM(i: SatCore & { slope?: Input; intercept?: Input; vugRatio?: Input; equationHasNoA?: boolean }): Calc<{ sw: number; m: number }> {
  const eq = `${i.equationHasNoA ? "Sw = (Rw / (φ^m·Rt))^(1/n)" : "Sw = (a·Rw / (φ^m·Rt))^(1/n)"};  ${M_EQ}`;
  const mCalc = variableCementationExponent(i);
  const missing = [...absent(i, { n: SAT_NAMES.n, rw: SAT_NAMES.rw, rt: SAT_NAMES.rt, porosity: SAT_NAMES.porosity }), ...(!i.equationHasNoA && !i.a ? [SAT_NAMES.a] : []), ...(mCalc.status === "stopped" ? mCalc.missing : [])];
  const invalid: string[] = [...(mCalc.status === "stopped" ? mCalc.invalid : [])];
  if (i.equationHasNoA && i.a) invalid.push("a was supplied, but the calibration's equation has no tortuosity term");
  const v = satInputs(i, invalid, !i.equationHasNoA);
  if (missing.length || invalid.length || mCalc.status === "stopped" || v.a === null || v.n === null || v.rw === null || v.rt === null || v.phi === null) return stopped("water saturation", eq, missing, invalid);
  const m = mCalc.value;
  const raw = Math.pow((v.a * v.rw) / (Math.pow(v.phi, m) * v.rt), 1 / v.n);
  return ok("water saturation", { sw: Math.min(raw, 1), m }, "fraction", eq, `Archie with variable m from a published calibration (m = ${m.toFixed(3)})${i.equationHasNoA ? "; the calibration's equation has no tortuosity term" : ""}`,
    [...(i.a ? [used("tortuosity factor", "a", i.a)] : []), ...mCalc.inputs, used("saturation exponent", "n", i.n!), used("formation-water resistivity", "Rw", i.rw!), used("true resistivity", "Rt", i.rt!), used("porosity", "φ", i.porosity!, v.phi, "fraction")], satFlags(raw, i.rt!));
}

const SIMANDOUX_EQ = "1/Rt = φ^m·Sw^n/(a·Rw) + Vsh·Sw/Rsh, solved for Sw";
/** Simandoux (1963, Revue de l'IFP 18) shaly-formation equation in the form of Bardon and Pied (1969, SPWLA 10th symposium); solved by bisection for any n. */
export function simandouxSaturation(i: SatCore & { m?: Input; vshale?: Input; rsh?: Input }): Calc<{ sw: number }> {
  const missing = absent(i, { ...SAT_NAMES, vshale: "shale volume Vsh", rsh: "shale resistivity Rsh" });
  const invalid: string[] = [];
  const v = satInputs(i, invalid), vsh = asFraction("Vsh", i.vshale, invalid, [0, 1]), rsh = inUnit("Rsh", i.rsh, "ohm-m", invalid, [0.05, 10_000]);
  if (missing.length || invalid.length || v.a === null || v.m === null || v.n === null || v.rw === null || v.rt === null || v.phi === null || vsh === null || rsh === null) return stopped("water saturation", SIMANDOUX_EQ, missing, invalid);
  const A = Math.pow(v.phi, v.m) / (v.a * v.rw), B = vsh / rsh, C = 1 / v.rt, n = v.n;
  const f = (s: number) => A * s ** n + B * s - C;
  let raw: number;
  if (f(1) < 0) raw = (() => { let hi = 2; while (f(hi) < 0 && hi < 1e6) hi *= 2; let lo = 1; for (let k = 0; k < 200; k++) { const mid = (lo + hi) / 2; if (f(mid) < 0) lo = mid; else hi = mid; } return (lo + hi) / 2; })();
  else { let lo = 0, hi = 1; for (let k = 0; k < 200; k++) { const mid = (lo + hi) / 2; if (f(mid) < 0) lo = mid; else hi = mid; } raw = (lo + hi) / 2; }
  return ok("water saturation", { sw: Math.min(raw, 1) }, "fraction", SIMANDOUX_EQ, "Simandoux shaly-formation model (Bardon and Pied form)",
    [used("tortuosity factor", "a", i.a!), used("cementation exponent", "m", i.m!), used("saturation exponent", "n", i.n!), used("formation-water resistivity", "Rw", i.rw!), used("true resistivity", "Rt", i.rt!), used("porosity", "φ", i.porosity!, v.phi, "fraction"), used("shale volume", "Vsh", i.vshale!, vsh, "fraction"), used("shale resistivity", "Rsh", i.rsh!)], satFlags(raw, i.rt!));
}

const INDONESIA_EQ = "1/√Rt = [Vsh^(1 − Vsh/2)/√Rsh + φ^(m/2)/√(a·Rw)]·Sw^(n/2)";
/** Indonesia equation (Poupon and Leveaux 1971, SPWLA 12th Annual Logging Symposium). */
export function indonesiaSaturation(i: SatCore & { m?: Input; vshale?: Input; rsh?: Input }): Calc<{ sw: number }> {
  const missing = absent(i, { ...SAT_NAMES, vshale: "shale volume Vsh", rsh: "shale resistivity Rsh" });
  const invalid: string[] = [];
  const v = satInputs(i, invalid), vsh = asFraction("Vsh", i.vshale, invalid, [0, 1]), rsh = inUnit("Rsh", i.rsh, "ohm-m", invalid, [0.05, 10_000]);
  if (missing.length || invalid.length || v.a === null || v.m === null || v.n === null || v.rw === null || v.rt === null || v.phi === null || vsh === null || rsh === null) return stopped("water saturation", INDONESIA_EQ, missing, invalid);
  const denom = Math.pow(vsh, 1 - vsh / 2) / Math.sqrt(rsh) + Math.pow(v.phi, v.m / 2) / Math.sqrt(v.a * v.rw);
  const raw = Math.pow(1 / Math.sqrt(v.rt) / denom, 2 / v.n);
  return ok("water saturation", { sw: Math.min(raw, 1) }, "fraction", INDONESIA_EQ, "Indonesia shaly-formation model (Poupon and Leveaux 1971)",
    [used("tortuosity factor", "a", i.a!), used("cementation exponent", "m", i.m!), used("saturation exponent", "n", i.n!), used("formation-water resistivity", "Rw", i.rw!), used("true resistivity", "Rt", i.rt!), used("porosity", "φ", i.porosity!, v.phi, "fraction"), used("shale volume", "Vsh", i.vshale!, vsh, "fraction"), used("shale resistivity", "Rsh", i.rsh!)], satFlags(raw, i.rt!));
}

// 5 ─ Oil saturation, only with fluid evidence ──────────────────────────────

export type FluidKind = "test_recovered_oil" | "oil_production" | "oil_show" | "core_oil_saturation";
/** Evidence that the hydrocarbon in a depth range is oil. Depths are optional; evidence without them is not depth-matched. */
export interface FluidEvidence { kind: FluidKind; description: string; source: SourceRef; topFt?: number; baseFt?: number }
const overlaps = (a: { topFt?: number; baseFt?: number }, top: number, base: number) => a.topFt !== undefined && a.baseFt !== undefined && a.topFt < base && a.baseFt > top;

/**
 * Oil saturation So = 1 − Sw, reported ONLY when evidence shows the hydrocarbon is oil. Without it, 1 − Sw is
 * hydrocarbon saturation of unknown phase (gas, residual or mobile oil) and the calculation stops.
 */
export function oilSaturation(i: { waterSaturation?: Input; fluidEvidence?: FluidEvidence[]; topFt?: number; baseFt?: number }): Calc<{ so: number; supportedBy: string[] }> {
  const eq = "So = 1 − Sw (oil phase established by fluid evidence)";
  const missing = [...absent(i, { waterSaturation: "water saturation" }), ...(!i.fluidEvidence?.length ? ["evidence that the hydrocarbon is oil (a test or production recovering oil, an oil show, or core oil saturation); without it 1 − Sw is hydrocarbon saturation of unknown phase and is not reported as oil"] : [])];
  const invalid: string[] = [];
  const sw = asFraction("water saturation", i.waterSaturation, invalid, [0, 1]);
  let supporting = i.fluidEvidence ?? [];
  const flags: string[] = [];
  if (i.topFt !== undefined && i.baseFt !== undefined && supporting.length) {
    const dated = supporting.filter(f => f.topFt !== undefined && f.baseFt !== undefined);
    const matched = dated.filter(f => overlaps(f, i.topFt!, i.baseFt!));
    const undated = supporting.filter(f => f.topFt === undefined || f.baseFt === undefined);
    if (!matched.length && !undated.length) invalid.push(`none of the fluid evidence overlaps ${i.topFt}–${i.baseFt} ft`);
    if (undated.length) flags.push(`${undated.length} item(s) of fluid evidence carry no depths and are not depth-matched to ${i.topFt}–${i.baseFt} ft.`);
    supporting = [...matched, ...undated];
  }
  if (missing.length || invalid.length || sw === null) return stopped("oil saturation", eq, missing, invalid);
  flags.push("Oil saturation as of the resistivity log run: in a produced or flooded reservoir part of it can be residual (immobile) oil.");
  return ok("oil saturation", { so: 1 - sw, supportedBy: supporting.map(f => `${f.kind}: ${f.description} (${f.source.citation}${f.source.locator ? `, ${f.source.locator}` : ""})`) }, "fraction", eq, "1 − Sw where fluid evidence shows oil",
    [used("water saturation", "Sw", i.waterSaturation!, sw, "fraction")], flags);
}

// 6 ─ Net reservoir versus net pay ──────────────────────────────────────────

/**
 * Net reservoir: intervals meeting the porosity cutoff (and shale or permeability cutoffs when given). Net pay: net
 * reservoir that also meets a water-saturation cutoff. Intervals that fail the reservoir cutoffs need no saturation.
 */
export function netReservoirAndPay(intervals: PayInterval[], c: { porosityMin?: Cutoff; vshaleMax?: Cutoff; permeabilityMinMd?: Cutoff; swMax?: Cutoff }): { netReservoir: Calc<NetPay>; netPay: Calc<NetPay> } {
  const reservoirCutoffs = { porosityMin: c.porosityMin, vshaleMax: c.vshaleMax, permeabilityMinMd: c.permeabilityMinMd };
  const res: Calc<NetPay> = c.porosityMin ? netPay(intervals, reservoirCutoffs) : stopped("net reservoir", "h_net = Σ Δz_i · I_i", ["a justified porosity cutoff (net reservoir)"], []);
  const PAY_EQ = "h_pay = Σ Δz_i · I_i,  I_i = 1 when the interval is net reservoir AND Sw ≤ Sw cutoff";
  if (res.status === "stopped") return { netReservoir: res, netPay: stopped("net pay", PAY_EQ, [...res.missing, ...(c.swMax ? [] : ["a justified water-saturation cutoff (net pay)"])], res.invalid) };
  if (!c.swMax) return { netReservoir: res, netPay: stopped("net pay", PAY_EQ, ["a justified water-saturation cutoff (net pay = net reservoir that also meets a saturation cutoff)"], []) };
  const reservoir = res.value.intervals.filter(iv => iv.pay).map(({ pay: _p, failed: _f, ...iv }) => iv);
  if (!reservoir.length) return { netReservoir: res, netPay: { ...res, quantity: "net pay", equation: PAY_EQ, method: `${res.method}; Sw ≤ ${c.swMax.value} (${c.swMax.basis})`, inputs: [...res.inputs, { name: "swMax cutoff", symbol: "swMax", value: c.swMax.value, unit: "fraction", source: c.swMax.source, basis: c.swMax.basis }], value: { ...res.value, netFt: 0, netToGross: 0, netPorosity: 0, netSw: null, intervals: res.value.intervals.map(iv => ({ ...iv, pay: false })) }, flags: ["No interval is net reservoir; net pay is zero."] } };
  const pay = netPay(reservoir, { swMax: c.swMax });
  if (pay.status === "stopped") return { netReservoir: res, netPay: stopped("net pay", PAY_EQ, pay.missing.map(m => `${m} (net-reservoir intervals need a saturation)`), pay.invalid) };
  const payTops = new Set(pay.value.intervals.filter(iv => iv.pay).map(iv => iv.topFt));
  const gross = res.value.grossFt;
  return { netReservoir: res, netPay: { status: "calculated", quantity: "net pay", unit: "ft", equation: PAY_EQ, method: `${res.method}; Sw ≤ ${c.swMax.value} (${c.swMax.basis})`,
    value: { grossFt: gross, netFt: pay.value.netFt, netToGross: gross ? pay.value.netFt / gross : 0, netPorosity: pay.value.netPorosity, netSw: pay.value.netSw,
      intervals: res.value.intervals.map(iv => ({ ...iv, pay: iv.pay && payTops.has(iv.topFt), failed: iv.pay && !payTops.has(iv.topFt) ? [`Sw ${iv.sw} > ${c.swMax!.value}`] : iv.failed })) },
    inputs: [...res.inputs, ...pay.inputs], flags: pay.value.netFt === 0 ? ["No net-reservoir interval meets the saturation cutoff; net pay is zero."] : [] } };
}

// 7 ─ Contiguous hydrocarbon-bearing intervals ──────────────────────────────

export interface DepthSample { depthFt: number; porosity: number | null; sw: number | null; vshale?: number | null }
export interface HydrocarbonInterval { topFt: number; baseFt: number; thicknessFt: number; samples: number; meanPorosity: number; meanSw: number | null; fluidEvidence: string[] }

/**
 * Runs of adjacent samples that meet the porosity and saturation cutoffs (and the shale cutoff when given), at least
 * the stated minimum thickness. Adjacent means the next sample at the log's own step (median sample spacing). Fluid
 * evidence overlapping a run is attached; a run without it is hydrocarbon-bearing by resistivity only.
 */
export function hydrocarbonIntervals(samples: DepthSample[], i: { porosityMin?: Cutoff; swMax?: Cutoff; vshaleMax?: Cutoff; minThickness?: Input; fluidEvidence?: FluidEvidence[] }): Calc<HydrocarbonInterval[]> {
  const eq = "runs of adjacent samples with φ ≥ φcut, Sw ≤ Swcut (and Vsh ≤ Vshcut), thickness ≥ hmin";
  const missing = [...(i.porosityMin ? [] : ["a justified porosity cutoff"]), ...(i.swMax ? [] : ["a justified water-saturation cutoff"]), ...(i.minThickness ? [] : ["minimum interval thickness"]), ...(samples.length < 2 ? ["at least two evaluated samples"] : [])];
  const invalid: string[] = [];
  const hmin = inUnit("minimum thickness", i.minThickness, "ft", invalid, [0, 10_000]);
  if (missing.length || invalid.length || hmin === null) return stopped("hydrocarbon-bearing intervals", eq, missing, invalid);
  const s = [...samples].sort((a, b) => a.depthFt - b.depthFt);
  const gaps = s.slice(1).map((x, k) => x.depthFt - s[k].depthFt).filter(g => g > 0).sort((a, b) => a - b);
  const step = gaps[Math.floor(gaps.length / 2)];
  const meets = (x: DepthSample) => x.porosity !== null && x.sw !== null && x.porosity >= i.porosityMin!.value && x.sw <= i.swMax!.value && (!i.vshaleMax || (x.vshale !== null && x.vshale !== undefined && x.vshale <= i.vshaleMax.value));
  const runs: DepthSample[][] = [];
  let cur: DepthSample[] = [];
  for (const x of s) {
    if (meets(x) && (!cur.length || x.depthFt - cur[cur.length - 1].depthFt <= step * 1.5)) cur.push(x);
    else { if (cur.length) runs.push(cur); cur = meets(x) ? [x] : []; }
  }
  if (cur.length) runs.push(cur);
  const out: HydrocarbonInterval[] = runs.map(r => {
    const top = r[0].depthFt - step / 2, base = r[r.length - 1].depthFt + step / 2;
    const phiSum = r.reduce((a, x) => a + x.porosity!, 0);
    return { topFt: top, baseFt: base, thicknessFt: base - top, samples: r.length, meanPorosity: phiSum / r.length, meanSw: phiSum ? r.reduce((a, x) => a + x.porosity! * x.sw!, 0) / phiSum : null,
      fluidEvidence: (i.fluidEvidence ?? []).filter(f => overlaps(f, top, base)).map(f => `${f.kind}: ${f.description} (${f.source.citation})`) };
  }).filter(r => r.thicknessFt >= hmin - 1e-9);
  const flags = [
    ...(out.length && out.every(r => !r.fluidEvidence.length) ? ["No fluid evidence overlaps these intervals: they meet porosity and resistivity-saturation cutoffs only and may hold gas, residual oil or a resistive non-reservoir effect."] : []),
    ...(!out.length ? ["No run of samples meets the cutoffs at the minimum thickness."] : []),
  ];
  return ok("hydrocarbon-bearing intervals", out, "ft", eq, `Sample runs at the log step ${step} ft; φ ≥ ${i.porosityMin!.value} (${i.porosityMin!.basis}); Sw ≤ ${i.swMax!.value} (${i.swMax!.basis})${i.vshaleMax ? `; Vsh ≤ ${i.vshaleMax.value} (${i.vshaleMax.basis})` : ""}; thickness ≥ ${hmin} ft`,
    [{ name: "porosity cutoff", symbol: "φcut", value: i.porosityMin!.value, unit: "fraction", source: i.porosityMin!.source, basis: i.porosityMin!.basis }, { name: "water-saturation cutoff", symbol: "Swcut", value: i.swMax!.value, unit: "fraction", source: i.swMax!.source, basis: i.swMax!.basis },
      ...(i.vshaleMax ? [{ name: "shale cutoff", symbol: "Vshcut", value: i.vshaleMax.value, unit: "fraction" as const, source: i.vshaleMax.source, basis: i.vshaleMax.basis }] : []), used("minimum thickness", "hmin", i.minThickness!)], flags);
}

// 8 ─ Formation assignment from tops; completion status against perforations ──

export interface FormationTop { formation: string; depthFt: number; source: SourceRef; depthBasis?: "md" | "tvd" | "unknown" }
export interface FormationZone { formation: string; topFt: number; baseFt: number | null; baseBasis: string; source: SourceRef }

/** Assign log depths to formations: each zone runs from its top to the next deeper top; the deepest is open unless a base is supplied. */
export function assignFormations(depthsFt: number[], tops: FormationTop[] | undefined, i: { deepestBase?: Input } = {}): Calc<{ zones: FormationZone[]; assignments: (string | null)[] }> {
  const eq = "formation(d) = the deepest top at or above d; zone base = next deeper top";
  const missing = !tops?.length ? ["formation tops (from a filing, a pick or a published study)"] : [];
  const invalid: string[] = [];
  const baseFt = i.deepestBase ? inUnit("deepest base", i.deepestBase, "ft", invalid, [0, 40_000]) : null;
  const sorted = [...(tops ?? [])].sort((a, b) => a.depthFt - b.depthFt);
  const byName = new Map<string, number>();
  for (const t of sorted) {
    if (!Number.isFinite(t.depthFt)) invalid.push(`top ${t.formation} has no depth`);
    const k = t.formation.trim().toUpperCase(), prev = byName.get(k);
    if (prev !== undefined && prev !== t.depthFt) invalid.push(`${t.formation} is picked at both ${prev} and ${t.depthFt} ft`);
    byName.set(k, t.depthFt);
  }
  sorted.forEach((t, k) => { if (k && t.depthFt === sorted[k - 1].depthFt && t.formation.toUpperCase() !== sorted[k - 1].formation.toUpperCase()) invalid.push(`${sorted[k - 1].formation} and ${t.formation} are both picked at ${t.depthFt} ft`); });
  const uniq = sorted.filter((t, k) => !k || t.formation.toUpperCase() !== sorted[k - 1].formation.toUpperCase() || t.depthFt !== sorted[k - 1].depthFt);
  if (baseFt !== null && uniq.length && baseFt <= uniq[uniq.length - 1].depthFt) invalid.push(`the deepest base ${baseFt} ft is not below the deepest top ${uniq[uniq.length - 1].depthFt} ft`);
  if (missing.length || invalid.length) return stopped("formation assignment", eq, missing, invalid);
  const zones: FormationZone[] = uniq.map((t, k) => ({ formation: t.formation, topFt: t.depthFt, baseFt: k + 1 < uniq.length ? uniq[k + 1].depthFt : baseFt, baseBasis: k + 1 < uniq.length ? `top of ${uniq[k + 1].formation}` : baseFt !== null ? "supplied base" : "open: no deeper top or base supplied", source: t.source }));
  const assignments = depthsFt.map(d => { const z = zones.filter(z => d >= z.topFt).at(-1); return z && (z.baseFt === null || d < z.baseFt) ? z.formation : null; });
  const flags = [
    "Tops and log depths must share a depth reference (the same kelly bushing or derrick floor); a datum mismatch shifts every assignment.",
    ...(uniq.some(t => t.depthBasis === "tvd") ? ["Some tops are true vertical depths while log depths are measured depths; they agree only in a vertical hole."] : []),
    ...(zones.at(-1)!.baseFt === null && depthsFt.some(d => d >= zones.at(-1)!.topFt) ? [`Depths below the deepest top (${zones.at(-1)!.formation}) are assigned to it without a supplied base.`] : []),
    ...(depthsFt.some(d => d < zones[0].topFt) ? [`Depths above the shallowest top (${zones[0].formation} at ${zones[0].topFt} ft) are unassigned.`] : []),
  ];
  return ok("formation assignment", { zones, assignments }, "ft", eq, "Interval assignment from supplied tops", uniq.map(t => ({ name: `${t.formation} top`, symbol: "top", value: t.depthFt, unit: "ft" as const, source: t.source })), flags);
}

export interface Perforation { topFt: number; baseFt: number; source: SourceRef }
export interface CompletionStatus { topFt: number; baseFt: number; label?: string; completedFt: number; uncompletedFt: number; status: "completed" | "partly_completed" | "uncompleted"; perforations: { topFt: number; baseFt: number }[] }

/**
 * Completed versus uncompleted footage of each interval against filed perforations. `perforations` undefined means no
 * record was supplied (stop); an empty array means a record that lists none.
 */
export function completionStatus(intervals: { topFt: number; baseFt: number; label?: string }[], perforations: Perforation[] | undefined): Calc<CompletionStatus[]> {
  const eq = "completed footage = |interval ∩ ∪ perforations|";
  const missing = [...(perforations === undefined ? ["a perforation record (a filed completion record listing perforated intervals; a record that lists none is acceptable)"] : []), ...(!intervals.length ? ["intervals to classify"] : [])];
  const invalid = [...(perforations ?? []).filter(p => !(p.baseFt > p.topFt)).map(p => `perforation ${p.topFt}–${p.baseFt} ft has no thickness`), ...intervals.filter(v => !(v.baseFt > v.topFt)).map(v => `interval ${v.topFt}–${v.baseFt} ft has no thickness`)];
  if (missing.length || invalid.length) return stopped("completion status", eq, missing, invalid);
  // Union of perforations.
  const merged: { topFt: number; baseFt: number }[] = [];
  for (const p of [...perforations!].sort((a, b) => a.topFt - b.topFt)) { const last = merged.at(-1); if (last && p.topFt <= last.baseFt) last.baseFt = Math.max(last.baseFt, p.baseFt); else merged.push({ topFt: p.topFt, baseFt: p.baseFt }); }
  const out = intervals.map(v => {
    const hits = merged.map(p => ({ topFt: Math.max(p.topFt, v.topFt), baseFt: Math.min(p.baseFt, v.baseFt) })).filter(p => p.baseFt > p.topFt);
    const completed = hits.reduce((s, p) => s + p.baseFt - p.topFt, 0), h = v.baseFt - v.topFt;
    return { ...v, completedFt: completed, uncompletedFt: h - completed, status: completed <= 1e-9 ? "uncompleted" as const : completed >= h - 1e-9 ? "completed" as const : "partly_completed" as const, perforations: hits };
  });
  const flags = [
    ...(perforations!.length === 0 ? ["The supplied record lists no perforations: every interval is uncompleted by that record (open-hole completions or later work may be filed elsewhere)."] : []),
    "Filed perforations show what was perforated, not what is open today: squeezes, plugs and later recompletions may be in other filings.",
  ];
  return ok("completion status", out, "ft", eq, "Interval overlap with filed perforations", perforations!.map(p => ({ name: "perforation", symbol: "perf", value: p.topFt, unit: "ft" as const, source: p.source, basis: `${p.topFt}–${p.baseFt} ft` })), flags);
}

// 9 ─ Lithology: mineral solution from density, neutron, sonic and PE ─────────

export type LogMeasure = "density" | "neutron" | "sonic" | "pe";
const MEASURE_ORDER: LogMeasure[] = ["density", "neutron", "sonic", "pe"];
export interface Endmember { name: string; density?: Input; neutron?: Input; sonic?: Input; pe?: Input }
export interface LithologySolution {
  porosity: number;
  /** Mineral fractions of the matrix (solids only), summing to 1. */
  fractions: { label: string; fraction: number }[];
  label: string;
  /** 0–1; see confidenceBasis. */
  confidence: number;
  confidenceBasis: string;
  feasible: boolean;
  /** Feasible mineral sets other than the chosen one. */
  alternatives: string[][];
}

function solve(A: number[][], b: number[]): number[] | null {
  const n = b.length, M = A.map((r, k) => [...r, b[k]]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map((r, k) => r[n] / r[k]);
}
function subsets<T>(xs: T[], k: number): T[][] { if (!k) return [[]]; if (xs.length < k) return []; const [h, ...t] = xs; return [...subsets(t, k - 1).map(s => [h, ...s]), ...subsets(t, k)]; }

/** Measurement rows: the log value and each end member's value, with PE carried as U = PE·ρ (volumetric). */
type Rows = { measures: LogMeasure[]; log: number[]; fluid: number[]; mineral: number[][]; tol: number[] | null };
function pick(rows: Rows, minerals: number[], log: number[]): { v: number[]; idx: number[] } | null {
  const L = rows.measures.length;
  const A = [...rows.measures.map((_, j) => [rows.fluid[j], ...minerals.map(m => rows.mineral[m][j])]), Array(minerals.length + 1).fill(1)];
  const v = solve(A.slice(0, L + 1), [...log, 1]);
  return v ? { v, idx: minerals } : null;
}
function bestSolution(rows: Rows, log: number[], nMinerals: number) {
  const L = rows.measures.length;
  const sols = subsets([...Array(nMinerals).keys()], Math.min(L, nMinerals)).map(s => pick(rows, s, log)).filter((x): x is { v: number[]; idx: number[] } => !!x);
  const feasible = sols.filter(s => s.v.every(x => x >= -1e-9));
  const chosen = feasible[0] ?? [...sols].sort((a, b) => Math.min(...b.v) - Math.min(...a.v))[0];
  return { chosen, feasible };
}

/**
 * Solve porosity and mineral volumes from the available logs and end-member responses supplied as evidence:
 * Σ Vi·Xi + φ·Xfl = Xlog for each log X, and φ + Σ Vi = 1. With L logs, every set of L minerals is solved exactly;
 * the first feasible set (all volumes ≥ 0) in the order the minerals were supplied is chosen. PE is carried as
 * U = PE·ρ, the volumetric photoelectric index (ρe taken as ρb). Neutron values must be on the log's matrix scale.
 *
 * Confidence: with measurement tolerances, the share of 3^L perturbed readings (each log at −tol, 0, +tol) whose
 * solution has the same dominant mineral; without them, 1 / (number of distinct dominant minerals among the
 * feasible sets), and 0 when no set is feasible.
 */
export function lithologyFromLogs(i: { readings?: Partial<Record<LogMeasure, Input>>; minerals?: Endmember[]; fluid?: Endmember; neutronBasis?: { log?: NeutronBasis | null; values?: NeutronBasis }; tolerances?: Partial<Record<LogMeasure, Input>> }): Calc<LithologySolution> {
  const measures = MEASURE_ORDER.filter(m => i.readings?.[m]);
  const method = `${measures.map(m => (m === "pe" ? "PE" : m)).join("–")} mineral solution`;
  const eq = "Σ Vi·Xi + φ·Xfl = Xlog (each log X), φ + Σ Vi = 1";
  const missing: string[] = [], invalid: string[] = [];
  if (!i.readings?.density && !i.readings?.neutron) missing.push("a density or neutron reading");
  if (measures.length < 2 && measures.length) missing.push("a second log (density–neutron, neutron–sonic or density–sonic)");
  if (!i.minerals?.length) missing.push("mineral end members");
  if (!i.fluid) missing.push("pore-fluid end member");
  if (i.readings?.pe && !i.readings.density) invalid.push("PE needs bulk density to form the volumetric index U = PE·ρ");
  if (i.readings?.neutron) { if (!i.neutronBasis?.log) missing.push("the neutron log's matrix scale"); if (!i.neutronBasis?.values) missing.push("the matrix scale of the end-member neutron values"); else if (i.neutronBasis.log && i.neutronBasis.log !== i.neutronBasis.values) invalid.push(`end-member neutron values are on a ${i.neutronBasis.values} scale but the log is ${i.neutronBasis.log}-scaled`); }
  const names = new Set<string>();
  for (const e of i.minerals ?? []) { if (names.has(e.name)) invalid.push(`end member ${e.name} is listed twice`); names.add(e.name); }
  if (missing.length || invalid.length) return stopped("lithology", eq, missing, invalid);
  const val = (owner: string, m: LogMeasure, x: Input | undefined): number | null => {
    if (!x) { missing.push(`${owner} ${m} value`); return null; }
    if (m === "density") return inUnit(`${owner} density`, x, "g/cm3", invalid, [0.5, 4]);
    if (m === "neutron") return neutronFraction(`${owner} neutron`, x, invalid, [-0.2, 1.2]);
    if (m === "sonic") return inUnit(`${owner} transit time`, x, "us/ft", invalid, [30, 250]);
    return inUnit(`${owner} PE`, x, "dimensionless", invalid, [0, 20]);
  };
  const row = (owner: string, e: Endmember | Partial<Record<LogMeasure, Input>>) => measures.map(m => { const v = val(owner, m, (e as Record<string, Input | undefined>)[m]); return v; });
  const logRaw = row("log", i.readings!), fluidRaw = row("pore fluid", i.fluid!), minRaw = i.minerals!.map(e => row(e.name, e));
  const tolRaw = i.tolerances && measures.every(m => i.tolerances![m]) ? measures.map(m => { const x = i.tolerances![m]!; return m === "neutron" ? neutronFraction("neutron tolerance", x, invalid, [0, 0.2]) : m === "density" ? inUnit("density tolerance", x, "g/cm3", invalid, [0, 0.5]) : m === "sonic" ? inUnit("sonic tolerance", x, "us/ft", invalid, [0, 20]) : inUnit("PE tolerance", x, "dimensionless", invalid, [0, 5]); }) : null;
  if (i.tolerances && !tolRaw) invalid.push(`tolerances must be given for every log used (${measures.join(", ")}) or for none`);
  if (missing.length || invalid.length) return stopped("lithology", eq, missing, invalid);
  const U = (r: (number | null)[]) => measures.map((m, j) => (m === "pe" ? r[j]! * r[measures.indexOf("density")]! : r[j]!));
  const rows: Rows = { measures, log: U(logRaw), fluid: U(fluidRaw), mineral: minRaw.map(U), tol: tolRaw ? measures.map((m, j) => (m === "pe" ? tolRaw[j]! * logRaw[measures.indexOf("density")]! : tolRaw[j]!)) : null };
  const nM = i.minerals!.length;
  const dominant = (s: { v: number[]; idx: number[] }) => { const solids = s.idx.map((m, k) => ({ m, v: Math.max(0, s.v[k + 1]) })); const best = solids.sort((a, b) => b.v - a.v)[0]; return best && best.v > 0 ? i.minerals![best.m].name : "unresolved"; };
  const { chosen, feasible } = bestSolution(rows, rows.log, nM);
  if (!chosen) return stopped("lithology", eq, [], ["the end members are degenerate for these logs (no solvable mineral set)"]);
  const label = dominant(chosen);
  let confidence: number, basis: string;
  if (rows.tol) {
    const grid = measures.reduce<number[][]>((acc, _, j) => acc.flatMap(p => [-1, 0, 1].map(s => [...p, s * rows.tol![j]])), [[]]);
    const same = grid.filter(d => { const r = bestSolution(rows, rows.log.map((x, j) => x + d[j]), nM).chosen; return r && dominant(r) === label; }).length;
    confidence = same / grid.length; basis = `share of ${grid.length} readings perturbed by the stated tolerances that keep ${label} dominant`;
  } else {
    const labels = new Set(feasible.map(dominant));
    confidence = feasible.length ? 1 / labels.size : 0; basis = feasible.length ? `${labels.size} distinct dominant mineral(s) among ${feasible.length} feasible mineral set(s); no measurement tolerances supplied` : "no feasible mineral set";
  }
  const solidSum = chosen.idx.reduce((s, _, k) => s + Math.max(0, chosen.v[k + 1]), 0);
  const fractions = i.minerals!.map((e, m) => { const k = chosen.idx.indexOf(m); return { label: e.name, fraction: k < 0 || !solidSum ? 0 : Math.max(0, chosen.v[k + 1]) / solidSum }; });
  const isFeasible = feasible.includes(chosen);
  const flags = [
    ...(!isFeasible ? ["The readings fall outside every mineral set's range (a volume or porosity would be negative): a mineral or fluid not supplied (e.g. shale, gas, heavy minerals), bad hole, or wrong end members."] : []),
    ...(feasible.length > 1 ? [`${feasible.length} mineral sets fit these readings; the first in the supplied order was used.`] : []),
    ...(measures.includes("pe") ? ["PE is combined as U = PE·ρb (ρe taken as ρb), with the same form for the end members."] : []),
    ...(label === "anhydrite" || (fractions.find(f => f.label === "anhydrite")?.fraction ?? 0) > 0 ? [`Anhydrite indicated (${((fractions.find(f => f.label === "anhydrite")?.fraction ?? 0) * 100).toFixed(0)}% of the matrix).`] : []),
  ];
  const inputs: UsedInput[] = [
    ...measures.map(m => used(`log ${m}`, m, i.readings![m]!)),
    ...measures.map(m => used(`pore fluid ${m}`, `${m}fl`, (i.fluid as unknown as Record<string, Input>)[m])),
    ...i.minerals!.flatMap(e => measures.map(m => used(`${e.name} ${m}`, `${m}_${e.name}`, (e as unknown as Record<string, Input>)[m]))),
  ];
  return ok("lithology", { porosity: chosen.v[0], fractions, label, confidence, confidenceBasis: basis, feasible: isFeasible, alternatives: feasible.filter(f => f !== chosen).map(f => f.idx.map(m => i.minerals![m].name)) },
    "fraction", eq, method, inputs, flags);
}
