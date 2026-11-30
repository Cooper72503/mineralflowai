import { describe, expect, it } from "vitest";
import { readShapefile } from "../regional/shapefile";
import { fromLonLat, parsePrj, toLonLat, type Crs } from "../regional/projection";
import { encodeLine, decodeLine, indexLayer, valueAt, gradientAt, kmPerDegLng, KM_PER_DEG_LAT, type BuiltLayer, type LngLat } from "../regional/layers";
import { regionalGeologyAt, matchFiledName, contoursInBox, profile } from "../regional/query";
import { LAYER_SOURCES } from "../regional/sources";
import { discoverCompletionFilings } from "../discovery/trrc-completions";

const UTM13 = 'PROJCS["NAD_1983_UTM_Zone_13N",GEOGCS["GCS_North_American_1983",DATUM["D_North_American_1983",SPHEROID["GRS_1980",6378137.0,298.257222101]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",500000.0],PARAMETER["False_Northing",0.0],PARAMETER["Central_Meridian",-105.0],PARAMETER["Scale_Factor",0.9996],PARAMETER["Latitude_Of_Origin",0.0],UNIT["Meter",1.0]]';
const BLM13 = 'PROJCS["NAD_1983_BLM_Zone_13N",GEOGCS["GCS_North_American_1983",DATUM["D_North_American_1983",SPHEROID["GRS_1980",6378137.0,298.257222101]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",1640416.67],PARAMETER["False_Northing",0.0],PARAMETER["Central_Meridian",-105.0],PARAMETER["Scale_Factor",0.9996],PARAMETER["Latitude_Of_Origin",0.0],UNIT["US survey foot",0.304800609601219]]';

/** Snyder (USGS Professional Paper 1395) Transverse Mercator forward: an independent algorithm to check Krüger's series. */
function snyderTm(lat: number, lng: number, a = 6378137, f = 1 / 298.257222101, k0 = 0.9996, lon0 = -105): [number, number] {
  const e2 = 2 * f - f * f, ep2 = e2 / (1 - e2), phi = (lat * Math.PI) / 180;
  const N = a / Math.sqrt(1 - e2 * Math.sin(phi) ** 2), T = Math.tan(phi) ** 2, C = ep2 * Math.cos(phi) ** 2, A = (((lng - lon0) * Math.PI) / 180) * Math.cos(phi);
  const M = a * ((1 - e2 / 4 - (3 * e2 ** 2) / 64 - (5 * e2 ** 3) / 256) * phi - ((3 * e2) / 8 + (3 * e2 ** 2) / 32 + (45 * e2 ** 3) / 1024) * Math.sin(2 * phi) + ((15 * e2 ** 2) / 256 + (45 * e2 ** 3) / 1024) * Math.sin(4 * phi) - ((35 * e2 ** 3) / 3072) * Math.sin(6 * phi));
  const x = k0 * N * (A + ((1 - T + C) * A ** 3) / 6 + ((5 - 18 * T + T * T + 72 * C - 58 * ep2) * A ** 5) / 120);
  const y = k0 * (M + N * Math.tan(phi) * ((A * A) / 2 + ((5 - T + 9 * C + 4 * C * C) * A ** 4) / 24 + ((61 - 58 * T + T * T + 600 * C - 330 * ep2) * A ** 6) / 720));
  return [x + 500000, y];
}

describe("projection", () => {
  const utm = parsePrj(UTM13), blm = parsePrj(BLM13);
  it("reads geographic and Transverse Mercator .prj files and refuses others", () => {
    expect(parsePrj('GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]').kind).toBe("geographic");
    expect(utm).toMatchObject({ kind: "transverse_mercator", lon0: -105, k0: 0.9996, falseEasting: 500000, unitMetres: 1 });
    expect(() => parsePrj('PROJCS["x",GEOGCS["g",DATUM["d",SPHEROID["s",6378137,298.257]]],PROJECTION["Lambert_Conformal_Conic"]]')).toThrow(/not supported/);
  });
  it("agrees with Snyder's independent series to a few millimetres across the Permian Basin", () => {
    for (const [lat, lng] of [[30.5, -104.8], [32.0, -102.0], [33.3, -100.5], [31.4, -101.6]]) {
      const [e, n] = fromLonLat(utm, lng, lat), [se, sn] = snyderTm(lat, lng);
      expect(Math.abs(e - se)).toBeLessThan(0.02);
      expect(Math.abs(n - sn)).toBeLessThan(0.02);
    }
  });
  it("round-trips, and the US-survey-foot BLM zone is the same grid as UTM", () => {
    for (const [lat, lng] of [[31.95, -101.95], [32.6, -103.9]]) {
      const [x, y] = fromLonLat(blm, lng, lat), [lo, la] = toLonLat(blm, x, y);
      expect(Math.abs(lo - lng)).toBeLessThan(1e-8); expect(Math.abs(la - lat)).toBeLessThan(1e-8);
      const [e, n] = fromLonLat(utm, lng, lat);
      expect(Math.abs(x * 0.304800609601219 - e)).toBeLessThan(0.01);
      expect(Math.abs(y * 0.304800609601219 - n)).toBeLessThan(0.01);
    }
  });
});

/** A minimal polyline shapefile and dBase table, written byte by byte. */
function tinyShapefile(lines: { v: number; pts: [number, number][] }[]) {
  const recs = lines.map(l => { const len = 44 + 4 + 16 * l.pts.length; const b = new DataView(new ArrayBuffer(8 + len));
    b.setInt32(4, len / 2, false); b.setInt32(8, 3, true); b.setInt32(8 + 36, 1, true); b.setInt32(8 + 40, l.pts.length, true); b.setInt32(8 + 44, 0, true);
    l.pts.forEach(([x, y], k) => { b.setFloat64(8 + 48 + 16 * k, x, true); b.setFloat64(8 + 56 + 16 * k, y, true); }); return new Uint8Array(b.buffer); });
  const total = 100 + recs.reduce((s, r) => s + r.length, 0), shp = new Uint8Array(total), h = new DataView(shp.buffer);
  h.setInt32(0, 9994, false); h.setInt32(24, total / 2, false); h.setInt32(28, 1000, true); h.setInt32(32, 3, true);
  let off = 100; recs.forEach((r, k) => { new DataView(r.buffer).setInt32(0, k + 1, false); shp.set(r, off); off += r.length; });
  const fieldLen = 10, headerLen = 32 + 32 + 1, recLen = 1 + fieldLen, dbf = new Uint8Array(headerLen + recLen * lines.length + 1), d = new DataView(dbf.buffer);
  d.setUint8(0, 3); d.setUint32(4, lines.length, true); d.setUint16(8, headerLen, true); d.setUint16(10, recLen, true);
  dbf.set(new TextEncoder().encode("ElevTop_ft"), 32); dbf[32 + 11] = "N".charCodeAt(0); dbf[32 + 16] = fieldLen; dbf[64] = 0x0d;
  lines.forEach((l, k) => { const at = headerLen + k * recLen; dbf[at] = 0x20; dbf.set(new TextEncoder().encode(String(l.v).padStart(fieldLen)), at + 1); });
  return { shp, dbf };
}

describe("shapefile reader", () => {
  it("reads polylines with their attributes", () => {
    const { shp, dbf } = tinyShapefile([{ v: -5000, pts: [[-102, 31], [-102, 32]] }, { v: -5250, pts: [[-101.9, 31], [-101.9, 32], [-101.9, 32.5]] }]);
    const r = readShapefile(shp, dbf);
    expect(r).toHaveLength(2);
    expect(r[1]).toEqual({ type: "polyline", parts: [[[-101.9, 31], [-101.9, 32], [-101.9, 32.5]]], attributes: { ElevTop_ft: -5250 } });
  });
});

// ── synthetic contour maps ──────────────────────────────────────────────────
const LAT0 = 32, LNG0 = -102, KX = kmPerDegLng(LAT0);
const pt = (xKm: number, yKm: number): LngLat => [LNG0 + xKm / KX, LAT0 + yKm / KM_PER_DEG_LAT];
function layer(lines: { v: number; pts: LngLat[] }[], interval = 250): ReturnType<typeof indexLayer> {
  const all = lines.flatMap(l => l.pts);
  const built = { ...LAYER_SOURCES[0], id: "synthetic", crs: "test", zipSha256: "", extentZipSha256: null, extentCrs: null, levels: [...new Set(lines.map(l => l.v))], contourIntervalFt: interval, lineCount: lines.length, pointsRaw: all.length, pointsKept: all.length,
    bbox: [0, 0, 0, 0], hull: [pt(-30, -30), pt(30, -30), pt(30, 30), pt(-30, 30)], extentRings: null, lines: lines.map(l => ({ v: l.v, c: encodeLine(l.pts) })) } as unknown as BuiltLayer;
  return indexLayer(built);
}
// North–south contours every 1 km, deepening east by 250 ft per km.
const planar = layer([0, 1, 2, 3].map(k => ({ v: -5000 - 250 * k, pts: [pt(k, -20), pt(k, 20)] })));

describe("reading published contours", () => {
  it("encodes lines losslessly at 1e-5 degree", () => {
    const pts: LngLat[] = [[-102.12345, 31.98765], [-102.1, 32.0]];
    expect(decodeLine(encodeLine(pts))).toEqual(pts);
  });
  it("interpolates between the two contours that bracket a point", () => {
    const v = valueAt(planar, ...pt(0.5, 0));
    expect(v.status).toBe("interpolated");
    expect(v.value).toBeCloseTo(-5125, 0);
    expect(v.between).toEqual([-5250, -5000]);
    expect(valueAt(planar, ...pt(2.25, 3)).value).toBeCloseTo(-5562.5, 0);
  });
  it("labels a point beyond the last contour as extrapolated and caps it at one interval", () => {
    const near = valueAt(planar, ...pt(-0.4, 0));
    expect(near.status).toBe("extrapolated");
    expect(near.value).toBeCloseTo(-4900, 0);
    const far = valueAt(planar, ...pt(-4, 0));
    expect(far.status).toBe("extrapolated");
    expect(far.value).toBe(-4750);
    expect(valueAt(planar, ...pt(-15, 0))).toMatchObject({ status: "outside", value: null });
  });
  it("does not interpolate across the inside of a closed contour", () => {
    const ring = (r: number) => Array.from({ length: 37 }, (_, k) => pt(r * Math.cos((k * Math.PI) / 18), r * Math.sin((k * Math.PI) / 18)));
    const dome = layer([{ v: -5000, pts: ring(1) }, { v: -5250, pts: ring(2) }, { v: -5500, pts: ring(3) }]);
    const top = valueAt(dome, ...pt(0, 0));
    expect(top.status).toBe("extrapolated");
    expect(top.value!).toBeGreaterThan(-5000);
    expect(top.value!).toBeLessThanOrEqual(-4750);
    expect(valueAt(dome, ...pt(1.5, 0)).status).toBe("interpolated");
  });
  it("reads the local dip and its down-dip direction", () => {
    const g = gradientAt(planar, ...pt(1.5, 0))!;
    expect(g.dzdx).toBeCloseTo(-250, 0);
    expect(g.dzdy).toBeCloseTo(0, 3);
  });
});

describe("regional geology at a point (published EIA layers)", () => {
  const surface = { elevationFt: 2717, source: "test", url: "", resolutionM: 1, acquired: null };
  it("returns the Midland Basin stack in stratigraphic order with depths from the ground elevation", () => {
    const r = regionalGeologyAt(31.95, -101.95, surface);
    expect(r.setting.subBasin).toBe("Midland Basin");
    const names = r.formations.filter(f => f.basin === "Midland Basin").map(f => f.formation);
    expect(names.slice(0, 4)).toEqual(["Spraberry Upper", "Spraberry Middle", "Spraberry Lower", "Wolfcamp A"]);
    for (const f of r.formations) if (f.top?.subseaFt != null) expect(f.depthBelowGroundFt).toBe(Math.round(2717 - f.top.value!));
    const wcA = r.formations.find(f => f.formation === "Wolfcamp A")!;
    expect(wcA.top!.source).toMatchObject({ publisher: "U.S. Energy Information Administration", publishedOn: "2020-04-20", valueField: "ElevTop_ft" });
    expect(wcA.top!.contourIntervalFt).toBe(250);
    expect(r.notCovered.some(n => n.basin === "Delaware Basin")).toBe(true);
    expect(r.checks.some(c => /Wolfcamp A top minus Wolfcamp B top/.test(c))).toBe(true);
  });
  it("returns nothing for a point no published map covers", () => {
    const r = regionalGeologyAt(32.78, -96.8, null);
    expect(r.formations).toEqual([]);
    expect(r.setting.inPermianBasin).toBe(false);
  });
  it("matches filed formation names exactly or interpretively, never loosely", () => {
    const wcA = { names: LAYER_SOURCES.find(s => s.id === "eia-midland-wolfcamp-a-structure-2020")!.names };
    expect(matchFiledName("WOLFCAMP A", wcA)).toBe("exact");
    expect(matchFiledName("Wolfcamp", wcA)).toBe("interpretive");
    expect(matchFiledName("WOLFCAMP B", wcA)).toBeNull();
    expect(matchFiledName("Top of Wolfcamp A", wcA)).toBe("exact");
    expect(matchFiledName("WOLFCAMP A - HIGH PRESSURE, H2S", wcA)).toBe("exact");
  });
  it("gives published contours in a box and a profile along a line", () => {
    const box = { latMin: 31.8, latMax: 32.1, lngMin: -102.1, lngMax: -101.8 };
    const c = contoursInBox("eia-midland-wolfcamp-a-structure-2020", box);
    expect(c.length).toBeGreaterThan(0);
    expect(c.every(l => l.points.every(([x, y]) => x >= box.lngMin && x <= box.lngMax && y >= box.latMin && y <= box.latMax))).toBe(true);
    const p = profile({ lat: 31.9, lng: -102.2 }, { lat: 31.9, lng: -101.7 }, 11);
    expect(p.find(s => s.layer === "eia-midland-wolfcamp-a-structure-2020")!.points).toHaveLength(11);
  });
});

describe("completion filings by the Completions search", () => {
  const page = (body: string, cookie = "JSESSIONID=x") => new Response(body, { status: 200, headers: { "set-cookie": cookie } });
  it("reports none on file only when the search page says so", async () => {
    const f = async () => page("<html>(Cmpl_1101) No &#039;Packet&#039; records found.</html>");
    const d = await discoverCompletionFilings("4216534414", f as typeof fetch);
    expect(d).toMatchObject({ status: "none_on_file" });
  });
  it("falls back to the wellbore query when the search page is not recognised", async () => {
    const seen: string[] = [];
    const f = async (url: string) => { seen.push(url); return url.includes("/CMPL/") ? page("<html>unexpected</html>") : new Response("<html>no session</html>", { status: 200 }); };
    const d = await discoverCompletionFilings("4216534414", f as unknown as typeof fetch);
    expect(seen.some(u => u.includes("EWA"))).toBe(true);
    expect(d.status).toBe("failed");
  });
});
