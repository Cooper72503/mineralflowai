"use client";
import b from "./brain.module.css";

/**
 * A structure map drawn from a structure_from_tops result: contours of the
 * fitted surface (the quadratic when it fits significantly better than the
 * plane), each well coloured by how far its top sits above or below the
 * surface, the down-dip direction with its uncertainty wedge, and the crest
 * when the surface closes inside the wells.
 */
export interface StructureData {
  formation: string; wellsUsed: number;
  wells: { api10: string; xMi: number; yMi: number; subseaNormalizedFt: number; residualFt: number | null; elevationDatum: string }[];
  plane: { dipFtPerMile: number; dipSeFtPerMile: number | null; downDipAzimuthDeg: number; azimuthSeDeg: number | null; rmsMisfitFt: number } | null;
  datum?: { applied: boolean; note: string; offsetFt: number | null };
  leaveOneOut?: { dipMinFtPerMile: number; dipMaxFtPerMile: number; azimuthMinDeg: number; azimuthMaxDeg: number; mostInfluentialWell: string } | null;
  quadratic?: { betterThanPlane: boolean; pValue: number | null; crest: { lat: number; lng: number; subseaFt: number; insideWells: boolean } | null; closure: { present: boolean; amplitudeFt: number | null; spillSubseaFt: number | null } | null } | null;
  surface: { lat0: number; lng0: number; miPerDegLat: number; miPerDegLng: number; plane: number[] | null; quadratic: number[] | null };
}

const W = 520, H = 400, M = 34;
const NICE = [5, 10, 20, 25, 50, 100, 200, 250, 500];

/** Line segments where a gridded field crosses `level` (marching squares). */
function contour(grid: number[][], level: number, xs: number[], ys: number[]): [number, number, number, number][] {
  const segs: [number, number, number, number][] = [];
  const lerp = (a: number, b: number, va: number, vb: number) => a + ((level - va) / (vb - va)) * (b - a);
  for (let j = 0; j < ys.length - 1; j++) for (let i = 0; i < xs.length - 1; i++) {
    const v = [grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]];
    const p = [[xs[i], ys[j]], [xs[i + 1], ys[j]], [xs[i + 1], ys[j + 1]], [xs[i], ys[j + 1]]];
    const pts: number[][] = [];
    for (let k = 0; k < 4; k++) { const a = v[k], c = v[(k + 1) % 4]; if ((a < level) !== (c < level)) { const pa = p[k], pc = p[(k + 1) % 4]; pts.push([lerp(pa[0], pc[0], a, c), lerp(pa[1], pc[1], a, c)]); } }
    if (pts.length === 2) segs.push([pts[0][0], pts[0][1], pts[1][0], pts[1][1]]);
    else if (pts.length === 4) { segs.push([pts[0][0], pts[0][1], pts[1][0], pts[1][1]]); segs.push([pts[2][0], pts[2][1], pts[3][0], pts[3][1]]); }
  }
  return segs;
}

export default function StructureMap({ s, evidenceId }: { s: StructureData; evidenceId: string }) {
  const coeffs = s.quadratic?.betterThanPlane && s.surface.quadratic ? s.surface.quadratic : s.surface.plane;
  if (!coeffs || s.wells.length < 3) return null;
  const z = (x: number, y: number) => coeffs.length === 6 ? coeffs[0] + coeffs[1] * x + coeffs[2] * y + coeffs[3] * x * x + coeffs[4] * x * y + coeffs[5] * y * y : coeffs[0] + coeffs[1] * x + coeffs[2] * y;
  const xsW = s.wells.map(w => w.xMi), ysW = s.wells.map(w => w.yMi);
  const span = Math.max(Math.max(...xsW) - Math.min(...xsW), Math.max(...ysW) - Math.min(...ysW), 0.4);
  const pad = Math.max(0.2, span * 0.18), cx = (Math.max(...xsW) + Math.min(...xsW)) / 2, cy = (Math.max(...ysW) + Math.min(...ysW)) / 2;
  const half = span / 2 + pad, ratio = (W - 2 * M) / (H - 2 * M);
  const hx = Math.max(half, half * ratio), hy = hx / ratio;
  const x0 = cx - hx, x1 = cx + hx, y0 = cy - hy, y1 = cy + hy;
  const sx = (x: number) => M + ((x - x0) / (x1 - x0)) * (W - 2 * M), sy = (y: number) => H - M - ((y - y0) / (y1 - y0)) * (H - 2 * M);
  const N = 48, gx = Array.from({ length: N + 1 }, (_, i) => x0 + (i / N) * (x1 - x0)), gy = Array.from({ length: N + 1 }, (_, j) => y0 + (j / N) * (y1 - y0));
  const grid = gy.map(y => gx.map(x => z(x, y)));
  const flat = grid.flat(), lo = Math.min(...flat), hi = Math.max(...flat);
  const step = NICE.find(n => (hi - lo) / n <= 10) ?? 1000;
  const levels: number[] = []; for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) levels.push(v);
  const maxAbs = Math.max(1, ...s.wells.map(w => Math.abs(w.residualFt ?? 0)));
  const scaleMi = [0.25, 0.5, 1, 2, 5].find(m => m >= (x1 - x0) / 5) ?? 5;
  const arrow = s.plane ? (() => { const a = (s.plane.downDipAzimuthDeg * Math.PI) / 180, L = 46, ox = W - M - 52, oy = M + 52; return { ox, oy, tx: ox + Math.sin(a) * L, ty: oy - Math.cos(a) * L, se: s.plane.azimuthSeDeg, a }; })() : null;
  const wedge = arrow && arrow.se !== null && arrow.se < 90 ? (() => { const r = 46, d = ((arrow.se ?? 0) * Math.PI) / 180; const p = (t: number) => `${arrow.ox + Math.sin(t) * r},${arrow.oy - Math.cos(t) * r}`; return `M${arrow.ox},${arrow.oy} L${p(arrow.a - d)} A${r},${r} 0 0,1 ${p(arrow.a + d)} Z`; })() : null;
  const crest = s.quadratic?.crest && s.quadratic.betterThanPlane ? { x: (s.quadratic.crest.lng - s.surface.lng0) * s.surface.miPerDegLng, y: (s.quadratic.crest.lat - s.surface.lat0) * s.surface.miPerDegLat } : null;
  const caption = `${s.formation} top, ${s.wellsUsed} wells. Contours every ${step} ft of the ${coeffs.length === 6 ? "quadratic" : "planar"} surface (subsea, ft${s.datum?.applied ? ", ground-datum wells normalized" : ""}).`;
  return <figure className={b.figure}>
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Structure map: ${caption}`}>
      <rect x={M} y={M} width={W - 2 * M} height={H - 2 * M} fill="var(--surface-alt)" stroke="var(--border)" />
      {levels.map(v => contour(grid, v, gx, gy).map((g, k) => <line key={`${v}-${k}`} x1={sx(g[0])} y1={sy(g[1])} x2={sx(g[2])} y2={sy(g[3])} stroke="var(--faint)" strokeWidth={v % (step * 2) === 0 ? 1.1 : 0.6} />))}
      {levels.map(v => { const segs = contour(grid, v, gx, gy); const g = segs[Math.floor(segs.length / 2)]; return g ? <text key={`l${v}`} x={sx((g[0] + g[2]) / 2)} y={sy((g[1] + g[3]) / 2) - 3} fontSize="9" fill="var(--muted)" textAnchor="middle">{v}</text> : null; })}
      {s.wells.map(w => { const r = w.residualFt ?? 0, rad = 3.5 + (Math.abs(r) / maxAbs) * 5; return <g key={w.api10}>
        <circle cx={sx(w.xMi)} cy={sy(w.yMi)} r={rad} fill={r >= 0 ? "var(--accent)" : "var(--yellow)"} fillOpacity={0.85} stroke="var(--bg)" strokeWidth={1} />
        <text x={sx(w.xMi) + rad + 2} y={sy(w.yMi) + 3} fontSize="9" fill="var(--text)">{w.api10.slice(5)}</text>
      </g>; })}
      {crest && <g><path d={`M${sx(crest.x) - 6},${sy(crest.y)} L${sx(crest.x) + 6},${sy(crest.y)} M${sx(crest.x)},${sy(crest.y) - 6} L${sx(crest.x)},${sy(crest.y) + 6}`} stroke="var(--green)" strokeWidth={2} /><text x={sx(crest.x) + 8} y={sy(crest.y) - 6} fontSize="9" fill="var(--green)">crest</text></g>}
      {arrow && <g>{wedge && <path d={wedge} fill="var(--accent-dim)" stroke="none" />}<line x1={arrow.ox} y1={arrow.oy} x2={arrow.tx} y2={arrow.ty} stroke="var(--text)" strokeWidth={1.6} markerEnd="url(#dip-arrow)" /><text x={arrow.ox} y={arrow.oy + 62} fontSize="9" fill="var(--muted)" textAnchor="middle">down-dip</text></g>}
      <defs><marker id="dip-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="var(--text)" /></marker></defs>
      <g><text x={M + 10} y={M + 16} fontSize="11" fill="var(--text)" fontWeight={600}>N</text><line x1={M + 14} y1={M + 20} x2={M + 14} y2={M + 34} stroke="var(--text)" strokeWidth={1.2} /></g>
      <g><line x1={M + 10} y1={H - M - 12} x2={M + 10 + (scaleMi / (x1 - x0)) * (W - 2 * M)} y2={H - M - 12} stroke="var(--text)" strokeWidth={2} /><text x={M + 10} y={H - M - 18} fontSize="9" fill="var(--muted)">{scaleMi} mi</text></g>
    </svg>
    <div className={b.legend}><span><span className={b.swatch} style={{ background: "var(--accent)" }} />top above the surface</span><span><span className={b.swatch} style={{ background: "var(--yellow)" }} />top below the surface</span><span>circle size ∝ misfit (largest {Math.round(maxAbs)} ft)</span>{crest && <span style={{ color: "var(--green)" }}>+ fitted crest</span>}</div>
    <figcaption className={b.figcaption}>{caption} {s.plane && <>Dip {s.plane.dipFtPerMile}{s.plane.dipSeFtPerMile !== null ? ` ± ${s.plane.dipSeFtPerMile}` : ""} ft/mile toward {s.plane.downDipAzimuthDeg}°{s.plane.azimuthSeDeg !== null ? ` (± ${s.plane.azimuthSeDeg}°, shaded)` : ""}; RMS misfit {s.plane.rmsMisfitFt} ft. </>}
      {s.leaveOneOut && <>Leaving out one well at a time, dip ranges {s.leaveOneOut.dipMinFtPerMile}–{s.leaveOneOut.dipMaxFtPerMile} ft/mile. </>}
      {s.quadratic && <>Quadratic surface {s.quadratic.betterThanPlane ? "fits significantly better than the plane" : "does not fit significantly better than the plane"}{s.quadratic.pValue !== null ? ` (p = ${s.quadratic.pValue})` : ""}{s.quadratic.closure?.present ? `; fitted closure about ${s.quadratic.closure.amplitudeFt} ft above a spill at ${s.quadratic.closure.spillSubseaFt} ft` : "; no closure inside the wells"}. </>}
      {s.datum?.note} Source [{evidenceId}].</figcaption>
  </figure>;
}

/** Water cut against structural elevation for the initial-potential tests. */
export function TestRatesChart({ rows, rho, n, evidenceId }: { rows: { api10: string; waterCut: number | null; structuralElevationFt: number | null; oilBopd: number | null }[]; rho: number | null; n: number; evidenceId: string }) {
  const pts = rows.filter(r => r.waterCut !== null && r.structuralElevationFt !== null) as { api10: string; waterCut: number; structuralElevationFt: number; oilBopd: number | null }[];
  if (pts.length < 3) return null;
  const w = 520, h = 260, m = { l: 48, r: 14, t: 14, b: 36 };
  const xs = pts.map(p => p.structuralElevationFt), lo = Math.min(...xs), hi = Math.max(...xs), padX = Math.max(5, (hi - lo) * 0.08);
  const X = (v: number) => m.l + ((v - (lo - padX)) / (hi - lo + 2 * padX)) * (w - m.l - m.r), Y = (v: number) => h - m.b - v * (h - m.t - m.b);
  const ticks = Array.from({ length: 5 }, (_, i) => lo - padX + (i / 4) * (hi - lo + 2 * padX));
  return <figure className={b.figure}>
    <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`Water cut against structural elevation for ${pts.length} tests; Spearman rho ${rho ?? "n/a"}`}>
      {[0, 0.25, 0.5, 0.75, 1].map(v => <g key={v}><line x1={m.l} x2={w - m.r} y1={Y(v)} y2={Y(v)} stroke="var(--border)" /><text x={m.l - 6} y={Y(v) + 3} fontSize="9" fill="var(--muted)" textAnchor="end">{Math.round(v * 100)}%</text></g>)}
      {ticks.map(t => <text key={t} x={X(t)} y={h - m.b + 14} fontSize="9" fill="var(--muted)" textAnchor="middle">{Math.round(t)}</text>)}
      <text x={(m.l + w - m.r) / 2} y={h - 4} fontSize="9.5" fill="var(--muted)" textAnchor="middle">structural elevation of the formation top (ft subsea; higher is shallower)</text>
      {pts.map(p => <circle key={p.api10 + p.waterCut} cx={X(p.structuralElevationFt)} cy={Y(p.waterCut)} r={4} fill="var(--accent)" fillOpacity={0.8}><title>{`${p.api10}: water cut ${Math.round(p.waterCut * 100)}%, ${p.oilBopd ?? "?"} bbl/d oil`}</title></circle>)}
    </svg>
    <figcaption className={b.figcaption}>Initial-potential water cut per completion test (n {n}); Spearman rho {rho ?? "n/a"}. Tests were taken at different times and in different completions. Source [{evidenceId}].</figcaption>
  </figure>;
}
