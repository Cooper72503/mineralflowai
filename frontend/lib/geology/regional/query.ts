/**
 * Regional geology at a point: every published formation surface that covers
 * the location, with estimated depth, thickness, dip, structural position,
 * source, publication date, contour interval, empirical error (when a
 * validation has been run) and coverage status.
 *
 * Everything here is a regional estimate read from published maps. It is never
 * a measurement at a well: a filed top or a log pick at the well outranks it.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { FT_PER_KM, gradientAt, insideRings, KM_PER_DEG_LAT, kmPerDegLng, decodeLine, loadRegional, valueAt, type IndexedLayer, type LngLat, type PointValue, type RegionalDataFile } from "./layers";
export { matchFiledName } from "./sources";

export interface SurfaceElevation { elevationFt: number; source: string; url: string; resolutionM: number | null; acquired: string | null }

const EPQS = "https://epqs.nationalmap.gov/v1/json";
/** Ground elevation from the USGS 3D Elevation Program point query service (EPQS). Null when the service has no value. */
export async function epqsElevation(lat: number, lng: number, fetcher: typeof fetch = fetch): Promise<SurfaceElevation | null> {
  const url = `${EPQS}?x=${lng.toFixed(6)}&y=${lat.toFixed(6)}&wkid=4326&units=Feet&includeDate=true`;
  let last: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await fetcher(url, { signal: AbortSignal.timeout(30_000) });
      if (!r.ok) throw Error(`EPQS answered ${r.status}`);
      const d = (await r.json()) as { value?: number | string; resolution?: number; attributes?: { AcquisitionDate?: string } };
      const v = Number(d.value);
      if (!Number.isFinite(v) || v < -1000) return null;
      return { elevationFt: v, source: "USGS 3D Elevation Program (EPQS point query)", url, resolutionM: typeof d.resolution === "number" ? d.resolution : null, acquired: d.attributes?.AcquisitionDate ?? null };
    } catch (e) { last = e; await new Promise(res => setTimeout(res, 1500 * (attempt + 1))); }
  }
  throw Error(`USGS elevation service: ${last instanceof Error ? last.message : String(last)}`);
}

// ── empirical error, when a validation run has been recorded ───────────────
export interface LayerValidation {
  layer: string; wells: number; tops?: number; independence: string;
  /** Screened MAE and RMSE (gross filing errors removed); medianAbsFt and p90AbsFt over all tops; biasFt is the median signed error (map − filed). */
  maeFt: number; rmseFt: number; medianAbsFt: number; biasFt: number; p90AbsFt: number;
  withinOneIntervalPct?: number; grossErrorPct?: number;
  /** True when the median error exceeds half a contour interval: the map is offset from what operators pick. */
  systematicOffset?: boolean;
  validatedOn: string; report: string;
}
let validations: Map<string, LayerValidation> | null = null;
export function layerValidation(layerId: string): LayerValidation | null {
  if (!validations) {
    validations = new Map();
    const candidates = [process.env.MINERALFLOW_REGIONAL_VALIDATION_PATH, path.join(process.cwd(), "lib/geology/regional/data/regional-validation.json"), path.join(process.cwd(), "frontend/lib/geology/regional/data/regional-validation.json"), path.join(process.cwd(), "dist/data/regional-validation.json")].filter((p): p is string => !!p);
    for (const p of candidates) if (existsSync(p)) { for (const v of JSON.parse(readFileSync(p, "utf8")).layers as LayerValidation[]) validations.set(v.layer, v); break; }
  }
  return validations.get(layerId) ?? null;
}

// ── stratigraphic order, for consistency checks between maps ───────────────
/** Shallow to deep. Bracketed names are unmapped units that break adjacency. */
export const STRAT_ORDER: Record<string, string[]> = {
  "Midland Basin": ["Spraberry Upper", "Spraberry Middle", "Spraberry Lower", "[Dean]", "Wolfcamp A", "Wolfcamp B", "Wolfcamp C", "Wolfcamp D"],
  "Delaware Basin": ["Delaware (Delaware Mountain Group)", "[Bone Spring Lime]", "Avalon (Bone Spring)", "[First Bone Spring carbonate]", "First Bone Spring", "[Second Bone Spring carbonate]", "Second Bone Spring", "[Third Bone Spring carbonate]", "Third Bone Spring", "[Wolfcamp XY]", "Wolfcamp A", "Wolfcamp B"],
};

export interface SourceRef { layer: string; publisher: string; title: string; url: string; zipSha256: string; publishedOn: string; dataAsOf: string | null; definition: string; method: string; valueField: string; crs: string }
const sourceOf = (ix: IndexedLayer): SourceRef => ({ layer: ix.meta.id, publisher: ix.meta.publisher, title: ix.meta.title, url: ix.meta.url, zipSha256: ix.meta.zipSha256, publishedOn: ix.meta.publishedOn, dataAsOf: ix.meta.dataAsOf, definition: ix.meta.definition, method: ix.meta.method, valueField: ix.meta.valueField, crs: ix.meta.crs });

export interface MapReading extends PointValue { layer: string; contourIntervalFt: number | null; source: SourceRef; validation: LayerValidation | null }
export interface FormationAtPoint {
  formation: string; basin: string;
  top: (MapReading & { subseaFt: number | null }) | null;
  thickness: (MapReading & { thicknessFt: number | null }) | null;
  /** Ground elevation minus the mapped subsea top. Drilling depths are measured from the kelly bushing, normally above ground. */
  depthBelowGroundFt: number | null;
  dip: { ftPerMile: number; degrees: number; downdipAzimuthDeg: number; basis: string } | null;
  structuralPosition: { ringKm: number; residualFt: number; ringPoints: number; reading: string } | null;
  names: { exact: string[]; interpretive: string[] };
}
export interface RegionalAt {
  lat: number; lng: number;
  surface: SurfaceElevation | null; surfaceNote: string | null;
  setting: { inPermianBasin: boolean; subBasin: string | null; nearestMappedFaultKm: number | null; mappedFaultsWithin5Km: number; source: string };
  formations: FormationAtPoint[];
  notCovered: { formation: string; basin: string; layer: string; reason: string }[];
  checks: string[];
  controlWellsNearby: { distanceKm: number; wolfcampTopSubseaFt: number | null; wolfcampBaseSubseaFt: number | null; wolfcampThicknessFt: number | null }[];
  dataFile: { builtAt: string; layers: number; where: string };
}

const reading = (ix: IndexedLayer, lng: number, lat: number): MapReading => ({ ...valueAt(ix, lng, lat), layer: ix.meta.id, contourIntervalFt: ix.meta.contourIntervalFt, source: sourceOf(ix), validation: layerValidation(ix.meta.id) });

function structuralPosition(ix: IndexedLayer, lng: number, lat: number, center: number, ringKm = 5): FormationAtPoint["structuralPosition"] {
  const vals: number[] = [];
  for (let k = 0; k < 8; k++) {
    const a = (k * Math.PI) / 4, p = valueAt(ix, lng + (ringKm * Math.sin(a)) / kmPerDegLng(lat), lat + (ringKm * Math.cos(a)) / KM_PER_DEG_LAT);
    if (p.status === "interpolated" && p.value !== null) vals.push(p.value);
  }
  if (vals.length < 6) return null;
  const residual = center - vals.reduce((s, v) => s + v, 0) / vals.length, half = (ix.meta.contourIntervalFt ?? 0) / 2;
  const reading = Math.abs(residual) < half ? `Within half a contour interval (${half} ft) of the average of its surroundings ${ringKm} km away: not distinguishable from the regional surface on this map.`
    : residual > 0 ? `${Math.round(residual)} ft higher than the average of its surroundings ${ringKm} km away on this map.` : `${Math.round(-residual)} ft lower than the average of its surroundings ${ringKm} km away on this map.`;
  return { ringKm, residualFt: Math.round(residual), ringPoints: vals.length, reading };
}

function nearestKm(lines: LngLat[][], lng: number, lat: number): number | null {
  const kx = kmPerDegLng(lat), ky = KM_PER_DEG_LAT; let best = Infinity;
  for (const ln of lines) for (let i = 0; i + 1 < ln.length; i++) {
    const ax = (ln[i][0] - lng) * kx, ay = (ln[i][1] - lat) * ky, bx = (ln[i + 1][0] - lng) * kx, by = (ln[i + 1][1] - lat) * ky, dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    const t = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return Number.isFinite(best) ? best : null;
}

let framework: { subBasins: { name: string; rings: LngLat[][] }[]; extent: LngLat[][]; faults: LngLat[][]; wells: (number | null)[][]; source: string } | null = null;
function frameworkOf(file: RegionalDataFile) {
  if (!framework) {
    const f = file.framework;
    framework = { subBasins: f.subBasins.map(s => ({ name: s.name, rings: s.rings.map(decodeLine) })), extent: f.basinExtent.map(decodeLine), faults: f.faults.map(decodeLine), wells: f.controlWells.rows,
      source: `${f.source.publisher}, Permian Basin boundary, structural and tectonic features (published ${f.source.publishedOn}; ${f.source.url})` };
  }
  return framework;
}

/** Only the Permian setting at a point (published basin extent and sub-basin boundaries), without reading any layer; null when the data file is not installed. */
export function permianSettingAt(lat: number, lng: number, dataPath?: string): { inPermianBasin: boolean; subBasin: string | null; source: string } | null {
  const loaded = loadRegional(dataPath);
  if (!loaded) return null;
  const fw = frameworkOf(loaded.file);
  return { inPermianBasin: insideRings(fw.extent, lng, lat), subBasin: fw.subBasins.find(s => insideRings(s.rings, lng, lat))?.name ?? null, source: fw.source };
}

/** Regional geology at a point. `surface` is the ground elevation, when known (see epqsElevation). */
export function regionalGeologyAt(lat: number, lng: number, surface: SurfaceElevation | null, surfaceNote: string | null = null, dataPath?: string): RegionalAt {
  const loaded = loadRegional(dataPath);
  if (!loaded) throw Error("The regional geology data file is not installed on this server.");
  const fw = frameworkOf(loaded.file);
  const kx = kmPerDegLng(lat), ky = KM_PER_DEG_LAT;
  const faultKm = fw.faults.map(f => nearestKm([f], lng, lat) ?? Infinity);
  const nearestFault = Math.min(...faultKm);
  const setting = { inPermianBasin: insideRings(fw.extent, lng, lat), subBasin: fw.subBasins.find(s => insideRings(s.rings, lng, lat))?.name ?? null,
    nearestMappedFaultKm: Number.isFinite(nearestFault) ? Math.round(nearestFault * 10) / 10 : null, mappedFaultsWithin5Km: faultKm.filter(d => d <= 5).length, source: fw.source };

  const byUnit = new Map<string, FormationAtPoint>();
  const notCovered: RegionalAt["notCovered"] = [];
  for (const ix of loaded.layers) {
    const key = `${ix.meta.basin}|${ix.meta.formation}`;
    const r = reading(ix, lng, lat);
    if (r.value === null) { notCovered.push({ formation: ix.meta.formation, basin: ix.meta.basin, layer: ix.meta.id, reason: r.reason }); continue; }
    let f = byUnit.get(key);
    if (!f) byUnit.set(key, (f = { formation: ix.meta.formation, basin: ix.meta.basin, top: null, thickness: null, depthBelowGroundFt: null, dip: null, structuralPosition: null, names: ix.meta.names }));
    if (ix.meta.quantity === "top_subsea_ft") {
      f.top = { ...r, subseaFt: Math.round(r.value!) };
      f.depthBelowGroundFt = surface ? Math.round(surface.elevationFt - r.value!) : null;
      // A gradient read across extrapolated values (beyond the last contour) is not a dip.
      const g = r.status === "interpolated" ? gradientAt(ix, lng, lat) : null;
      if (g) {
        const ftPerKm = Math.hypot(g.dzdx, g.dzdy);
        f.dip = { ftPerMile: Math.round(ftPerKm * 1.609344), degrees: Math.round(((Math.atan(ftPerKm / FT_PER_KM) * 180) / Math.PI) * 100) / 100,
          downdipAzimuthDeg: Math.round(((Math.atan2(-g.dzdx, -g.dzdy) * 180) / Math.PI + 360) % 360), basis: g.allInterpolated ? "gradient of interpolated values 0.5 km around the point" : "gradient includes extrapolated values" };
      }
      f.structuralPosition = structuralPosition(ix, lng, lat, r.value!);
    } else f.thickness = { ...r, thicknessFt: Math.round(r.value!) };
  }
  const formations = [...byUnit.values()].sort((a, b) => (b.top?.subseaFt ?? -Infinity) - (a.top?.subseaFt ?? -Infinity));

  // Consistency between maps: stratigraphic order, isopach vs the next mapped top, and overlapping surfaces.
  const checks: string[] = [];
  for (const [basin, order] of Object.entries(STRAT_ORDER)) {
    const present = order.map(name => formations.find(f => f.basin === basin && f.formation === name) ?? name);
    for (let i = 0; i + 1 < present.length; i++) {
      const a = present[i], b = present[i + 1];
      if (typeof a === "string" || typeof b === "string" || !a.top?.subseaFt || !b.top?.subseaFt) continue;
      const gap = a.top.subseaFt - b.top.subseaFt;
      if (gap < 0) checks.push(`${basin}: the ${a.formation} top (${a.top.subseaFt} ft) maps below the ${b.formation} top (${b.top.subseaFt} ft): the published maps are inconsistent here.`);
      else if (a.thickness?.thicknessFt != null) {
        const diff = gap - a.thickness.thicknessFt, tol = Math.max(a.top.contourIntervalFt ?? 0, a.thickness.contourIntervalFt ?? 0);
        checks.push(`${basin}: ${a.formation} top minus ${b.formation} top is ${gap} ft; the ${a.formation} isopach reads ${a.thickness.thicknessFt} ft (${diff >= 0 ? "+" : ""}${diff} ft${Math.abs(diff) > tol ? `, more than one contour interval (${tol} ft): the maps disagree` : ""}).`);
      }
    }
  }
  const permianWc = formations.find(f => f.formation === "Wolfcamp (top of formation)"), wcA = formations.find(f => f.formation === "Wolfcamp A" && f.basin === setting.subBasin?.replace(/ Basin$/, " Basin"));
  if (permianWc?.top?.subseaFt != null && wcA?.top?.subseaFt != null)
    checks.push(`The 2017 Permian-wide Wolfcamp top (${permianWc.top.subseaFt} ft) and the ${wcA.basin} Wolfcamp A top (${wcA.top.subseaFt} ft) differ by ${permianWc.top.subseaFt - wcA.top.subseaFt} ft; they are separate EIA compilations from different dates.`);

  const controlWellsNearby = fw.wells.map(w => ({ w, d: Math.hypot(((w[0] as number) - lng) * kx, ((w[1] as number) - lat) * ky) })).filter(x => x.d <= 3).sort((a, b) => a.d - b.d).slice(0, 5)
    .map(({ w, d }) => ({ distanceKm: Math.round(d * 100) / 100, wolfcampTopSubseaFt: w[2], wolfcampBaseSubseaFt: w[3], wolfcampThicknessFt: w[4] }));

  return { lat, lng, surface, surfaceNote, setting, formations, notCovered, checks, controlWellsNearby, dataFile: { builtAt: loaded.file.builtAt, layers: loaded.file.layers.length, where: path.basename(loaded.where) } };
}

/** Contour lines of one layer inside a box, for maps in reports. Lines are the published contours themselves. */
export function contoursInBox(layerId: string, box: { latMin: number; latMax: number; lngMin: number; lngMax: number }, dataPath?: string): { level: number; points: LngLat[] }[] {
  const loaded = loadRegional(dataPath); const ix = loaded?.layers.find(l => l.meta.id === layerId);
  if (!ix) return [];
  const inBox = ([x, y]: LngLat) => x >= box.lngMin && x <= box.lngMax && y >= box.latMin && y <= box.latMax;
  const out: { level: number; points: LngLat[] }[] = [];
  for (const ln of ix.lines) {
    let run: LngLat[] = [];
    for (const p of ln.pts) { if (inBox(p)) run.push(p); else { if (run.length > 1) out.push({ level: ln.v, points: run }); run = []; } }
    if (run.length > 1) out.push({ level: ln.v, points: run });
  }
  return out;
}

/** Values of each structure layer along a line (a regional cross-section from published maps). */
export function profile(from: { lat: number; lng: number }, to: { lat: number; lng: number }, samples = 41, dataPath?: string): { layer: string; formation: string; basin: string; points: { km: number; subseaFt: number | null; status: PointValue["status"] }[] }[] {
  const loaded = loadRegional(dataPath); if (!loaded) return [];
  const kx = kmPerDegLng((from.lat + to.lat) / 2), lengthKm = Math.hypot((to.lng - from.lng) * kx, (to.lat - from.lat) * KM_PER_DEG_LAT);
  return loaded.layers.filter(l => l.meta.quantity === "top_subsea_ft").map(ix => ({ layer: ix.meta.id, formation: ix.meta.formation, basin: ix.meta.basin,
    points: Array.from({ length: samples }, (_, k) => { const t = k / (samples - 1), p = valueAt(ix, from.lng + t * (to.lng - from.lng), from.lat + t * (to.lat - from.lat)); return { km: Math.round(t * lengthKm * 100) / 100, subseaFt: p.value === null ? null : Math.round(p.value), status: p.status }; }) }))
    .filter(s => s.points.some(p => p.subseaFt !== null));
}
