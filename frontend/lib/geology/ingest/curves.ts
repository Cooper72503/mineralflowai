/**
 * Identify a LAS file's curves by role and convert them to one unit system:
 * depth ft, bulk density and density correction g/cc, neutron porosity fraction,
 * sonic µs/ft, resistivity ohm-m, gamma ray API, caliper inches, photoelectric factor barns/electron.
 *
 * A role is filled only from a recognised mnemonic in a recognised unit. Two
 * candidates for the same role, or an unknown unit, leave the role empty with the
 * reason; an explicit curve map in the dataset manifest resolves ambiguity.
 */
import type { LasFile } from "./las";

export type CurveRole = "rhob" | "drho" | "nphi" | "dt" | "rt" | "gr" | "cali" | "pe";
export const ROLE_LABEL: Record<CurveRole, string> = { rhob: "bulk density", drho: "density correction", nphi: "neutron porosity", dt: "sonic transit time", rt: "deep resistivity", gr: "gamma ray", cali: "caliper", pe: "photoelectric factor" };

const MNEMONICS: Record<CurveRole, RegExp> = {
  rhob: /^(RHOB|RHOZ|ZDEN|DEN|RHO8|DENB)$/, drho: /^(DRHO|DCOR|ZCOR|HDRA)$/, nphi: /^(NPHI|NPOR|TNPH|CNL|CNC|NPLS|NPSS|NPHS|NPHL)$/,
  dt: /^(DT|DTC|AC|DTCO|DT4P|DTL)$/, rt: /^(ILD|RILD|LLD|RLLD|RT|RD|RDEP|AT90|AF90|RLA5|LL7|RLL3)$/, gr: /^(GR|SGR|GRC|CGR|GRS)$/, cali: /^(CALI|CAL|HCAL|CALX|C1)$/,
  pe: /^(PEF|PE|PEFZ|PEF8|PDPE)$/,
};
const UNITS: Record<CurveRole, Record<string, number>> = {
  rhob: { "G/C3": 1, "G/CC": 1, "GM/CC": 1, "GR/CC": 1, "G/CM3": 1, "GRAM/CC": 1, "K/M3": 0.001, "KG/M3": 0.001 },
  drho: { "G/C3": 1, "G/CC": 1, "GM/CC": 1, "GR/CC": 1, "G/CM3": 1, "K/M3": 0.001, "KG/M3": 0.001 },
  nphi: { "V/V": 1, "DEC": 1, "FRAC": 1, "FRACTION": 1, "PU": 0.01, "P.U.": 0.01, "%": 0.01, "PERCENT": 0.01, "LPU": 0.01, "NAPI": NaN },
  dt: { "US/F": 1, "US/FT": 1, "USEC/FT": 1, "USEC/F": 1, "US/M": 1 / 3.28084, "USEC/M": 1 / 3.28084 },
  rt: { "OHMM": 1, "OHM.M": 1, "OHM-M": 1, "OHMS": 1, "OHM": 1 },
  gr: { "GAPI": 1, "API": 1 },
  cali: { "IN": 1, "INCH": 1, "INCHES": 1, "MM": 1 / 25.4, "CM": 1 / 2.54 },
  pe: { "B/E": 1, "B/EL": 1, "BARN/E": 1, "BARNS/E": 1, "BARNS/ELECTRON": 1 },
};

export interface NormalizedLog {
  depthFt: number[];
  curves: Partial<Record<CurveRole, number[]>>;
  mapping: { role: CurveRole; mnemonic: string; unit: string; factor: number }[];
  unavailable: { role: CurveRole; reason: string }[];
  /** Neutron porosity matrix basis, from the manifest or a header item; null when unknown. */
  neutronMatrix: "limestone" | "sandstone" | "dolomite" | null;
}

export function normalizeLog(las: LasFile, overrides: Partial<Record<CurveRole, string>> = {}, neutronMatrix: NormalizedLog["neutronMatrix"] = null): NormalizedLog {
  const depthFactor = las.depthUnit === "m" ? 3.28084 : 1;
  const out: NormalizedLog = { depthFt: las.rows.map(r => r[0] * depthFactor), curves: {}, mapping: [], unavailable: [], neutronMatrix };
  for (const role of Object.keys(MNEMONICS) as CurveRole[]) {
    const wanted = overrides[role]?.toUpperCase();
    const candidates = las.curves.map((c, i) => ({ c, i })).filter(({ c, i }) => i > 0 && (wanted ? c.mnemonic === wanted : MNEMONICS[role].test(c.mnemonic)));
    if (wanted && !candidates.length) { out.unavailable.push({ role, reason: `The manifest maps ${ROLE_LABEL[role]} to ${wanted}, which is not in the file.` }); continue; }
    if (!candidates.length) continue;
    if (candidates.length > 1) { out.unavailable.push({ role, reason: `Ambiguous ${ROLE_LABEL[role]}: ${candidates.map(x => x.c.mnemonic).join(", ")}. Name one in the manifest's curveMap.` }); continue; }
    const { c, i } = candidates[0];
    const factor = UNITS[role][c.unit.toUpperCase()];
    if (factor === undefined || Number.isNaN(factor)) { out.unavailable.push({ role, reason: `${c.mnemonic} is in "${c.unit}", which is not a recognised ${ROLE_LABEL[role]} unit.` }); continue; }
    out.curves[role] = las.rows.map(r => r[i] * factor);
    out.mapping.push({ role, mnemonic: c.mnemonic, unit: c.unit, factor });
  }
  if (!out.neutronMatrix) {
    const m = `${las.parameters.MATR?.value ?? ""} ${las.parameters.NMAT?.value ?? ""}`.toUpperCase();
    out.neutronMatrix = /LIME|LS\b|CALC/.test(m) ? "limestone" : /SAND|SS\b/.test(m) ? "sandstone" : /DOL/.test(m) ? "dolomite" : null;
  }
  return out;
}
