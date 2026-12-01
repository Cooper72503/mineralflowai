/**
 * Validation of the log-petrophysics engine (petrophysics-logs.ts).
 *   npx tsx lib/engineering/__tests__/petro-validation.mts <dir holding the FORCE 2020 leaderboard CSVs>
 * (a) published worked values (Lucia, Wang and Kerans 1995; Kerans and others 1992), and
 * (b) the density–PE mineral solution scored against FORCE 2020 lithology labels (CC BY 4.0,
 *     https://doi.org/10.5281/zenodo.4351156; leaderboard_test_features.csv / leaderboard_test_target.csv from
 *     github.com/bolgebrygg/Force-2020-Machine-Learning-competition). End members: Kansas Geological Survey,
 *     Geological Log Analysis, "Nuclear Porosity Logs" (quartz 2.65 g/cc, Pe 1.81; calcite 2.71, 5.08; dolomite 2.87, 3.14)
 *     and "Crossplots" (fresh filtrate 1.0 g/cc, U about 0.5 barns/cc).
 * Results are summarised in petro-validation.md.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import type { Input, SourceRef } from "../evidence";
import { lithologyFromLogs, neutronPorosity, separateVugPorosity, sonicPorosity, type Endmember } from "../petrophysics-logs";

const src = (citation: string, locator?: string): SourceRef => ({ kind: "published_study", citation, ...(locator ? { locator } : {}) });
const q = (value: number, unit: Input["unit"], s = src("validation")): Input => ({ value, unit, source: s });
const val = (c: { status: string; value?: unknown; reason?: string }) => { if (c.status !== "calculated") throw Error(c.reason); return c.value as number; };

// ── (a) published worked values ──
const lucia = src("Lucia, Wang and Kerans (1995)", "p. 24");
console.log("(a1) Lucia 1995 p. 24: three-log porosity vs Δt intercept 46.0 us/ft, slope 104 = pseudofluid 150 us/ft");
for (const phi of [0.05, 0.1, 0.15, 0.2]) console.log(`  Δt = ${(46 + 104 * phi).toFixed(1)} → Wyllie φ = ${val(sonicPorosity({ model: "wyllie", transitTime: q(46 + 104 * phi, "us/ft"), matrixTransitTime: q(46, "us/ft", lucia), fluidTransitTime: q(150, "us/ft", lucia) })).toFixed(4)} (expected ${phi})`);
console.log("(a2) Kerans 1992 p. 139: CNL dolomite value 4 pu = true porosity 4 pu below CNL limestone porosity");
for (const cnl of [10, 20, 30]) { const phi = val(neutronPorosity({ reading: q(cnl, "pu"), logBasis: "limestone", valuesBasis: "limestone", matrixNeutron: q(4, "pu"), fluidNeutron: q(100, "pu") })); console.log(`  CNL ${cnl} pu → engine ${(phi * 100).toFixed(2)} pu; constant shift ${cnl - 4} pu; difference ${(phi * 100 - (cnl - 4)).toFixed(2)} pu`); }
console.log("(a3) Lucia 1995 eq. 1 (p. 24) at points read from Fig. 13 (p. 25)");
for (const [phi, dt, figSv] of [[0.10, 54, "0–2"], [0.15, 58, "2–4"], [0.20, 64, "6–8"]] as const) {
  const r = separateVugPorosity({ coefficient: q(2.766e-4, "dimensionless", lucia), exponentSlope: q(-0.1526, "dimensionless", lucia), porosityFactor: q(141.5, "dimensionless", lucia), transitTime: q(dt, "us/ft"), totalPorosity: q(phi, "fraction") });
  console.log(`  φ ${phi}, Δt ${dt}: eq. 1 as printed φsv = ${r.status === "calculated" ? r.value.toExponential(2) : r.reason}; Fig. 13 shows ${figSv} %`);
}

// ── (b) FORCE 2020 density–PE mineral solution ──
const dir = process.argv[2];
if (!dir) { console.log("\n(b) skipped: pass the directory holding the FORCE 2020 leaderboard CSVs"); process.exit(0); }
const kgs = src("Kansas Geological Survey, Geological Log Analysis", "Nuclear Porosity Logs; Crossplots");
const minerals: Endmember[] = [
  { name: "quartz", density: q(2.65, "g/cm3", kgs), pe: q(1.81, "dimensionless", kgs) },
  { name: "calcite", density: q(2.71, "g/cm3", kgs), pe: q(5.08, "dimensionless", kgs) },
  { name: "dolomite", density: q(2.87, "g/cm3", kgs), pe: q(3.14, "dimensionless", kgs) },
];
const fluid: Endmember = { name: "fluid", density: q(1.0, "g/cm3", kgs), pe: q(0.5, "dimensionless", kgs) }; // U = 0.5 barns/cc at ρ 1.0
const feat = readFileSync(path.join(dir, "leaderboard_test_features.csv"), "utf8").trim().split("\n"), targ = readFileSync(path.join(dir, "leaderboard_test_target.csv"), "utf8").trim().split("\n");
const H = feat[0].split(";"), col = (n: string) => H.indexOf(n);
const LABEL: Record<string, string> = { "30000": "Sandstone", "65030": "Sandstone/Shale", "65000": "Shale", "80000": "Marl", "74000": "Dolomite", "70000": "Limestone", "70032": "Chalk", "88000": "Halite", "86000": "Anhydrite", "99000": "Tuff", "90000": "Coal", "93000": "Basement" };
const EXPECT: Record<string, string> = { Sandstone: "quartz", Limestone: "calcite", Chalk: "calcite", Dolomite: "dolomite" };
const all: Record<string, number> = {}, conf: Record<string, Record<string, number>> = {};
let n = 0, scored = 0, right = 0, feasibleN = 0, feasibleRight = 0, sureN = 0, sureRight = 0, noLogs = 0;
for (let k = 1; k < feat.length; k++) {
  const f = feat[k].split(";"), t = targ[k].split(";");
  if (f[0] !== t[0] || f[1] !== t[1]) throw Error(`row ${k} does not align`);
  const label = LABEL[t[2]] ?? t[2]; all[label] = (all[label] ?? 0) + 1; n++;
  const rho = Number(f[col("RHOB")]), pe = Number(f[col("PEF")]);
  if (!EXPECT[label]) continue;
  if (!(f[col("RHOB")] && f[col("PEF")] && Number.isFinite(rho) && Number.isFinite(pe) && rho > 1 && rho < 3.2 && pe > 0 && pe < 10)) { noLogs++; continue; }
  const r = lithologyFromLogs({ readings: { density: q(rho, "g/cm3"), pe: q(pe, "dimensionless") }, minerals, fluid });
  if (r.status !== "calculated") continue;
  const want = EXPECT[label], got = r.value.label, ok = got === want;
  scored++; if (ok) right++;
  if (r.value.feasible) { feasibleN++; if (ok) feasibleRight++; }
  if (r.value.feasible && r.value.confidence === 1) { sureN++; if (ok) sureRight++; }
  (conf[label] ??= {})[got] = (conf[label][got] ?? 0) + 1;
}
const pc = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1)}% (${a}/${b})` : "n/a");
console.log(`\n(b) FORCE 2020 leaderboard set: ${n} labelled samples. Labels: ${Object.entries(all).sort((a, b) => b[1] - a[1]).map(([l, c]) => `${l} ${c}`).join(", ")}`);
console.log(`  scored (Sandstone, Limestone, Chalk, Dolomite with RHOB and PEF): ${scored}; without usable RHOB/PEF: ${noLogs}`);
console.log(`  accuracy all scored: ${pc(right, scored)}; inside the end-member polygon: ${pc(feasibleRight, feasibleN)}; unique (confidence 1): ${pc(sureRight, sureN)}`);
for (const [l, m] of Object.entries(conf)) { const tot = Object.values(m).reduce((s, x) => s + x, 0); console.log(`  ${l} (${tot}): ${Object.entries(m).sort((a, b) => b[1] - a[1]).map(([g, c]) => `${g} ${((100 * c) / tot).toFixed(1)}%`).join(", ")} → recall ${pc(m[EXPECT[l]] ?? 0, tot)}`); }

// ── (b2) density–neutron on the carbonate/evaporite labels only (the San Andres question: limestone vs dolomite vs anhydrite).
// Calcite 0 pu and fluid 100 pu are the limestone scale's definition; dolomite 4 pu and anhydrite −0.2 pu (CNL) and anhydrite
// 2.95 g/cm3 are Kerans and others (1992) Table 9 (p. 140), a Seminole field calibration; FORCE NPHI is taken as limestone-scaled
// (the dataset does not state the scale — an assumption of this test only).
const kerans = src("Kerans and others (1992)", "p. 140, Table 9"), scale = src("limestone neutron scale (definition)");
const dn: Endmember[] = [
  { name: "calcite", density: q(2.71, "g/cm3", kgs), neutron: q(0, "pu", scale) },
  { name: "dolomite", density: q(2.87, "g/cm3", kgs), neutron: q(4, "pu", kerans) },
  { name: "anhydrite", density: q(2.95, "g/cm3", kerans), neutron: q(-0.2, "pu", kerans) },
];
const dnFluid: Endmember = { name: "fluid", density: q(1.0, "g/cm3", kgs), neutron: q(100, "pu", scale) };
const EX2: Record<string, string> = { Limestone: "calcite", Chalk: "calcite", Dolomite: "dolomite", Anhydrite: "anhydrite" };
const c2: Record<string, Record<string, number>> = {};
let s2 = 0, r2 = 0, f2 = 0, fr2 = 0;
for (let k = 1; k < feat.length; k++) {
  const f = feat[k].split(";"), label = LABEL[targ[k].split(";")[2]] ?? "";
  if (!EX2[label] || !f[col("RHOB")] || !f[col("NPHI")]) continue;
  const rho = Number(f[col("RHOB")]), nphi = Number(f[col("NPHI")]);
  if (!(rho > 1 && rho < 3.2 && nphi > -0.15 && nphi < 1)) continue;
  const r = lithologyFromLogs({ readings: { density: q(rho, "g/cm3"), neutron: q(nphi, "fraction") }, minerals: dn, fluid: dnFluid, neutronBasis: { log: "limestone", values: "limestone" } });
  if (r.status !== "calculated") continue;
  const ok = r.value.label === EX2[label]; s2++; if (ok) r2++; if (r.value.feasible) { f2++; if (ok) fr2++; }
  (c2[label] ??= {})[r.value.label] = (c2[label][r.value.label] ?? 0) + 1;
}
console.log(`\n(b2) density–neutron, carbonate/evaporite labels: accuracy ${pc(r2, s2)}; inside the end-member polygon ${pc(fr2, f2)}`);
for (const [l, m] of Object.entries(c2)) { const tot = Object.values(m).reduce((s, x) => s + x, 0); console.log(`  ${l} (${tot}): ${Object.entries(m).sort((a, b) => b[1] - a[1]).map(([g, c]) => `${g} ${((100 * c) / tot).toFixed(1)}%`).join(", ")} → recall ${pc(m[EX2[l]] ?? 0, tot)}`); }
