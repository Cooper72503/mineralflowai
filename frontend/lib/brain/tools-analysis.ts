/**
 * Calculations on evidence already in the ledger: structure from formation tops
 * (with depth-datum normalization, uncertainty and a closure test), formation-pick
 * reconciliation across operators, initial-test rates against structural
 * position, an inventory of completed and uncompleted intervals, and the
 * structural position of wells around a field. Inputs come only from evidence
 * ids; every output declares its units.
 */
import { err, evidenceOf, formationKey, json, obj, round, str, strs, type ToolContext, type ToolDef } from "./tool-kit";
import type { EvidenceItem } from "./ledger";

const MI_PER_DEG_LAT = 364_000 / 5280; // 68.94 mi per degree of latitude, as the earlier structure calculation used
type Pt = { x: number; y: number };

// ─── numerics ─────────────────────────────────────────────────────────────

/** Least squares: coefficients, residual sum of squares and the coefficient covariance. */
export function lstsq(X: number[][], z: number[]): { beta: number[]; rss: number; cov: number[][] | null } | null {
  const n = X.length, p = X[0]?.length ?? 0;
  if (n < p) return null;
  const A = Array.from({ length: p }, (_, i) => Array.from({ length: p }, (_, j) => X.reduce((s, r) => s + r[i] * r[j], 0)));
  const r = Array.from({ length: p }, (_, i) => X.reduce((s, row, k) => s + row[i] * z[k], 0));
  const inv = invert(A);
  if (!inv) return null;
  const beta = inv.map(row => row.reduce((s, v, j) => s + v * r[j], 0));
  const rss = X.reduce((s, row, k) => s + (z[k] - row.reduce((t, v, j) => t + v * beta[j], 0)) ** 2, 0);
  const s2 = n > p ? rss / (n - p) : NaN;
  return { beta, rss, cov: Number.isFinite(s2) ? inv.map(row => row.map(v => v * s2)) : null };
}
function invert(A: number[][]): number[][] | null {
  const n = A.length, M = A.map((row, i) => [...row, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let k = c + 1; k < n; k++) if (Math.abs(M[k][c]) > Math.abs(M[piv][c])) piv = k;
    if (Math.abs(M[piv][c]) < 1e-10) return null;
    [M[c], M[piv]] = [M[piv], M[c]];
    const d = M[c][c];
    for (let j = 0; j < 2 * n; j++) M[c][j] /= d;
    for (let k = 0; k < n; k++) if (k !== c) { const f = M[k][c]; for (let j = 0; j < 2 * n; j++) M[k][j] -= f * M[c][j]; }
  }
  return M.map(row => row.slice(n));
}
function lgamma(x: number): number {
  const g = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let y = x, t = x + 5.5; t -= (x + 0.5) * Math.log(t);
  let s = 1.000000000190015; for (const c of g) s += c / ++y;
  return -t + Math.log((2.5066282746310005 * s) / x);
}
function betacf(a: number, b: number, x: number): number {
  let c = 1, d = 1 - ((a + b) * x) / (a + 1); if (Math.abs(d) < 1e-30) d = 1e-30; d = 1 / d; let h = d;
  for (let m = 1; m <= 200; m++) {
    const m2 = 2 * m; let aa = (m * (b - m) * x) / ((a + m2 - 1) * (a + m2));
    d = 1 + aa * d; if (Math.abs(d) < 1e-30) d = 1e-30; c = 1 + aa / c; if (Math.abs(c) < 1e-30) c = 1e-30; d = 1 / d; h *= d * c;
    aa = (-(a + m) * (a + b + m) * x) / ((a + m2) * (a + m2 + 1));
    d = 1 + aa * d; if (Math.abs(d) < 1e-30) d = 1e-30; c = 1 + aa / c; if (Math.abs(c) < 1e-30) c = 1e-30; d = 1 / d; const del = d * c; h *= del;
    if (Math.abs(del - 1) < 3e-12) break;
  }
  return h;
}
/** Regularized incomplete beta I_x(a, b). */
function ibeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0; if (x >= 1) return 1;
  const bt = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2) ? (bt * betacf(a, b, x)) / a : 1 - (bt * betacf(b, a, 1 - x)) / b;
}
/** Upper-tail probability of an F statistic. */
export const fPValue = (F: number, d1: number, d2: number) => (F <= 0 ? 1 : ibeta(d2 / (d2 + d1 * F), d2 / 2, d1 / 2));
const ranks = (v: number[]) => { const idx = v.map((x, i) => [x, i] as const).sort((a, b) => a[0] - b[0]); const r = Array(v.length).fill(0); for (let i = 0; i < idx.length;) { let j = i; while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++; for (let k = i; k <= j; k++) r[idx[k][1]] = (i + j) / 2 + 1; i = j + 1; } return r; };
/** Spearman rank correlation, or null below four pairs. */
export function spearman(a: number[], b: number[]): number | null {
  if (a.length < 4) return null;
  const ra = ranks(a), rb = ranks(b), n = a.length, ma = (n + 1) / 2;
  const cov = ra.reduce((s, v, i) => s + (v - ma) * (rb[i] - ma), 0), va = ra.reduce((s, v) => s + (v - ma) ** 2, 0), vb = rb.reduce((s, v) => s + (v - ma) ** 2, 0);
  return va && vb ? round(cov / Math.sqrt(va * vb), 3) : null;
}
const significant = (rho: number | null, n: number) => rho !== null && Math.abs(rho) * Math.sqrt(n - 1) > 1.96;
function hull(pts: Pt[]): Pt[] {
  const p = [...pts].sort((a, b) => a.x - b.x || a.y - b.y); if (p.length < 3) return p;
  const cross = (o: Pt, a: Pt, b: Pt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lo: Pt[] = [], up: Pt[] = [];
  for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (const q of [...p].reverse()) { while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  return [...lo.slice(0, -1), ...up.slice(0, -1)];
}
const inside = (h: Pt[], q: Pt) => h.length >= 3 && h.every((a, i) => { const b = h[(i + 1) % h.length]; return (b.x - a.x) * (q.y - a.y) - (b.y - a.y) * (q.x - a.x) >= -1e-9; });

// ─── shared readers ───────────────────────────────────────────────────────

interface W2Data { api10?: string; filedOn?: string | null; completedOn?: string | null; elevation?: { ft: number; datum: string } | null; totalDepthTvdFt?: number | null; perforations?: { fromFt: number; toFt: number }[]; formationTops?: { formation: string; tvdFt: number | null }[]; potentialTest?: { testedOn?: string | null; oilBopd?: number | null; gasMcfd?: number | null; waterBwpd?: number | null; gor?: number | null } | null }
function completion(ctx: ToolContext, id: string): { e: EvidenceItem; d: W2Data } | string {
  const e = ctx.ledger.evidence.get(id);
  if (!e) return `${id}: not in the ledger`;
  if (e.tool !== "get_completion_records" || e.kind !== "record") return `${id}: not a completion filing`;
  return { e, d: e.data as W2Data };
}
/** "GL"/"GR" → ground; "RKB"/"KB"/"DF"/"RT" → rig floor. */
export const datumClass = (d: string | undefined | null): "ground" | "rig" | "unknown" => !d ? "unknown" : /^(GL|GR|G\.?L\.?|GROUND)/i.test(d.trim()) ? "ground" : /^(R?KB|K\.?B\.?|DF|D\.?F\.?|RT|KBE)/i.test(d.trim()) ? "rig" : "unknown";
const local = (lat0: number, lng0: number) => { const miLng = MI_PER_DEG_LAT * Math.cos((lat0 * Math.PI) / 180); return { miLng, xy: (lat: number, lng: number) => ({ x: (lng - lng0) * miLng, y: (lat - lat0) * MI_PER_DEG_LAT }) }; };

interface PlaneFit { a: number; b: number; c: number; cov: number[][] | null; rss: number }
function fitPlane(pts: (Pt & { z: number })[]): PlaneFit | null {
  const f = lstsq(pts.map(p => [1, p.x, p.y]), pts.map(p => p.z));
  return f ? { a: f.beta[0], b: f.beta[1], c: f.beta[2], cov: f.cov, rss: f.rss } : null;
}
const dipOf = (b: number, c: number) => ({ dip: Math.hypot(b, c), az: (((Math.atan2(-b, -c) * 180) / Math.PI) + 360) % 360 });

// ─── structure_from_tops ──────────────────────────────────────────────────

export const STRUCTURE_UNITS: Record<string, string> = { wellsUsed: "count", "wells[].elevationFt": "ft", "wells[].topTvdFt": "ft", "wells[].subseaFt": "ft", "wells[].subseaNormalizedFt": "ft", "wells[].residualFt": "ft", "wells[].lat": "deg", "wells[].lng": "deg", "wells[].xMi": "mi", "wells[].yMi": "mi",
  highestSubseaFt: "ft", lowestSubseaFt: "ft", reliefFt: "ft", spanFromFirstWellMiles: "mi", "plane.dipFtPerMile": "ft/mile", "plane.dipSeFtPerMile": "ft/mile", "plane.downDipAzimuthDeg": "deg", "plane.azimuthSeDeg": "deg", "plane.rmsMisfitFt": "ft",
  "datum.groundWells": "count", "datum.rigWells": "count", "datum.offsetFt": "ft", "datum.offsetSeFt": "ft", "leaveOneOut.dipMinFtPerMile": "ft/mile", "leaveOneOut.dipMaxFtPerMile": "ft/mile", "leaveOneOut.azimuthMinDeg": "deg", "leaveOneOut.azimuthMaxDeg": "deg",
  "quadratic.rmsMisfitFt": "ft", "quadratic.fStatistic": "dimensionless", "quadratic.pValue": "probability", "quadratic.crest.subseaFt": "ft", "quadratic.crest.lat": "deg", "quadratic.crest.lng": "deg", "quadratic.closure.amplitudeFt": "ft", "quadratic.closure.spillSubseaFt": "ft" };

export const structureFromTops: ToolDef = {
  spec: { name: "structure_from_tops", description: "Structure of a formation top from completion-filing evidence. Subsea = filed elevation − filed top depth. With three or more wells: a least-squares plane (dip in ft/mile with standard error, down-dip azimuth with standard error, RMS misfit and each well's residual). When rig-floor (KB/DF) and ground-level (GL) elevations are mixed, it estimates the datum offset from the data and normalizes ground-datum wells when the offset is significant. With five or more wells, a leave-one-out dip range; with seven or more, a quadratic surface tested against the plane (F-test) and a closure check (crest inside the wells, spill point, amplitude). Coordinates come from the well results.", parameters: obj({ formation: str("Text the formation-top name contains, e.g. 'WICHITA' or 'SAN ANDRES'"), completion_evidence: strs("Evidence ids from get_completion_records") }) },
  async run(i: { formation: string; completion_evidence: string[] }, ctx) {
    type Row = { api10: string; evidence: string; elevationFt: number; datum: string; topTvdFt: number; subseaFt: number; lat: number; lng: number };
    const rows: Row[] = [], skipped: string[] = [];
    for (const id of i.completion_evidence) {
      const c = completion(ctx, id); if (typeof c === "string") { skipped.push(c); continue; }
      const { d } = c;
      const top = d.formationTops?.find(t => t.formation.toUpperCase().includes(i.formation.toUpperCase()) && t.tvdFt !== null && !/^BASE/i.test(t.formation));
      const w = d.api10 ? ctx.wells.get(d.api10) : undefined;
      if (!top) { skipped.push(`${id}: no ${i.formation} top filed`); continue; }
      if (!d.elevation) { skipped.push(`${id}: no elevation filed`); continue; }
      if (!w) { skipped.push(`${id}: well location unknown (look the well up or list the field's wells first)`); continue; }
      if (rows.some(r => r.api10 === d.api10)) { skipped.push(`${id}: ${d.api10} already used from another filing`); continue; }
      rows.push({ api10: d.api10!, evidence: id, elevationFt: d.elevation.ft, datum: d.elevation.datum, topTvdFt: top.tvdFt!, subseaFt: d.elevation.ft - top.tvdFt!, lat: w.lat, lng: w.lng });
    }
    if (!rows.length) return err(`No usable ${i.formation} tops: ${skipped.join("; ")}`);
    const lat0 = rows.reduce((s, r) => s + r.lat, 0) / rows.length, lng0 = rows.reduce((s, r) => s + r.lng, 0) / rows.length;
    const L = local(lat0, lng0);
    const pts = rows.map(r => ({ ...r, ...L.xy(r.lat, r.lng), cls: datumClass(r.datum) }));
    const n = pts.length;

    // Datum: a ground-elevation flag in the regression estimates how far ground-datum wells sit from rig-datum wells.
    const ground = pts.filter(p => p.cls === "ground").length, rig = pts.filter(p => p.cls === "rig").length;
    let datum = { groundWells: ground, rigWells: rig, offsetFt: null as number | null, offsetSeFt: null as number | null, applied: false, note: "" };
    if (ground >= 2 && rig >= 2 && n >= 6) {
      const f = lstsq(pts.map(p => [1, p.x, p.y, p.cls === "ground" ? 1 : 0]), pts.map(p => p.subseaFt));
      if (f?.cov) {
        const off = f.beta[3], se = Math.sqrt(f.cov[3][3]);
        const apply = off < 0 && Math.abs(off) <= 40 && Math.abs(off) > 2 * se;
        datum = { ...datum, offsetFt: round(off), offsetSeFt: round(se), applied: apply, note: apply ? `Ground-datum wells sit ${round(-off)} ft (±${round(se)}) deeper than rig-datum wells after removing the trend, consistent with depths measured from an unrecorded rig floor; their subsea values were raised by that amount.` : `Estimated ground-vs-rig datum offset ${round(off)} ft (±${round(se)}) is not significant or not a plausible rig height, so no correction was applied.` };
      }
    } else datum.note = ground && rig ? "Too few wells of each datum type to estimate an offset; datums are mixed and uncorrected." : "All wells share one elevation datum type.";
    const z = pts.map(p => p.subseaFt - (datum.applied && p.cls === "ground" ? datum.offsetFt! : 0));

    const fit = n >= 3 ? fitPlane(pts.map((p, k) => ({ x: p.x, y: p.y, z: z[k] }))) : null;
    let plane = null as null | { dipFtPerMile: number; dipSeFtPerMile: number | null; downDipAzimuthDeg: number; azimuthSeDeg: number | null; rmsMisfitFt: number };
    const residual = (k: number) => fit ? z[k] - (fit.a + fit.b * pts[k].x + fit.c * pts[k].y) : null;
    if (fit) {
      const { dip, az } = dipOf(fit.b, fit.c);
      let dipSe: number | null = null, azSe: number | null = null;
      if (fit.cov && dip > 0) {
        const S = [[fit.cov[1][1], fit.cov[1][2]], [fit.cov[2][1], fit.cov[2][2]]];
        const q = (J: number[]) => J[0] * (S[0][0] * J[0] + S[0][1] * J[1]) + J[1] * (S[1][0] * J[0] + S[1][1] * J[1]);
        dipSe = round(Math.sqrt(Math.max(0, q([fit.b / dip, fit.c / dip]))));
        azSe = round((Math.sqrt(Math.max(0, q([fit.c / dip ** 2, -fit.b / dip ** 2]))) * 180) / Math.PI);
      }
      plane = { dipFtPerMile: round(dip), dipSeFtPerMile: dipSe, downDipAzimuthDeg: Math.round(az), azimuthSeDeg: azSe, rmsMisfitFt: round(Math.sqrt(fit.rss / n)) };
    }
    let leaveOneOut = null as null | { dipMinFtPerMile: number; dipMaxFtPerMile: number; azimuthMinDeg: number; azimuthMaxDeg: number; mostInfluentialWell: string };
    if (fit && n >= 5) {
      const runs = pts.map((p, k) => { const f = fitPlane(pts.filter((_, j) => j !== k).map((q, j2) => ({ x: q.x, y: q.y, z: z.filter((_, j) => j !== k)[j2] }))); return f ? { api10: p.api10, ...dipOf(f.b, f.c) } : null; }).filter((r): r is NonNullable<typeof r> => !!r);
      const base = dipOf(fit.b, fit.c), unwrap = (a: number) => ((a - base.az + 540) % 360) - 180 + base.az;
      const most = runs.reduce((m, r) => Math.abs(r.dip - base.dip) > Math.abs(m.dip - base.dip) ? r : m, runs[0]);
      leaveOneOut = { dipMinFtPerMile: round(Math.min(...runs.map(r => r.dip))), dipMaxFtPerMile: round(Math.max(...runs.map(r => r.dip))), azimuthMinDeg: Math.round((unwrap(Math.min(...runs.map(r => unwrap(r.az)))) + 360) % 360), azimuthMaxDeg: Math.round((unwrap(Math.max(...runs.map(r => unwrap(r.az)))) + 360) % 360), mostInfluentialWell: most.api10 };
    }
    let quadratic = null as null | Record<string, unknown>, quadBeta: number[] | null = null;
    if (fit && n >= 7) {
      const q = lstsq(pts.map(p => [1, p.x, p.y, p.x * p.x, p.x * p.y, p.y * p.y]), z);
      if (q) {
        quadBeta = q.beta;
        const F = ((fit.rss - q.rss) / 3) / (q.rss / (n - 6)), p = n > 6 && q.rss > 0 ? fPValue(F, 3, n - 6) : null;
        const [, b, c, d, e2, f] = q.beta, det = 4 * d * f - e2 * e2;
        let crest = null as null | { lat: number; lng: number; subseaFt: number; insideWells: boolean };
        let closure = null as null | { present: boolean; amplitudeFt: number | null; spillSubseaFt: number | null };
        const H = hull(pts);
        if (2 * d < 0 && det > 0) {
          const x = (-2 * f * b + e2 * c) / det, y = (e2 * b - 2 * d * c) / det;
          const zz = (X: number, Y: number) => q.beta[0] + b * X + c * Y + d * X * X + e2 * X * Y + f * Y * Y;
          crest = { lat: round(lat0 + y / MI_PER_DEG_LAT, 5), lng: round(lng0 + x / L.miLng, 5), subseaFt: round(zz(x, y)), insideWells: inside(H, { x, y }) };
          if (crest.insideWells) {
            let spill = -Infinity;
            H.forEach((a, k) => { const bb = H[(k + 1) % H.length]; for (let t = 0; t <= 50; t++) spill = Math.max(spill, zz(a.x + ((bb.x - a.x) * t) / 50, a.y + ((bb.y - a.y) * t) / 50)); });
            closure = { present: crest.subseaFt > spill, amplitudeFt: round(crest.subseaFt - spill), spillSubseaFt: round(spill) };
          } else closure = { present: false, amplitudeFt: null, spillSubseaFt: null };
        } else closure = { present: false, amplitudeFt: null, spillSubseaFt: null };
        quadratic = { rmsMisfitFt: round(Math.sqrt(q.rss / n)), fStatistic: round(F, 2), pValue: p === null ? null : round(p, 4), betterThanPlane: p !== null && p < 0.05, crest, closure,
          note: "A quadratic trend surface. Its crest and closure describe the fitted surface, not a mapped trap; closure amplitude depends on well coverage and is meaningful only where the quadratic fits significantly better than the plane." };
      }
    }
    const sub = pts.map(p => p.subseaFt);
    const spanMiles = round(Math.max(...pts.map(p => Math.hypot(p.x - pts[0].x, p.y - pts[0].y))), 2);
    const data = { formation: i.formation, wellsUsed: n,
      wells: pts.map((p, k) => ({ api10: p.api10, evidence: p.evidence, elevationFt: p.elevationFt, elevationDatum: p.datum, datumClass: p.cls, topTvdFt: p.topTvdFt, subseaFt: p.subseaFt, subseaNormalizedFt: round(z[k]), residualFt: residual(k) === null ? null : round(residual(k)!), lat: p.lat, lng: p.lng, xMi: round(p.x, 3), yMi: round(p.y, 3) })),
      highestSubseaFt: Math.max(...sub), lowestSubseaFt: Math.min(...sub), reliefFt: Math.max(...sub) - Math.min(...sub), spanFromFirstWellMiles: spanMiles, plane, datum, leaveOneOut, quadratic,
      surface: { lat0, lng0, miPerDegLat: MI_PER_DEG_LAT, miPerDegLng: L.miLng, plane: fit ? [fit.a, fit.b, fit.c] : null, quadratic: quadBeta, coordinates: "x miles east and y miles north of (lat0, lng0); surface gives normalized subsea in ft" },
      skipped, method: "subsea = filed elevation − filed top depth; least squares in local miles; datum offset by a ground-datum indicator term; dip and azimuth standard errors by the delta method",
      flags: ["W-2 filings do not state the depth reference; the datum offset is estimated from the data, not read from a log header.", "Operator-filed formation tops are picks of unstated method and may follow different conventions (see reconcile_formation_picks)."] };
    const e = ctx.ledger.addEvidence({ tool: "structure_from_tops", kind: "calculated", units: STRUCTURE_UNITS, summary: `${i.formation} top: ${n} wells, subsea ${Math.min(...sub)} to ${Math.max(...sub)} ft${plane ? `, planar dip ${plane.dipFtPerMile}${plane.dipSeFtPerMile !== null ? ` ± ${plane.dipSeFtPerMile}` : ""} ft/mile toward ${plane.downDipAzimuthDeg}°, RMS ${plane.rmsMisfitFt} ft` : ""}${datum.applied ? "; datum-normalized" : ""}${quadratic?.betterThanPlane ? "; quadratic surface fits better than the plane" : ""}`,
      source: { label: "MineralFlow structural calculation from TRRC completion filings" }, scope: { level: n > 1 ? "wells" : "well", subject: `${i.formation} top in ${n} well${n > 1 ? "s" : ""}` }, data, derivedFrom: rows.map(r => r.evidence) });
    return { content: json({ evidence: e.id, ...data, surface: undefined }), evidence: [e.id] };
  },
};

// ─── reconcile_formation_picks ────────────────────────────────────────────

export const reconcileFormationPicks: ToolDef = {
  spec: { name: "reconcile_formation_picks", description: "Test whether operators pick a formation top the same way. Fits a robust plane to one pick per well, flags picks that do not fit (residual beyond three robust deviations), checks each outlier's other tops of the same formation, and finds which other named top in the conforming wells sits at the same offset from the trend (for example a 'base' or 'porosity' top). Also returns interval thicknesses between consecutive named tops.", parameters: obj({ formation: str("Text the formation-top name contains"), completion_evidence: strs("Evidence ids from get_completion_records") }) },
  async run(i: { formation: string; completion_evidence: string[] }, ctx) {
    const key = formationKey(i.formation);
    type Top = { name: string; key: string; subseaFt: number; tvdFt: number };
    const wells: { api10: string; evidence: string; x: number; y: number; tops: Top[]; candidates: Top[] }[] = [], skipped: string[] = [];
    const located = i.completion_evidence.map(id => completion(ctx, id)).filter((c): c is { e: EvidenceItem; d: W2Data } => typeof c !== "string" && !!c.d.api10 && ctx.wells.has(c.d.api10!) && !!c.d.elevation);
    if (located.length < 4) return err(`Pick reconciliation needs at least four located filings with elevations; ${located.length} qualify.`);
    const lat0 = located.reduce((s, c) => s + ctx.wells.get(c.d.api10!)!.lat, 0) / located.length, lng0 = located.reduce((s, c) => s + ctx.wells.get(c.d.api10!)!.lng, 0) / located.length;
    const L = local(lat0, lng0);
    for (const { e, d } of located) {
      if (wells.some(w => w.api10 === d.api10)) { skipped.push(`${e.id}: ${d.api10} already used`); continue; }
      const w = ctx.wells.get(d.api10!)!;
      const tops = (d.formationTops ?? []).filter(t => t.tvdFt !== null && t.tvdFt > 0).map(t => ({ name: t.formation, key: formationKey(t.formation), tvdFt: t.tvdFt!, subseaFt: d.elevation!.ft - t.tvdFt! }));
      const candidates = tops.filter(t => t.key.includes(key) && !/^BASE/i.test(t.name.trim())).sort((a, b) => a.tvdFt - b.tvdFt);
      if (!candidates.length) { skipped.push(`${e.id}: no ${i.formation} top`); continue; }
      wells.push({ api10: d.api10!, evidence: e.id, ...L.xy(w.lat, w.lng), tops, candidates });
    }
    if (wells.length < 4) return err(`Fewer than four wells carry a ${i.formation} top (${wells.length}).`);
    const resid = (f: PlaneFit, k: number, t: Top) => t.subseaFt - (f.a + f.b * wells[k].x + f.c * wells[k].y);
    // Least median of squares over plane-defining triples, then least squares on the wells that agree with it,
    // so a minority on another convention cannot drag the trend toward itself.
    const z0 = (k: number) => wells[k].candidates[0].subseaFt;
    const n = wells.length, triples: [number, number, number][] = [];
    for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) for (let c = b + 1; c < n; c++) triples.push([a, b, c]);
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const pool = triples.length > 3000 ? Array.from({ length: 3000 }, () => triples[Math.floor(rnd() * triples.length)]) : triples;
    let best: { f: PlaneFit; med: number } | null = null;
    for (const t of pool) {
      const f = fitPlane(t.map(k => ({ x: wells[k].x, y: wells[k].y, z: z0(k) })));
      if (!f) continue;
      const sq = wells.map((w, k) => (z0(k) - (f.a + f.b * w.x + f.c * w.y)) ** 2).sort((p, q) => p - q);
      const med = sq[Math.floor((n - 1) / 2)];
      if (!best || med < best.med) best = { f, med };
    }
    if (!best) return err("The picks are collinear; no plane can be fitted.");
    const scale = 1.4826 * (1 + 5 / Math.max(1, n - 3)) * Math.sqrt(best.med);
    const limit = Math.max(2.5 * scale, 40);
    let members = wells.map((_, k) => k).filter(k => Math.abs(resid(best!.f, k, wells[k].candidates[0])) <= limit);
    if (members.length < 3) members = wells.map((_, k) => k);
    const fit = fitPlane(members.map(k => ({ x: wells[k].x, y: wells[k].y, z: z0(k) })));
    if (!fit) return err("The picks are collinear; no plane can be fitted.");
    // Offsets of every other named top from the conforming trend, per name.
    const offsets = new Map<string, { name: string; values: number[]; wells: string[] }>();
    for (const k of members) for (const t of wells[k].tops) { if (t === wells[k].candidates[0]) continue; const o = offsets.get(t.key) ?? { name: t.name, values: [], wells: [] }; o.values.push(resid(fit, k, t)); o.wells.push(wells[k].api10); offsets.set(t.key, o); }
    const outliers = wells.map((w, k) => ({ w, k })).filter(({ k }) => !members.includes(k)).map(({ w, k }) => {
      const r = resid(fit!, k, w.candidates[0]);
      const best = [...offsets.values()].map(o => ({ name: o.name, meanOffsetFt: round(o.values.reduce((s, v) => s + v, 0) / o.values.length), wells: o.wells.length })).map(o => ({ ...o, mismatchFt: round(Math.abs(o.meanOffsetFt - r)) })).sort((a, b) => a.mismatchFt - b.mismatchFt)[0];
      return { api10: w.api10, evidence: w.evidence, pickName: w.candidates[0].name, tvdFt: w.candidates[0].tvdFt, subseaFt: w.candidates[0].subseaFt, residualFt: round(r),
        alternativesInSameWell: w.candidates.slice(1).map(t => ({ name: t.name, tvdFt: t.tvdFt, residualFt: round(resid(fit!, k, t)) })),
        behavesLike: best && best.mismatchFt <= 30 ? best : null };
    });
    const memberRes = members.map(k => resid(fit!, k, wells[k].candidates[0]));
    // Interval thickness between consecutive tops, by name pair.
    const pairs = new Map<string, { upper: string; lower: string; values: number[] }>();
    for (const w of wells) { const t = [...w.tops].sort((a, b) => a.tvdFt - b.tvdFt); for (let j = 0; j + 1 < t.length; j++) { const k = `${t[j].key}>${t[j + 1].key}`; const p = pairs.get(k) ?? { upper: t[j].name, lower: t[j + 1].name, values: [] }; p.values.push(t[j + 1].tvdFt - t[j].tvdFt); pairs.set(k, p); } }
    const isopachs = [...pairs.values()].filter(p => p.values.length >= 2).map(p => ({ upper: p.upper, lower: p.lower, wells: p.values.length, meanFt: round(p.values.reduce((s, v) => s + v, 0) / p.values.length), minFt: Math.min(...p.values), maxFt: Math.max(...p.values) })).sort((a, b) => b.wells - a.wells).slice(0, 30);
    const { dip, az } = dipOf(fit.b, fit.c);
    const data = { formation: i.formation, wellsWithPick: wells.length, conforming: { wells: members.map(k => wells[k].api10), count: members.length, dipFtPerMile: round(dip), downDipAzimuthDeg: Math.round(az), rmsMisfitFt: round(Math.sqrt(memberRes.reduce((s, v) => s + v * v, 0) / members.length)) },
      outliers, isopachs, skipped, method: "least-median-of-squares plane on the shallowest non-base pick per well, then least squares on the wells within max(2.5 robust deviations, 40 ft); outliers compared with the mean trend offset of every other named top in the conforming wells",
      flags: ["Elevation datums are as filed (not normalized here); a datum difference adds up to a rig height to any residual."] };
    const e = ctx.ledger.addEvidence({ tool: "reconcile_formation_picks", kind: "calculated", units: { wellsWithPick: "count", "conforming.count": "count", "conforming.dipFtPerMile": "ft/mile", "conforming.downDipAzimuthDeg": "deg", "conforming.rmsMisfitFt": "ft", "outliers[].tvdFt": "ft", "outliers[].subseaFt": "ft", "outliers[].residualFt": "ft", "outliers[].alternativesInSameWell[].tvdFt": "ft", "outliers[].alternativesInSameWell[].residualFt": "ft", "outliers[].behavesLike.meanOffsetFt": "ft", "outliers[].behavesLike.mismatchFt": "ft", "outliers[].behavesLike.wells": "count", "isopachs[].meanFt": "ft", "isopachs[].minFt": "ft", "isopachs[].maxFt": "ft", "isopachs[].wells": "count" },
      summary: `${i.formation} picks: ${members.length} of ${wells.length} wells follow one convention (RMS ${data.conforming.rmsMisfitFt} ft); ${outliers.length} outlier pick${outliers.length === 1 ? "" : "s"}`, source: { label: "MineralFlow pick reconciliation on TRRC completion filings" }, scope: { level: "wells", subject: `${i.formation} picks in ${wells.length} wells` }, data, derivedFrom: wells.map(w => w.evidence) });
    return { content: json({ evidence: e.id, ...data }), evidence: [e.id] };
  },
};

// ─── analyze_test_rates ───────────────────────────────────────────────────

export const analyzeTestRates: ToolDef = {
  spec: { name: "analyze_test_rates", description: "Initial-potential tests from completion filings against structural position: oil, gas and water rates, water cut and GOR per test; the perforated interval's subsea midpoint; the formation's structural elevation at each well from a structure_from_tops result (or empty for none); and Spearman correlations of water cut and oil rate with structural elevation, perforation depth and test year. A test reflects one completion at one time; waterflooding and completion differences confound it.", parameters: obj({ completion_evidence: strs("Evidence ids from get_completion_records"), structure_evidence: str("Evidence id from structure_from_tops, or empty") }) },
  async run(i: { completion_evidence: string[]; structure_evidence: string }, ctx) {
    type Surface = { lat0: number; lng0: number; miPerDegLat: number; miPerDegLng: number; plane: number[] | null };
    let surface = null as Surface | null, datumApplied = false, structureWells = new Map<string, number>();
    if (i.structure_evidence) {
      const s = evidenceOf(ctx, i.structure_evidence);
      if (s.tool !== "structure_from_tops") return err(`${i.structure_evidence} is not a structure_from_tops result.`);
      const sd = s.data as { surface: Surface; datum?: { applied: boolean }; wells: { api10: string; subseaNormalizedFt: number }[] };
      surface = sd.surface; datumApplied = !!sd.datum?.applied; structureWells = new Map(sd.wells.map(w => [w.api10, w.subseaNormalizedFt]));
    }
    const rows: Record<string, unknown>[] = [], skipped: string[] = [], used: string[] = [];
    for (const id of i.completion_evidence) {
      const c = completion(ctx, id); if (typeof c === "string") { skipped.push(c); continue; }
      const { d } = c, t = d.potentialTest;
      if (!t || (t.oilBopd == null && t.waterBwpd == null)) { skipped.push(`${id}: no potential test rates`); continue; }
      const oil = t.oilBopd ?? 0, water = t.waterBwpd ?? 0;
      const perfs = (d.perforations ?? []).filter(p => p.fromFt > 0 && p.toFt >= p.fromFt);
      const top = perfs.length ? Math.min(...perfs.map(p => p.fromFt)) : null, base = perfs.length ? Math.max(...perfs.map(p => p.toFt)) : null;
      const w = d.api10 ? ctx.wells.get(d.api10) : undefined;
      let structuralElevationFt: number | null = null;
      if (d.api10 && structureWells.has(d.api10)) structuralElevationFt = structureWells.get(d.api10)!;
      else if (surface?.plane && w) { const x = (w.lng - surface.lng0) * surface.miPerDegLng, y = (w.lat - surface.lat0) * surface.miPerDegLat; structuralElevationFt = round(surface.plane[0] + surface.plane[1] * x + surface.plane[2] * y); }
      const date = t.testedOn ?? d.completedOn ?? d.filedOn ?? null;
      rows.push({ api10: d.api10, evidence: id, testDate: date, testYear: date ? Number(date.slice(0, 4)) : null, oilBopd: t.oilBopd ?? null, gasMcfd: t.gasMcfd ?? null, waterBwpd: t.waterBwpd ?? null,
        waterCut: oil + water > 0 ? round(water / (oil + water), 3) : null, gorScfPerBbl: t.gor ?? (t.gasMcfd != null && oil > 0 ? Math.round((t.gasMcfd * 1000) / oil) : null),
        perfTopFt: top, perfBaseFt: base, perfMidSubseaFt: top !== null && base !== null && d.elevation ? round(d.elevation.ft - (top + base) / 2) : null, structuralElevationFt });
      used.push(id);
    }
    if (rows.length < 2) return err(`Fewer than two filings carry potential-test rates (${skipped.join("; ")}).`);
    const pairs = (a: string, b: string) => rows.filter(r => typeof r[a] === "number" && typeof r[b] === "number").map(r => [r[a] as number, r[b] as number]);
    const corr = (a: string, b: string) => { const p = pairs(a, b); const rho = spearman(p.map(x => x[0]), p.map(x => x[1])); return { n: p.length, rho, significantAt95: rho === null ? null : significant(rho, p.length) }; };
    const stats = { waterCutVsStructuralElevation: corr("waterCut", "structuralElevationFt"), waterCutVsPerfMidSubsea: corr("waterCut", "perfMidSubseaFt"), waterCutVsTestYear: corr("waterCut", "testYear"), oilRateVsStructuralElevation: corr("oilBopd", "structuralElevationFt") };
    const cuts = rows.map(r => r.waterCut).filter((v): v is number => typeof v === "number").sort((a, b) => a - b);
    const data = { tests: rows.length, medianWaterCut: cuts.length ? cuts[Math.floor(cuts.length / 2)] : null, rows, stats, structureEvidence: i.structure_evidence || null, datumNormalized: datumApplied, skipped,
      reading: "A negative rho between water cut and structural elevation means wetter tests lower on structure (consistent with a structurally controlled water level); no relation is consistent with permeability, completion or flood-timing control. A strong relation with test year points to flood maturity rather than structure." };
    const e = ctx.ledger.addEvidence({ tool: "analyze_test_rates", kind: "calculated", units: { tests: "count", medianWaterCut: "fraction", "rows[].oilBopd": "bbl/day", "rows[].gasMcfd": "mcf/day", "rows[].waterBwpd": "bbl/day", "rows[].waterCut": "fraction", "rows[].gorScfPerBbl": "scf/bbl", "rows[].perfTopFt": "ft", "rows[].perfBaseFt": "ft", "rows[].perfMidSubseaFt": "ft", "rows[].structuralElevationFt": "ft", "rows[].testYear": "year",
      "stats.waterCutVsStructuralElevation.rho": "dimensionless", "stats.waterCutVsPerfMidSubsea.rho": "dimensionless", "stats.waterCutVsTestYear.rho": "dimensionless", "stats.oilRateVsStructuralElevation.rho": "dimensionless", "stats.waterCutVsStructuralElevation.n": "count", "stats.waterCutVsPerfMidSubsea.n": "count", "stats.waterCutVsTestYear.n": "count", "stats.oilRateVsStructuralElevation.n": "count" },
      summary: `${rows.length} initial-potential tests; median water cut ${data.medianWaterCut ?? "n/a"}; water cut vs structural elevation rho ${stats.waterCutVsStructuralElevation.rho ?? "n/a"} (n ${stats.waterCutVsStructuralElevation.n})`, source: { label: "MineralFlow test-rate analysis of TRRC completion filings" }, scope: { level: "wells", subject: `${rows.length} completion tests` }, data, derivedFrom: [...used, ...(i.structure_evidence ? [i.structure_evidence] : [])] });
    return { content: json({ evidence: e.id, ...data }), evidence: [e.id] };
  },
};

// ─── interval_inventory ───────────────────────────────────────────────────

export const intervalInventory: ToolDef = {
  spec: { name: "interval_inventory", description: "Which formations each well penetrated, which it perforated (with the test result of each completion) and which it never completed, from completion filings. A well without filed tops is given the nearest located well's tops (within 1.5 mi, shifted for elevation), labelled as correlated. Then, for a subject well, the formations it penetrated but never completed that offsets perforated and tested oil from (behind-pipe or bypassed candidates), and formations offsets produce below its depth (undeveloped candidates). Oil on a commingled test is counted separately from oil on a test that isolated the formation. Candidates need log confirmation; this is an inventory, not proof of pay.", parameters: obj({ completion_evidence: strs("Evidence ids from get_completion_records (subject and offsets)"), subject_api10: str("Subject well 10-digit API, or empty for a field inventory"), subject_lookup_evidence: str("Evidence id from lookup_well for the subject (gives its API depth when it has no filings), or empty") }) },
  async run(i: { completion_evidence: string[]; subject_api10: string; subject_lookup_evidence: string }, ctx) {
    type Top = { name: string; tvdFt: number };
    type Raw = { api10: string; elevFt: number | null; tops: Map<string, Top>; perfs: { fromFt: number; toFt: number; oilBopd: number | null; waterBwpd: number | null; filed: string | null; evidence: string }[]; tdFt: number | null; evidence: string[] };
    const raw = new Map<string, Raw>(), skipped: string[] = [];
    for (const id of i.completion_evidence) {
      const c = completion(ctx, id); if (typeof c === "string") { skipped.push(c); continue; }
      const { d } = c; if (!d.api10) continue;
      const w: Raw = raw.get(d.api10) ?? { api10: d.api10, elevFt: null, tops: new Map(), perfs: [], tdFt: null, evidence: [] };
      w.elevFt ??= d.elevation?.ft ?? null;
      for (const t of d.formationTops ?? []) if (t.tvdFt && t.tvdFt > 0 && !/^BASE/i.test(t.formation.trim())) { const k = formationKey(t.formation); if (!w.tops.has(k) || w.tops.get(k)!.tvdFt > t.tvdFt) w.tops.set(k, { name: t.formation, tvdFt: t.tvdFt }); }
      w.tdFt = Math.max(w.tdFt ?? 0, d.totalDepthTvdFt ?? 0) || w.tdFt;
      w.evidence.push(id);
      for (const p of d.perforations ?? []) if (p.fromFt > 0 && p.toFt >= p.fromFt) w.perfs.push({ fromFt: p.fromFt, toFt: p.toFt, oilBopd: d.potentialTest?.oilBopd ?? null, waterBwpd: d.potentialTest?.waterBwpd ?? null, filed: d.filedOn ?? null, evidence: id });
      raw.set(d.api10, w);
    }
    if (!raw.size) return err(`No completion filings to inventory: ${skipped.join("; ")}`);
    // A well without filed tops borrows the nearest well's tops (within 1.5 mi), shifted by the difference in filed elevation.
    const withTops = [...raw.values()].filter(w => w.tops.size);
    const columnFor = (api10: string, elevFt: number | null): { tops: Top[]; basis: string; from: string | null; miles: number | null } => {
      const own = raw.get(api10);
      if (own?.tops.size) return { tops: [...own.tops.values()].sort((a, b) => a.tvdFt - b.tvdFt), basis: "the well's own filed tops", from: null, miles: null };
      const here = ctx.wells.get(api10);
      if (!here) return { tops: [], basis: "no filed tops and no location to correlate from", from: null, miles: null };
      const ref = withTops.map(w => ({ w, k: ctx.wells.get(w.api10) })).filter(x => x.k).map(x => ({ ...x, miles: Math.hypot((x.k!.lat - here.lat) * MI_PER_DEG_LAT, (x.k!.lng - here.lng) * MI_PER_DEG_LAT * Math.cos((here.lat * Math.PI) / 180)) }))
        .filter(x => x.miles <= 1.5).sort((a, b) => a.miles - b.miles)[0];
      if (!ref) return { tops: [], basis: "no filed tops in this well or in a located well within 1.5 mi", from: null, miles: null };
      const shift = elevFt !== null && ref.w.elevFt !== null ? elevFt - ref.w.elevFt : 0;
      return { tops: [...ref.w.tops.values()].map(t => ({ name: t.name, tvdFt: Math.round(t.tvdFt + shift) })).sort((a, b) => a.tvdFt - b.tvdFt),
        basis: `correlated from ${ref.w.api10}'s filed tops (${round(ref.miles, 2)} mi away${shift ? `, shifted ${shift > 0 ? "+" : ""}${shift} ft for elevation` : ""})`, from: ref.w.api10, miles: round(ref.miles, 2) };
    };
    const attribute = (tops: Top[], fromFt: number, toFt: number) => { const within = tops.filter((t, k) => t.tvdFt <= toFt && (tops[k + 1]?.tvdFt ?? Infinity) > fromFt).map(t => t.name); return within.length ? within : tops.length ? ["(above the shallowest known top)"] : ["(formation not identifiable)"]; };
    const perWell = [...raw.values()].map(w => {
      const col = columnFor(w.api10, w.elevFt);
      const completions = w.perfs.map(p => ({ fromFt: p.fromFt, toFt: p.toFt, formations: attribute(col.tops, p.fromFt, p.toFt), testOilBopd: p.oilBopd, testWaterBwpd: p.waterBwpd, filed: p.filed, evidence: p.evidence }));
      const perforated = new Set(completions.flatMap(c => c.formations.map(formationKey)));
      const deepestPerf = Math.max(0, ...w.perfs.map(p => p.toFt)), reach = w.tdFt ?? (deepestPerf || null);
      return { api10: w.api10, evidence: w.evidence, totalDepthFt: w.tdFt, topsBasis: col.basis, correlatedFrom: col.from,
        formationsPenetrated: col.tops.filter(t => reach === null || t.tvdFt <= reach).map(t => ({ name: t.name, tvdFt: t.tvdFt, perforated: perforated.has(formationKey(t.name)), depthBasis: col.from ? "correlated" : "filed" })), completions };
    });
    const subject = i.subject_api10 || null;
    const tally = new Map<string, { name: string; wellsPerforated: Set<string>; wellsWithOilOnTest: Set<string>; wellsWithIsolatedOilTest: Set<string>; depthsFt: number[] }>();
    for (const w of perWell) {
      if (w.api10 === subject) continue;
      // A test isolates a formation only when every perforation of that filing lies in it.
      const perFiling = new Map<string, Set<string>>();
      for (const c of w.completions) { const f = perFiling.get(c.evidence) ?? new Set<string>(); c.formations.forEach(x => f.add(formationKey(x))); perFiling.set(c.evidence, f); }
      for (const c of w.completions) for (const f of c.formations) { if (f.startsWith("(")) continue; const k = formationKey(f); const t = tally.get(k) ?? { name: f, wellsPerforated: new Set(), wellsWithOilOnTest: new Set(), wellsWithIsolatedOilTest: new Set(), depthsFt: [] }; t.wellsPerforated.add(w.api10); if ((c.testOilBopd ?? 0) > 0) { t.wellsWithOilOnTest.add(w.api10); if (perFiling.get(c.evidence)!.size === 1) t.wellsWithIsolatedOilTest.add(w.api10); } t.depthsFt.push(c.fromFt, c.toFt); tally.set(k, t); }
    }
    const unattributed = perWell.filter(w => w.api10 !== subject && w.completions.some(c => c.formations.some(f => f.startsWith("(")))).map(w => w.api10);
    const offsetFormations = [...tally.values()].map(t => ({ formation: t.name, wellsPerforated: t.wellsPerforated.size, wellsWithOilOnTest: t.wellsWithOilOnTest.size, wellsWithIsolatedOilTest: t.wellsWithIsolatedOilTest.size, perforatedFromFt: Math.min(...t.depthsFt), perforatedToFt: Math.max(...t.depthsFt) })).sort((a, b) => a.perforatedFromFt - b.perforatedFromFt);
    let subjectSummary: Record<string, unknown> | null = null;
    if (subject) {
      const s = perWell.find(w => w.api10 === subject);
      let apiDepthFt: number | null = null;
      if (i.subject_lookup_evidence) { const l = evidenceOf(ctx, i.subject_lookup_evidence).data as { associations?: { apiDepthFt: number | null }[] }; apiDepthFt = Math.max(0, ...(l.associations ?? []).map(a => a.apiDepthFt ?? 0)) || null; }
      const reached = s?.totalDepthFt ?? apiDepthFt;
      const col = s ? { tops: s.formationsPenetrated.map(f => ({ name: f.name, tvdFt: f.tvdFt })), basis: s.topsBasis, from: s.correlatedFrom } : columnFor(subject, null);
      const perforated = new Set((s?.completions ?? []).flatMap(c => c.formations.map(formationKey)));
      const column = col.tops.map(t => ({ name: t.name, depthFt: t.tvdFt, depthBasis: col.from ? `correlated from ${col.from}` : "filed", penetrated: reached === null ? null : t.tvdFt <= reached, perforated: perforated.has(formationKey(t.name)) }));
      const productive = offsetFormations.filter(f => f.wellsWithOilOnTest > 0);
      const inColumn = new Map(column.map(c => [formationKey(c.name), c]));
      subjectSummary = { api10: subject, hasFilings: !!s, depthReachedFt: reached, depthSource: s?.totalDepthFt ? "completion filing total depth" : apiDepthFt ? "TRRC API depth" : null, topsBasis: col.basis, column,
        behindPipeCandidates: productive.filter(f => { const c = inColumn.get(formationKey(f.formation)); return c && c.penetrated === true && !c.perforated; }).map(f => ({ ...f, subjectTopFt: inColumn.get(formationKey(f.formation))!.depthFt, topBasis: inColumn.get(formationKey(f.formation))!.depthBasis })),
        unconfirmedCandidates: productive.filter(f => { const c = inColumn.get(formationKey(f.formation)); return reached === null && (!s || (c && !c.perforated)); }).map(f => f.formation),
        deeperUndevelopedCandidates: reached ? productive.filter(f => f.perforatedFromFt > reached).map(f => f.formation) : [],
        note: s ? "Behind-pipe candidates: formations the subject penetrated and never perforated that offsets perforated and tested oil from." : reached === null ? "The subject has no electronic completion filing and no recorded depth, so which formations it penetrated is unknown; the column shows the nearest offset's tops, and every productive offset formation is an unconfirmed candidate until the subject's own records or log are read." : "The subject has no electronic completion filing; formations offsets produce above its recorded depth were probably penetrated, which only a log or paper record can confirm." };
    }
    const data = { wells: perWell.length, perWell, offsetFormations, unattributedWells: unattributed, subject: subjectSummary, skipped };
    const e = ctx.ledger.addEvidence({ tool: "interval_inventory", kind: "calculated", units: { wells: "count", "perWell[].totalDepthFt": "ft", "perWell[].formationsPenetrated[].tvdFt": "ft", "perWell[].completions[].fromFt": "ft", "perWell[].completions[].toFt": "ft", "perWell[].completions[].testOilBopd": "bbl/day", "perWell[].completions[].testWaterBwpd": "bbl/day",
      "offsetFormations[].wellsPerforated": "count", "offsetFormations[].wellsWithOilOnTest": "count", "offsetFormations[].wellsWithIsolatedOilTest": "count", "offsetFormations[].perforatedFromFt": "ft", "offsetFormations[].perforatedToFt": "ft", "subject.depthReachedFt": "ft", "subject.column[].depthFt": "ft", "subject.behindPipeCandidates[].subjectTopFt": "ft", "subject.behindPipeCandidates[].wellsPerforated": "count", "subject.behindPipeCandidates[].wellsWithOilOnTest": "count", "subject.behindPipeCandidates[].perforatedFromFt": "ft", "subject.behindPipeCandidates[].perforatedToFt": "ft" },
      summary: `Interval inventory of ${perWell.length} wells; ${offsetFormations.filter(f => f.wellsWithOilOnTest).length} formations tested oil in offsets${unattributed.length ? `; ${unattributed.length} wells' perforations not attributable to a formation` : ""}${subjectSummary ? `; ${(subjectSummary.behindPipeCandidates as unknown[]).length} behind-pipe, ${(subjectSummary.unconfirmedCandidates as unknown[]).length} unconfirmed and ${(subjectSummary.deeperUndevelopedCandidates as unknown[]).length} deeper candidates for the subject` : ""}`,
      source: { label: "MineralFlow interval inventory from TRRC completion filings" }, scope: { level: perWell.length > 1 ? "wells" : "well", subject: subject ? `${subject} and offsets` : `${perWell.length} wells` }, data, derivedFrom: [...new Set(perWell.flatMap(w => w.evidence)), ...(i.subject_lookup_evidence ? [i.subject_lookup_evidence] : [])] });
    return { content: json({ evidence: e.id, ...data }), evidence: [e.id] };
  },
};

// ─── classify_edge_wells ──────────────────────────────────────────────────

export const classifyEdgeWells: ToolDef = {
  spec: { name: "classify_edge_wells", description: "Structural position of the wells around a field (from find_wells_around_field) on a structure_from_tops surface: each outside well's predicted top elevation, whether it lies updip, downdip or within the field's structural range, and its distance along the dip direction from the field's centre; counts of dry holes, plugged wells and producers by position. Tests whether production stops where structure or something else (porosity, facies, a seal) would stop it.", parameters: obj({ around_evidence: str("Evidence id from find_wells_around_field"), structure_evidence: str("Evidence id from structure_from_tops") }) },
  async run(i: { around_evidence: string; structure_evidence: string }, ctx) {
    const a = evidenceOf(ctx, i.around_evidence), s = evidenceOf(ctx, i.structure_evidence);
    if (a.tool !== "find_wells_around_field") return err(`${i.around_evidence} is not a find_wells_around_field result.`);
    if (s.tool !== "structure_from_tops") return err(`${i.structure_evidence} is not a structure_from_tops result.`);
    const sd = s.data as { surface: { lat0: number; lng0: number; miPerDegLat: number; miPerDegLng: number; plane: number[] | null }; wells: { subseaNormalizedFt: number; lat: number; lng: number }[]; plane: { downDipAzimuthDeg: number } | null };
    if (!sd.surface.plane || !sd.plane) return err("The structure result has no fitted plane.");
    const [p0, pb, pc] = sd.surface.plane;
    const at = (lat: number, lng: number) => { const x = (lng - sd.surface.lng0) * sd.surface.miPerDegLng, y = (lat - sd.surface.lat0) * sd.surface.miPerDegLat; return { x, y, z: p0 + pb * x + pc * y }; };
    const fieldZ = sd.wells.map(w => w.subseaNormalizedFt), zMin = Math.min(...fieldZ), zMax = Math.max(...fieldZ);
    const az = (sd.plane.downDipAzimuthDeg * Math.PI) / 180, dx = Math.sin(az), dy = Math.cos(az);
    const cx = sd.wells.reduce((t, w) => t + at(w.lat, w.lng).x, 0) / sd.wells.length, cy = sd.wells.reduce((t, w) => t + at(w.lat, w.lng).y, 0) / sd.wells.length;
    const ad = a.data as { wells: { api10: string; status: string; distanceToFieldMiles: number; lat: number; lng: number; fields?: string[] }[] };
    const tol = 10;
    const wells = ad.wells.filter(w => w.status !== "location_only").map(w => { const p = at(w.lat, w.lng); const position = p.z > zMax + tol ? "updip" : p.z < zMin - tol ? "downdip" : "within field range"; return { api10: w.api10, status: w.status, fields: w.fields ?? null, distanceToFieldMiles: w.distanceToFieldMiles, predictedTopSubseaFt: round(p.z), position, downDipMilesFromFieldCentre: round((p.x - cx) * dx + (p.y - cy) * dy, 2) }; });
    const table: Record<string, Record<string, number>> = {};
    for (const w of wells) { table[w.position] ??= {}; table[w.position][w.status] = (table[w.position][w.status] ?? 0) + 1; }
    const data = { fieldStructuralRangeFt: { lowest: round(zMin), highest: round(zMax) }, downDipAzimuthDeg: sd.plane.downDipAzimuthDeg, countsByPosition: table, wells,
      note: "Positions extrapolate the fitted plane beyond the field's wells; the further a well lies from the field, the less certain its predicted top. Map status is TRRC's symbol and may refer to a different objective." };
    const e = ctx.ledger.addEvidence({ tool: "classify_edge_wells", kind: "calculated", units: { "fieldStructuralRangeFt.lowest": "ft", "fieldStructuralRangeFt.highest": "ft", downDipAzimuthDeg: "deg", "wells[].distanceToFieldMiles": "mi", "wells[].predictedTopSubseaFt": "ft", "wells[].downDipMilesFromFieldCentre": "mi" },
      summary: `Edge wells by structural position: ${Object.entries(table).map(([pos, c]) => `${pos}: ${Object.entries(c).map(([k, v]) => `${v} ${k.replace(/_/g, " ")}`).join(", ")}`).join("; ")}`, source: { label: "MineralFlow edge-well classification on a structure surface" }, scope: { level: "wells", subject: `wells around the field on ${i.structure_evidence}` }, data, derivedFrom: [i.around_evidence, i.structure_evidence] });
    return { content: json({ evidence: e.id, ...data }), evidence: [e.id] };
  },
};

export const ANALYSIS_TOOLS: ToolDef[] = [structureFromTops, reconcileFormationPicks, analyzeTestRates, intervalInventory, classifyEdgeWells];
