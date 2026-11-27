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
 *  - Premature conclusions. Material steps the evidence in hand makes feasible
 *    must be taken, or declined with a reason, before concluding.
 *
 * Vocabulary is general Texas petroleum geology; nothing here names a field.
 */
import type { Claim, EvidenceItem, Ledger } from "./ledger";
import type { ToolContext } from "./tool-kit";
import { subjectApi } from "./requests";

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
  }
  if (r.recommendation === "investigate_further" && !(r.nextSteps ?? []).length) p.push("Investigate further: list the specific next steps.");
  return p;
}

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
  add("well_logs", !called(L, "find_scanned_logs") && !called(L, "check_trrc_well_logs") && L.evidence.size > 0, "Search for well logs (find_scanned_logs, check_trrc_well_logs) for the wells you rely on.");
  add("structure", asksStructure && withTops.length >= 3 && !structure.length, `Map structure from the formation tops in ${withTops.length} filings (structure_from_tops).`);
  add("pick_reconciliation", pickTrouble && !called(L, "reconcile_formation_picks"), "Formation picks look inconsistent (high structure misfit or a recorded contradiction): test the pick conventions (reconcile_formation_picks).");
  add("test_rates", withTests.length >= 3 && !called(L, "analyze_test_rates"), `${withTests.length} filings carry initial-potential test rates: analyze them against structural position (analyze_test_rates).`);
  add("field_edges", (asksStructure || kind === "field") && kind !== "well" && kind !== "prospect" && L.evidence.size > 0 && !called(L, "find_wells_around_field"), "Examine the field's edges: dry holes, plugged wells and other fields around it (find_wells_around_field).");
  add("edge_structure", called(L, "find_wells_around_field") && structure.length > 0 && !called(L, "classify_edge_wells"), "Place the edge wells on the structure (classify_edge_wells) to see whether production stops updip, downdip or along strike.");
  if (kind === "well" || kind === "prospect") {
    add("subject_lookup", !called(L, "lookup_well"), "Look up the subject well (lookup_well).");
    add("subject_filings", !!subject && !L.entries.some(e => e.type === "tool_call" && e.tool === "get_completion_records" && (e.input as { api10?: string })?.api10 === subject), "Retrieve the subject well's completion filings (get_completion_records).");
    add("offsets", !called(L, "find_nearby_wells"), "Find the subject's offset wells, dry holes and neighbouring fields (find_nearby_wells).");
    add("offset_filings", called(L, "find_nearby_wells") && records.filter(e => e.scope.subject !== subject).length < 3, "Retrieve completion filings for at least three offset wells (get_completion_records).");
    add("interval_inventory", records.length >= 2 && !called(L, "interval_inventory"), "Inventory completed and uncompleted intervals for the subject and its offsets (interval_inventory).");
    add("production", !called(L, "get_lease_production"), "Retrieve lease production for the subject's and offsets' leases (get_lease_production).");
  }
  if (kind === "discover") add("candidates", !called(L, "find_candidate_wells"), "Screen the field for candidate wells (find_candidate_wells).");
  const no = declined(L);
  return steps.filter(s => !no.has(s.id));
}

/** True when the cited evidence of a claim includes a hypothesis-stage item only (kept for the audit). */
export const evidenceKinds = (ids: string[], ledger: Ledger) => ids.map(id => ledger.evidence.get(id)).filter((e): e is EvidenceItem => !!e).map(e => e.kind);
export const _vocabulary = { LITHOLOGY, AGE, INTERPRETIVE, found };
