/**
 * Build MineralFlow's regional geology data file from published map layers.
 *
 *   npx tsx scripts/build-regional-layers.ts <raw-dir>
 *
 * <raw-dir> holds each distributed zip and, beside it, a folder of the same
 * name with its extracted contents (see lib/geology/regional/sources.ts for the
 * catalog and download URLs). Output: lib/geology/regional/data/regional-layers.json.gz
 *
 * Contours are reprojected to longitude/latitude and simplified with
 * Douglas–Peucker at SIMPLIFY_M metres (far below the positional accuracy of a
 * regional contour map); every layer keeps its source URL, zip SHA-256,
 * publication date, definitions and value field.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { readShapefile, type ShapeRecord } from "../lib/geology/regional/shapefile";
import { parsePrj, toLonLat } from "../lib/geology/regional/projection";
import { LAYER_SOURCES, FRAMEWORK_SOURCES } from "../lib/geology/regional/sources";
import { encodeLine, convexHull, type RegionalDataFile, type BuiltLayer } from "../lib/geology/regional/layers";

const SIMPLIFY_M = 25;
const raw = process.argv[2];
if (!raw || !existsSync(raw)) { console.error("usage: build-regional-layers.ts <raw-dir>"); process.exit(1); }

const sha = (p: string) => createHash("sha256").update(readFileSync(p)).digest("hex");
const folder = (zip: string) => path.join(raw, zip.replace(/\.zip$/, ""));

function load(zip: string, shapefile: string): { records: ShapeRecord[]; crs: string } {
  const base = path.join(folder(zip), shapefile);
  const crs = parsePrj(readFileSync(`${base}.prj`, "utf8"));
  const records = readShapefile(readFileSync(`${base}.shp`), readFileSync(`${base}.dbf`))
    .map(r => ({ ...r, parts: r.parts.map(p => p.map(([x, y]) => toLonLat(crs, x, y))) }));
  return { records, crs: crs.name };
}

/** Douglas–Peucker on lon/lat with a local metric scale. */
function simplify(pts: [number, number][], tolM: number): [number, number][] {
  if (pts.length < 3) return pts;
  const ky = 110_574, kx = 111_320 * Math.cos((pts[0][1] * Math.PI) / 180);
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const ax = pts[a][0] * kx, ay = pts[a][1] * ky, bx = pts[b][0] * kx, by = pts[b][1] * ky, dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    let worst = -1, at = -1;
    for (let i = a + 1; i < b; i++) {
      const px = pts[i][0] * kx, py = pts[i][1] * ky;
      const t = L ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L)) : 0;
      const d = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
      if (d > worst) { worst = d; at = i; }
    }
    if (worst > tolM) { keep[at] = 1; stack.push([a, at], [at, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

const mode = (xs: number[]) => { const c = new Map<number, number>(); xs.forEach(x => c.set(x, (c.get(x) ?? 0) + 1)); return [...c].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? null; };

const zipShas = new Map<string, string>();
const zipSha = (zip: string) => { if (!zipShas.has(zip)) zipShas.set(zip, sha(path.join(raw, zip))); return zipShas.get(zip)!; };

const layers: BuiltLayer[] = [];
for (const s of LAYER_SOURCES) {
  const { records, crs } = load(s.zip, s.shapefile);
  const lines: { v: number; c: number[] }[] = [];
  let rawPts = 0, keptPts = 0;
  const all: [number, number][] = [];
  for (const r of records) {
    const v = r.attributes[s.valueField];
    if (typeof v !== "number" || r.type === "null") continue;
    for (const part of r.parts) {
      if (part.length < 2) continue;
      rawPts += part.length;
      const kept = simplify(part as [number, number][], SIMPLIFY_M);
      keptPts += kept.length; all.push(...kept);
      lines.push({ v, c: encodeLine(kept) });
    }
  }
  const levels = [...new Set(lines.map(l => l.v))].sort((a, b) => a - b);
  const interval = mode(levels.slice(1).map((x, i) => x - levels[i]));
  let extent: [number, number][][] | null = null, extentCrs: string | null = null;
  if (s.extent) {
    const e = load(s.extent.zip, s.extent.shapefile);
    extent = e.records.flatMap(r => r.parts.map(p => simplify(p as [number, number][], SIMPLIFY_M)));
    extentCrs = e.crs;
  }
  const lngs = all.map(p => p[0]), lats = all.map(p => p[1]);
  layers.push({
    ...s, crs, zipSha256: zipSha(s.zip), extentZipSha256: s.extent ? zipSha(s.extent.zip) : null, extentCrs,
    levels, contourIntervalFt: interval, lineCount: lines.length, pointsRaw: rawPts, pointsKept: keptPts,
    bbox: [Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)],
    hull: convexHull(all).map(([x, y]) => [Math.round(x * 1e5) / 1e5, Math.round(y * 1e5) / 1e5] as [number, number]),
    extentRings: extent?.map(r => encodeLine(r)) ?? null, lines,
  });
  console.log(`${s.id}: ${lines.length} lines, ${rawPts}→${keptPts} pts, levels ${levels[0]}..${levels.at(-1)} every ${interval} ft (${crs})`);
}

const fw = FRAMEWORK_SOURCES;
const sub = load(fw.zip, fw.subBasins), ext = load(fw.zip, fw.extent), flt = load(fw.zip, fw.faults), wells = load(fw.zip, fw.controlWells);
const data: RegionalDataFile = {
  version: 1, builtAt: new Date().toISOString(), simplifyToleranceM: SIMPLIFY_M,
  note: "Coordinates are longitude/latitude (NAD83 and WGS84 sources, no datum shift applied; difference ~1–2 m). Lines are delta-encoded integers of 1e-5 degree.",
  layers,
  framework: {
    source: { publisher: fw.publisher, url: fw.url, zipSha256: zipSha(fw.zip), publishedOn: fw.publishedOn, note: fw.note },
    subBasins: sub.records.filter(r => r.type === "polygon").map(r => ({ name: String(r.attributes.Name ?? "unnamed"), rings: r.parts.map(p => encodeLine(simplify(p as [number, number][], SIMPLIFY_M))) })),
    basinExtent: ext.records.flatMap(r => r.parts.map(p => encodeLine(simplify(p as [number, number][], SIMPLIFY_M)))),
    faults: flt.records.flatMap(r => r.parts.map(p => encodeLine(p as [number, number][]))),
    controlWells: {
      title: "Wolfcamp Wells with Stratigraphic Picks (2017)", fields: ["lng", "lat", "wolfcampTopSubseaFt", "wolfcampBaseSubseaFt", "wolfcampThicknessFt"],
      note: "Published with the 2017 Wolfcamp map. The API field (Row_Labels) was stored as a rounded number and only identifies state and county, so wells are matched by location.",
      rows: wells.records.map(r => { const a = r.attributes, n = (k: string) => (typeof a[k] === "number" ? (a[k] as number) : null);
        // A base of 0 means no base pick; the published thickness is then the top's own value, not a thickness.
        const base = n("WC_Base_El") === 0 ? null : n("WC_Base_El");
        return [Math.round(Number(a.Longitude) * 1e5) / 1e5, Math.round(Number(a.Latitude) * 1e5) / 1e5, n("WC_A_Elev"), base, base === null ? null : n("WC_Thick")]; }),
    },
  },
};
const out = path.join(__dirname, "../lib/geology/regional/data/regional-layers.json.gz");
mkdirSync(path.dirname(out), { recursive: true });
const gz = gzipSync(Buffer.from(JSON.stringify(data)), { level: 9 });
writeFileSync(out, gz);
console.log(`wrote ${out} (${(gz.length / 1e6).toFixed(2)} MB, sha256 ${createHash("sha256").update(gz).digest("hex")})`);
