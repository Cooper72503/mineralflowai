/**
 * The Geological Investigation Report, assembled from an investigation's stored
 * result: the accepted finding, the evidence ledger and the calculation outputs.
 * The report adds no facts. Every section reads evidence or the Brain's
 * gate-checked claims; every figure is built from evidence (see figures.ts);
 * anything the evidence lacks is stated as unavailable with the reason.
 */
import { completionDiagram, crossSection, formationColors, formationKey, locationMap, logPanel, offsetTestsChart, productionChart, regionalMap, stratColumn, structureMap, type LogEvalInput, type Panel, type RegionalMapInput, type StructureInput, type WellColumn, type WellPoint } from "./figures";
import { matchFiledName } from "../../geology/regional/sources";

export interface Ev { id: string; tool: string; kind: string; summary: string; source: { label: string; url?: string; sha256?: string; locator?: string }; scope: { level: string; subject: string }; data: unknown; derivedFrom?: string[]; comparisonOnly?: boolean; assessment?: { relevance: string; reliability: string; reason: string } }
export interface Claim { statement: string; basis: string; scope: string; standing?: "established" | "interpretation" | "hypothesis"; hypothesis?: string; quantities: { value: number; unit: string; evidence: string; path: string }[]; evidence: string[]; reasoning: string }
export interface Finding { finding: string; claims: Claim[]; uncertainty: string; limitations: string[]; furtherResearch: string[]; recommendation?: string; recommendationReasoning?: string; recommendationClaims?: number[]; nextSteps?: string[] }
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
  panels: Record<"location" | "strat" | "xsec" | "completions" | "tests" | "production" | "logs", Panel> & { structures: Panel[]; regional: Panel[] };
  /** Published regional surfaces at the subject, beside its filed tops. Regional estimates, never well measurements. */
  regional: { rows: RegionalRow[]; setting: string | null; checks: string[]; refs: string[] } | null;
  sources: { id: string; kind: string; label: string; url?: string; sha256?: string; locator?: string }[];
  provenance: string;
}

export interface RegionalRow { formation: string; basin: string; mappedTopSubseaFt: number | null; status: string; depthBelowGroundFt: number | null; thicknessFt: number | null; dip: string | null; filedTvdFt: number | null; filedSubseaFt: number | null; differenceFt: number | null; match: "exact" | "interpretive" | null; validated: string; published: string; ref: string }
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
  const failed = entries.filter(x => x.type === "tool_result" && x.tool === "get_lease_production" && x.ok === false).map(x => { const c = [...calls].reverse().find(k => k.seq < x.seq); const i = c?.input as { district?: string; lease?: string } | undefined; return i ? `lease ${i.district}-${i.lease}` : "a lease"; });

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
  for (const e of fits) { const d = e.data as { fit: { b: number; currentAnnualDeclinePct: number; rSquared: number }; forecast: { forecastRemaining: number }; window: { from: string; to: string } }; calculations.push({ title: `Decline · ${e.scope.subject}`, ref: e.id, lines: [`Arps b ${d.fit.b.toFixed(2)}, current decline ${d.fit.currentAnnualDeclinePct.toFixed(1)}%/yr, R² ${d.fit.rSquared.toFixed(2)} (${d.window.from} to ${d.window.to}).`, `Technical remaining volume to 150 bbl/month: ${n0(d.forecast.forecastRemaining)} bbl (lease-level; not reserves).`] }); }
  const logEvals = byTool("evaluate_log_interval");
  for (const e of logEvals) { const d = e.data as LogEvalInput & { samples: { evaluated: number; badHole: number; withoutDensity: number }; netPay: { netFt?: number; netToGross?: number; netPorosity?: number; netSw?: number | null; stopped?: string } | null };
    calculations.push({ title: `Log evaluation · ${d.interval.formation} ${n0(d.interval.topFt)}–${n0(d.interval.baseFt)} ft`, ref: e.id, lines: [`${d.samples.evaluated} samples from ${d.log.file}${d.samples.badHole ? `; ${d.samples.badHole} bad-hole samples excluded` : ""}${d.samples.withoutDensity ? `; ${d.samples.withoutDensity} without density` : ""}.`,
      `Porosity mean ${d.porosity.mean ?? "—"}${d.waterSaturation?.mean != null ? `; water saturation mean ${d.waterSaturation.mean}` : "; saturation not computed"}.`,
      d.netPay ? (d.netPay.netFt !== undefined ? `Net pay ${d.netPay.netFt} ft (net-to-gross ${d.netPay.netToGross}; net porosity ${d.netPay.netPorosity}${d.netPay.netSw != null ? `; net Sw ${d.netPay.netSw}` : ""}).` : `Net pay not computed: ${d.netPay.stopped}`) : "No pay cutoffs were supplied, so net pay was not computed.", ...d.flags] }); }
  const oip = byTool("oil_in_place"); for (const e of oip) calculations.push({ title: "Oil in place", ref: e.id, lines: [e.summary + "."] });
  if (!oip.length) calculations.push({ title: "Oil in place", ref: "—", lines: [logEvals.length ? "Not calculated: the log evaluation gives porosity, saturation and net pay at one well, but oil in place also needs the reservoir's area and formation volume factor from evidence, and MineralFlow does not assume them." : "Not calculated: no porosity, water saturation or net pay was obtained for these reservoirs, and MineralFlow does not assume them."] });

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
  type RegionalData = RegionalMapInput & { depthBelowGroundFt: number | null; thickness: { thicknessFt: number | null; status: string } | null; dip: { ftPerMile: number; downdipAzimuthDeg: number } | null; names: { exact: string[]; interpretive: string[] }; top: RegionalMapInput["top"] & { source: { publishedOn: string } } };
  const regionalEv = byTool("regional_geology").filter(e => e.kind === "published" && (e.data as { formation?: string }).formation);
  const atSubject = (e: Ev) => { const a = (e.data as { at?: { lat: number; lng: number } }).at; return !subjectLoc || !a || miles(a, subjectLoc) < 0.05; };
  const regionalLatest = new Map<string, Ev>(); for (const e of regionalEv.filter(atSubject)) { const d = e.data as RegionalData; regionalLatest.set(`${d.basin}|${d.formation}`, e); }
  const settingEv = [...byTool("regional_geology")].reverse().find(e => e.kind === "published" && (e.data as { subBasin?: unknown }).subBasin !== undefined && atSubject(e));
  const regionalRows: RegionalRow[] = [...regionalLatest.values()].map(e => {
    const d = e.data as RegionalData;
    const filed = ownFiled ? ownFiled.tops.map(t => ({ t, m: matchFiledName(t.name, d) })).find(x => x.m) : undefined;
    const filedSub = filed && ownFiled!.elevationFt !== null ? ownFiled!.elevationFt - filed.t.tvdFt : null;
    const v = d.top?.validation;
    return { formation: d.formation, basin: d.basin, mappedTopSubseaFt: d.top?.subseaFt ?? null, status: d.top?.status ?? "—", depthBelowGroundFt: d.depthBelowGroundFt, thicknessFt: d.thickness?.thicknessFt ?? null,
      dip: d.dip ? `${d.dip.ftPerMile} ft/mi toward ${d.dip.downdipAzimuthDeg}°` : null, filedTvdFt: filed?.t.tvdFt ?? null, filedSubseaFt: filedSub, differenceFt: filedSub !== null && d.top?.subseaFt != null ? Math.round(d.top.subseaFt - filedSub) : null,
      match: filed?.m ?? null, validated: v ? `${v.rmseFt} ft RMS, bias ${v.biasFt} ft (${v.wells} wells)` : "not validated", published: d.top?.source.publishedOn ?? "—", ref: e.id };
  }).sort((a, b) => (b.mappedTopSubseaFt ?? -1e9) - (a.mappedTopSubseaFt ?? -1e9));
  const sd = settingEv?.data as { subBasin: string | null; nearestMappedFaultKm: number | null; mappedFaultsWithin5Km: number; mapConsistency?: string[]; controlWellsNearby?: unknown[] } | undefined;
  const regional = regionalRows.length ? { rows: regionalRows, refs: [...new Set([...regionalRows.map(r => r.ref), settingEv?.id ?? ""])].filter(Boolean), checks: sd?.mapConsistency ?? [],
    setting: sd ? `${sd.subBasin ?? "Outside the mapped Permian sub-basins"}; nearest mapped regional fault ${sd.nearestMappedFaultKm !== null ? `${sd.nearestMappedFaultKm} km` : "not mapped"}${sd.mappedFaultsWithin5Km ? ` (${sd.mappedFaultsWithin5Km} within 5 km)` : ""}; ${sd.controlWellsNearby?.length ?? 0} published control-well picks within 3 km.` : null } : null;
  const mapPick = [...regionalRows.filter(r => r.match && r.status === "interpolated"), ...regionalRows.filter(r => !r.match && r.status === "interpolated")].slice(0, 2);
  const regionalPanels = mapPick.map(r => { const e = regionalLatest.get(`${r.basin}|${r.formation}`)!; return regionalMap(e.data as RegionalData, e.id, [...loc.values()], subjectApi); });

  const panels = {
    location: locationMap(subjectLoc, [...loc.values()].filter(w => w.api10 !== subjectApi && (!subjectLoc || miles(w, subjectLoc) <= 2.5)), new Set(cols.keys()), refsOf([look?.id ?? "", ...byTool("find_nearby_wells").map(e => e.id)])),
    strat: stratColumn(stratCol, stratRef, colors, recorded, refsOf([...new Set(pool.flatMap(c => c.evidence)), ownFiled ? ownFiled.evidence.join(", ") : ""])),
    xsec: crossSection(sectionWells.map(c => ({ ...c, along: along(c.api10) })), colors, sectionIds),
    completions: completionDiagram([...withDist.filter(c => c.isSubject), ...nearest].slice(0, 9), colors, [...new Set([...withDist.filter(c => c.isSubject), ...nearest].slice(0, 9).flatMap(c => c.evidence))]),
    tests: offsetTestsChart(testRows, [...new Set(nearest.filter(c => c.test).flatMap(c => c.evidence))].slice(0, 20)),
    production: productionChart(leases, [...new Set(failed)]),
    logs: logEvals.length ? logPanel(logEvals[0].data as LogEvalInput, logEvals[0].id) : { kind: "unavailable" as const, id: "logs", title: "Petrophysical log panels", reason: `No digital log was attached and evaluated, so no log panel is drawn. ${logLines.join(" ")} Scanned logs are images; MineralFlow does not digitize curves from them.` },
    structures: [...structures.values()].map(e => structureMap(e.data as StructureInput, e.id, subjectLoc)),
    regional: regionalPanels,
  };

  const sources = ev.map(e => ({ id: e.id, kind: e.kind, label: e.source.label, url: e.source.url, sha256: e.source.sha256, locator: e.source.locator }));
  return {
    id: inv.id, title: inv.title,
    subtitle: [inv.request.api10 ? `API ${fmtApi(inv.request.api10)}` : null, L?.associations[0]?.field ?? inv.request.field, L?.associations[0]?.county ? `${L.associations[0].county} County, Texas` : inv.request.county ? `${inv.request.county} County, Texas` : null].filter(Boolean).join(" · "),
    preparedAt: inv.finishedAt ?? new Date().toISOString(), recommendation: rec, finding: f, metrics, subject, formations, targets, calculations, logs: { lines: logLines, refs: [...byTool("find_scanned_logs"), ...byTool("check_trrc_well_logs"), ...headers].map(e => e.id) },
    risks: { uncertainty: f?.uncertainty ?? "", limitations: f?.limitations ?? [], gaps: entries.filter(x => x.type === "gap").map(g => `${g.missing}. ${g.effect}`), contradictions: entries.filter(x => x.type === "contradiction").map(c => `${c.description} Resolution: ${c.resolution}`), openHypotheses },
    panels, regional, sources,
    provenance: `Prepared by the MineralFlow Brain (${inv.model ?? "model not recorded"}) in ${inv.turns} reasoning turns from ${ev.length} evidence items. Every statement is a claim that passed MineralFlow's evidence gates or a direct reading of retrieved evidence; every figure is drawn from that evidence. This is a geological screening report, not a reserves report, an appraisal or a title opinion. Professional review is required before any decision.`,
  };
}
