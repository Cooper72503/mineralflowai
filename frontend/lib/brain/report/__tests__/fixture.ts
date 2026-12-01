/**
 * Synthetic investigation for report tests: one evidence item of every type the
 * report renders, each built to the shared contracts (contracts.ts) so the
 * compiler checks the shapes. Every value is synthetic test data (API numbers in
 * the unused county code 999, generic names); none describes a real well, lease
 * or reservoir, and none is a calibration or a benchmark answer.
 */
import type { DataRequest, DigitizedCurveEvidence, EngineeringEvidence, FieldProductionSummary, PetroIntervalEvidence } from "../../contracts";
import type { Calc } from "../../../engineering/evidence";
import type { Envelope } from "../../../engineering/volumetrics";
import type { Ev, Entry, Finding, InvestigationInput } from "../model";

export const SUBJECT = "4299900001";
const LAT = 32.7, LNG = -102.6;
const OFFSETS = [
  { api10: "4299900002", dLat: 0.006, dLng: 0.004, elev: 3410, tops: [["RUSTLER", 1700], ["YATES", 2950], ["SAN ANDRES", 4870], ["GLORIETA", 6050]], perf: [[4950, 5010]], test: [42, 180, 20] },
  { api10: "4299900003", dLat: -0.005, dLng: 0.007, elev: 3395, tops: [["RUSTLER", 1690], ["YATES", 2940], ["SAN ANDRES", 4890], ["GLORIETA", 6070]], perf: [[4960, 5030]], test: [18, 240, 5] },
  { api10: "4299900004", dLat: 0.004, dLng: -0.008, elev: 3420, tops: [["RUSTLER", 1710], ["YATES", 2960], ["SAN ANDRES", 4860], ["GLORIETA", 6040]], perf: [[4940, 5000], [6100, 6140]], test: [65, 90, 30] },
  { api10: "4299900005", dLat: -0.009, dLng: -0.003, elev: 3402, tops: [["RUSTLER", 1705], ["YATES", 2955], ["SAN ANDRES", 4880], ["GLORIETA", 6060]], perf: [[4955, 5020]], test: [30, 310, 12] },
] as const;

let n = 0;
const ev = (tool: string, kind: string, summary: string, data: unknown, extra: Partial<Ev> = {}): Ev =>
  ({ id: `E${++n}`, tool, kind, summary, source: { label: `Synthetic ${tool} source` }, scope: { level: "well", subject: SUBJECT }, data, ...extra });

/** A deterministic log curve for an interval: tight above, porous oil-bearing middle, porous water-bearing base. */
function curve(top: number, base: number, step: number, lith = true): PetroIntervalEvidence["curve"] {
  const out: PetroIntervalEvidence["curve"] = [];
  for (let d = top; d <= base + 1e-9; d += step) {
    const t = (d - top) / (base - top), zone = t < 0.25 ? "tight" : t < 0.6 ? "pay" : "wet";
    const phi = zone === "tight" ? 0.03 + 0.01 * Math.sin(d) : zone === "pay" ? 0.11 + 0.025 * Math.sin(d / 3) : 0.13;
    const sw = zone === "tight" ? null : zone === "pay" ? 0.38 + 0.05 * Math.cos(d / 4) : 0.85;
    out.push({ d: Math.round(d * 10) / 10, phi: Math.round(phi * 1000) / 1000, sw: sw === null ? null : Math.round(sw * 1000) / 1000, vsh: zone === "tight" ? 0.35 : 0.08, gr: zone === "tight" ? 70 : 18 + 4 * Math.cos(d),
      rt: zone === "tight" ? 400 : zone === "pay" ? 35 : 3, rhob: Math.round((2.87 - phi * 1.87) * 1000) / 1000, nphi: Math.round((phi + 0.02) * 1000) / 1000, lith: lith ? (zone === "tight" ? "anhydritic dolomite" : "dolomite") : null });
  }
  return out;
}
const stats = (mean: number, p10: number, p50: number, p90: number) => ({ mean, p10, p50, p90 });

export function fixtureInvestigation(): InvestigationInput {
  n = 0;
  const E: Ev[] = [];
  const add = (e: Ev) => (E.push(e), e);

  // ── wells, filings, inventory, structure ──
  const look = add(ev("lookup_well", "index", "Subject well identity", { mapSymbol: "Oil well", status: "oil", location: { lat: LAT, lng: LNG, source: "TRRC GIS surface location" },
    associations: [{ district: "08", lease: "12345", wellNumber: "1", field: "FIXTURE (SAN ANDRES)", operator: "Fixture Operating Co.", county: "Fixture", apiDepthFt: 5200, onSchedule: true }] }));
  const nearby = add(ev("find_nearby_wells", "index", "Wells within 1 mile", { total: OFFSETS.length, radiusMiles: 1,
    wells: OFFSETS.map(o => ({ api10: o.api10, lat: LAT + o.dLat, lng: LNG + o.dLng, status: "oil", distanceMiles: Math.round(Math.hypot(o.dLat * 69, o.dLng * 58) * 100) / 100 })) }));
  const subjectW2 = add(ev("get_completion_records", "record", "Subject completion filing", { api10: SUBJECT, elevation: { ft: 3405, datum: "GL" }, totalDepthTvdFt: 5200,
    formationTops: [{ formation: "RUSTLER", tvdFt: 1700 }, { formation: "YATES", tvdFt: 2948 }, { formation: "SAN ANDRES", tvdFt: 4875 }], perforations: [{ fromFt: 4950, toFt: 4990 }], potentialTest: { oilBopd: 35, waterBwpd: 150, gasMcfd: 10 } }));
  const w2 = OFFSETS.map(o => add(ev("get_completion_records", "record", `Completion filing ${o.api10}`, { api10: o.api10, elevation: { ft: o.elev, datum: "GL" }, totalDepthTvdFt: o.tops.at(-1)![1] + 200,
    formationTops: o.tops.map(([formation, tvdFt]) => ({ formation, tvdFt })), perforations: o.perf.map(([fromFt, toFt]) => ({ fromFt, toFt })), potentialTest: { oilBopd: o.test[0], waterBwpd: o.test[1], gasMcfd: o.test[2] } }, { scope: { level: "well", subject: o.api10 } })));
  const inventory = add(ev("interval_inventory", "calculated", "Interval inventory", {
    subject: { api10: SUBJECT, hasFilings: true, depthReachedFt: 5200, depthSource: "filed total depth", topsBasis: "Filed on its completion report",
      column: [{ name: "RUSTLER", depthFt: 1700, depthBasis: "filed", penetrated: true, perforated: false }, { name: "YATES", depthFt: 2948, depthBasis: "filed", penetrated: true, perforated: false }, { name: "SAN ANDRES", depthFt: 4875, depthBasis: "filed", penetrated: true, perforated: true }],
      behindPipeCandidates: [], unconfirmedCandidates: [], deeperUndevelopedCandidates: ["GLORIETA"], note: "Synthetic inventory." },
    offsetFormations: [{ formation: "SAN ANDRES", wellsPerforated: 4, wellsWithOilOnTest: 4, wellsWithIsolatedOilTest: 3, perforatedFromFt: 4940, perforatedToFt: 5030 }, { formation: "GLORIETA", wellsPerforated: 1, wellsWithOilOnTest: 1, wellsWithIsolatedOilTest: 0, perforatedFromFt: 6100, perforatedToFt: 6140 }] }, { derivedFrom: [subjectW2.id, ...w2.map(e => e.id)] }));
  const mi = { lat: 69.0, lng: 58.1 }, gx = 42.3, gy = 15.4, c0 = -1470;
  const sw5 = [{ api10: SUBJECT, lat: LAT, lng: LNG }, ...OFFSETS.map(o => ({ api10: o.api10, lat: LAT + o.dLat, lng: LNG + o.dLng }))].map((w, k) => { const x = (w.lng - LNG) * mi.lng, y = (w.lat - LAT) * mi.lat; return { ...w, xMi: x, yMi: y, subseaNormalizedFt: Math.round(c0 + gx * x + gy * y + [6, -9, 12, -4, -5][k]), residualFt: [6, -9, 12, -4, -5][k] }; });
  const structure = add(ev("structure_from_tops", "calculated", "San Andres structure from filed tops", { formation: "SAN ANDRES", wells: sw5, reliefFt: 60,
    plane: { dipFtPerMile: 45, dipSeFtPerMile: 8, downDipAzimuthDeg: 250, azimuthSeDeg: 12, rmsMisfitFt: 8 }, quadratic: { betterThanPlane: false, crest: null, closure: null },
    surface: { lat0: LAT, lng0: LNG, miPerDegLat: mi.lat, miPerDegLng: mi.lng, plane: [c0, gx, gy], quadratic: null }, leaveOneOut: { dipMinFtPerMile: 38, dipMaxFtPerMile: 52 }, datum: { applied: false, note: "All wells report ground-level elevations." } },
    { scope: { level: "wells", subject: "5 wells" }, derivedFrom: [subjectW2.id, ...w2.map(e => e.id)] }));
  const testRates = add(ev("analyze_test_rates", "calculated", "Test rates against structure", { tests: 5, medianWaterCut: 0.8, stats: { oilVsStructure: { n: 5, rho: 0.6, significantAt95: false } } }));

  // ── regional geology ──
  const ring = (level: number, r: number): [number, number][] => Array.from({ length: 25 }, (_, k) => [LNG - 0.12 + (k / 24) * 0.24, LAT + r + 0.02 * Math.sin(k / 4) - level / 40000] as [number, number]);
  const regional = add(ev("regional_geology", "published", "Wolfcamp top at the subject (synthetic map)", {
    formation: "Wolfcamp", basin: "Permian Basin", at: { lat: LAT, lng: LNG },
    mapContours: { layer: "fixture-wolfcamp-top", box: { latMin: LAT - 0.087, latMax: LAT + 0.087, lngMin: LNG - 0.103, lngMax: LNG + 0.103 }, lines: [-4400, -4500, -4600, -4700].map((level, k) => ({ level, points: ring(level, 0.06 - k * 0.04) })) },
    top: { subseaFt: -4560, status: "interpolated", contourIntervalFt: 100, source: { publisher: "Synthetic agency", title: "Synthetic Wolfcamp structure map", publishedOn: "2020-01-01" }, validation: { wells: 40, rmseFt: 85, biasFt: -12 } },
    depthBelowGroundFt: 7965, thickness: { thicknessFt: 900, status: "interpolated" }, dip: { ftPerMile: 40, downdipAzimuthDeg: 245 }, names: { exact: ["WOLFCAMP"], interpretive: [] } },
    { scope: { level: "regional", subject: "Wolfcamp, Permian Basin" } }));
  const setting = add(ev("regional_geology", "published", "Regional setting at the subject", { subBasin: "Synthetic sub-basin", inPermianBasin: true, nearestMappedFaultKm: 3.4, mappedFaultsWithin5Km: 1, at: { lat: LAT, lng: LNG },
    controlWellsNearby: [{ distanceKm: 2.1 }], mapConsistency: ["The synthetic Wolfcamp top and thickness maps agree within one contour interval at the subject."] }, { scope: { level: "regional", subject: "Synthetic sub-basin" } }));
  const profile = add(ev("regional_cross_section", "published", "Regional section west to east", { from: { lat: LAT, lng: LNG - 0.1 }, to: { lat: LAT, lng: LNG + 0.1 },
    surfaces: [{ layer: "fixture-wolfcamp-top", formation: "Wolfcamp", basin: "Permian Basin", points: Array.from({ length: 21 }, (_, k) => ({ km: Math.round(k * 0.936 * 100) / 100, subseaFt: k > 18 ? null : Math.round(-4700 + k * 12), status: k > 15 ? "extrapolated" : "interpolated" })) },
      { layer: "fixture-spraberry-top", formation: "Spraberry", basin: "Permian Basin", points: Array.from({ length: 21 }, (_, k) => ({ km: Math.round(k * 0.936 * 100) / 100, subseaFt: Math.round(-3100 + k * 9), status: "interpolated" })) }] },
    { scope: { level: "regional", subject: "regional cross-section" } }));

  // ── logs: published calibration, attached LAS, evaluated intervals, digitized scans ──
  const calib = add(ev("search_published_studies", "published", "Synthetic published calibration", { calibration: "fixture-cal", name: "Synthetic dolomite calibration", parameters: { matrixDensity: 2.87, a: 1, m: 2, n: 2, rw: 0.05 } }, { scope: { level: "field", subject: "FIXTURE (SAN ANDRES)" } }));
  const las = add(ev("list_uploaded_logs", "measurement", "Digital log fixture.las", { id: "aaaaaaaaaaaa", file: "fixture.las", well: { api10: SUBJECT } }, { source: { label: "Digital log file fixture.las attached by the requester", sha256: "a".repeat(64) } }));
  const P = (value: number, unit: string, path: string) => ({ value, unit, source: `Synthetic dolomite calibration, ${path}`, evidence: calib.id });
  const pay: PetroIntervalEvidence = {
    log: { id: "aaaaaaaaaaaa", file: "fixture.las", api10: SUBJECT },
    interval: { formation: "SAN ANDRES", topFt: 4880, baseFt: 5080, grossFt: 200 },
    models: { porosity: "neutron-density", shale: "Larionov (older rocks)", saturation: "Archie", lithology: "density–neutron" },
    parameters: { matrixDensity: P(2.87, "g/cm3", "parameters.matrixDensity"), fluidDensity: { value: 1.0, unit: "g/cm3", source: "Log header FDEN", evidence: las.id }, a: P(1, "dimensionless", "parameters.a"), m: P(2, "dimensionless", "parameters.m"), n: P(2, "dimensionless", "parameters.n"), rw: P(0.05, "ohm-m", "parameters.rw"),
      porosityCutoff: { value: 0.06, unit: "fraction", source: "Requester's stated cutoff", evidence: las.id }, swCutoff: { value: 0.5, unit: "fraction", source: "Requester's stated cutoff", evidence: las.id } },
    samples: { evaluated: 401, stepFt: 0.5, badHole: 6, withoutDensity: 0, withSaturation: 300 },
    porosity: stats(0.094, 0.03, 0.11, 0.13), waterSaturation: stats(0.55, 0.36, 0.42, 0.85), oilSaturation: stats(0.45, 0.15, 0.58, 0.64), shaleVolume: stats(0.14, 0.08, 0.08, 0.35),
    lithology: [{ label: "dolomite", fraction: 0.75 }, { label: "anhydritic dolomite", fraction: 0.25 }],
    netReservoirFt: 150, netPay: { netFt: 70, grossEvaluatedFt: 200, netToGross: 0.35, netPorosity: 0.112, netSw: 0.4, method: "porosity ≥ 0.06 and Sw ≤ 0.5 sample by sample" },
    hydrocarbonIntervals: [{ topFt: 4930, baseFt: 4975, thicknessFt: 45, meanPorosity: 0.112, meanSw: 0.39, fluidEvidence: ["Offset 4299900004 tested 65 bbl/d oil from 4,940–5,000 ft", "Subject perforations 4,950–4,990 ft tested 35 bbl/d oil"] },
      { topFt: 4985, baseFt: 5000, thicknessFt: 15, meanPorosity: 0.108, meanSw: 0.43, fluidEvidence: [] }],
    curve: curve(4880, 5080, 2), flags: ["Log porosity is not calibrated to core for this well."], validation: "Synthetic: reproduces a published worked example within 0.005 porosity units.",
  };
  const petro1 = add(ev("evaluate_log_interval", "calculated", "San Andres 4,880–5,080 ft", pay, { derivedFrom: [las.id, calib.id] }));
  const tight: PetroIntervalEvidence = {
    log: { id: "aaaaaaaaaaaa", file: "fixture.las", api10: SUBJECT },
    interval: { formation: "YATES", topFt: 2948, baseFt: 3048, grossFt: 100 },
    models: { porosity: "density", shale: null, saturation: null, lithology: null },
    parameters: { matrixDensity: P(2.65, "g/cm3", "parameters.matrixDensity"), fluidDensity: { value: 1.0, unit: "g/cm3", source: "Log header FDEN", evidence: las.id } },
    samples: { evaluated: 201, stepFt: 0.5, badHole: 0, withoutDensity: 12, withSaturation: 0 },
    porosity: stats(0.07, 0.03, 0.06, 0.12), waterSaturation: null, oilSaturation: null, shaleVolume: null, lithology: null,
    netReservoirFt: 40, netPay: { stopped: "No water-saturation model: Archie parameters for this interval are not in evidence." }, hydrocarbonIntervals: [],
    curve: curve(2948, 3048, 2, false).map(s => ({ ...s, sw: null, vsh: null, nphi: null, lith: null })), flags: ["Archie parameters were not all supplied; saturation not computed."], validation: null,
  };
  const petro2 = add(ev("evaluate_log_interval", "calculated", "Yates 2,948–3,048 ft", tight, { derivedFrom: [las.id] }));
  const lasRows: string[] = []; for (let d = 4800; d <= 4900; d += 1) lasRows.push(`${d.toFixed(1)} ${(30 + 20 * Math.sin(d / 7)).toFixed(1)} ${(8 + 6 * Math.cos(d / 9)).toFixed(2)}`);
  const digitizedOk: DigitizedCurveEvidence = { scan: { id: "fixture-scan-1", source: "Synthetic scanned log", sha256: "c".repeat(64), page: 1 },
    curves: [{ mnemonic: "GR", unit: "GAPI", track: 1, scale: { left: 0, right: 150, log: false } }, { mnemonic: "ILD", unit: "OHMM", track: 2, scale: { left: 0.2, right: 2000, log: true } }],
    depthCalibration: { method: "depth-track labels, least squares", residualFt: 1.2, tiePoints: 9 }, samples: 101, stepFt: 1, confidence: 0.82,
    qc: [{ check: "grid detected", passed: true, detail: "4 tracks" }, { check: "depth monotonic", passed: true, detail: "9 tie points" }], usable: true,
    validation: "Synthetic: 3.1 API RMS error on a public well with both scan and LAS.",
    lasText: `~V\n VERS. 2.0 : CWLS\n WRAP. NO : one line\n~W\n STRT.FT 4800 :\n STOP.FT 4900 :\n STEP.FT 1 :\n NULL. -999.25 :\n~C\n DEPT.FT : depth\n GR  .GAPI : gamma ray\n ILD .OHMM : deep resistivity\n~A\n${lasRows.join("\n")}\n` };
  const digitizedBad: DigitizedCurveEvidence = { scan: { id: "fixture-scan-2", source: "Synthetic scanned log", sha256: "d".repeat(64), page: 2 },
    curves: [{ mnemonic: "SP", unit: "MV", track: 1, scale: { left: -80, right: 20, log: false } }], depthCalibration: { method: "depth-track labels", residualFt: 14, tiePoints: 2 }, samples: 0, stepFt: 1, confidence: 0.2,
    qc: [{ check: "depth calibration residual", passed: false, detail: "14 ft residual exceeds the 5 ft limit" }, { check: "grid detected", passed: true, detail: "2 tracks" }], usable: false, validation: "Synthetic validation note." };
  const dig1 = add(ev("digitize_scanned_log", "measurement", "Digitized scan fixture-scan-1", digitizedOk, { scope: { level: "well", subject: "4299900002" } }));
  const dig2 = add(ev("digitize_scanned_log", "measurement", "Digitized scan fixture-scan-2", digitizedBad, { scope: { level: "well", subject: "4299900003" } }));
  add(ev("find_scanned_logs", "index", "2 scanned logs", { total: 2, logs: [{ scanId: "fixture-scan-1", wellName: "withheld", type: "Induction", topFt: 4000, bottomFt: 5200 }, { scanId: "fixture-scan-2", wellName: "withheld", type: "SP", topFt: 4000, bottomFt: 5200 }] }));

  // ── production ──
  const monthly = Array.from({ length: 96 }, (_, k) => { const y = 2017 + Math.floor(k / 12), m = (k % 12) + 1; return { month: `${y}-${String(m).padStart(2, "0")}`, oilBbl: Math.round(900 / (1 + 0.5 * 0.03 * k) ** 2), casingheadGasMcf: 200, waterBbl: 3000 }; });
  const lease = add(ev("get_lease_production", "record", "Lease 08-12345", { lease: "08-12345", firstMonth: "2017-01", lastMonth: "2024-12", months: 96, reportedMonths: 96, cumulativeOilBbl: monthly.reduce((s, r) => s + r.oilBbl, 0), monthly }, { scope: { level: "lease", subject: "08-12345" } }));
  const fit = add(ev("fit_production_decline", "calculated", "Arps fit lease 08-12345", { lease: "08-12345", window: { from: "2017-01", to: "2024-12", reportedMonths: 96, unreportedMonthsSkipped: 0 },
    fit: { qi: 900, di: 0.03, b: 0.5, diAnnualPct: 30.6, currentAnnualDeclinePct: 13.2, rSquared: 0.97, monthsOfHistory: 96, classification: "Moderate" },
    forecast: { cumulativeToDate: 40000, forecastRemaining: 21000, eur: 61000, remainingReserves: 21000, monthsToTerminal: 120, terminalRateBblPerMonth: 150, economicLifeYears: 10 }, notReserves: "Technical decline volume; not reserves." },
    { scope: { level: "lease", subject: "08-12345" }, derivedFrom: [lease.id] }));
  const fieldProd: FieldProductionSummary = { fieldNo: "99999001", fieldName: "FIXTURE (SAN ANDRES)", district: "08", discoveryDate: "1950-01-01", depthFt: 4900, cumulativeOilBbl: 25_000_000, cumulativeGasMcf: 4_000_000, asOf: "2025-12-31",
    annual: Array.from({ length: 15 }, (_, k) => ({ year: 2011 + k, oilBbl: Math.round(400_000 * 0.94 ** k), gasMcf: 60_000, wells: 40 - k })), source: { dataset: "TRRC Oil Annual Report Field Tables", file: "olf334.synthetic", sha256: "e".repeat(64) } };
  const field = add(ev("get_field_production", "record", "Field production FIXTURE (SAN ANDRES)", fieldProd, { scope: { level: "field", subject: "FIXTURE (SAN ANDRES)" } }));

  // ── reservoir engineering ──
  const src = (citation: string, kind: "well_log" | "published_study" | "production_record" | "calculated" | "reservoir_map" = "calculated") => ({ kind, citation });
  const oip: Calc<Envelope> & { inputFlags: string[] } = { status: "calculated", quantity: "original oil in place", value: { low: 9_000_000, central: 12_500_000, high: 16_000_000, fixedAtCentral: ["fvf"] }, unit: "stb",
    equation: "N = 7758 · A · h · φ · So / Bo", method: "volumetric", inputs: [{ name: "area", symbol: "A", value: 640, unit: "acres", source: src("Acreage calculation [E-acre]") }, { name: "net pay", symbol: "h", value: 70, unit: "ft", source: src(`Log evaluation [${petro1.id}]`, "well_log") }],
    flags: [], inputFlags: [] };
  const oipEv = add(ev("oil_in_place", "calculated", "Oil in place 12,500,000 stb (central)", oip, { derivedFrom: [petro1.id] }));
  const eng = <T,>(group: EngineeringEvidence["group"], tool: string, data: EngineeringEvidence<T>, derivedFrom: string[] = []) => add(ev(tool, "calculated", data.title, data, { scope: { level: "field", subject: data.subject }, derivedFrom }));
  const acre = eng("acreage", "reservoir_acreage", { group: "acreage", title: "Reservoir acreage from located producing wells", subject: "Fixture unit", classification: "in_place",
    calc: { status: "calculated", quantity: "reservoir area", value: 640, unit: "acres", equation: "A = area of the convex hull of producing wells + ½ spacing buffer", method: "convex hull with half-spacing buffer", inputs: [{ name: "producing wells", symbol: "n", value: 5, unit: "dimensionless", source: src(`Well locations [${nearby.id}]`, "reservoir_map") }], flags: ["Boundary drawn from wells, not a mapped oil–water contact."] },
    assumptions: [{ name: "spacing buffer", value: 20, unit: "acres", basis: "requester", source: "Requester's spacing" }], applicability: ["Valid only inside the located wells; does not extend to undrilled flanks."] }, [nearby.id]);
  const thick = eng("thickness", "net_pay_aggregation", { group: "thickness", title: "Net pay aggregated across evaluated wells", subject: "Fixture unit", classification: "in_place",
    calc: { status: "calculated", quantity: "net pay", value: { low: 55, central: 70, high: 85, fixedAtCentral: [] }, unit: "ft", equation: "h = Σ sample step where cutoffs are met", method: "arithmetic mean of evaluated wells", inputs: [{ name: "net pay at subject", symbol: "h1", value: 70, unit: "ft", source: src(`Log evaluation [${petro1.id}]`, "well_log") }], flags: ["One evaluated well; range is the log sample spread."] },
    assumptions: [], applicability: ["One well; lateral continuity not demonstrated."] }, [petro1.id]);
  const vol = eng("volumetrics", "volumetrics", { group: "volumetrics", title: "Original oil in place (volumetric)", subject: "Fixture unit", classification: "in_place",
    calc: { status: "calculated", quantity: "original oil in place", value: { low: 9_100_000, central: 12_600_000, high: 16_200_000, fixedAtCentral: ["Bo"] }, unit: "stb", equation: "N = 7758 · A · h · φ · (1 − Swi) / Bo", method: "volumetric, low/central/high envelope",
      inputs: [{ name: "area", symbol: "A", value: 640, unit: "acres", source: src(`Acreage [${acre.id}]`) }, { name: "net pay", symbol: "h", value: 70, unit: "ft", source: src(`Net pay [${thick.id}]`) }, { name: "porosity", symbol: "φ", value: 0.112, unit: "fraction", source: src(`Log evaluation [${petro1.id}]`, "well_log"), basis: "net-pay mean" }, { name: "initial water saturation", symbol: "Swi", value: 0.4, unit: "fraction", source: src(`Log evaluation [${petro1.id}]`, "well_log") }, { name: "oil formation volume factor", symbol: "Bo", value: 1.2, unit: "rb/stb", source: src(`Published PVT [${calib.id}]`, "published_study") }], flags: [] },
    assumptions: [{ name: "Bo", value: 1.2, unit: "rb/stb", basis: "evidence", source: "Synthetic published PVT", evidence: calib.id }],
    table: { columns: ["Case", "OOIP (stb)", "per acre-ft (stb)"], rows: [["Low", 9_100_000, 203], ["Central", 12_600_000, 281], ["High", 16_200_000, 362]] }, applicability: ["Saturation from a present-day log; treated as initial."] }, [acre.id, thick.id, petro1.id]);
  const dep = eng("depletion", "historical_depletion", { group: "depletion", title: "Historical recovery factor", subject: "Fixture unit", classification: "historical",
    calc: { status: "calculated", quantity: "historical recovery factor", value: 0.18, unit: "fraction", equation: "RF = Np / N", method: "cumulative production over central OOIP", inputs: [{ name: "cumulative oil", symbol: "Np", value: 2_268_000, unit: "stb", source: src(`Field production [${field.id}]`, "production_record") }, { name: "OOIP", symbol: "N", value: 12_600_000, unit: "stb", source: src(`Volumetrics [${vol.id}]`) }], flags: [] },
    assumptions: [], applicability: ["Field cumulative allocated to the unit area by well count."] }, [field.id, vol.id]);
  const mb = eng("material_balance", "material_balance", { group: "material_balance", title: "Material balance", subject: "Fixture unit", classification: "in_place",
    calc: { status: "stopped", quantity: "oil in place by material balance", equation: "F = N (Eo + m Eg + Efw) + We", missing: ["reservoir pressure history", "PVT (Bo, Rs, Bg versus pressure)"], invalid: [], reason: "missing reservoir pressure history, PVT (Bo, Rs, Bg versus pressure). The calculation was not performed." },
    assumptions: [], applicability: [] });
  const rec = eng("recovery", "recovery_scenarios", { group: "recovery", title: "Recovery scenarios by process", subject: "Fixture unit", classification: "technically_recoverable",
    calc: { status: "calculated", quantity: "technically recoverable oil", value: { low: 1_400_000, central: 2_500_000, high: 3_600_000, fixedAtCentral: [] }, unit: "stb", equation: "Nr = N · RF", method: "OOIP times evidenced recovery factors by process", inputs: [{ name: "OOIP", symbol: "N", value: 12_600_000, unit: "stb", source: src(`Volumetrics [${vol.id}]`) }], flags: [] },
    assumptions: [{ name: "waterflood recovery factor", value: 0.2, unit: "fraction", basis: "published_default", source: "Synthetic published range for dolomite waterfloods" }],
    table: { columns: ["Process", "Recovery factor", "Recoverable (stb)", "Basis"], rows: [["Primary", 0.11, 1_386_000, "Field history"], ["Waterflood", 0.2, 2_520_000, "Published range"], ["CO2 flood", 0.29, 3_654_000, "Published range"]] }, applicability: ["Recovery factors are analogs; not demonstrated in this unit."] }, [vol.id]);
  const eor = eng("eor", "eor_screening", { group: "eor", title: "CO2 miscible EOR screening", subject: "Fixture unit", classification: "screening",
    calc: { status: "calculated", quantity: "incremental recovery", value: 1_100_000, unit: "stb", equation: "ΔN = N · ΔRF", method: "screening criteria then incremental recovery factor", inputs: [{ name: "oil gravity", symbol: "API", value: 32, unit: "degAPI", source: src("Synthetic oil gravity", "production_record") }], flags: ["Minimum miscibility pressure not measured."] },
    assumptions: [{ name: "incremental RF", value: 0.09, unit: "fraction", basis: "published_default", source: "Synthetic EOR screening study" }], applicability: ["Screening only; needs slim-tube MMP."] }, [vol.id]);
  const fc = eng("forecast", "production_forecast", { group: "forecast", title: "Lease forecast to economic limit", subject: "Lease 08-12345", classification: "forecast",
    calc: { status: "calculated", quantity: "forecast remaining oil", value: 21_000, unit: "stb", equation: "q(t) = qi / (1 + b·Di·t)^(1/b)", method: "Arps hyperbolic from fitted decline", inputs: [{ name: "qi", symbol: "qi", value: 900, unit: "stb", source: src(`Decline fit [${fit.id}]`) }], flags: [] },
    assumptions: [{ name: "terminal rate", value: 150, unit: "bbl/month", basis: "requester", source: "Requester's stated limit" }], applicability: ["Lease-level; assumes current operations continue."],
    series: [{ name: "Forecast oil", unit: "bbl/month", points: Array.from({ length: 24 }, (_, k) => [`${2025 + Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, "0")}`, Math.round(900 / (1 + 0.5 * 0.03 * (96 + k)) ** 2)] as [string, number]) }] }, [fit.id]);
  const econ = eng("economics", "economic_screening", { group: "economics", title: "Waterflood economic screening", subject: "Fixture unit", classification: "economic_screening",
    calc: { status: "calculated", quantity: "net present value at 10%", value: 4_200_000, unit: "USD", equation: "NPV10 = Σ (revenue − opex − capex − taxes) / 1.1^t", method: "discounted cash flow, annual", inputs: [{ name: "recoverable oil", symbol: "Nr", value: 2_520_000, unit: "stb", source: src(`Recovery scenarios [${rec.id}]`) }], flags: [] },
    assumptions: [{ name: "oil price", value: 70, unit: "USD/bbl", basis: "evidence", source: "EIA STEO (synthetic)", evidence: calib.id }, { name: "operating cost", value: 18, unit: "USD/bbl", basis: "requester", source: "Requester" }, { name: "discount rate", value: 10, unit: "percent", basis: "published_default", source: "Industry screening convention" }],
    table: { columns: ["Scenario", "Oil price (USD/bbl)", "NPV10 (USD)", "Payout (yr)"], rows: [["Low", 55, 900_000, 7.5], ["Base", 70, 4_200_000, 4.1], ["High", 85, 7_600_000, 2.9]] }, applicability: ["Screening, not an appraisal."] }, [rec.id]);
  eng("sensitivity", "sensitivity", { group: "sensitivity", title: "OOIP sensitivity (one at a time)", subject: "Fixture unit", classification: "screening",
    calc: { status: "calculated", quantity: "OOIP range", value: { low: 9_100_000, central: 12_600_000, high: 16_200_000, fixedAtCentral: [] }, unit: "stb", equation: "vary one input across its documented range", method: "one-at-a-time", inputs: [], flags: [] },
    assumptions: [], applicability: ["Inputs varied independently."], table: { columns: ["Input", "Low (stb)", "High (stb)"], rows: [["Net pay", 10_300_000, 14_900_000], ["Porosity", 10_900_000, 14_300_000], ["Area", 11_000_000, 14_100_000]] } }, [vol.id]);
  void oipEv; void eor; void econ; void mb; void dep; void dig1; void dig2; void profile; void regional; void setting; void testRates; void structure; void inventory; void petro2;

  // ── reasoning record ──
  const req1: DataRequest = { item: "Reservoir pressure history and PVT study", from: "Operator of the unit", why: "Material balance needs pressure and PVT", wouldChange: "Would test the volumetric oil in place independently." };
  const req2: DataRequest = { item: "Core analysis for the San Andres at the subject", from: "Operator or BEG core repository", why: "Log porosity is not calibrated to core", wouldChange: "Would narrow the porosity and saturation ranges." };
  let seq = 0;
  const entries: Entry[] = [
    { seq: ++seq, type: "question", text: "Assess the subject well's San Andres potential." },
    { seq: ++seq, type: "hypothesis", id: "H1", statement: "The San Andres at the subject is oil-bearing above a transition zone.", test: "Log saturation and offset tests" },
    { seq: ++seq, type: "hypothesis", id: "H2", statement: "The San Andres at the subject is water-bearing throughout.", test: "Log saturation" },
    { seq: ++seq, type: "hypothesis_update", id: "H1", status: "supported", evidence: [petro1.id], reason: "Sw 0.39 over 45 ft" },
    { seq: ++seq, type: "hypothesis_update", id: "H2", status: "refuted", evidence: [petro1.id], reason: "Low Sw interval present" },
    { seq: ++seq, type: "gap", missing: "Reservoir pressure history", why: "Material balance", alternatives: "Searched filings", effect: "No independent check of volumes", toolsTried: ["get_completion_records"], dataRequest: req1 },
    { seq: ++seq, type: "gap", missing: "Core analysis", why: "Calibrate log porosity", alternatives: "Published studies", effect: "Porosity uncalibrated", toolsTried: ["search_published_studies"], dataRequest: req2 },
    { seq: ++seq, type: "gap", missing: "Subject well's plugging record", why: "Wellbore condition", alternatives: "None online", effect: "Re-entry risk unknown", toolsTried: ["get_completion_records"] },
    { seq: ++seq, type: "contradiction", description: "The regional map top differs from the filed top by more than its validated error.", resolution: "The filed top is used." },
  ];
  const finding: Finding = {
    finding: "The San Andres at the subject carries a 45 ft log interval with water saturation near 0.39 in a structure dipping 45 ft/mile to the west-southwest.",
    claims: [
      { statement: "The SAN ANDRES top is filed at 4,875 ft at the subject.", basis: "reported", scope: "well", standing: "established", quantities: [{ value: 4875, unit: "ft", evidence: subjectW2.id, path: "formationTops[2].tvdFt" }], evidence: [subjectW2.id], reasoning: "" },
      { statement: "The SAN ANDRES interval 4,930–4,975 ft is oil-bearing.", basis: "inferred", scope: "well", standing: "interpretation", quantities: [], evidence: [petro1.id], reasoning: "Low Sw with oil on offset tests." },
      { statement: "The Glorieta below the subject's depth may hold undeveloped oil.", basis: "inferred", scope: "wells", standing: "hypothesis", hypothesis: "H3", quantities: [], evidence: [inventory.id], reasoning: "One offset tested oil." },
    ],
    uncertainty: "Moderate: one evaluated well, porosity not calibrated to core.", limitations: ["Synthetic fixture.", "Saturation from a present-day log."], furtherResearch: ["Core analysis."],
    recommendation: "investigate_further", recommendationReasoning: "Log pay is present but volumes rest on one well.", recommendationClaims: [2], nextSteps: ["Obtain core analysis.", "Request pressure history."],
  };
  return { id: "00000000-fixture-0000-0000-000000000000", title: "Synthetic fixture investigation", kind: "well", request: { api10: SUBJECT }, model: "fixture-model", costUsd: 0, turns: 12, startedAt: "2026-11-30T00:00:00Z", finishedAt: "2026-11-30T01:00:00Z", outcome: "concluded",
    result: { finding, ledger: { entries, evidence: E } } };
}

/** The same investigation without petrophysics, engineering, production or recommendation: a partial assessment. */
export function partialInvestigation(): InvestigationInput {
  const inv = fixtureInvestigation();
  const drop = new Set(["evaluate_log_interval", "digitize_scanned_log", "oil_in_place", "get_lease_production", "fit_production_decline", "get_field_production"]);
  const evidence = inv.result.ledger.evidence.filter(e => !drop.has(e.tool) && !(e.data as { group?: string }).group);
  const finding = { ...inv.result.finding!, recommendation: undefined, recommendationReasoning: undefined, nextSteps: [] };
  return { ...inv, result: { finding, ledger: { entries: inv.result.ledger.entries.filter(x => x.type !== "hypothesis_update"), evidence } } };
}
