/**
 * Compare a digitized curve with the original digital (LAS) curve of the same logging run, by the criteria
 * pre-registered in docs/validation/raster-log-acceptance-criteria-2026-12-02.md (D1, D2, C1, E1, E2, V1) and
 * extended to Texas pairs by docs/validation/raster-log-texas-pairs-protocol-2026-12-02.md.
 *
 * Raw digitized values are compared in the curve's units: no rescaling, offset or gain correction; only a
 * declared unit factor (v/v ↔ %) chosen from magnitudes. The least-squares gain and offset are reported as a
 * diagnostic of scale calibration and never change a pass.
 */
import type { LasFile } from "./las";

export type Family = "gamma_ray" | "sp" | "neutron" | "sonic" | "resistivity";

/** LAS mnemonics that carry each family (Kansas protocol rule 4). */
export const LAS_MNEMONICS: Record<Family, RegExp> = {
  gamma_ray: /^(GR|GRC|SGR|CGR|GRD|GRS|ECGR|HGR|GR_EDTC)$/i,
  sp: /^(SP|SPR|SPC)$/i,
  neutron: /^(NPHI|CNPOR|NPOR|CNL|NPHS|CNLS|TNPH|NPHL|CNC|CNCF)$/i,
  sonic: /^(DT|DTC|AC|DTCO|DT4P)$/i,
  resistivity: /^(ILD|RILD|RT|LLD|RLA5|AT90|M2R9|HDRS|RD|RDEP|AHT90|RT90)$/i,
};
/** The API-standard track declared in the protocol when the digitizer gives none. */
export const STANDARD_TRACK: Record<Family, { track: number; span: number }> = { gamma_ray: { track: 1, span: 1 }, sp: { track: 1, span: 1 }, resistivity: { track: 2, span: 1 }, neutron: { track: 2, span: 2 }, sonic: { track: 2, span: 2 } };
export const C1_MIN: Record<Family, number> = { gamma_ray: 0.9, neutron: 0.9, sonic: 0.9, resistivity: 0.85, sp: 0.85 };
const DIGITIZING_VENDOR = /digitiz|neuralog|raster|scanned|logs online|mj systems|\btgs\b|petroweb/i;

/** The families a LAS file carries, with the curve that carries each (first match). */
export function lasFamilies(las: LasFile): { family: Family; mnemonic: string; unit: string; index: number }[] {
  const out: { family: Family; mnemonic: string; unit: string; index: number }[] = [];
  for (const f of Object.keys(LAS_MNEMONICS) as Family[]) {
    const i = las.curves.findIndex((c, k) => k > 0 && LAS_MNEMONICS[f].test(c.mnemonic.trim()));
    if (i > 0) out.push({ family: f, mnemonic: las.curves[i].mnemonic, unit: las.curves[i].unit, index: i });
  }
  return out;
}

/** Protocol eligibility of the LAS as the original recording of the same run. */
export function lasEligibility(las: LasFile, logDate: string | null): { eligible: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const header = [...Object.values(las.well), ...Object.values(las.parameters)].map(x => `${x.value ?? ""} ${x.description ?? ""}`).join(" ");
  if (DIGITIZING_VENDOR.test(header)) reasons.push("the LAS header names a digitizing vendor or process");
  const d = las.date ? Date.parse(las.date) : NaN, ref = logDate ? Date.parse(logDate) : NaN;
  if (Number.isFinite(d) && Number.isFinite(ref) && Math.abs(d - ref) > 2 * 86_400_000) reasons.push(`the LAS run date ${las.date} is more than 2 days from the TRRC log date ${logDate}`);
  return { eligible: !reasons.length, reasons };
}

export interface Comparison {
  overlap: number; spanUnits: number; unitFactor: number;
  D1_residualFt: number; D2_lagFt: number; rAtBestLag: number; C1_r: number; E1_medianPctSpan: number | null; E2_p90PctSpan: number | null; V1_coverage: number;
  E1_median: number | null; E2_p90: number | null;
  pass: { D1: boolean; D2: boolean; C1: boolean; E1: boolean; E2: boolean; V1: boolean }; allPass: boolean;
  /** Diagnostics (never counted): least-squares digitized = gain·LAS + offset (offset as % of span), and a sign/identity check. */
  diagnostic: { gain: number | null; offsetPctSpan: number | null; wrongCurve: boolean };
}

const corr = (ps: [number, number][]) => {
  const n = ps.length; if (n < 20) return NaN;
  const mx = ps.reduce((s, p) => s + p[0], 0) / n, my = ps.reduce((s, p) => s + p[1], 0) / n;
  let sxy = 0, sxx = 0, syy = 0; for (const [x, y] of ps) { sxy += (x - mx) * (y - my); sxx += (x - mx) ** 2; syy += (y - my) ** 2; }
  return sxy / Math.sqrt(sxx * syy);
};

export function compareCurve(o: { curve: { depthFt: number; value: number | null }[]; scale: { left: number; right: number; log: boolean }; depthResidualFt: number; las: LasFile; lasIndex: number; family: Family; unitFactor?: number | "auto" }): Comparison {
  const sc = o.scale, T = (v: number) => (sc.log ? Math.log10(v) : v);
  const raw = o.las.rows.map(r => r[o.lasIndex]).filter(Number.isFinite).sort((p, q) => p - q), lasMed = raw.length ? Math.abs(raw[Math.floor(raw.length / 2)]) : 0, sspan = Math.abs(sc.right - sc.left);
  const k = o.unitFactor === undefined || o.unitFactor === "auto" ? (lasMed < 1 && sspan >= 2 ? 100 : lasMed > 1.5 && sspan < 2 ? 0.01 : 1) : o.unitFactor;
  const lo = Math.min(sc.left, sc.right), hi = Math.max(sc.left, sc.right), spanU = sc.log ? Math.abs(Math.log10(sc.right) - Math.log10(sc.left)) : hi - lo;
  const pts = o.las.rows.map(r => [r[0], r[o.lasIndex] * k] as const).filter(([d, v]) => Number.isFinite(d) && Number.isFinite(v) && (!sc.log || v > 0)).sort((p, q) => p[0] - q[0]);
  const at = (d: number): number | null => {
    let l = 0, h = pts.length - 1; if (!pts.length || d < pts[0][0] || d > pts[h][0]) return null;
    while (h - l > 1) { const m = (l + h) >> 1; if (pts[m][0] <= d) l = m; else h = m; }
    const [d0, v0] = pts[l], [d1, v1] = pts[h]; if (d1 - d0 > 2) return null;
    return d1 === d0 ? v0 : v0 + ((v1 - v0) * (d - d0)) / (d1 - d0);
  };
  const pairs = (lag: number) => o.curve.flatMap(c => { if (c.value === null || (sc.log && c.value <= 0)) return []; const r = at(c.depthFt + lag); return r !== null ? [[T(c.value), T(r)] as [number, number]] : []; });
  let best = { lag: 0, r: -2 }; for (let lag = -30; lag <= 30; lag += 0.5) { const r = corr(pairs(lag)); if (r > best.r) best = { lag, r }; }
  const p0 = pairs(0), errs = p0.map(([x, y]) => Math.abs(x - y)).sort((p, q) => p - q), q = (f: number) => errs[Math.min(errs.length - 1, Math.floor(f * errs.length))];
  const inSpan = o.curve.filter(c => { const r = at(c.depthFt); return r !== null && r >= lo && r <= hi; });
  const cov = inSpan.length ? inSpan.filter(c => c.value !== null).length / inSpan.length : 0;
  const r0 = corr(p0);
  // Least-squares digitized (y) on LAS (x), in comparison units.
  let gain: number | null = null, offset: number | null = null;
  if (p0.length >= 20) { const n = p0.length, mx = p0.reduce((s, p) => s + p[1], 0) / n, my = p0.reduce((s, p) => s + p[0], 0) / n; let sxy = 0, sxx = 0; for (const [y, x] of p0) { sxy += (x - mx) * (y - my); sxx += (x - mx) ** 2; } gain = sxx ? sxy / sxx : null; offset = gain === null ? null : my - gain * mx; }
  const m = { D1_residualFt: o.depthResidualFt, D2_lagFt: best.lag, rAtBestLag: +best.r.toFixed(3), C1_r: Number.isFinite(r0) ? +r0.toFixed(3) : NaN,
    E1_medianPctSpan: errs.length ? +((100 * q(0.5)) / spanU).toFixed(1) : null, E2_p90PctSpan: errs.length ? +((100 * q(0.9)) / spanU).toFixed(1) : null, V1_coverage: +cov.toFixed(3) };
  const pass = { D1: m.D1_residualFt <= 1, D2: Math.abs(m.D2_lagFt) <= 2, C1: m.C1_r >= C1_MIN[o.family], E1: (m.E1_medianPctSpan ?? 999) <= 5, E2: (m.E2_p90PctSpan ?? 999) <= 12, V1: m.V1_coverage >= 0.7 };
  return { overlap: p0.length, spanUnits: spanU, unitFactor: k, ...m, E1_median: errs.length ? q(0.5) : null, E2_p90: errs.length ? q(0.9) : null, pass, allPass: Object.values(pass).every(Boolean),
    diagnostic: { gain: gain === null ? null : +gain.toFixed(3), offsetPctSpan: offset === null ? null : +((100 * offset) / spanU).toFixed(1) + 0, wrongCurve: Number.isFinite(r0) ? r0 < 0.5 : false } };
}

/** The Texas decision rule (pre-registered) for one family, given the Kansas verdict and the Texas usable curves. */
export function texasDecision(kansasPassed: boolean, usable: { api10: string; allPass: boolean }[]): { verdict: "confirmed" | "revoked" | "not_enough_texas_evidence" | "validated_on_texas" | "not_validated"; reason: string } {
  const wrong = usable.filter(u => !u.allPass), wells = new Set(usable.map(u => u.api10)).size;
  if (kansasPassed) {
    if (wrong.length) return { verdict: "revoked", reason: `${wrong.length} usable Texas curve(s) failed the criteria (${wrong.map(w => w.api10).join(", ")})` };
    if (wells < 3) return { verdict: "not_enough_texas_evidence", reason: `${wells} usable Texas well(s); 3 are needed to confirm` };
    return { verdict: "confirmed", reason: `all ${wells} usable Texas curves met every criterion` };
  }
  if (!wrong.length && wells >= 5) return { verdict: "validated_on_texas", reason: `${wells} usable Texas wells, every one met every criterion` };
  return { verdict: "not_validated", reason: wrong.length ? `${wrong.length} usable Texas curve(s) failed the criteria` : `${wells} usable Texas well(s); 5 are needed without a Kansas pass` };
}
