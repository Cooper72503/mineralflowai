/**
 * The Geological Investigation Report, assembled from an investigation's stored
 * result: the accepted finding, the evidence ledger and the calculation outputs.
 * The report adds no facts. Every section reads evidence or the Brain's
 * gate-checked claims; every figure is built from evidence (see figures.ts);
 * anything the evidence lacks is stated as unavailable with the reason.
 */
import { COMPONENT_LABEL } from "../ledger";
import { completionDiagram, crossSection, digitizedPanel, formationColors, formationKey, locationMap, logPanel, offsetTestsChart, productionChart, regionalMap, regionalProfile, seriesChart, stratColumn, structureMap, type LogEvalInput, type Panel, type RegionalMapInput, type RegionalProfileInput, type StructureInput, type WellColumn, type WellPoint } from "./figures";
import { filedMember, matchFiledName, type FiledMember } from "../../geology/regional/sources";
import type { FiledNameBias } from "../../geology/regional/measured-error";
import { parseLas } from "../../geology/ingest/las";
import type { DigitizedCurveEvidence, FieldProductionSummary } from "../contracts";
import { dataRequests, digitizedRows, engineeringItems, fmtNum, hydrocarbonRows, isDigitized, isFieldProduction, petroIntervals, summarizeAssessment, type Assessment, type AssessmentComponent, type DigitizedRow, type EngineeringItem, type HcRow, type PetroInterval, type RequestRow } from "./science";
export type { Assessment, AssessmentComponent, DigitizedRow, EngineeringItem, HcRow, PetroInterval, RequestRow } from "./science";

export interface Ev { id: string; tool: string; kind: string; summary: string; source: { label: string; url?: string; sha256?: string; locator?: string }; scope: { level: string; subject: string }; data: unknown; derivedFrom?: string[]; comparisonOnly?: boolean; assessment?: { relevance: string; reliability: string; reason: string } }
export interface Claim { statement: string; basis: string; scope: string; standing?: "established" | "interpretation" | "hypothesis"; hypothesis?: string; quantities: { value: number; unit: string; evidence: string; path: string }[]; evidence: string[]; reasoning: string }
export interface Finding { finding: string; claims: Claim[]; uncertainty: string; limitations: string[]; furtherResearch: string[]; recommendation?: string; recommendationReasoning?: string; recommendationClaims?: number[]; nextSteps?: string[];
  /** Set by the conclusion gate (ledger.ts Assessment); absent on findings recorded before 2026-11-30. */
  assessment?: Assessment_; dataRequests?: { item: string; from: string; why: string; wouldChange: string }[] }
type Assessment_ = import("../ledger").Assessment;
export interface Entry { seq: number; type: string; [k: string]: unknown }
export interface InvestigationInput { id: string; title: string; kind: string; request: { api10?: string; field?: string; county?: string; question?: string }; model: string | null; costUsd: number; turns: number; startedAt: string | null; finishedAt: string | null; outcome: string | null;
  result: { finding: Finding | null; ledger: { entries: Entry[]; evidence: Ev[] } } }

export interface FormationRow { name: string; subjectDepthFt: number | null; subjectDepthBasis: string | null; subjectStatus: string; offsetDepthFt: [number, number] | null; offsetsPerforated: number; offsetsOilOnTest: number; offsetsIsolatedOil: number; structure: string | null; target: string | null; claims: { n: number; standing: string; statement: string }[] }
export interface ReportModel {
  id: string; title: string; subtitle: string; preparedAt: string; recommendation: { code: string; label: string; reasoning: string; restsOn: number[]; nextSteps: string[] } | null;
  finding: Finding | null; metrics: { label: string; value: string; note?: string }[];
  subject: { api10: string; rows: { label: string; value: string; ref?: string }[] } | null;
  formations: FormationRow[]; targets: { label: string; items: string[]; note: string }[];
  calculations: { title: string; lines: string[]; ref: string }[];
  logs: { lines: string[]; refs: string[] };
  risks: { uncertainty: string; limitations: string[]; gaps: string[]; contradictions: string[]; openHypotheses: string[] };
  panels: Record<"location" | "strat" | "xsec" | "completions" | "tests" | "production", Panel> & {
    structures: Panel[]; regional: Panel[];
    /** One panel per evaluated log interval. */
    logs: Panel[];
    /** One panel per digitized scan: drawn only when the scan's curves passed QC. */
    digitized: Panel[];
    /** Regional profiles from regional_cross_section evidence. */
    regionalProfiles: Panel[];
    fieldProduction: Panel[];
    /** Charts of each engineering result's own series (forecasts, cash flows), keyed by its evidence id. */
    series: Record<string, Panel[]>;
  };
  /** Published regional surfaces at the subject, beside its filed tops. Regional estimates, never well measurements. */
  regional: { rows: RegionalRow[]; setting: string | null; checks: string[]; refs: string[] } | null;
  /** Which assessment components the evidence completed; a partial investigation is labelled partial. */
  assessment: Assessment;
  /** Petrophysical interpretation, one entry per evaluated interval (evaluate_log_interval). */
  petro: PetroInterval[];
  hcIntervals: HcRow[];
  digitized: DigitizedRow[];
  /** Every reservoir-engineering result (EngineeringEvidence and the volumetric engine), in engineering order. */
  engineering: EngineeringItem[];
  /** Why no volumetric result exists, when none does. */
  volumesNote: string | null;
  production: { leases: { lease: string; span: string; months: number; cumulativeOil: string; ref: string }[]; declines: { lease: string; window: string; b: string; currentDecline: string; rSquared: string; remaining: string; ref: string }[]; fields: { name: string; number: string; discovery: string; depth: string; cumulativeOil: string; asOf: string; ref: string }[]; failures: string[] };
  development: { furtherResearch: string[] };
  dataRequests: RequestRow[];
  /** Calculations that stopped, with what they lacked. */
  stoppedCalculations: { title: string; missing: string; ref: string }[];
  /** Said in place of the request table when there are no requests; null when there are. Never claims "no request" while calculations stopped or next steps exist. */
  requestsNote: string | null;
  /** The report's sections, numbered once for both the website and the PDF. */
  sections: { key: SectionKey; n: string; title: string }[];
  sources: { id: string; kind: string; label: string; url?: string; sha256?: string; locator?: string }[];
  provenance: string;
}

export type SectionKey = "executive" | "subject" | "setting" | "strat" | "structure" | "xsec" | "completions" | "logs" | "formations" | "petro" | "hc" | "calcs" | "production" | "recovery" | "economics" | "interpretation" | "development" | "requests" | "uncertainty" | "sources";
const SECTION_TITLES: [SectionKey, string][] = [
  ["executive", "Executive assessment"], ["subject", "Subject well overview"], ["setting", "Geological setting"], ["strat", "Stratigraphic column"], ["structure", "Structural maps"],
  ["xsec", "Cross-sections"], ["completions", "Completions and tests"], ["logs", "Well-log panels"], ["formations", "Formation assessments"], ["petro", "Petrophysical interpretation"],
  ["hc", "Hydrocarbon-bearing intervals"], ["calcs", "Reservoir calculations"], ["production", "Production analysis"], ["recovery", "Recovery scenarios"], ["economics", "Economic screening"],
  ["interpretation", "Geological interpretation"], ["development", "Development recommendations"], ["requests", "Data requests"], ["uncertainty", "Uncertainty and limitations"], ["sources", "Evidence references"],
];
/** Groups shown in each section; every engineering result appears exactly once. */
export const SECTION_GROUPS: Record<"calcs" | "production" | "recovery" | "economics", EngineeringItem["group"][]> = {
  calcs: ["acreage", "thickness", "volumetrics", "legacy_oip", "depletion", "material_balance"], production: ["forecast"], recovery: ["recovery", "eor"], economics: ["economics", "sensitivity"],
};
export const sectionNumber = (m: Pick<ReportModel, "sections">, key: SectionKey) => m.sections.find(s => s.key === key)?.n ?? "";

export interface RegionalRow { formation: string; basin: string; mappedTopSubseaFt: number | null; status: string; depthBelowGroundFt: number | null; thicknessFt: number | null; dip: string | null; filedTvdFt: number | null; filedSubseaFt: number | null; differenceFt: number | null; match: "exact" | "interpretive" | null;
  /** Maps whose top is one member of a cycle (the Bone Spring maps): which member the compared filed top names, and how tops so named measured against the map. */
  filedMember: { filedName: string; filedNameClass: string; mapped: boolean; label: string; note: string } | null;
  validated: string; published: string; ref: string }
const fmtApi = (a: string) => a.replace(/^42(\d{3})(\d{5})$/, "42-$1-$2");
/** "SAN ANDRES - HIGH FLOWS, H2S," → "SAN ANDRES": operators append remarks to top names. */
export const cleanFormation = (n: string) => n.replace(/\s+-\s+.*$/, "").replace(/,.*$/, "").replace(/\s+/g, " ").trim();
const REC: Record<string, string> = { pursue: "Pursue", investigate_further: "Investigate further", reject: "Reject", not_applicable: "Research finding" };
const n0 = (v: number) => Math.round(v).toLocaleString("en-US");

export function buildReport(inv: InvestigationInput): ReportModel {
  const ev = inv.result.ledger.evidence, entries = inv.result.ledger.entries, f = inv.result.finding;
  const byTool = (t: string) => ev.filter(e => e.tool === t);
  const latest = (t: string) => [...ev].reverse().find(e => e.tool === t);
  const subjectApi = inv.request.api10 ?? null;

  // Locations from every evidence item that carries coordinates.
  const loc = new Map<string, WellPoint>();
  const put = (w: { api10: string; lat?: number | null; lng?: number | null; status?: string; distanceMiles?: number | null; fields?: string[] }) => { if (typeof w.lat === "number" && typeof w.lng === "number" && !loc.has(w.api10)) loc.set(w.api10, { api10: w.api10, lat: w.lat, lng: w.lng, status: w.status ?? "other", distanceMiles: w.distanceMiles ?? null, fields: w.fields }); };
  for (const e of byTool("find_nearby_wells")) for (const w of (e.data as { wells: WellPoint[] }).wells) put(w);
  for (const e of [...byTool("list_field_wells"), ...byTool("find_wells_around_field")]) for (const w of (e.data as { wells: (WellPoint & { status: string })[] }).wells) put(w);
  for (const e of byTool("structure_from_tops")) for (const w of (e.data as { wells: { api10: string; lat: number; lng: number }[] }).wells) put({ ...w, status: "other" });
  const look = subjectApi ? ev.find(e => e.tool === "lookup_well" && e.scope.subject === subjectApi) : undefined;
  const L = look?.data as { mapSymbol: string | null; status: string; location: { lat: number; lng: number; source: string | null } | null; associations: { district: string; lease: string | null; wellNumber: string | null; field: string; operator: string | null; county: string | null; apiDepthFt: number | null; onSchedule: boolean | null }[] } | undefined;
  const subjectLoc = L?.location ? { api10: subjectApi!, lat: L.location.lat, lng: L.location.lng, status: L.status } : null;
  const miles = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => Math.hypot((a.lat - b.lat) * 68.94, (a.lng - b.lng) * 68.94 * Math.cos((a.lat * Math.PI) / 180));
  const dist = (api: string) => { const p = loc.get(api); return p?.distanceMiles ?? (p && subjectLoc ? miles(p, subjectLoc) : null); };

  // Completion filings → well columns.
  type W2 = { api10: string; elevation: { ft: number; datum: string } | null; totalDepthTvdFt: number | null; formationTops: { formation: string; tvdFt: number | null }[]; perforations: { fromFt: number; toFt: number }[]; potentialTest: { oilBopd: number | null; waterBwpd: number | null; gasMcfd: number | null } | null };
  const cols = new Map<string, WellColumn>();
  for (const e of byTool("get_completion_records").filter(e => e.kind === "record")) {
    const d = e.data as W2, c = cols.get(d.api10) ?? { api10: d.api10, elevationFt: null, datum: null, tdFt: null, tops: [], perforations: [], test: null, evidence: [] };
    c.elevationFt ??= d.elevation?.ft ?? null; c.datum ??= d.elevation?.datum ?? null; c.tdFt = Math.max(c.tdFt ?? 0, d.totalDepthTvdFt ?? 0) || c.tdFt;
    for (const t of d.formationTops ?? []) { const name = cleanFormation(t.formation); if (t.tvdFt && t.tvdFt > 0 && name && !/^BASE/i.test(name) && !c.tops.some(x => formationKey(x.name) === formationKey(name))) c.tops.push({ name, tvdFt: t.tvdFt }); }
    for (const p of d.perforations ?? []) if (p.fromFt > 0 && !c.perforations.some(x => x.fromFt === p.fromFt && x.toFt === p.toFt)) c.perforations.push(p);
    if (d.potentialTest && (d.potentialTest.oilBopd != null || d.potentialTest.waterBwpd != null)) c.test = { oil: d.potentialTest.oilBopd, water: d.potentialTest.waterBwpd, gas: d.potentialTest.gasMcfd };
    c.tops.sort((a, b) => a.tvdFt - b.tvdFt); c.evidence.push(e.id); cols.set(d.api10, c);
  }
  // The subject's column: its own filings, or the inventory's correlation from a nearby well.
  const inventory = [...ev].reverse().find(e => e.tool === "interval_inventory" && (e.data as { subject?: { api10: string } | null }).subject?.api10 === subjectApi);
  const S = (inventory?.data as { subject?: { hasFilings: boolean; depthReachedFt: number | null; depthSource: string | null; topsBasis: string; column: { name: string; depthFt: number; depthBasis: string; penetrated: boolean | null; perforated: boolean }[]; behindPipeCandidates: { formation: string; subjectTopFt: number; wellsWithOilOnTest: number; wellsWithIsolatedOilTest?: number }[]; unconfirmedCandidates: string[]; deeperUndevelopedCandidates: string[]; note: string } } | undefined)?.subject;
  const offsetsInv = (inventory?.data as { offsetFormations?: { formation: string; wellsPerforated: number; wellsWithOilOnTest: number; wellsWithIsolatedOilTest?: number; perforatedFromFt: number; perforatedToFt: number }[] } | undefined)?.offsetFormations ?? [];
  if (subjectApi && !cols.has(subjectApi) && S?.column.length) {
    const from = S.topsBasis.match(/from (42\d{8})/)?.[1] ?? null, ref = from ? cols.get(from) : undefined;
    cols.set(subjectApi, { api10: subjectApi, elevationFt: ref?.elevationFt ?? null, datum: ref?.datum ?? null, tdFt: S.depthReachedFt, tops: S.column.map(c => ({ name: c.name, tvdFt: c.depthFt, correlated: true })), perforations: [], test: null, evidence: [inventory!.id], correlatedFrom: from });
  }

  // Formation order and colours from every filed top, shallow to deep.
  const allTops = [...cols.values()].flatMap(c => c.tops).sort((a, b) => a.tvdFt - b.tvdFt);
  const colors = formationColors(allTops.map(t => t.name));

  // Section and completion columns: the subject plus the nearest offsets with tops.
  const withDist = [...cols.values()].map(c => ({ ...c, distanceMiles: c.api10 === subjectApi ? 0 : dist(c.api10) ?? 99, isSubject: c.api10 === subjectApi }));
  const nearest = withDist.filter(c => !c.isSubject).sort((a, b) => a.distanceMiles - b.distanceMiles);
  const sectionWells = [...withDist.filter(c => c.isSubject), ...nearest.filter(c => c.tops.length >= 2).slice(0, 6)];
  const structureEv = [...byTool("structure_from_tops")].reverse().find(e => (e.data as StructureInput).plane);
  const az = structureEv ? (structureEv.data as StructureInput).plane!.downDipAzimuthDeg : 90;
  const origin = subjectLoc ?? (sectionWells[0] && loc.get(sectionWells[0].api10)) ?? null;
  const along = (api: string) => { const p = loc.get(api) ?? (api === subjectApi ? subjectLoc : null); if (!p || !origin) return 0; const x = (p.lng - origin.lng) * 68.94 * Math.cos((origin.lat * Math.PI) / 180), y = (p.lat - origin.lat) * 68.94, a = (az * Math.PI) / 180; return x * Math.sin(a) + y * Math.cos(a); };
  const sectionIds = [...new Set(sectionWells.flatMap(c => c.evidence))];

  // Structure maps: the latest fit per formation.
  const structures = new Map<string, Ev>(); for (const e of byTool("structure_from_tops")) if ((e.data as StructureInput).plane) structures.set((e.data as StructureInput).formation.toUpperCase(), e);

  // Production: retrieved series, decline fits, and leases TRRC could not answer for.
  const fits = byTool("fit_production_decline");
  const leases = byTool("get_lease_production").filter(e => e.kind === "record").map(e => { const d = e.data as { lease: string; monthly: { month: string; oilBbl: number | null }[] }; const fit = fits.find(x => x.derivedFrom?.includes(e.id)); const fd = fit?.data as { fit: { qi: number; di: number; b: number }; window: { from: string; to: string } } | undefined; return { id: d.lease, evidence: e.id, monthly: d.monthly, decline: fd ? { qi: fd.fit.qi, di: fd.fit.di, b: fd.fit.b, from: fd.window.from, to: fd.window.to, evidence: fit!.id } : null }; });
  const calls = entries.filter(x => x.type === "tool_call" && x.tool === "get_lease_production");
  // A lease whose query failed once but was read on a retry is not a failure.
  const readLeases = new Set(leases.map(l => l.id));
  const failed = entries.filter(x => x.type === "tool_result" && x.tool === "get_lease_production" && x.ok === false).map(x => { const c = [...calls].reverse().find(k => k.seq < x.seq); const i = c?.input as { district?: string; lease?: string } | undefined; return i ? `${i.district}-${i.lease}` : null; })
    .filter(l => l === null || !readLeases.has(l)).map(l => (l ? `lease ${l}` : "a lease"));

  // Tests for the offset comparison, nearest first.
  const testRows = nearest.filter(c => c.test).map(c => ({ api10: c.api10, distanceMiles: c.distanceMiles === 99 ? null : c.distanceMiles, oil: c.test!.oil, water: c.test!.water }));

  // Logs: what exists and what was read. No curves are digitized.
  const scanned = byTool("find_scanned_logs").flatMap(e => (e.data as { logs: { scanId: string; wellName: string; type: string; topFt: number | null; bottomFt: number | null }[] }).logs);
  const trrcLogs = byTool("check_trrc_well_logs").flatMap(e => (e.data as { wells: { api10: string; logRecords: number }[] }).wells).filter(w => w.logRecords > 0);
  const headers = byTool("retrieve_log_header");
  const logLines = [scanned.length ? `${scanned.length} USGS scanned logs matched by survey section or location (${[...new Set(scanned.map(l => l.type))].slice(0, 6).join(", ")}).` : "No USGS scanned log matched these wells.",
    trrcLogs.length ? `TRRC holds log images for ${trrcLogs.length} of these wells; TRRC serves them only through its browser records portal, so they were not read.` : "No TRRC log images were found for the wells checked, or the index was not checked.",
    headers.length ? `${headers.length} scanned log header${headers.length > 1 ? "s were" : " was"} read by OCR for elevations and depth reference.` : "No log header was read."];

  // Formation-by-formation rows.
  const claimRefs = (name: string) => (f?.claims ?? []).map((c, i) => ({ n: i + 1, standing: c.standing ?? "established", statement: c.statement })).filter(c => new RegExp(`\\b${name.replace(/[^A-Za-z]/g, ".?").slice(0, 40)}`, "i").test(c.statement));
  const names = [...new Map(allTops.map(t => [formationKey(t.name), t.name])).values()];
  const colByKey = new Map((S?.column ?? []).map(c => [formationKey(c.name), c]));
  const offByKey = new Map(offsetsInv.map(o => [formationKey(o.formation), o]));
  const offsetDepths = (k: string) => { const d = [...cols.values()].filter(c => c.api10 !== subjectApi).flatMap(c => c.tops.filter(t => formationKey(t.name) === k).map(t => t.tvdFt)); return d.length ? [Math.min(...d), Math.max(...d)] as [number, number] : null; };
  const target = (k: string, n: string) => S?.behindPipeCandidates.some(c => formationKey(c.formation) === k) ? "Behind-pipe candidate (penetrated, not perforated; offsets tested oil)" : S?.deeperUndevelopedCandidates.some(c => formationKey(c) === k) ? "Deeper undeveloped candidate (below the subject's recorded depth)" : S?.unconfirmedCandidates.some(c => formationKey(c) === k) ? "Unconfirmed candidate (penetration unknown)" : (offByKey.get(k)?.wellsWithOilOnTest ?? 0) > 0 ? null : n ? null : null;
  const formations: FormationRow[] = names.map(n => { const k = formationKey(n), c = colByKey.get(k), o = offByKey.get(k), st = structures.get(n.toUpperCase());
    const sd = st?.data as StructureInput | undefined;
    return { name: n, subjectDepthFt: c?.depthFt ?? cols.get(subjectApi ?? "")?.tops.find(t => formationKey(t.name) === k)?.tvdFt ?? null, subjectDepthBasis: c?.depthBasis ?? (cols.get(subjectApi ?? "")?.correlatedFrom ? "correlated" : c ? "filed" : null),
      subjectStatus: !subjectApi ? "—" : c ? (c.perforated ? "Perforated" : c.penetrated === true ? "Penetrated, not completed" : c.penetrated === false ? "Below recorded depth" : "Penetration unknown") : "Not identified at the subject",
      offsetDepthFt: offsetDepths(k), offsetsPerforated: o?.wellsPerforated ?? 0, offsetsOilOnTest: o?.wellsWithOilOnTest ?? 0, offsetsIsolatedOil: o?.wellsWithIsolatedOilTest ?? 0,
      structure: sd?.plane ? `Dip ${sd.plane.dipFtPerMile}${sd.plane.dipSeFtPerMile !== null ? ` ± ${sd.plane.dipSeFtPerMile}` : ""} ft/mi toward ${sd.plane.downDipAzimuthDeg}° (${sd.wells.length} wells)` : null, target: target(k, n), claims: claimRefs(n) }; });

  // Calculations, as the tools reported them.
  const calculations: ReportModel["calculations"] = [];
  for (const e of structures.values()) { const d = e.data as StructureInput & { reliefFt: number; leaveOneOut?: { dipMinFtPerMile: number; dipMaxFtPerMile: number } | null; datum?: { note: string } }; calculations.push({ title: `Structure · ${d.formation} top`, ref: e.id, lines: [`${d.wells.length} wells; relief ${n0(d.reliefFt)} ft; dip ${d.plane!.dipFtPerMile}${d.plane!.dipSeFtPerMile !== null ? ` ± ${d.plane!.dipSeFtPerMile}` : ""} ft/mile toward ${d.plane!.downDipAzimuthDeg}°; RMS misfit ${d.plane!.rmsMisfitFt} ft.`, ...(d.leaveOneOut ? [`Leave-one-out dip range ${d.leaveOneOut.dipMinFtPerMile}–${d.leaveOneOut.dipMaxFtPerMile} ft/mile.`] : []), d.quadratic ? (d.quadratic.betterThanPlane ? `Curved surface fits better${d.quadratic.closure?.present ? `; fitted closure about ${d.quadratic.closure.amplitudeFt} ft` : "; no closure inside the wells"}.` : "Curved surface does not fit better than the plane; no closure mapped.") : "Too few wells for a closure test.", ...(d.datum?.note ? [d.datum.note] : [])] }); }
  const tr = latest("analyze_test_rates"); if (tr) { const d = tr.data as { tests: number; medianWaterCut: number | null; stats: Record<string, { n: number; rho: number | null; significantAt95: boolean | null }> }; calculations.push({ title: "Test rates against structure", ref: tr.id, lines: [`${d.tests} initial-potential tests; median water cut ${d.medianWaterCut !== null ? `${Math.round(d.medianWaterCut * 100)}%` : "n/a"}.`, ...Object.entries(d.stats).map(([k, v]) => `${k.replace(/([A-Z])/g, " $1").toLowerCase()}: rho ${v.rho ?? "n/a"} (n ${v.n})${v.significantAt95 ? ", significant at 95%" : v.rho !== null ? ", not significant" : ""}.`)] }); }
  for (const e of byTool("reconcile_formation_picks")) calculations.push({ title: "Formation pick reconciliation", ref: e.id, lines: [e.summary + "."] });
  for (const e of byTool("classify_edge_wells")) calculations.push({ title: "Field edges on structure", ref: e.id, lines: [e.summary + "."] });
  // Decline fits, log evaluations and oil in place are reported in their own sections (production, petrophysics, reservoir calculations).
  const logEvals = byTool("evaluate_log_interval");
  const engineering = engineeringItems(ev);
  const hasVolumes = engineering.some(x => x.group === "volumetrics" || x.group === "legacy_oip");
  const volumesNote = hasVolumes ? null : logEvals.length ? "Oil in place was not calculated: the log evaluation gives porosity, saturation and net pay at the evaluated wells, but oil in place also needs the reservoir's area and formation volume factor from evidence, and MineralFlow does not assume them." : "Oil in place was not calculated: no porosity, water saturation or net pay was obtained for these reservoirs, and MineralFlow does not assume them.";

  const targets: ReportModel["targets"] = S ? [
    { label: "Behind pipe (penetrated, not perforated)", items: S.behindPipeCandidates.map(c => `${c.formation} at ${n0(c.subjectTopFt)} ft — oil on test in ${c.wellsWithOilOnTest} offsets, ${c.wellsWithIsolatedOilTest ?? 0} isolated`), note: "Candidates, not proven pay; logs must confirm porosity and saturation." },
    { label: "Deeper, undeveloped at the subject", items: S.deeperUndevelopedCandidates, note: "Produced in offsets below the subject's recorded depth." },
    { label: "Unconfirmed (penetration unknown)", items: S.unconfirmedCandidates, note: S.note },
  ] : [];

  const hyps = entries.filter(x => x.type === "hypothesis");
  const openHypotheses = hyps.filter(h => { const u = [...entries].reverse().find(x => x.type === "hypothesis_update" && x.id === h.id); return !u || u.status === "unresolved"; }).map(h => `${h.id}: ${h.statement}`);
  const rec = f?.recommendation ? { code: f.recommendation, label: REC[f.recommendation] ?? f.recommendation, reasoning: f.recommendationReasoning ?? "", restsOn: f.recommendationClaims ?? [], nextSteps: f.nextSteps ?? [] } : null;
  const nearby = latest("find_nearby_wells")?.data as { total: number; radiusMiles: number } | undefined;
  const tests = (latest("analyze_test_rates")?.data as { medianWaterCut: number | null } | undefined)?.medianWaterCut;
  const metrics = [
    { label: "Recommendation", value: rec?.label ?? "None accepted" },
    { label: "Evidence items", value: String(ev.length), note: `${byTool("get_completion_records").filter(e => e.kind === "record").length} completion filings` },
    ...(nearby ? [{ label: "Mapped wells nearby", value: String(nearby.total), note: `within ${nearby.radiusMiles} mi` }] : []),
    ...(tests != null ? [{ label: "Median offset water cut", value: `${Math.round(tests * 100)}%`, note: "initial-potential tests" }] : []),
  ];
  const subject = subjectApi ? { api10: subjectApi, rows: [
    { label: "TRRC map status", value: L?.mapSymbol ?? "Not mapped", ref: look?.id },
    ...(L?.associations ?? []).map((a, k) => ({ label: k === 0 ? "Field, lease and operator" : "", value: `${a.field} · lease ${a.district}-${a.lease ?? "?"} #${a.wellNumber ?? "?"} · ${a.operator ?? "operator unknown"}${a.county ? ` · ${a.county} County` : ""}` })),
    { label: "Recorded depth", value: S?.depthReachedFt ? `${n0(S.depthReachedFt)} ft (${S.depthSource})` : L?.associations.some(a => a.apiDepthFt) ? `${n0(Math.max(...L.associations.map(a => a.apiDepthFt ?? 0)))} ft (TRRC API depth)` : "Not on record" },
    { label: "Location", value: L?.location ? `${L.location.lat.toFixed(5)}, ${L.location.lng.toFixed(5)}${L.location.source ? ` (${L.location.source})` : ""}` : "Not mapped" },
    { label: "Completion filings", value: cols.get(subjectApi)?.correlatedFrom || !cols.get(subjectApi)?.evidence.length ? "None on file electronically; paper records are TRRC imaged records (browser only)" : `${cols.get(subjectApi)!.evidence.length} read`, ref: cols.get(subjectApi)?.evidence.join(", ") },
    { label: "Formation tops", value: S?.topsBasis ?? (cols.get(subjectApi)?.tops.length ? "Filed on its completion report" : "Not identifiable") },
  ] } : null;

  const refsOf = (ids: string[]) => ids.filter(Boolean);
  // Composite column: the median filed depth of each formation in the offsets within 1 mile (the nearest eight with tops if fewer), in depth order.
  const near = nearest.filter(c => c.tops.length && !c.correlatedFrom);
  const pool = near.filter(c => c.distanceMiles <= 1).length >= 3 ? near.filter(c => c.distanceMiles <= 1) : near.slice(0, 8);
  const byFormation = new Map<string, { name: string; depths: number[] }>();
  for (const c of pool) for (const t of c.tops) { const k = formationKey(t.name), x = byFormation.get(k) ?? { name: t.name, depths: [] }; x.depths.push(t.tvdFt); byFormation.set(k, x); }
  const median = (v: number[]) => { const a = [...v].sort((p, q) => p - q), h = Math.floor(a.length / 2); return a.length % 2 ? a[h] : (a[h - 1] + a[h]) / 2; };
  const own = subjectApi ? cols.get(subjectApi) : undefined, ownFiled = own && !own.correlatedFrom && own.tops.length ? own : null;
  const recorded = S?.depthReachedFt ?? (L?.associations.some(a => a.apiDepthFt) ? Math.max(...L!.associations.map(a => a.apiDepthFt ?? 0)) : null) ?? ownFiled?.tdFt ?? null;
  const subjectStatus = (k: string, depth: number) => {
    if (!subjectApi) return "—";
    if (ownFiled) { const t = ownFiled.tops.find(x => formationKey(x.name) === k); const perf = S?.column.find(x => formationKey(x.name) === k)?.perforated; if (t) return perf ? "Perforated" : ownFiled.tdFt && t.tvdFt > ownFiled.tdFt ? "Below total depth" : "Penetrated, not completed"; }
    return recorded === null ? "Penetration unknown" : depth <= recorded ? "Probably penetrated (above recorded depth); not confirmed" : "Below recorded depth";
  };
  const composite = [...byFormation.entries()].map(([k, x]) => ({ k, name: x.name, depthFt: Math.round(median(x.depths)), range: [Math.min(...x.depths), Math.max(...x.depths)] as [number, number], wells: x.depths.length })).sort((a, b) => a.depthFt - b.depthFt);
  const stratCol = ownFiled ? ownFiled.tops.map(t => ({ name: t.name, depthFt: t.tvdFt, basis: "filed", status: subjectStatus(formationKey(t.name), t.tvdFt), range: null, wells: 1 }))
    : composite.map(x => ({ name: x.name, depthFt: x.depthFt, basis: `median of ${x.wells} offset${x.wells > 1 ? "s" : ""}`, status: subjectStatus(x.k, x.depthFt), range: x.range, wells: x.wells }));
  const stratRef = ownFiled ? `the subject's own completion filing` : `a composite of filed tops in ${pool.length} offsets ${pool.length && pool.every(c => c.distanceMiles <= 1) ? "within 1 mile" : "nearest the subject"} (median depth of each formation; the subject has no filed tops)`;
  for (const f of formations) { const x = composite.find(c => c.k === formationKey(f.name)); const t = ownFiled?.tops.find(y => formationKey(y.name) === formationKey(f.name)); f.subjectDepthFt = t?.tvdFt ?? x?.depthFt ?? null; f.subjectDepthBasis = t ? "filed" : x ? `composite of ${x.wells} offsets` : null; f.subjectStatus = f.subjectDepthFt !== null ? subjectStatus(formationKey(f.name), f.subjectDepthFt) : subjectApi ? "Not identified near the subject" : "—"; }
  formations.sort((a, b) => (a.subjectDepthFt ?? a.offsetDepthFt?.[0] ?? 1e9) - (b.subjectDepthFt ?? b.offsetDepthFt?.[0] ?? 1e9));

  // Published regional surfaces at the subject (regional_geology), with the subject's own filed tops beside them.
  type RegionalData = RegionalMapInput & { depthBelowGroundFt: number | null; thickness: { thicknessFt: number | null; status: string } | null; dip: { ftPerMile: number; downdipAzimuthDeg: number } | null; names: { exact: string[]; interpretive: string[] }; top: RegionalMapInput["top"] & { source: { publishedOn: string } };
    measuredError?: { byFiledName?: FiledNameBias[] | null } | string | null };
  const regionalEv = byTool("regional_geology").filter(e => e.kind === "published" && (e.data as { formation?: string }).formation);
  const atSubject = (e: Ev) => { const a = (e.data as { at?: { lat: number; lng: number } }).at; return !subjectLoc || !a || miles(a, subjectLoc) < 0.05; };
  const regionalLatest = new Map<string, Ev>(); for (const e of regionalEv.filter(atSubject)) { const d = e.data as RegionalData; regionalLatest.set(`${d.basin}|${d.formation}`, e); }
  const settingEv = [...byTool("regional_geology")].reverse().find(e => e.kind === "published" && (e.data as { subBasin?: unknown }).subBasin !== undefined && atSubject(e));
  const regionalRows: RegionalRow[] = [...regionalLatest.values()].map(e => {
    const d = e.data as RegionalData;
    // A filed top that names the mapped surface itself is compared before one that names it by usage or names another member of the cycle.
    const matched = ownFiled ? ownFiled.tops.map(t => ({ t, m: matchFiledName(t.name, d) })).filter(x => x.m) : [];
    const filed = matched.find(x => x.m === "exact") ?? matched[0];
    const filedSub = filed && ownFiled!.elevationFt !== null ? ownFiled!.elevationFt - filed.t.tvdFt : null;
    const differenceFt = filedSub !== null && d.top?.subseaFt != null ? Math.round(d.top.subseaFt - filedSub) : null;
    const member = filed ? filedMember(filed.t.name, d) : null;
    const bias = d.measuredError && typeof d.measuredError === "object" ? d.measuredError.byFiledName ?? null : null;
    const v = d.top?.validation;
    return { formation: d.formation, basin: d.basin, mappedTopSubseaFt: d.top?.subseaFt ?? null, status: d.top?.status ?? "—", depthBelowGroundFt: d.depthBelowGroundFt, thicknessFt: d.thickness?.thicknessFt ?? null,
      dip: d.dip ? `${d.dip.ftPerMile} ft/mi toward ${d.dip.downdipAzimuthDeg}°` : null, filedTvdFt: filed?.t.tvdFt ?? null, filedSubseaFt: filedSub, differenceFt,
      match: filed?.m ?? null, filedMember: member && filed ? memberDisclosure(member, filed.t.name, bias, differenceFt) : null,
      validated: v ? `${v.rmseFt} ft RMS, bias ${v.biasFt} ft (${v.wells} wells)` : "not validated", published: d.top?.source.publishedOn ?? "—", ref: e.id };
  }).sort((a, b) => (b.mappedTopSubseaFt ?? -1e9) - (a.mappedTopSubseaFt ?? -1e9));
  const sd = settingEv?.data as { subBasin: string | null; nearestMappedFaultKm: number | null; mappedFaultsWithin5Km: number; mapConsistency?: string[]; controlWellsNearby?: unknown[] } | undefined;
  const regional = regionalRows.length ? { rows: regionalRows, refs: [...new Set([...regionalRows.map(r => r.ref), settingEv?.id ?? ""])].filter(Boolean), checks: sd?.mapConsistency ?? [],
    setting: sd ? `${sd.subBasin ?? "Outside the mapped Permian sub-basins"}; nearest mapped regional fault ${sd.nearestMappedFaultKm !== null ? `${sd.nearestMappedFaultKm} km` : "not mapped"}${sd.mappedFaultsWithin5Km ? ` (${sd.mappedFaultsWithin5Km} within 5 km)` : ""}; ${sd.controlWellsNearby?.length ?? 0} published control-well picks within 3 km.` : null } : null;
  const mapPick = [...regionalRows.filter(r => r.match && r.status === "interpolated"), ...regionalRows.filter(r => !r.match && r.status === "interpolated")].slice(0, 2);
  const regionalPanels = mapPick.map(r => { const e = regionalLatest.get(`${r.basin}|${r.formation}`)!; return regionalMap(e.data as RegionalData, e.id, [...loc.values()], subjectApi); });

  // ── Petrophysics, digitized scans and log panels ──
  const evById = new Map(ev.map(e => [e.id, e]));
  const petro = petroIntervals(ev), hcIntervals = hydrocarbonRows(ev), digRows = digitizedRows(ev);
  const digEv = ev.filter(e => isDigitized(e.data));
  const logPanels: Panel[] = logEvals.length ? logEvals.map((e, k) => {
    const d = e.data as LogEvalInput, id = `logs-${k + 1}`;
    const scans = (e.derivedFrom ?? []).map(x => evById.get(x)).filter((x): x is Ev => !!x && isDigitized(x.data));
    const failed = scans.filter(x => !(x.data as DigitizedCurveEvidence).usable);
    if (d.log.digitized && failed.length) return { kind: "unavailable" as const, id, title: `Log evaluation · ${d.interval.formation} ${n0(d.interval.topFt)}–${n0(d.interval.baseFt)} ft`, reason: `The curves came from a digitized scan (${failed.map(x => x.id).join(", ")}) that did not pass quality control, so they are not drawn. Source ${e.id}.` };
    return logPanel(d, e.id, id);
  }) : [{ kind: "unavailable" as const, id: "logs", title: "Petrophysical log panels", reason: `No digital log was attached and evaluated, so no log panel is drawn. ${logLines.join(" ")} Scanned logs are images; curves are drawn from them only when the digitizer's quality checks pass.` }];
  const digitizedPanels = digEv.map((e, k) => {
    const d = e.data as DigitizedCurveEvidence;
    let values: { depthFt: number[]; curves: Record<string, number[]> } | null = null;
    if (d.usable && d.lasText) {
      const las = parseLas(d.lasText);
      if (!las.errors.length && las.rows.length) { const toFt = las.depthUnit === "m" ? 3.28084 : 1; values = { depthFt: las.rows.map(r => r[0] * toFt), curves: Object.fromEntries(las.curves.slice(1).map((c, j) => [c.mnemonic.toUpperCase(), las.rows.map(r => r[j + 1])])) }; }
    }
    return digitizedPanel(d, values, e.id, `digitized-${k + 1}`);
  });

  // ── Regional profiles along published surfaces ──
  const projectKm = (g: RegionalProfileInput) => {
    if (!subjectLoc) return null;
    const kx = 111.32 * Math.cos((g.from.lat * Math.PI) / 180), ky = 110.57, ax = (g.to.lng - g.from.lng) * kx, ay = (g.to.lat - g.from.lat) * ky, px = (subjectLoc.lng - g.from.lng) * kx, py = (subjectLoc.lat - g.from.lat) * ky, L2 = ax * ax + ay * ay;
    if (!L2) return null; const t = (px * ax + py * ay) / L2, off = Math.abs(px * ay - py * ax) / Math.sqrt(L2);
    return t >= 0 && t <= 1 && off <= 1.5 ? Math.round(t * Math.sqrt(L2) * 100) / 100 : null;
  };
  const regionalProfiles = byTool("regional_cross_section").map((e, k) => regionalProfile(e.data as RegionalProfileInput, e.id, projectKm(e.data as RegionalProfileInput), `regional-profile-${k + 1}`));

  // ── Production analysis ──
  const leaseRows = byTool("get_lease_production").filter(e => e.kind === "record").map(e => {
    const d = e.data as { lease: string; firstMonth?: string; lastMonth?: string; reportedMonths?: number; cumulativeOilBbl?: number; monthly: { month: string; oilBbl: number | null }[] };
    // The span is first to last *reported* month (TRRC lists empty months to the end of the current year).
    const rep = (d.monthly ?? []).filter(m => m && m.oilBbl !== null && m.oilBbl !== undefined);
    const first = rep[0]?.month ?? d.firstMonth, last = rep.at(-1)?.month ?? d.lastMonth;
    return { lease: d.lease, span: first && last ? `${first} to ${last}` : "—", months: d.reportedMonths ?? rep.length, cumulativeOil: d.cumulativeOilBbl != null ? `${n0(d.cumulativeOilBbl)} bbl` : "—", ref: e.id };
  });
  const declineRows = fits.map(e => { const d = e.data as { lease?: string; fit: { b: number; currentAnnualDeclinePct: number; rSquared: number }; forecast: { forecastRemaining: number; terminalRateBblPerMonth?: number }; window: { from: string; to: string } };
    return { lease: d.lease ?? e.scope.subject, window: `${d.window.from} to ${d.window.to}`, b: d.fit.b.toFixed(2), currentDecline: `${d.fit.currentAnnualDeclinePct.toFixed(1)}%/yr`, rSquared: d.fit.rSquared.toFixed(2), remaining: `${n0(d.forecast.forecastRemaining)} bbl to ${d.forecast.terminalRateBblPerMonth ?? 150} bbl/month (forecast, lease-level; not reserves)`, ref: e.id }; });
  const fieldEv = ev.filter(e => isFieldProduction(e.data));
  // Results stored before the tool carried the contract's `asOf`/`source` keep them as `cumulativeThrough` and on the evidence's own source.
  const fieldOf = (e: (typeof ev)[number]) => { const d = e.data as FieldProductionSummary & { cumulativeThrough?: string | null }; return { ...d, asOf: d.asOf ?? d.cumulativeThrough ?? null, sourceText: d.source?.dataset ? `${d.source.dataset}${d.source.file ? ` (${d.source.file})` : ""}` : e.source.label }; };
  const fieldRows = fieldEv.map(e => { const d = fieldOf(e); return { name: d.fieldName, number: d.fieldNo, discovery: d.discoveryDate ?? "—", depth: d.depthFt != null ? `${n0(d.depthFt)} ft` : "—", cumulativeOil: d.cumulativeOilBbl != null ? `${n0(d.cumulativeOilBbl)} bbl` : "—", asOf: d.asOf ?? "—", ref: e.id }; });
  const fieldPanels = fieldEv.map((e, k) => { const d = fieldOf(e); return seriesChart(`field-production-${k + 1}`, `Field production · ${d.fieldName}`, [{ name: "Annual oil", unit: "bbl/yr", points: d.annual.filter(a => a.oilBbl !== null).map(a => [String(a.year), a.oilBbl!] as [string, number]) }],
    `Annual oil of the whole field (TRRC field ${d.fieldNo}) as listed in ${d.sourceText}; field totals, not the subject's lease or well.${d.cumulativeOilBbl != null ? ` Cumulative ${n0(d.cumulativeOilBbl)} bbl${d.asOf ? ` as of ${d.asOf}` : ""}.` : ""} Source ${e.id}.`, true); });
  const seriesPanels: Record<string, Panel[]> = {};
  for (const x of engineering.filter(y => y.series.length)) { const units = [...new Set(x.series.map(s => s.unit))]; seriesPanels[x.ref] = units.map((u, k) => seriesChart(`series-${x.ref}-${k + 1}`, `${x.title}${units.length > 1 ? ` (${u})` : ""}`, x.series.filter(s => s.unit === u), `Series as the calculation recorded them (${x.classificationLabel.toLowerCase()}; ${x.subject}). Source ${x.ref}.`)); }

  // ── Stopped calculations and data requests ──
  const stoppedCalculations = [
    ...engineering.filter(x => x.stop).map(x => ({ title: x.title, missing: x.stop!.missing.length ? x.stop!.missing.join("; ") : x.stop!.reason, ref: x.ref })),
    ...petro.filter(p => p.netPay.startsWith("Not computed")).map(p => ({ title: `Net pay · ${p.title}`, missing: p.netPay.replace(/^Not computed:\s*/, ""), ref: p.ref })),
  ];

  const requestRows = dataRequests(entries);
  const requestsNote = requestRows.length ? null
    : stoppedCalculations.length || (f?.nextSteps ?? []).length
      ? "No targeted data request was recorded for this investigation. The stopped calculations and next steps above name the missing inputs; each is a data request to make."
      : "The investigation recorded no targeted data request.";

  // ── Assessment components: what the evidence completed ──
  const records = byTool("get_completion_records").filter(e => e.kind === "record");
  const subjCol = subjectApi ? cols.get(subjectApi) : undefined;
  const inGroups = (gs: EngineeringItem["group"][]) => engineering.filter(x => gs.includes(x.group));
  const resolved = hyps.filter(h => { const u = [...entries].reverse().find(x => x.type === "hypothesis_update" && x.id === h.id); return u && u.status !== "unresolved"; });
  const petroSw = petro.filter(p => p.stats.some(s => s.property.startsWith("Water") && s.mean !== "—"));
  const hcFluid = hcIntervals.filter(h => !h.fluidEvidence.startsWith("None cited"));
  const oilTests = testRows.filter(t => (t.oil ?? 0) > 0);
  const vol = inGroups(["volumetrics", "legacy_oip"]), volCalc = vol.filter(x => x.status === "calculated"), sizing = inGroups(["acreage", "thickness"]).filter(x => x.status === "calculated");
  // A CO2 screen identifies candidates only and estimates no recoverable volume: it never completes the recovery assessment on its own.
  const recov = inGroups(["recovery", "eor"]), recovCalc = recov.filter(x => x.status === "calculated" && x.tool !== "co2_eor_screening"), depl = inGroups(["depletion"]).filter(x => x.status === "calculated");
  const econ = inGroups(["economics", "sensitivity"]), econCalc = econ.filter(x => x.status === "calculated");
  const C = (key: string, name: string, status: AssessmentComponent["status"], detail: string, refs: string[]): AssessmentComponent => ({ key, name, status, detail, refs: [...new Set(refs.filter(Boolean))].slice(0, 12) });
  const components: AssessmentComponent[] = [
    regionalRows.length && sd ? C("setting", "Geological setting", "completed", `${sd.subBasin ?? "Outside the mapped sub-basins"}; ${regionalRows.length} published surface${regionalRows.length > 1 ? "s" : ""} at the subject.`, [settingEv?.id ?? "", ...regionalRows.map(r => r.ref)])
      : regionalRows.length || sd ? C("setting", "Geological setting", "partial", regionalRows.length ? "Published surfaces read; no setting record (sub-basin, faults)." : "Setting recorded; no published surface covers the subject.", [settingEv?.id ?? "", ...regionalRows.map(r => r.ref)])
      : C("setting", "Geological setting", "not_completed", "No published regional surface or setting was retrieved.", []),
    !subjectApi ? (records.some(e => (e.data as { formationTops?: unknown[] }).formationTops?.length) ? C("formations", "Formations penetrated", "completed", `Filed tops in ${[...cols.values()].filter(c => c.tops.length).length} wells.`, records.map(e => e.id)) : C("formations", "Formations penetrated", "not_completed", "No filed formation tops were retrieved.", []))
      : ownFiled ? C("formations", "Formations penetrated", "completed", `${ownFiled.tops.length} tops filed on the subject's completion report.`, ownFiled.evidence)
      : stratCol.length ? C("formations", "Formations penetrated", "partial", `No tops filed for the subject; column composed from ${pool.length} offsets.`, pool.flatMap(c => c.evidence))
      : C("formations", "Formations penetrated", "not_completed", "No formation tops are identifiable for the subject or its offsets.", []),
    structures.size ? C("structure", "Structure", "completed", `${structures.size} surface fit${structures.size > 1 ? "s" : ""} to filed tops.`, [...structures.values()].map(e => e.id))
      : regionalRows.length ? C("structure", "Structure", "partial", "Published regional surfaces only; no surface was fitted to filed tops.", regionalRows.map(r => r.ref))
      : C("structure", "Structure", "not_completed", "Fewer than three located wells share a filed top, and no published surface covers the subject.", []),
    !subjectApi ? (records.length ? C("completions", "Completions and tests", "completed", `${records.length} completion filings read.`, records.map(e => e.id)) : C("completions", "Completions and tests", "not_completed", "No completion filing was retrieved.", []))
      : subjCol && !subjCol.correlatedFrom && subjCol.evidence.length ? C("completions", "Completions and tests", "completed", `${subjCol.evidence.length} subject filing${subjCol.evidence.length > 1 ? "s" : ""}; ${subjCol.perforations.length} perforated interval${subjCol.perforations.length === 1 ? "" : "s"}; ${records.length} filings in all.`, subjCol.evidence)
      : records.length ? C("completions", "Completions and tests", "partial", `Offset filings only (${records.length}); the subject has no electronic completion record.`, records.map(e => e.id))
      : C("completions", "Completions and tests", "not_completed", "No completion filing was retrieved.", []),
    petroSw.length ? C("rock", "Rock quality (petrophysics)", "completed", `${petro.length} interval${petro.length > 1 ? "s" : ""} evaluated; saturation computed in ${petroSw.length}.`, petro.map(p => p.ref))
      : petro.length || digRows.some(r => r.usable) ? C("rock", "Rock quality (petrophysics)", "partial", petro.length ? "Porosity evaluated; water saturation not computed." : "Digitized curves passed QC but no interval was evaluated.", [...petro.map(p => p.ref), ...digRows.map(r => r.ref)])
      : C("rock", "Rock quality (petrophysics)", "not_completed", "No digital or usable digitized log was evaluated.", []),
    hcFluid.length ? C("hydrocarbons", "Hydrocarbon-bearing intervals", "completed", `${hcFluid.length} log interval${hcFluid.length > 1 ? "s" : ""} with fluid evidence.`, hcFluid.map(h => h.ref))
      : hcIntervals.length || oilTests.length ? C("hydrocarbons", "Hydrocarbon-bearing intervals", "partial", hcIntervals.length ? "Log indications without fluid evidence." : `Oil on ${oilTests.length} offset initial-potential test${oilTests.length > 1 ? "s" : ""}; not tied to evaluated log intervals.`, hcIntervals.map(h => h.ref))
      : C("hydrocarbons", "Hydrocarbon-bearing intervals", "not_completed", "No log interval or test establishes hydrocarbons.", []),
    S ? C("overlooked", "Bypassed and undeveloped intervals", "completed", `${S.behindPipeCandidates.length} behind-pipe, ${S.deeperUndevelopedCandidates.length} deeper and ${S.unconfirmedCandidates.length} unconfirmed candidates inventoried.`, [inventory?.id ?? ""])
      : inventory ? C("overlooked", "Bypassed and undeveloped intervals", "partial", "Field inventory without a subject well.", [inventory.id])
      : C("overlooked", "Bypassed and undeveloped intervals", "not_completed", "No interval inventory was made.", []),
    leases.some(l => l.monthly.length) || fieldEv.length ? C("production", "Production history", "completed", [leases.length ? `${leases.length} lease histor${leases.length > 1 ? "ies" : "y"}` : "", fits.length ? `${fits.length} decline fit${fits.length > 1 ? "s" : ""}` : "", fieldEv.length ? `${fieldEv.length} field summar${fieldEv.length > 1 ? "ies" : "y"}` : ""].filter(Boolean).join("; ") + ".", [...leases.map(l => l.evidence), ...fits.map(e => e.id), ...fieldEv.map(e => e.id)])
      : C("production", "Production history", "not_completed", failed.length ? `TRRC production could not be read for ${[...new Set(failed)].join(", ")}.` : "No lease or field production was retrieved.", []),
    volCalc.length ? C("volumes", "Volumes in place", "completed", `${volCalc.length} volumetric result${volCalc.length > 1 ? "s" : ""} (in place).`, volCalc.map(x => x.ref))
      : vol.length || sizing.length ? C("volumes", "Volumes in place", "partial", vol.length ? `Volumetric calculation stopped: ${vol[0].stop?.reason ?? "inputs missing"}` : "Area or net pay calculated; oil in place not calculated.", [...vol, ...sizing].map(x => x.ref))
      : C("volumes", "Volumes in place", "not_completed", volumesNote ?? "Oil in place was not calculated.", []),
    recovCalc.length ? C("recovery", "Recovery", "completed", `${recovCalc.length} recovery or EOR result${recovCalc.length > 1 ? "s" : ""}.`, recovCalc.map(x => x.ref))
      : recov.length || depl.length || fits.length ? C("recovery", "Recovery", "partial", [recov.some(x => x.stop) ? "recovery calculation stopped" : "", recov.some(x => x.tool === "co2_eor_screening" && !x.stop) ? "CO2 screening only, no recoverable volume" : "", depl.length ? "historical recovery factor only" : "", fits.length ? "lease decline forecast only" : ""].filter(Boolean).join("; ") + ".", [...recov, ...depl].map(x => x.ref).concat(fits.map(e => e.id)))
      : C("recovery", "Recovery", "not_completed", "No recovery, EOR or decline calculation was made.", []),
    econCalc.some(x => x.group === "economics") ? C("economics", "Economic screening", "completed", `${econCalc.length} screening result${econCalc.length > 1 ? "s" : ""}.`, econCalc.map(x => x.ref))
      : econ.length ? C("economics", "Economic screening", "partial", econ.some(x => x.stop) ? "Economic calculation stopped for missing inputs." : "Sensitivity only.", econ.map(x => x.ref))
      : C("economics", "Economic screening", "not_completed", "No economic screening was run.", []),
    hyps.length >= 2 && resolved.length >= 2 ? C("interpretations", "Competing interpretations", "completed", `${hyps.length} hypotheses recorded; ${resolved.length} resolved by evidence.`, [])
      : hyps.length ? C("interpretations", "Competing interpretations", "partial", `${hyps.length} hypothes${hyps.length > 1 ? "es" : "is"} recorded; ${resolved.length} resolved.`, [])
      : C("interpretations", "Competing interpretations", "not_completed", "No competing hypotheses were recorded.", []),
    rec ? C("recommendation", "Recommendation", "completed", `${rec.label}${rec.restsOn.length ? `, resting on claims ${rec.restsOn.join(", ")}` : ""}.`, [])
      : C("recommendation", "Recommendation", "not_completed", "No recommendation was accepted.", []),
  ];
  // The conclusion's own component statement (set by the conclusion gate) is shown beside what the evidence shows; either one marking it partial makes the report partial.
  const declared = f?.assessment?.components.map(c => ({ name: COMPONENT_LABEL[c.component] ?? c.component, status: c.status, note: c.note }));
  const derived = summarizeAssessment(components, declared);
  const assessment = f?.assessment?.coverage === "partial" && !derived.partial
    ? { ...derived, partial: true, label: "Partial assessment", statement: `Partial assessment: the conclusion records incomplete components (${f.assessment.components.filter(c => c.status !== "completed").map(c => COMPONENT_LABEL[c.component] ?? c.component).join("; ")}). This report is not a complete reservoir assessment.` }
    : derived;

  // Without a subject well (field, lease or location request), centre the location map on the requested point, or on the
  // centroid of the field's located wells, labelled as such.
  const req = inv.request as { kind?: string; lat?: number; lng?: number; field?: string; district?: string; lease?: string };
  const fieldWells = [...byTool("list_field_wells"), ...byTool("find_lease_wells")].flatMap(e => ((e.data as { wells?: { api10: string; lat: number | null; lng: number | null }[] }).wells ?? []))
    .filter((w): w is { api10: string; lat: number; lng: number } => typeof w.lat === "number" && typeof w.lng === "number");
  const centroidOf = (ws: { lat: number; lng: number }[]) => (ws.length ? { lat: ws.reduce((s, w) => s + w.lat, 0) / ws.length, lng: ws.reduce((s, w) => s + w.lng, 0) / ws.length } : null);
  const mapCentre = subjectLoc ?? (typeof req.lat === "number" && typeof req.lng === "number"
    ? { api10: "", lat: req.lat, lng: req.lng, status: "other", label: "Requested point", caption: "Centred on the requested point." }
    : (() => { const c = centroidOf(fieldWells); return c ? { api10: "", ...c, status: "other", label: req.field ? "Field centre" : "Lease centre", caption: `Centred on the mean location of the ${fieldWells.length} located wells TRRC associates with ${req.field ?? `lease ${req.district}-${req.lease}`} (a computed point, not a well).` } : null; })());

  const panels = {
    location: locationMap(mapCentre, [...loc.values()].filter(w => w.api10 !== subjectApi && (!mapCentre || miles(w, mapCentre) <= (subjectLoc ? 2.5 : 5))), new Set(cols.keys()), refsOf([look?.id ?? "", ...byTool("find_nearby_wells").map(e => e.id)])),
    strat: stratColumn(stratCol, stratRef, colors, recorded, refsOf([...new Set(pool.flatMap(c => c.evidence)), ownFiled ? ownFiled.evidence.join(", ") : ""])),
    xsec: crossSection(sectionWells.map(c => ({ ...c, along: along(c.api10) })), colors, sectionIds),
    completions: completionDiagram([...withDist.filter(c => c.isSubject), ...nearest].slice(0, 9), colors, [...new Set([...withDist.filter(c => c.isSubject), ...nearest].slice(0, 9).flatMap(c => c.evidence))]),
    tests: offsetTestsChart(testRows, [...new Set(nearest.filter(c => c.test).flatMap(c => c.evidence))].slice(0, 20)),
    production: productionChart(leases, [...new Set(failed)]),
    logs: logPanels, digitized: digitizedPanels, regionalProfiles, fieldProduction: fieldPanels, series: seriesPanels,
    structures: [...structures.values()].map(e => structureMap(e.data as StructureInput, e.id, subjectLoc)),
    regional: regionalPanels,
  };
  metrics.splice(1, 0, { label: "Assessment", value: assessment.partial ? "Partial" : "All components", note: `${assessment.completed} of ${assessment.total} components completed` });
  const sections = SECTION_TITLES.map(([key, title], k) => ({ key, n: String(k + 1).padStart(2, "0"), title: key === "subject" && !subjectApi ? "Location" : title }));

  const sources = ev.map(e => ({ id: e.id, kind: e.kind, label: e.source.label, url: e.source.url, sha256: e.source.sha256, locator: e.source.locator }));
  return {
    id: inv.id, title: inv.title,
    subtitle: [inv.request.api10 ? `API ${fmtApi(inv.request.api10)}` : null, L?.associations[0]?.field ?? inv.request.field, L?.associations[0]?.county ? `${L.associations[0].county} County, Texas` : inv.request.county ? `${inv.request.county} County, Texas` : null].filter(Boolean).join(" · "),
    preparedAt: inv.finishedAt ?? new Date().toISOString(), recommendation: rec, finding: f, metrics, subject, formations, targets, calculations, logs: { lines: logLines, refs: [...byTool("find_scanned_logs"), ...byTool("check_trrc_well_logs"), ...headers].map(e => e.id) },
    risks: { uncertainty: f?.uncertainty ?? "", limitations: f?.limitations ?? [], gaps: entries.filter(x => x.type === "gap").map(g => `${g.missing}. ${g.effect}`), contradictions: entries.filter(x => x.type === "contradiction").map(c => `${c.description} Resolution: ${c.resolution}`), openHypotheses },
    panels, regional, sources, assessment, petro, hcIntervals, digitized: digRows, engineering, volumesNote,
    production: { leases: leaseRows, declines: declineRows, fields: fieldRows, failures: [...new Set(failed)] },
    development: { furtherResearch: f?.furtherResearch ?? [] }, dataRequests: requestRows, requestsNote, stoppedCalculations, sections,
    provenance: `Prepared by the MineralFlow Brain (${inv.model ?? "model not recorded"}) in ${inv.turns} reasoning turns from ${ev.length} evidence items. Every statement is a claim that passed MineralFlow's evidence gates or a direct reading of retrieved evidence; every figure is drawn from that evidence. This is a geological screening report, not a reserves report, an appraisal or a title opinion. Professional review is required before any decision.`,
  };
}

const MEMBER_LABEL: Record<string, string> = { carbonate: "filed as the carbonate (lime) member", sand: "filed as the sand member", unqualified: "filed under the bare cycle name", shale: "filed as the shale", mixed: "filed naming several members", other: "filed as a qualified part of the cycle" };
const MEMBER_NAMES: Record<string, string> = { carbonate: "the cycle's carbonate (lime) member", sand: "the cycle's sand member", unqualified: "the cycle by its bare name, which does not say which member", shale: "the cycle's shale", mixed: "several members of the cycle at once", other: "a qualified part of the cycle" };
const signed = (x: number) => `${x >= 0 ? "+" : ""}${x}`;
/**
 * What a comparison of a Bone Spring map with the subject's filed top means, given which member the top names: the
 * map's top agrees with the cycle's carbonate member, and each class of filed name was measured against the map
 * (measured-error.ts, carried in the reading). Disclosed beside the difference; neither the map nor the difference is adjusted.
 */
export function memberDisclosure(m: FiledMember, filedName: string, bias: FiledNameBias[] | null, differenceFt: number | null): NonNullable<RegionalRow["filedMember"]> {
  const label = MEMBER_LABEL[m.filedNameClass] ?? "filed member not recognised";
  const b = bias?.find(x => x.filedNameClass === m.filedNameClass);
  const measured = b ? `tops filed this way measured a median ${signed(b.medianBiasFt)} ft against this map (map − filed; n ${b.n}, ${b.area}; P90 absolute ${b.p90AbsFt} ft)`
    : `the reading carries no measured figure for tops filed this way (${m.rule.basis})`;
  const here = differenceFt !== null ? ` Here the difference is ${signed(differenceFt)} ft.` : "";
  const note = m.mapped
    ? `"${filedName}" names the cycle's carbonate (lime) member, the member this map's top agrees with: ${measured}.${here}`
    : `"${filedName}" names ${MEMBER_NAMES[m.filedNameClass] ?? "a member of the cycle"}, not the surface this map draws: the map's top agrees with the cycle's carbonate (lime) member, and ${measured}.${here} A difference of about that size comes from which member was filed, not from an error in the map. The map value is reported unchanged.`;
  return { filedName, filedNameClass: m.filedNameClass, mapped: m.mapped, label, note };
}
