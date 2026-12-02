/**
 * NAD27 → NAD83 for Texas, fitted to TRRC's own conversions.
 *
 * TRRC's statewide well layers carry every well's surface location in both
 * datums (LAT27/LONG27 and LAT83/LONG83). The shift between them is smooth over
 * a region (NADCON-style, a few tens of metres in West Texas), so a low-order
 * polynomial in latitude and longitude, fitted by least squares to thousands of
 * those pairs, reproduces TRRC's conversion. The fit and its residual (RMS and
 * 95th percentile, metres) are published with the coefficients so every use
 * states its accuracy. Points outside the fitted extent are refused, not
 * extrapolated.
 */
export interface DatumShiftFit {
  method: string;
  source: string;
  degree: number;
  origin: [number, number];          // [lng0, lat0] the terms are centred on
  extent: [number, number, number, number]; // lngMin, latMin, lngMax, latMax of the fitting points
  dLat: number[]; dLng: number[];    // coefficients of the terms in `terms(degree)` order, degrees
  points: number;
  residualM: { rms: number; p95: number; max: number };
}

/** Polynomial terms x^i·y^j with i + j ≤ degree, in a fixed order. */
const powers = (degree: number) => { const out: [number, number][] = []; for (let n = 0; n <= degree; n++) for (let j = 0; j <= n; j++) out.push([n - j, j]); return out; };
const row = (x: number, y: number, degree: number) => powers(degree).map(([i, j]) => x ** i * y ** j);

function solve(a: number[][], b: number[]): number[] {
  const n = b.length, m = a.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
    [m[c], m[p]] = [m[p], m[c]];
    if (Math.abs(m[c][c]) < 1e-300) throw Error("Singular system in the datum-shift fit.");
    for (let r = 0; r < n; r++) if (r !== c) { const f = m[r][c] / m[c][c]; for (let k = c; k <= n; k++) m[r][k] -= f * m[c][k]; }
  }
  return m.map((r, i) => r[n] / r[i]);
}

const M_PER_DEG_LAT = 110_574;
const metres = (dLat: number, dLng: number, lat: number) => Math.hypot(dLat * M_PER_DEG_LAT, dLng * 111_320 * Math.cos((lat * Math.PI) / 180));

/** Fit the shift to pairs [lng27, lat27, lng83, lat83]. */
export function fitDatumShift(pairs: [number, number, number, number][], o: { degree?: number; source: string }): DatumShiftFit {
  const degree = o.degree ?? 3;
  if (pairs.length < 50) throw Error(`Too few NAD27/NAD83 pairs (${pairs.length}) to fit a datum shift.`);
  const lng0 = pairs.reduce((s, p) => s + p[0], 0) / pairs.length, lat0 = pairs.reduce((s, p) => s + p[1], 0) / pairs.length;
  const k = powers(degree).length;
  const ata = Array.from({ length: k }, () => Array(k).fill(0)), atLat = Array(k).fill(0), atLng = Array(k).fill(0);
  for (const [x27, y27, x83, y83] of pairs) {
    const r = row(x27 - lng0, y27 - lat0, degree);
    for (let i = 0; i < k; i++) { atLat[i] += r[i] * (y83 - y27); atLng[i] += r[i] * (x83 - x27); for (let j = 0; j < k; j++) ata[i][j] += r[i] * r[j]; }
  }
  const dLat = solve(ata, atLat), dLng = solve(ata, atLng);
  const fit: DatumShiftFit = { method: `least-squares polynomial of degree ${degree} in (longitude, latitude) for each of Δlatitude and Δlongitude`, source: o.source, degree, origin: [lng0, lat0],
    extent: pairs.reduce<[number, number, number, number]>((e, p) => [Math.min(e[0], p[0]), Math.min(e[1], p[1]), Math.max(e[2], p[0]), Math.max(e[3], p[1])], [Infinity, Infinity, -Infinity, -Infinity]), dLat, dLng, points: pairs.length, residualM: { rms: 0, p95: 0, max: 0 } };
  const res = pairs.map(([x27, y27, x83, y83]) => { const [x, y] = nad27ToNad83(fit, x27, y27, true)!; return metres(y - y83, x - x83, y27); }).sort((a, b) => a - b);
  fit.residualM = { rms: Math.sqrt(res.reduce((s, v) => s + v * v, 0) / res.length), p95: res[Math.floor(res.length * 0.95)], max: res[res.length - 1] };
  return fit;
}

/** NAD83 longitude/latitude of a NAD27 point; null outside the fitted extent (with a 0.05° margin) unless `force`. */
export function nad27ToNad83(fit: DatumShiftFit, lng: number, lat: number, force = false): [number, number] | null {
  const [a, b, c, d] = fit.extent;
  if (!force && (lng < a - 0.05 || lng > c + 0.05 || lat < b - 0.05 || lat > d + 0.05)) return null;
  const r = row(lng - fit.origin[0], lat - fit.origin[1], fit.degree);
  const dot = (w: number[]) => w.reduce((s, v, i) => s + v * r[i], 0);
  return [lng + dot(fit.dLng), lat + dot(fit.dLat)];
}
