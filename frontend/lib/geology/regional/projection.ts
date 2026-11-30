/**
 * Coordinate reference systems used by published geological map layers, and
 * conversion of their coordinates to longitude/latitude.
 *
 * Supports geographic CRSs and Transverse Mercator projections (UTM, the BLM
 * zones in US survey feet, State Plane TM zones), read from the layer's .prj
 * (ESRI WKT). Transverse Mercator uses Krüger's series (as in Karney 2011,
 * truncated at n³), accurate to well under a metre inside a zone.
 *
 * NAD83 and WGS84 differ by about 1–2 m in Texas; this module does not apply a
 * datum shift. That is far below the resolution of any regional contour map.
 */
export type Crs =
  | { kind: "geographic"; datum: string; name: string }
  | { kind: "transverse_mercator"; datum: string; name: string; a: number; invF: number; lon0: number; lat0: number; k0: number; falseEasting: number; falseNorthing: number; unitMetres: number };

const param = (wkt: string, name: string) => { const m = wkt.match(new RegExp(`PARAMETER\\["${name}",\\s*(-?[\\d.eE+-]+)\\]`, "i")); return m ? Number(m[1]) : null; };

/** Read an ESRI .prj. Throws on projections this module does not implement rather than guessing. */
export function parsePrj(wkt: string): Crs {
  const text = wkt.trim();
  const datum = text.match(/DATUM\["([^"]+)"/)?.[1] ?? "unknown";
  if (/^GEOGCS\[/.test(text)) return { kind: "geographic", datum, name: text.match(/^GEOGCS\["([^"]+)"/)?.[1] ?? "geographic" };
  if (!/^PROJCS\[/.test(text)) throw Error("Unrecognised .prj: neither GEOGCS nor PROJCS.");
  const projection = text.match(/PROJECTION\["([^"]+)"/)?.[1];
  if (projection !== "Transverse_Mercator") throw Error(`Projection ${projection ?? "unknown"} is not supported.`);
  const sph = text.match(/SPHEROID\["[^"]+",\s*([\d.]+),\s*([\d.]+)\]/);
  const unit = text.match(/UNIT\["([^"]+)",\s*([\d.]+)\]\s*\]\s*$/);
  const lon0 = param(text, "Central_Meridian"), k0 = param(text, "Scale_Factor");
  if (!sph || !unit || lon0 === null || k0 === null) throw Error("Transverse Mercator .prj lacks its spheroid, unit, central meridian or scale factor.");
  return { kind: "transverse_mercator", datum, name: text.match(/^PROJCS\["([^"]+)"/)?.[1] ?? "projected", a: Number(sph[1]), invF: Number(sph[2]), lon0, lat0: param(text, "Latitude_Of_Origin") ?? 0, k0,
    falseEasting: param(text, "False_Easting") ?? 0, falseNorthing: param(text, "False_Northing") ?? 0, unitMetres: Number(unit[2]) };
}

const RAD = Math.PI / 180;
function series(a: number, invF: number) {
  const f = 1 / invF, n = f / (2 - f), n2 = n * n, n3 = n2 * n;
  return {
    n, A: (a / (1 + n)) * (1 + n2 / 4 + (n2 * n2) / 64),
    alpha: [n / 2 - (2 / 3) * n2 + (5 / 16) * n3, (13 / 48) * n2 - (3 / 5) * n3, (61 / 240) * n3],
    beta: [n / 2 - (2 / 3) * n2 + (37 / 96) * n3, (1 / 48) * n2 + (1 / 15) * n3, (17 / 480) * n3],
    delta: [2 * n - (2 / 3) * n2 - 2 * n3, (7 / 3) * n2 - (8 / 5) * n3, (56 / 15) * n3],
  };
}

/** Rectifying northing of the origin latitude (zero for UTM and BLM zones). */
function originNorthing(crs: Extract<Crs, { kind: "transverse_mercator" }>, s: ReturnType<typeof series>) {
  return crs.lat0 === 0 ? 0 : tmForwardMetres(crs, s, crs.lat0, crs.lon0)[1];
}

function tmForwardMetres(crs: Extract<Crs, { kind: "transverse_mercator" }>, s: ReturnType<typeof series>, lat: number, lng: number): [number, number] {
  const phi = lat * RAD, lam = (lng - crs.lon0) * RAD, c = (2 * Math.sqrt(s.n)) / (1 + s.n);
  const t = Math.sinh(Math.atanh(Math.sin(phi)) - c * Math.atanh(c * Math.sin(phi)));
  const xi0 = Math.atan2(t, Math.cos(lam)), eta0 = Math.atanh(Math.sin(lam) / Math.sqrt(1 + t * t));
  let xi = xi0, eta = eta0;
  s.alpha.forEach((al, j) => { const k = 2 * (j + 1); xi += al * Math.sin(k * xi0) * Math.cosh(k * eta0); eta += al * Math.cos(k * xi0) * Math.sinh(k * eta0); });
  return [crs.k0 * s.A * eta, crs.k0 * s.A * xi];
}

/** Longitude/latitude (degrees) of a projected or geographic coordinate pair. */
export function toLonLat(crs: Crs, x: number, y: number): [number, number] {
  if (crs.kind === "geographic") return [x, y];
  const s = series(crs.a, crs.invF);
  const e = (x * crs.unitMetres - crs.falseEasting * crs.unitMetres), nn = (y * crs.unitMetres - crs.falseNorthing * crs.unitMetres) + originNorthing(crs, s);
  const xi = nn / (crs.k0 * s.A), eta = e / (crs.k0 * s.A);
  let xi1 = xi, eta1 = eta;
  s.beta.forEach((b, j) => { const k = 2 * (j + 1); xi1 -= b * Math.sin(k * xi) * Math.cosh(k * eta); eta1 -= b * Math.cos(k * xi) * Math.sinh(k * eta); });
  const chi = Math.asin(Math.sin(xi1) / Math.cosh(eta1));
  let phi = chi;
  s.delta.forEach((d, j) => { phi += d * Math.sin(2 * (j + 1) * chi); });
  return [crs.lon0 + Math.atan2(Math.sinh(eta1), Math.cos(xi1)) / RAD, phi / RAD];
}

/** Projected coordinates (in the CRS's own unit) of a longitude/latitude. */
export function fromLonLat(crs: Crs, lng: number, lat: number): [number, number] {
  if (crs.kind === "geographic") return [lng, lat];
  const s = series(crs.a, crs.invF);
  const [e, n] = tmForwardMetres(crs, s, lat, lng);
  return [(e + crs.falseEasting * crs.unitMetres) / crs.unitMetres, (n - originNorthing(crs, s) + crs.falseNorthing * crs.unitMetres) / crs.unitMetres];
}
