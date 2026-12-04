/** localSurface as it was before 2026-12-03 (surface.ts at beed1cb): every triple's squared residuals sorted. */
import { MIN_ROBUST, type LocalFit, type Neighbour } from "../surface";

function plane3(p: Neighbour, q: Neighbour, r: Neighbour): [number, number, number] | null {
  const x1 = q.dx - p.dx, y1 = q.dy - p.dy, z1 = q.c.z - p.c.z, x2 = r.dx - p.dx, y2 = r.dy - p.dy, z2 = r.c.z - p.c.z;
  const det = x1 * y2 - x2 * y1;
  if (Math.abs(det) < 1e-6) return null;
  const b = (z1 * y2 - z2 * y1) / det, c = (x1 * z2 - x2 * z1) / det;
  return [p.c.z - b * p.dx - c * p.dy, b, c];
}
function wplane(ns: Neighbour[], w: number[]): [number, number, number] | null {
  const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], r = [0, 0, 0];
  ns.forEach((n, k) => { const v = [1, n.dx, n.dy]; for (let i = 0; i < 3; i++) { r[i] += w[k] * v[i] * n.c.z; for (let j = 0; j < 3; j++) A[i][j] += w[k] * v[i] * v[j]; } });
  const M = A.map((row, i) => [...row, r[i]]);
  for (let c = 0; c < 3; c++) {
    let p = c; for (let k = c + 1; k < 3; k++) if (Math.abs(M[k][c]) > Math.abs(M[p][c])) p = k;
    if (Math.abs(M[p][c]) < 1e-9 * Math.max(1, Math.abs(M[0][0]))) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let k = 0; k < 3; k++) if (k !== c) { const f = M[k][c] / M[c][c]; for (let j = c; j < 4; j++) M[k][j] -= f * M[c][j]; }
  }
  return [M[0][3] / M[0][0], M[1][3] / M[1][1], M[2][3] / M[2][2]];
}
export function referenceLocalSurface(ns: Neighbour[]): LocalFit | null {
  const n = ns.length;
  if (!n) return null;
  const nearestMiles = ns[0].d;
  const idw = (set: Neighbour[]): number => { let s = 0, w = 0; for (const q of set) { const k = 1 / Math.max(q.d, 0.1) ** 2; s += k * q.c.z; w += k; } return s / w; };
  if (n < MIN_ROBUST) return { subseaFt: idw(ns), method: "idw", n, inliers: n, scaleFt: null, limitFt: null, nearestMiles, rejected: [] };
  let best: { p: [number, number, number]; med: number } | null = null;
  const sq = new Float64Array(n);
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) for (let c = b + 1; c < n; c++) {
    const p = plane3(ns[a], ns[b], ns[c]);
    if (!p) continue;
    for (let k = 0; k < n; k++) sq[k] = (ns[k].c.z - (p[0] + p[1] * ns[k].dx + p[2] * ns[k].dy)) ** 2;
    sq.sort();
    const med = sq[Math.floor((n - 1) / 2)];
    if (!best || med < best.med) best = { p, med };
  }
  if (!best) return { subseaFt: idw(ns), method: "idw", n, inliers: n, scaleFt: null, limitFt: null, nearestMiles, rejected: [] };
  const scale = 1.4826 * (1 + 5 / Math.max(1, n - 3)) * Math.sqrt(best.med), limit = Math.max(2.5 * scale, 40);
  const res = (p: [number, number, number], q: Neighbour) => q.c.z - (p[0] + p[1] * q.dx + p[2] * q.dy);
  let inl = ns.filter(q => Math.abs(res(best!.p, q)) <= limit);
  if (inl.length < 3) inl = ns;
  const fit = wplane(inl, inl.map(q => 1 / (q.d * q.d + 0.25)));
  const rejected = ns.filter(q => !inl.includes(q)).map(q => ({ api10: q.c.api10, residualFt: Math.round(res(best!.p, q)) }));
  if (!fit) return { subseaFt: idw(inl), method: "idw", n, inliers: inl.length, scaleFt: Math.round(scale), limitFt: Math.round(limit), nearestMiles, rejected };
  return { subseaFt: fit[0], method: "robust_plane", n, inliers: inl.length, scaleFt: Math.round(scale), limitFt: Math.round(limit), nearestMiles, rejected };
}

