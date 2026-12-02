/**
 * Gates beyond number tracing (ledger.traceClaims):
 *
 *  - Qualitative claims. Lithology and age words must appear in the evidence a
 *    claim cites; interpretive words (closure, homocline, seal, stratigraphic
 *    trap …) are interpretations and may appear only in inferred claims or where
 *    the cited evidence itself states them. The finding sentence may state only
 *    what some claim states.
 *  - Standing. Every claim is an established finding, an interpretation, or an
 *    unproven hypothesis; established findings need direct evidence, and a claim
 *    tied to an unresolved hypothesis is a hypothesis.
 *  - Recommendation. Pursue or reject must rest on claims, and not on
 *    hypotheses alone.
 *    A pursue or reject also needs at least two competing interpretations
 *    recorded and tested (supported, refuted or explicitly unresolved).
 *  - No reserves. An estimate is in place, technically recoverable, historical,
 *    screening or forecast — never proved, probable or possible reserves.
 *  - Assessment components. A finding states which parts of a reservoir
 *    assessment it completed; a "completed" part must cite evidence of that
 *    kind, and anything short of all of them is a partial assessment.
 *  - Premature conclusions. Material steps the evidence in hand makes feasible
 *    must be taken, or declined with a reason, before concluding.
 *
 * Vocabulary is general Texas petroleum geology; nothing here names a field.
 */
import { ASSESSMENT_COMPONENTS, COMPONENT_LABEL, type Assessment, type AssessmentComponent, type Claim, type ComponentAssessment, type EvidenceItem, type Ledger } from "./ledger";
import type { ToolContext, ToolDef } from "./tool-kit";
import { isSubjectKind, subjectApi } from "./requests";
import { BULK_TOOLS } from "./tools-bulk";
import { PETRO_TOOLS } from "./tools-petro";
import { RASTER_TOOLS } from "./tools-raster";
import { ENGINEERING_TOOLS } from "./tools-engineering";

/** Term → the stem that must appear in cited evidence. */
const LITHOLOGY: Record<string, string> = { carbonates: "carbonate", carbonate: "carbonate", dolomites: "dolomit", dolomite: "dolomit", dolomitic: "dolomit", dolostone: "dolo", limestone: "limestone", limestones: "limestone", sandstone: "sand", sandstones: "sand", siltstone: "silt", shale: "shale", shales: "shale", mudstone: "mud", claystone: "clay",
  anhydrite: "anhydrite", anhydritic: "anhydrit", gypsum: "gyps", halite: "halite", salt: "salt", evaporite: "evapor", evaporites: "evapor", chert: "chert", cherty: "chert", conglomerate: "conglom", marl: "marl", chalk: "chalk", coal: "coal", "granite wash": "granite wash", oolitic: "oolit", oolite: "oolit", grainstone: "grainstone", packstone: "packstone", wackestone: "wackestone", boundstone: "boundstone", arkose: "arkos", arkosic: "arkos" };
const AGE: Record<string, string> = { permian: "permian", leonardian: "leonard", guadalupian: "guadalup", wolfcampian: "wolfcamp", ochoan: "ochoa", pennsylvanian: "pennsylvan", virgilian: "virgil", missourian: "missouri", desmoinesian: "desmoines", atokan: "atoka", morrowan: "morrow", mississippian: "mississipp", devonian: "devonian", silurian: "silurian", ordovician: "ordovician", cambrian: "cambrian", precambrian: "precambrian", triassic: "triassic", jurassic: "jurassic", cretaceous: "cretaceous", tertiary: "tertiary", eocene: "eocene", oligocene: "oligocene", miocene: "miocene", paleozoic: "paleozoic", mesozoic: "mesozoic" };
const INTERPRETIVE = ["anticline", "anticlinal", "dome", "domal", "syncline", "homocline", "homoclinal", "monocline", "monoclinal", "structural closure", "four-way closure", "closure", "structural trap", "stratigraphic trap", "combination trap", "diagenetic trap", "pinch-out", "pinchout", "pinches out", "pinching out", "updip seal", "top seal", "lateral seal", "sealed", "seal", "unconformity", "truncation", "truncated", "fault-bounded", "fault trap", "faulted", "fault", "reef", "shoal", "facies change", "porosity loss", "oil-water contact", "water contact", "gas cap", "bypassed pay", "behind-pipe", "behind pipe", "swept", "unswept", "drive mechanism", "water drive", "solution gas drive"];

const wordRe = (w: string) => new RegExp(`(?<![a-z])${w.replace(/[-/\\^$*+?.()|[\]{}]/g, "\\$&").replace(/ /g, "[ -]")}(?![a-z])`, "i");
const found = (text: string, terms: string[]) => terms.filter(t => wordRe(t).test(text));
/** Longest-first so "structural closure" claims the words before "closure". */
const termsIn = (text: string, terms: string[]) => { const out: { term: string; text: string }[] = []; let rest = text; for (const t of [...terms].sort((a, b) => b.length - a.length)) { const m = rest.match(wordRe(t)); if (m) { out.push({ term: t, text: m[0] }); rest = rest.replace(new RegExp(wordRe(t).source, "gi"), " "); } } return out; };

function evidenceText(ids: string[], ledger: Ledger): string {
  const seen = new Set<string>(), parts: string[] = [];
  const visit = (id: string) => { const e = ledger.evidence.get(id); if (!e || seen.has(id)) return; seen.add(id); parts.push(JSON.stringify([e.summary, e.source, e.data, e.scope])); for (const d of e.derivedFrom ?? []) visit(d); };
  ids.forEach(visit);
  return parts.join(" ").toLowerCase();
}

export type Standing = "established" | "interpretation" | "hypothesis";
export interface ClaimV2 extends Claim { standing?: Standing; hypothesis?: string }

export function latestHypothesisStatus(ledger: Ledger, id: string): "supported" | "refuted" | "unresolved" | "untested" | null {
  if (!ledger.hasHypothesis(id)) return null;
  const u = [...ledger.entries].reverse().find(e => e.type === "hypothesis_update" && e.id === id);
  return u && u.type === "hypothesis_update" ? u.status : "untested";
}

export function qualitativeProblems(claims: ClaimV2[], finding: string, ledger: Ledger): string[] {
  const problems: string[] = [];
  claims.forEach((c, i) => {
    const label = `Claim ${i + 1} ("${c.statement.slice(0, 80)}${c.statement.length > 80 ? "…" : ""}")`;
    const text = evidenceText(c.evidence, ledger);
    for (const t of termsIn(c.statement, [...Object.keys(LITHOLOGY), ...Object.keys(AGE)])) {
      const stem = LITHOLOGY[t.term] ?? AGE[t.term];
      if (!text.includes(stem)) problems.push(`${label} states "${t.text}", which no evidence it cites contains. Lithology and age are reservoir properties: cite evidence that states it, or remove it and record the gap.`);
    }
    if (c.basis !== "inferred") for (const t of termsIn(c.statement, INTERPRETIVE)) if (!wordRe(t.term).test(text)) problems.push(`${label} is marked ${c.basis} but uses the interpretive term "${t.text}". Interpretations must be marked inferred, with the reasoning that leads to them.`);
    const standing = c.standing;
    if (!standing) problems.push(`${label} needs a standing: established (direct evidence), interpretation (inferred from evidence) or hypothesis (proposed, not demonstrated).`);
    else {
      if (standing === "established" && (c.basis === "inferred" || c.basis === "assumption")) problems.push(`${label} is established but its basis is ${c.basis}. An inference is an interpretation or a hypothesis.`);
      if (standing !== "established" && c.basis !== "inferred") problems.push(`${label} is a ${standing} but its basis is ${c.basis}; state direct evidence as established, or mark the basis inferred.`);
      if (standing === "hypothesis" && !c.hypothesis) problems.push(`${label} is a hypothesis; name the recorded hypothesis (H1, H2 …) it states.`);
    }
    if (c.hypothesis) {
      const s = latestHypothesisStatus(ledger, c.hypothesis);
      if (s === null) problems.push(`${label} names ${c.hypothesis}, which was never recorded.`);
      else if (s === "refuted") problems.push(`${label} rests on ${c.hypothesis}, which the investigation refuted.`);
      else if ((s === "unresolved" || s === "untested") && standing !== "hypothesis") problems.push(`${label} rests on ${c.hypothesis}, which is ${s}; its standing must be hypothesis.`);
    }
  });
  const claimed = claims.map(c => c.statement).join(" ");
  for (const t of termsIn(finding, [...Object.keys(LITHOLOGY), ...Object.keys(AGE), ...INTERPRETIVE])) if (!wordRe(t.term).test(claimed)) problems.push(`The finding sentence states "${t.text}", which no claim states. Everything the finding says must come from a claim that passed the gates.`);
  return problems;
}

export type Recommendation = "pursue" | "investigate_further" | "reject" | "not_applicable";
export function recommendationProblems(r: { recommendation?: Recommendation; reasoning?: string; claims?: number[]; nextSteps?: string[] }, claims: ClaimV2[], ctx: ToolContext): string[] {
  const p: string[] = [], kind = ctx.request?.kind;
  if (!r.recommendation) return ["State a recommendation: pursue, investigate_further, reject, or not_applicable for a research question with no prospect."];
  if (r.recommendation === "not_applicable" && kind && kind !== "field") p.push("This investigation concerns a prospect or opportunity search; recommend pursue, investigate_further or reject.");
  if ((r.reasoning ?? "").trim().length < 40) p.push("Explain the recommendation: what it rests on and what would change it.");
  const cited = (r.claims ?? []).map(n => claims[n - 1]).filter(Boolean);
  if ((r.claims ?? []).some(n => !claims[n - 1])) p.push(`Recommendation cites claim numbers that do not exist (there are ${claims.length} claims).`);
  if (r.recommendation === "pursue" || r.recommendation === "reject") {
    if (!cited.length) p.push(`A ${r.recommendation} recommendation must cite the claims it rests on.`);
    else if (cited.every(c => c.standing === "hypothesis")) p.push(`A ${r.recommendation} recommendation cannot rest on hypotheses alone; cite an established finding or interpretation, or recommend investigate_further.`);
    p.push(...competingInterpretationProblems(ctx.ledger, r.recommendation));
  }
  if (r.recommendation === "investigate_further" && !(r.nextSteps ?? []).length) p.push("Investigate further: list the specific next steps.");
  return p;
}

/** A pursue or reject must weigh at least two competing interpretations, each tested: supported, refuted, or explicitly left unresolved. */
export function competingInterpretationProblems(ledger: Ledger, recommendation: string): string[] {
  const ids = ledger.entries.filter(e => e.type === "hypothesis").map(e => (e as { id: string }).id);
  const tested = ids.filter(id => latestHypothesisStatus(ledger, id) !== "untested");
  if (tested.length >= 2) return [];
  if (ids.length < 2) return [`A ${recommendation} recommendation needs at least two competing interpretations of the evidence, recorded with record_hypothesis (${ids.length} recorded) — for example different trapping, fluid-contact, pay or depletion explanations — each tested against the evidence with update_hypothesis.`];
  return [`A ${recommendation} recommendation needs at least two competing interpretations tested; ${ids.filter(id => !tested.includes(id)).join(", ")} ${ids.length - tested.length > 1 ? "are" : "is"} untested. Mark each supported, refuted or explicitly unresolved with update_hypothesis, citing the evidence.`];
}

// ─── no reserves language ─────────────────────────────────────────────────

/** Reserves categories (SPE-PRMS and SEC usage). Never applied to MineralFlow estimates. */
const RESERVES_CLASS = /\b(?:(?:proved|proven|probable|possible)(?:\s+(?:developed|undeveloped|producing|non-producing|nonproducing|behind[- ]pipe))?\s+reserves?|[123]P\s+reserves?|[123]P|PUDs?|PDPs?|PDNPs?)\b/gi;
/** Any use of the word reserve(s) — except a drilling reserve pit. */
const RESERVES_WORD = /\breserves?\b(?!\s+pits?\b)/gi;
const NEGATED_BEFORE = /\b(?:not|never|nor|neither|rather than|instead of)\b[^.;:!?]{0,40}$/i;
const NEGATED_AFTER = /^\s+(?:(?:are|is|were|was|have|has|would|could|can|will)(?:\s+been)?\s+not\b|cannot\b|can't\b|(?:are|were|is|was)\s+never\b)/i;

function reservesUses(text: string, strict: boolean): string[] {
  const out: string[] = [];
  for (const re of strict ? [RESERVES_CLASS, RESERVES_WORD] : [RESERVES_CLASS]) {
    for (const m of text.matchAll(re)) {
      const i = m.index ?? 0;
      if (NEGATED_BEFORE.test(text.slice(Math.max(0, i - 60), i)) || NEGATED_AFTER.test(text.slice(i + m[0].length, i + m[0].length + 40))) continue;
      if (!out.some(o => o.toLowerCase().includes(m[0].toLowerCase()))) out.push(m[0]);
    }
  }
  return out;
}

/**
 * Text that calls an estimate reserves. In the finding, claims and recommendation (strict) any use of "reserves" is
 * refused unless negated ("these are not reserves"); elsewhere (limitations, next steps, notes) reserves categories
 * — proved, probable, possible, 1P/2P/3P, PUD, PDP — are refused. A claim may not bind a number from a field named
 * as reserves.
 */
export function reservesProblems(parts: { label: string; text: string; strict: boolean }[], claims: Claim[] = []): string[] {
  const p: string[] = [];
  for (const { label, text, strict } of parts) {
    const used = reservesUses(text ?? "", strict);
    if (used.length) p.push(`${label} uses "${used.join('", "')}". MineralFlow never classifies an estimate as reserves (proved, probable or possible): call it in place, technically recoverable, historical, screening or forecast, as its evidence supports.`);
  }
  claims.forEach((c, i) => { for (const q of c.quantities ?? []) if (/reserve/i.test(q.path)) p.push(`Claim ${i + 1} binds ${q.value} from "${q.path}" of ${q.evidence}, a field named as reserves. State the volume as a forecast or technically recoverable volume and bind it to that field (for a decline, forecast.forecastRemaining or forecast.eur).`); });
  return p;
}

// ─── assessment components ────────────────────────────────────────────────

const ENGINEERING_COMPONENT: Record<string, AssessmentComponent | null> = { acreage: "volumes", thickness: "volumes", volumetrics: "volumes", depletion: "recovery", material_balance: "recovery", recovery: "recovery", eor: "recovery", forecast: "recovery", economics: "development_economics", sensitivity: null };
const GEOLOGY_TOOLS = new Set(["structure_from_tops", "reconcile_formation_picks", "regional_geology", "regional_cross_section", "classify_edge_wells", "find_wells_around_field"]);
/** What evidence completes each component, in words, for the gate's messages. */
const COMPONENT_NEEDS: Record<AssessmentComponent, string> = {
  geology: "filed formation tops or picks, a structure map, pick reconciliation, or published regional surfaces",
  completions: "completion filings or historical wellbore records, or an interval inventory",
  hydrocarbon_evidence: "an initial-potential test with oil or gas, production history, test-rate analysis, or log-derived hydrocarbon-bearing intervals",
  rock_quality: "a log evaluation (porosity, saturation) or a published porosity, permeability, saturation or log calibration",
  volumes: "a calculated in-place volume, net pay aggregation or reservoir area (not a stopped calculation)",
  recovery: "a calculated decline, forecast, depletion, material balance, recovery scenario or EOR increment",
  development_economics: "a calculated economic screening",
};
const nonEmpty = (v: unknown) => Array.isArray(v) && v.length > 0;
const positive = (v: unknown) => typeof v === "number" && v > 0;

/** The assessment components an evidence item can complete, judged from its tool and the shape of its data. */
export function componentsOf(e: EvidenceItem): AssessmentComponent[] {
  const d = (e.data && typeof e.data === "object" ? e.data : {}) as Record<string, unknown>;
  const out = new Set<AssessmentComponent>();
  const calc = d.calc as { status?: string } | undefined;
  if (typeof d.group === "string" && calc && typeof calc === "object") { // EngineeringEvidence
    const c = ENGINEERING_COMPONENT[d.group];
    if (c && calc.status === "calculated") out.add(c);
    return [...out];
  }
  if (GEOLOGY_TOOLS.has(e.tool)) out.add("geology");
  switch (e.tool) {
    case "get_completion_records": if (e.kind === "record") out.add("completions"); break;
    case "interval_inventory": out.add("geology").add("completions"); break;
    case "analyze_test_rates": out.add("hydrocarbon_evidence"); break;
    case "get_lease_production": if (e.kind === "record" && positive(d.reportedMonths)) out.add("hydrocarbon_evidence"); break;
    case "fit_production_decline": out.add("recovery"); break;
    case "oil_in_place": if (d.status === "calculated") out.add("volumes"); break;
    case "search_published_studies": if (!e.comparisonOnly && (typeof d.calibration === "string" || /poros|permeab|saturat|core/i.test(String(d.quantity ?? "")))) out.add("rock_quality"); break;
  }
  // Shapes shared through contracts.ts, whichever tool produced them.
  if (nonEmpty(d.formationTops) || nonEmpty(d.formations) || nonEmpty(d.picks)) out.add("geology");
  const test = d.potentialTest as { oilBopd?: number | null; gasMcfd?: number | null } | null | undefined;
  if (test && (positive(test.oilBopd) || positive(test.gasMcfd))) out.add("hydrocarbon_evidence");
  if (nonEmpty(d.completions) && typeof d.api10 === "string") { // HistoricalWellbore
    out.add("completions");
    if ((d.completions as { potential?: { oilBopd?: number | null; gasMcfd?: number | null } | null }[]).some(c => c.potential && (positive(c.potential.oilBopd) || positive(c.potential.gasMcfd)))) out.add("hydrocarbon_evidence");
  }
  if (typeof d.fieldNo === "string" && (positive(d.cumulativeOilBbl) || positive(d.cumulativeGasMcf) || nonEmpty(d.annual))) out.add("hydrocarbon_evidence"); // FieldProductionSummary
  const phi = d.porosity as { p50?: unknown; mean?: unknown } | undefined;
  if (phi && typeof phi === "object" && d.interval && (typeof phi.p50 === "number" || typeof phi.mean === "number")) { // log evaluation (PetroIntervalEvidence)
    out.add("rock_quality");
    const np = d.netPay as { netFt?: number } | null | undefined;
    if (nonEmpty(d.hydrocarbonIntervals) || (positive(np?.netFt) && d.waterSaturation)) out.add("hydrocarbon_evidence");
  }
  return [...out];
}

const STRONG: AssessmentComponent[] = ["rock_quality", "volumes", "recovery", "development_economics"];
const COMPLETE_WORDS = /\b(?:complete|completed|full|comprehensive|exhaustive|entire)\s+(?:reservoir\s+)?(?:assessment|evaluation|investigation|characteri[sz]ation|appraisal)\b/i;

/**
 * Checks the finding's statement of which assessment components it completed, and decides its coverage. Every
 * component is stated once: completed (citing evidence of that kind), partial (citing what was done and saying what
 * is missing) or not_assessed (saying why). A claim may not rest on evidence of a component the finding says it did
 * not assess, and a partial assessment may not call itself complete.
 */
export function assessmentProblems(input: { component: string; status: string; evidence: string[]; note: string }[] | undefined, claims: Claim[], finding: string, ledger: Ledger): { problems: string[]; assessment: Assessment | null } {
  const p: string[] = [];
  const rows = Array.isArray(input) ? input : [];
  if (!rows.length) return { problems: [`State the assessment: for each of ${ASSESSMENT_COMPONENTS.join(", ")}, whether it was completed, partial or not_assessed, with the evidence and a note.`], assessment: null };
  const known = new Set<string>(ASSESSMENT_COMPONENTS);
  for (const r of rows) if (!known.has(r.component)) p.push(`Assessment component "${r.component}" is not one of ${ASSESSMENT_COMPONENTS.join(", ")}.`);
  const missing = ASSESSMENT_COMPONENTS.filter(c => !rows.some(r => r.component === c));
  if (missing.length) p.push(`The assessment does not state ${missing.join(", ")}. State every component once: completed, partial or not_assessed.`);
  const dup = ASSESSMENT_COMPONENTS.filter(c => rows.filter(r => r.component === c).length > 1);
  if (dup.length) p.push(`The assessment states ${dup.join(", ")} more than once.`);
  for (const r of rows.filter(x => known.has(x.component))) {
    const c = r.component as AssessmentComponent, label = `Assessment of ${c}`;
    const ids = r.evidence ?? [], unknown = ids.filter(id => !ledger.evidence.has(id));
    if (unknown.length) { p.push(`${label} cites ${unknown.join(", ")}, not in the ledger.`); continue; }
    if (r.status === "completed") {
      if (!ids.some(id => componentsOf(ledger.evidence.get(id)!).includes(c))) p.push(`${label} is marked completed, but ${ids.length ? `none of ${ids.join(", ")} is` : "it cites no"} evidence that completes it (${COMPONENT_NEEDS[c]}). Cite that evidence, or mark it partial or not_assessed and say what is missing.`);
    } else if (r.status === "partial") {
      if (!ids.length) p.push(`${label} is partial: cite the evidence of what was done.`);
      if ((r.note ?? "").trim().length < 20) p.push(`${label} is partial: the note must say what is missing.`);
    } else if (r.status === "not_assessed") {
      if ((r.note ?? "").trim().length < 20) p.push(`${label} is not_assessed: the note must say why (no evidence obtainable, a missing input, or outside the question).`);
    } else p.push(`${label} has status "${r.status}"; use completed, partial or not_assessed.`);
  }
  const status = new Map(rows.map(r => [r.component, r.status]));
  claims.forEach((cl, i) => {
    for (const id of cl.evidence ?? []) {
      const e = ledger.evidence.get(id); if (!e) continue;
      for (const c of componentsOf(e).filter(x => STRONG.includes(x))) if (status.get(c) === "not_assessed") p.push(`Claim ${i + 1} rests on ${id}, ${c.replace(/_/g, " ")} evidence, but the assessment marks ${c} not_assessed. Mark it completed or partial.`);
    }
  });
  if (p.length) return { problems: [...new Set(p)], assessment: null };
  const components: ComponentAssessment[] = ASSESSMENT_COMPONENTS.map(c => { const r = rows.find(x => x.component === c)!; return { component: c, status: r.status as ComponentAssessment["status"], evidence: r.evidence ?? [], note: (r.note ?? "").trim() }; });
  const coverage = components.every(c => c.status === "completed") ? "complete" : "partial";
  if (coverage === "partial") {
    const short = components.filter(c => c.status !== "completed").map(c => c.component);
    if (COMPLETE_WORDS.test(finding) || claims.some(c => COMPLETE_WORDS.test(c.statement))) p.push(`This is a partial assessment (${short.join(", ")} not completed), but the finding calls it ${finding.match(COMPLETE_WORDS)?.[0] ?? "complete"}. Say what it covers.`);
  }
  return p.length ? { problems: p, assessment: null } : { problems: [], assessment: { coverage, components } };
}
export const _componentNeeds = COMPONENT_NEEDS;
export const componentLabel = (c: AssessmentComponent) => COMPONENT_LABEL[c];

// ─── premature conclusions ────────────────────────────────────────────────

export interface FeasibleStep { id: string; text: string }
const called = (ledger: Ledger, tool: string) => ledger.entries.some(e => e.type === "tool_call" && e.tool === tool);
const declined = (ledger: Ledger) => new Set(ledger.entries.filter(e => e.type === "step_declined").map(e => (e as { step: string }).step));

/** Material investigative steps the evidence in hand makes feasible and the investigation has neither taken nor declined. */
export function feasibleStepsRemaining(ctx: ToolContext): FeasibleStep[] {
  const L = ctx.ledger, ev = [...L.evidence.values()];
  const records = ev.filter(e => e.tool === "get_completion_records" && e.kind === "record");
  const withTops = records.filter(e => ((e.data as { formationTops?: unknown[] }).formationTops ?? []).length > 0);
  const withTests = records.filter(e => { const t = (e.data as { potentialTest?: { oilBopd?: number | null; waterBwpd?: number | null } | null }).potentialTest; return t && (t.oilBopd != null || t.waterBwpd != null); });
  const hypText = L.entries.filter(e => e.type === "hypothesis").map(e => (e as { statement: string }).statement).join(" ");
  const asksStructure = /trap|structur|closure|seal|reservoir|depth|formation/i.test(ctx.question) || /trap|closure|seal|stratigraph|structur/i.test(hypText);
  const structure = ev.filter(e => e.tool === "structure_from_tops");
  const pickTrouble = structure.some(e => ((e.data as { plane?: { rmsMisfitFt?: number } | null }).plane?.rmsMisfitFt ?? 0) > 40) || L.entries.some(e => e.type === "contradiction" && /\bpick|\btops?\b|convention/i.test((e as { description: string }).description));
  const kind = ctx.request?.kind, subject = subjectApi(ctx.request);
  const steps: FeasibleStep[] = [];
  const add = (id: string, cond: boolean, text: string) => { if (cond) steps.push({ id, text }); };
  add("published_studies", !called(L, "search_published_studies"), "Search the published-study registry (search_published_studies) for the field, formation and region.");
  if (ctx.adapters.wellLogCatalog) add("well_logs", !called(L, "find_well_logs") && L.evidence.size > 0, "Search TRRC's well-log catalog for the wells you rely on (find_well_logs), and the historical scans (find_scanned_logs).");
  else add("well_logs", !called(L, "find_scanned_logs") && !called(L, "check_trrc_well_logs") && L.evidence.size > 0, "Search for well logs (find_scanned_logs, check_trrc_well_logs) for the wells you rely on.");
  add("structure", asksStructure && withTops.length >= 3 && !structure.length, `Map structure from the formation tops in ${withTops.length} filings (structure_from_tops).`);
  add("pick_reconciliation", pickTrouble && !called(L, "reconcile_formation_picks"), "Formation picks look inconsistent (high structure misfit or a recorded contradiction): test the pick conventions (reconcile_formation_picks).");
  add("test_rates", withTests.length >= 3 && !called(L, "analyze_test_rates"), `${withTests.length} filings carry initial-potential test rates: analyze them against structural position (analyze_test_rates).`);
  add("field_edges", (asksStructure || kind === "field") && !isSubjectKind(kind) && L.evidence.size > 0 && !called(L, "find_wells_around_field"), "Examine the field's edges: dry holes, plugged wells and other fields around it (find_wells_around_field).");
  add("edge_structure", called(L, "find_wells_around_field") && structure.length > 0 && !called(L, "classify_edge_wells"), "Place the edge wells on the structure (classify_edge_wells) to see whether production stops updip, downdip or along strike.");
  if (subject) {
    add("subject_lookup", !called(L, "lookup_well"), "Look up the subject well (lookup_well).");
    add("subject_filings", !!subject && !L.entries.some(e => e.type === "tool_call" && e.tool === "get_completion_records" && (e.input as { api10?: string })?.api10 === subject), "Retrieve the subject well's completion filings (get_completion_records).");
    add("offsets", !called(L, "find_nearby_wells"), "Find the subject's offset wells, dry holes and neighbouring fields (find_nearby_wells).");
    add("offset_filings", called(L, "find_nearby_wells") && records.filter(e => e.scope.subject !== subject).length < 3, "Retrieve completion filings for at least three offset wells (get_completion_records).");
    add("interval_inventory", records.length >= 2 && !called(L, "interval_inventory"), "Inventory completed and uncompleted intervals for the subject and its offsets (interval_inventory).");
    add("production", !called(L, "get_lease_production"), "Retrieve lease production for the subject's and offsets' leases (get_lease_production).");
  }
  if (ctx.request?.kind === "lease") { const r = ctx.request; add("lease_production", !L.entries.some(e => e.type === "tool_call" && e.tool === "get_lease_production" && (e.input as { lease?: string })?.lease === r.lease), `Retrieve the production of lease ${r.district}-${r.lease} (get_lease_production).`); }
  if (ctx.request?.kind === "location") add("regional_at_location", !called(L, "regional_geology"), "Read the published regional surfaces at the location (regional_geology).");
  if (kind === "discover") add("candidates", !called(L, "find_candidate_wells"), "Screen the field for candidate wells (find_candidate_wells).");
  steps.push(...capabilitySteps(ctx, ev));
  const no = declined(L);
  return steps.filter(s => !no.has(s.id));
}

const names = (tools: readonly ToolDef[], like?: RegExp) => { const all = tools.map(t => t.spec.name); const hit = like ? all.filter(n => like.test(n)) : []; return hit.length ? hit : all; };
const anyCalled = (ledger: Ledger, tools: readonly ToolDef[] | string[]) => tools.some(t => called(ledger, typeof t === "string" ? t : t.spec.name));
const engGroup = (e: EvidenceItem) => { const d = e.data as { group?: unknown; calc?: { status?: string } } | null; return d && typeof d.group === "string" && d.calc ? { group: d.group, calculated: d.calc.status === "calculated" } : null; };

/**
 * Steps for the newer capabilities, each listed only where it applies: attached logs to evaluate, a scanned log to
 * digitize when no digital log exists, TRRC bulk history when the bulk store is mounted, volumes once net pay is
 * evaluated, a decline once production history is in hand, and economics once a forecast or recovery exists.
 */
function capabilitySteps(ctx: ToolContext, ev: EvidenceItem[]): FeasibleStep[] {
  const L = ctx.ledger, steps: FeasibleStep[] = [], kind = ctx.request?.kind, subject = subjectApi(ctx.request);
  const add = (id: string, cond: boolean, text: string) => { if (cond) steps.push({ id, text }); };
  const attachedByRequester = ctx.request?.logs?.length ?? 0, acquired = ctx.cache.acquiredLogs?.length ?? 0, attached = attachedByRequester + acquired;
  const petroNames = PETRO_TOOLS.map(t => t.spec.name);
  add("evaluate_logs", attached > 0 && petroNames.includes("evaluate_log_interval") && !called(L, "evaluate_log_interval"), `${attachedByRequester ? `The requester attached ${attachedByRequester}` : ""}${attachedByRequester && acquired ? " and " : ""}${acquired ? `${attachedByRequester ? "" : "You loaded "}${acquired} from MineralFlow's log library` : ""} digital log${attached > 1 ? "s" : ""}: read ${attached > 1 ? "them" : "it"} (list_uploaded_logs) and evaluate the intervals of interest (evaluate_log_interval), with every parameter from evidence.`);
  // TRRC's catalog lists logs for the wells: load what MineralFlow holds and obtain the route for the rest.
  const listed = ev.filter(e => e.tool === "find_well_logs").reduce((n, e) => n + ((e.data as { summary?: { logs?: number } }).summary?.logs ?? 0), 0);
  add("acquire_logs", listed > 0 && !called(L, "acquire_well_logs"), `TRRC's catalog lists ${listed} log${listed > 1 ? "s" : ""} for the wells searched: load the ones MineralFlow holds and get the route for the rest (acquire_well_logs), and record each file that is not held as a data request (record_gap).`);
  const images = ctx.cache.acquiredImages?.size ?? 0;
  const bySha = RASTER_TOOLS.filter(t => JSON.stringify(t.spec.parameters).includes("file_sha256"));
  add("digitize_acquired_log", images > 0 && bySha.length > 0 && !anyCalled(L, bySha), `You loaded ${images} log image${images > 1 ? "s" : ""} from MineralFlow's log library: digitize ${images > 1 ? "them" : "it"} (${names(bySha).join(", ")} with file_sha256) and, only if the result is usable, evaluate it.`);
  const scanned = ev.some(e => e.tool === "find_scanned_logs" && ((e.data as { logs?: { nearestMiles?: number | null; coversInterval?: boolean | null }[] }).logs ?? []).some(l => l.coversInterval === true || (l.nearestMiles !== null && l.nearestMiles !== undefined)));
  add("digitize_scanned_log", RASTER_TOOLS.length > 0 && !!ctx.adapters.scannedLog && !attached && scanned && !anyCalled(L, RASTER_TOOLS), `No digital log is attached, but a scanned log was matched to a well you rely on: digitize it (${names(RASTER_TOOLS).join(", ")}) and, only if the result is usable, evaluate it.`);
  const bulkHistory = names(BULK_TOOLS, /wellbore|histor/);
  add("bulk_history", BULK_TOOLS.length > 0 && !!ctx.adapters.bulk && (!!subject || kind === "lease" || kind === "location") && !anyCalled(L, bulkHistory), `TRRC's bulk records are available: read the historical wellbore record (completions, formations, plugging, all eras) of the subject and its key offsets (${bulkHistory.join(", ")}).`);
  const fieldProd = names(BULK_TOOLS, /field.*prod|prod.*field/);
  const fieldKnown = kind === "field" || kind === "discover" || ev.some(e => e.tool === "lookup_well" || e.tool === "list_field_wells");
  add("field_production", BULK_TOOLS.length > 0 && !!ctx.adapters.bulk && fieldKnown && !anyCalled(L, fieldProd), `Read the field's production history from TRRC's field tables (${fieldProd.join(", ")}).`);
  const netPay = ev.some(e => { const d = e.data as { netPay?: { netFt?: number } | null; porosity?: unknown; interval?: unknown } | null; return !!d && !!d.porosity && !!d.interval && positive(d.netPay?.netFt); });
  const volumeTried = called(L, "oil_in_place") || ev.some(e => { const g = engGroup(e); return !!g && (g.group === "volumetrics"); });
  add("volumes", netPay && !volumeTried, `Net pay has been evaluated from logs: test whether an in-place volume can be calculated (oil_in_place${ENGINEERING_TOOLS.length ? ` or ${names(ENGINEERING_TOOLS, /volum|in_place|ooip/).join(", ")}` : ""}); the engine stops and names any input the evidence lacks.`);
  const history = ev.some(e => (e.tool === "get_lease_production" && e.kind === "record" && ((e.data as { reportedMonths?: number }).reportedMonths ?? 0) >= 12) || ((e.data as { fieldNo?: unknown; annual?: unknown[] } | null)?.fieldNo !== undefined && ((e.data as { annual?: unknown[] }).annual?.length ?? 0) >= 2));
  const declineTried = called(L, "fit_production_decline") || ev.some(e => { const g = engGroup(e); return !!g && ["forecast", "depletion", "recovery", "material_balance"].includes(g.group); });
  add("production_decline", history && !declineTried, `Production history is in hand: analyse it (fit_production_decline${ENGINEERING_TOOLS.length ? `, ${names(ENGINEERING_TOOLS, /declin|forecast|deplet|recover/).join(", ")}` : ""}) for decline, historical recovery and a forecast.`);
  const econNames = names(ENGINEERING_TOOLS, /econom/);
  const forecast = ev.some(e => { const g = engGroup(e); return !!g && g.calculated && ["forecast", "recovery", "eor"].includes(g.group); });
  add("economics", ENGINEERING_TOOLS.length > 0 && kind !== "field" && forecast && !ev.some(e => engGroup(e)?.group === "economics") && !anyCalled(L, ENGINEERING_TOOLS.filter(t => /econom/.test(t.spec.name))), `A forecast or recovery scenario exists: screen its economics (${econNames.join(", ")}), with every price and cost assumption stated with its basis.`);
  return steps;
}

/** True when the cited evidence of a claim includes a hypothesis-stage item only (kept for the audit). */
export const evidenceKinds = (ids: string[], ledger: Ledger) => ids.map(id => ledger.evidence.get(id)).filter((e): e is EvidenceItem => !!e).map(e => e.kind);
export const _vocabulary = { LITHOLOGY, AGE, INTERPRETIVE, found };
