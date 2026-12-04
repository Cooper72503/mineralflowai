/**
 * Regional subsurface tools: published formation surfaces (structure and
 * thickness maps) at any location, with ground elevation, estimated depths,
 * dip, structural position, source, publication date, contour interval,
 * empirical map error and coverage status.
 *
 * Everything returned is regional evidence. The ledger's scope gate already
 * refuses a well- or field-scoped claim that cites regional evidence unless the
 * claim is an inference, so a map estimate can never be passed off as a
 * measurement at the well.
 */
import { contoursInBox, regionalGeologyAt, profile, type RegionalAt, type SurfaceElevation } from "../geology/regional/query";
import { countyOfApi, measuredError } from "../geology/regional/measured-error";

/** Published contours within this many miles of the point, kept with the evidence so reports can draw the map itself. */
const MAP_HALF_MILES = 6;
import { err, fmtApi, json, num, obj, str, type ToolContext, type ToolDef } from "./tool-kit";

const FORMATION_UNITS = {
  "top.subseaFt": "ft", "top.value": "ft", "top.between[]": "ft", "top.nearestContour.level": "ft", "top.nearestContour.km": "km", "top.contourIntervalFt": "ft",
  "thickness.thicknessFt": "ft", "thickness.value": "ft", "thickness.between[]": "ft", "thickness.contourIntervalFt": "ft", "thickness.nearestContour.km": "km",
  "dip.ftPerMile": "ft/mile", "dip.degrees": "deg", "dip.downdipAzimuthDeg": "deg", "structuralPosition.ringKm": "km", "structuralPosition.residualFt": "ft",
  "top.validation.maeFt": "ft", "top.validation.rmseFt": "ft", "top.validation.medianAbsFt": "ft", "top.validation.biasFt": "ft", "top.validation.p90AbsFt": "ft", "top.validation.wells": "count",
  ...measuredErrorUnits("measuredError"),
};
/** Units of a measuredError object (measured-error.ts) at `at`. */
function measuredErrorUnits(at: string): Record<string, string> {
  return { [`${at}.n`]: "count", [`${at}.p50AbsFt`]: "ft", [`${at}.p90AbsFt`]: "ft", [`${at}.medianBiasFt`]: "ft",
    [`${at}.byFiledName[].n`]: "count", [`${at}.byFiledName[].p50AbsFt`]: "ft", [`${at}.byFiledName[].p90AbsFt`]: "ft", [`${at}.byFiledName[].medianBiasFt`]: "ft" };
}

async function locate(ctx: ToolContext, api10: string): Promise<{ lat: number; lng: number } | string> {
  const known = ctx.wells.get(api10);
  if (known) return { lat: known.lat, lng: known.lng };
  if (!ctx.adapters.wells) return "Statewide TRRC well sources are not configured; give coordinates instead.";
  const g = (await ctx.adapters.wells.locate([api10])).get(api10);
  return g ? { lat: g.lat, lng: g.lng } : `${fmtApi(api10)} has no TRRC map location.`;
}

const regionalGeology: ToolDef = {
  spec: {
    name: "regional_geology",
    description: "Published regional formation surfaces at a well or coordinate: for every mapped formation that covers the point, the top's subsea elevation, the estimated depth below ground (USGS 3DEP ground elevation minus the mapped top), thickness, local dip, position relative to its surroundings, the map's source, publication date and contour interval, its measured error against operator-filed tops (P50/P90, median bias and sample size, by county where scored, and for the Bone Spring maps by the member the filed top names), and whether the value is interpolated between contours or extrapolated beyond them. Also the sub-basin, the nearest mapped regional fault and the map's published control-well picks nearby. These are regional estimates from published maps, never measurements at the well: a filed top or log pick outranks them, and a disagreement larger than the map's validated error is a contradiction to record. Coverage today: Midland Basin (Spraberry Upper/Middle/Lower, Wolfcamp A–D), Delaware Basin (Delaware Mountain Group, Avalon, First–Third Bone Spring, Wolfcamp A–B) and the Permian-wide Wolfcamp top.",
    parameters: obj({ api10: str("10-digit API of the well whose surface location to use, or empty to use the coordinates"), latitude: num("Latitude in decimal degrees (NAD83), or 0 when api10 is given"), longitude: num("Longitude in decimal degrees (negative west), or 0 when api10 is given") }),
  },
  async run(i: { api10: string; latitude: number; longitude: number }, ctx) {
    let lat = i.latitude, lng = i.longitude, subject = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
    if (i.api10) {
      if (!/^42\d{8}$/.test(i.api10)) return err("api10 must be 10 digits starting with 42, or empty.");
      const at = await locate(ctx, i.api10);
      if (typeof at === "string") return err(at);
      ({ lat, lng } = at); subject = fmtApi(i.api10);
    } else if (!(Math.abs(lat) > 0 && Math.abs(lng) > 0 && Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) return err("Give api10 or a latitude and longitude.");

    let surface: SurfaceElevation | null = null, surfaceNote: string | null = null;
    if (ctx.adapters.surfaceElevation) { try { surface = await ctx.adapters.surfaceElevation(lat, lng); if (!surface) surfaceNote = "The USGS elevation service has no ground elevation here."; } catch (e) { surfaceNote = `Ground elevation unavailable: ${e instanceof Error ? e.message : String(e)}`; } }
    else surfaceNote = "No ground-elevation source is configured for this investigation.";

    let r: RegionalAt;
    try { r = regionalGeologyAt(lat, lng, surface, surfaceNote); } catch (e) { return err(e instanceof Error ? e.message : String(e)); }

    const ids: string[] = [];
    const dem = surface ? ctx.ledger.addEvidence({ tool: "regional_geology", kind: "measurement", units: { elevationFt: "ft", resolutionM: "m" }, summary: `Ground elevation ${Math.round(surface.elevationFt)} ft at ${subject} (USGS 3DEP)`,
      source: { label: `${surface.source}${surface.acquired ? `, acquired ${surface.acquired}` : ""}`, url: surface.url }, scope: { level: "well", subject }, data: { lat, lng, elevationFt: Math.round(surface.elevationFt * 10) / 10, resolutionM: surface.resolutionM, acquired: surface.acquired } }) : null;
    if (dem) ids.push(dem.id);

    const dLat = MAP_HALF_MILES / 69.0, dLng = MAP_HALF_MILES / (69.17 * Math.cos((lat * Math.PI) / 180));
    const box = { latMin: lat - dLat, latMax: lat + dLat, lngMin: lng - dLng, lngMax: lng + dLng };
    const county = countyOfApi(i.api10);
    const formations = r.formations.map(f => {
      const src = f.top?.source ?? f.thickness?.source;
      const measured = f.top ? measuredError(f.top.layer, { county, status: f.top.status }) : null;
      const mapContours = f.top ? { layer: f.top.layer, box, lines: contoursInBox(f.top.layer, box).map(l => ({ level: l.level, points: l.points })) } : null;
      const e = ctx.ledger.addEvidence({ tool: "regional_geology", kind: "published", units: FORMATION_UNITS,
        summary: `${f.formation} (${f.basin}) at ${subject}: ${f.top?.subseaFt != null ? `top ${f.top.subseaFt} ft subsea (${f.top.status})` : "no top mapped here"}${f.thickness?.thicknessFt != null ? `, thickness ${f.thickness.thicknessFt} ft (${f.thickness.status})` : ""}`,
        source: { label: [f.top?.source, f.thickness?.source].filter(Boolean).map(s => `${s!.publisher}, ${s!.title} (published ${s!.publishedOn})`).filter((v, k, a) => a.indexOf(v) === k).join("; "), url: src?.url, sha256: src?.zipSha256, locator: `read at ${lat.toFixed(5)}, ${lng.toFixed(5)}` },
        scope: { level: "regional", subject: `${f.formation}, ${f.basin}` }, data: { ...f, at: { lat, lng }, mapContours, measuredError: measured } });
      ids.push(e.id);
      return { evidence: e.id, formation: f.formation, basin: f.basin,
        topSubseaFt: f.top?.subseaFt ?? null, topStatus: f.top?.status ?? null, topReason: f.top?.reason ?? null, contourIntervalFt: f.top?.contourIntervalFt ?? null,
        depthBelowGroundFt: f.depthBelowGroundFt, thicknessFt: f.thickness?.thicknessFt ?? null, thicknessStatus: f.thickness?.status ?? null,
        dip: f.dip, structuralPosition: f.structuralPosition?.reading ?? null, insidePublishedPlayExtent: f.top?.insidePublishedExtent ?? null,
        validatedError: f.top?.validation ? { wells: f.top.validation.wells, medianAbsFt: f.top.validation.medianAbsFt, maeFt: f.top.validation.maeFt, p90AbsFt: f.top.validation.p90AbsFt, medianOffsetFt: f.top.validation.biasFt, withinOneIntervalPct: f.top.validation.withinOneIntervalPct ?? null, independence: f.top.validation.independence,
          warning: f.top.validation.systematicOffset ? `This map is systematically offset from operator-filed tops by a median ${f.top.validation.biasFt} ft (map − filed). Its value is reported unchanged: state the offset beside it (measuredError gives it by county and, for the Bone Spring maps, by the member the filed top names) and do not apply it as a correction.` : null } : "not yet validated against filed tops",
        measuredError: measured ?? "no measured error for this layer and reading",
        published: src?.publishedOn ?? null, filedNamesMatched: f.names };
    });

    const estimates = r.formations.filter(f => f.depthBelowGroundFt !== null).map(f => ({ formation: f.formation, basin: f.basin, subseaFt: f.top!.subseaFt, groundFt: Math.round(surface!.elevationFt), depthBelowGroundFt: f.depthBelowGroundFt, status: f.top!.status }));
    const depth = estimates.length && dem ? ctx.ledger.addEvidence({ tool: "regional_geology", kind: "calculated", units: { "estimates[].subseaFt": "ft", "estimates[].groundFt": "ft", "estimates[].depthBelowGroundFt": "ft" },
      summary: `Estimated depths below ground of ${estimates.length} mapped tops at ${subject}`, source: { label: "MineralFlow: ground elevation minus mapped subsea top" }, scope: { level: "regional", subject: `mapped tops at ${subject}` },
      derivedFrom: [dem.id, ...formations.filter(f => f.depthBelowGroundFt !== null).map(f => f.evidence)], data: { estimates, note: "Depth below ground level. Drilling depths are measured from the kelly bushing or derrick floor, normally 15–35 ft above ground; filed TVDs read deeper by that height." } }) : null;
    if (depth) ids.push(depth.id);

    const setting = ctx.ledger.addEvidence({ tool: "regional_geology", kind: "published", units: { nearestMappedFaultKm: "km", mappedFaultsWithin5Km: "count", "controlWellsNearby[].distanceKm": "km", "controlWellsNearby[].wolfcampTopSubseaFt": "ft", "controlWellsNearby[].wolfcampBaseSubseaFt": "ft", "controlWellsNearby[].wolfcampThicknessFt": "ft" },
      summary: `Regional setting at ${subject}: ${r.setting.subBasin ?? "outside the mapped sub-basins"}`, source: { label: r.setting.source }, scope: { level: "regional", subject: r.setting.subBasin ?? "Permian Basin" },
      data: { ...r.setting, at: { lat, lng }, controlWellsNearby: r.controlWellsNearby, controlWellsNote: "Published Wolfcamp picks of the 2017 EIA map's control wells, matched by location.", mapConsistency: r.checks } });
    ids.push(setting.id);

    return { content: json({ location: { subject, lat, lng }, groundElevation: dem ? { evidence: dem.id, elevationFt: Math.round(surface!.elevationFt), resolutionM: surface!.resolutionM } : surfaceNote,
      setting: { evidence: setting.id, subBasin: r.setting.subBasin, inPermianBasin: r.setting.inPermianBasin, nearestMappedFaultKm: r.setting.nearestMappedFaultKm, controlWellsNearby: r.controlWellsNearby.length },
      formations, depthEstimates: depth ? { evidence: depth.id, estimates } : null, mapConsistency: r.checks,
      resolution: { contourLines: "each map's contour interval (per formation above); published lines kept within 25 m of their original positions", groundElevation: surface?.resolutionM ? `${surface.resolutionM} m USGS 3DEP` : null, horizontalDatum: "NAD83/WGS84 (about 1–2 m apart; not shifted)" },
      notCoveredHere: [...new Set(r.notCovered.map(n => `${n.formation} (${n.basin})`))],
      note: `Regional estimates read from published contour maps. Interpolated values lie between two contours; extrapolated values lie beyond the last contour and are capped at one interval. A filed top or a log pick at the well outranks these; where they disagree by more than the measured error, record a contradiction. measuredError is the map against operator-filed tops for this layer${county ? ` in this well's county where scored` : ", layer-wide (give api10 for the county figure)"}; for the Bone Spring maps it also gives the bias by the member the filed top names. It is stated beside the value, never applied to it. validatedError is the earlier 1 December run (independence by spud date). Claims about the well that rest on these values are interpretations (scope regional, or basis inferred).` }), evidence: ids };
  },
};

const regionalSection: ToolDef = {
  spec: {
    name: "regional_cross_section",
    description: "Published structure surfaces sampled along a straight line between two points (a regional cross-section from the maps): each mapped top's subsea elevation every few hundred metres, marked interpolated or extrapolated. Use it to see regional dip and structure between a well and its offsets or across a field. Regional evidence, not well data.",
    parameters: obj({ from_latitude: num("Start latitude"), from_longitude: num("Start longitude"), to_latitude: num("End latitude"), to_longitude: num("End longitude") }),
  },
  async run(i: { from_latitude: number; from_longitude: number; to_latitude: number; to_longitude: number }, ctx) {
    const from = { lat: i.from_latitude, lng: i.from_longitude }, to = { lat: i.to_latitude, lng: i.to_longitude };
    if (![from.lat, from.lng, to.lat, to.lng].every(Number.isFinite) || (from.lat === to.lat && from.lng === to.lng)) return err("Give two different points.");
    const surfaces = profile(from, to, 41).map(s => ({ ...s, measuredError: { interpolated: measuredError(s.layer, { status: "interpolated" }), extrapolated: s.points.some(p => p.status === "extrapolated") ? measuredError(s.layer, { status: "extrapolated" }) : null } }));
    if (!surfaces.length) return err("No published surface covers this line.");
    const e = ctx.ledger.addEvidence({ tool: "regional_cross_section", kind: "published", units: { "surfaces[].points[].km": "km", "surfaces[].points[].subseaFt": "ft", ...measuredErrorUnits("surfaces[].measuredError.interpolated"), ...measuredErrorUnits("surfaces[].measuredError.extrapolated") },
      summary: `Regional section ${from.lat.toFixed(4)},${from.lng.toFixed(4)} → ${to.lat.toFixed(4)},${to.lng.toFixed(4)} across ${surfaces.length} mapped surfaces`, source: { label: "Published structure maps in MineralFlow's regional layer (see each surface's layer id)" },
      scope: { level: "regional", subject: "regional cross-section" }, data: { from, to, surfaces } });
    const brief = surfaces.map(s => { const pts = s.points.filter(p => p.subseaFt !== null); return { layer: s.layer, formation: s.formation, basin: s.basin, startFt: pts[0]?.subseaFt, endFt: pts.at(-1)?.subseaFt, minFt: Math.min(...pts.map(p => p.subseaFt!)), maxFt: Math.max(...pts.map(p => p.subseaFt!)), extrapolatedSamples: s.points.filter(p => p.status === "extrapolated").length, samples: s.points.length,
      measuredError: s.measuredError.interpolated ? { interpolated: brief1(s.measuredError.interpolated), extrapolated: s.measuredError.extrapolated ? brief1(s.measuredError.extrapolated) : null, citation: s.measuredError.interpolated.citation, byFiledName: s.measuredError.interpolated.byFiledName, byFiledNameCitation: s.measuredError.interpolated.byFiledNameCitation } : "no measured error for this layer" }; });
    return { content: json({ evidence: e.id, lengthKm: surfaces[0].points.at(-1)!.km, surfaces: brief, note: "Full profiles are in the evidence item. measuredError is each map against operator-filed tops (layer-wide; a line may cross several counties), stated beside the published values and never applied to them; for the Bone Spring maps it also gives the bias by the member the filed top names." }), evidence: [e.id] };
  },
};

const brief1 = (m: NonNullable<ReturnType<typeof measuredError>>) => ({ status: m.status, area: m.area, n: m.n, p50AbsFt: m.p50AbsFt, p90AbsFt: m.p90AbsFt, medianBiasFt: m.medianBiasFt });

export const REGIONAL_TOOLS: readonly ToolDef[] = [regionalGeology, regionalSection];
