/**
 * The Opportunity Report for one discovery-campaign candidate: the candidate's own framing (its standing, the
 * rock-first assessment, the screening basis and the stage-1 formation profile) placed in front of the Geological
 * Investigation Report of its deep investigation (model.ts), which is reused as it is.
 *
 * The thirteen topics an opportunity report covers (overview, formation inventory, structure, completion intervals,
 * offset performance, hydrocarbon evidence, reservoir quality, remaining resource, development, economics, risks,
 * next action, references) are each mapped onto the investigation report's numbered sections. A topic the evidence
 * does not support is "not established" with the reason; nothing is filled in. Every statement carries its evidence
 * class (measured, calculated, published regional, offset analog, hypothesis), or says it is screening context or the
 * investigation's own record of its limits.
 *
 * A candidate's standing never exceeds what its rock evidence allows: without rock measured on the subject or on
 * offsets in the formation (R1/R2) it is at most a research lead, whatever its stored class or the investigation's
 * recommendation says. Browser-safe: the website builds the report from the stored rows, as the PDF route does.
 */
import type { CampaignSpec, CandidateClass, CostTier, EvidenceClass, FormationAtSubject, Maybe, Provenance, RockTier, Subject, SubjectFormationProfile } from "../../intelligence/contracts";
import type { ScreenedCandidate } from "../../intelligence/discovery/stage1";
import { formationKey, within } from "../../intelligence/discovery/formation-key";
import { describeArea } from "../../intelligence/discovery/parse";
import { OPPORTUNITY_LABEL } from "../../intelligence/discovery/vocab";
import { buildReport, type Ev, type InvestigationInput, type ReportModel, type SectionKey } from "./model";
import { fmtNum } from "./science";

// ─── vocabulary ───────────────────────────────────────────────────────────
export type StatementBasis = EvidenceClass | "screening" | "record";
export const BASIS_LABEL: Record<StatementBasis, string> = {
  measured: "Measured", calculated: "Calculated", published_regional: "Published regional", offset_analog: "Offset analog", hypothesis: "Hypothesis",
  screening: "Screening context", record: "Investigation record",
};
export const BASIS_NOTE: Record<StatementBasis, string> = {
  measured: "Measured on the subject: filed tops, perforations, tests, production, log or core measurements.",
  calculated: "Calculated by a MineralFlow engine from measured inputs.",
  published_regional: "A published regional estimate: a map surface, a study's figure, a cost or price reference.",
  offset_analog: "Measured on other wells or fields and carried to the subject by analogy or correlation.",
  hypothesis: "An interpretation the evidence permits but does not establish.",
  screening: "Why the screen selected the candidate: context to verify, not evidence.",
  record: "What the investigation recorded about its own decisions, limits and gaps.",
};
export const BASIS_ORDER: StatementBasis[] = ["measured", "calculated", "published_regional", "offset_analog", "hypothesis", "screening", "record"];
export const CLASS_LABEL: Record<CandidateClass, string> = { supported_opportunity: "Supported opportunity", research_lead: "Research lead", rejected: "Rejected" };
export const ROCK_LABEL: Record<RockTier, string> = { R1_measured_subject: "R1 · rock measured on the subject", R2_measured_offsets: "R2 · rock measured on offsets", R3_hydrocarbons_no_rock: "R3 · hydrocarbons, rock not measured", R4_regional_only: "R4 · regional or analog only", R5_none: "R5 · no rock or hydrocarbon evidence" };
export const COST_LABEL: Record<CostTier, string> = { C1_recomplete_open_wellbore: "C1 · recomplete an open wellbore", C2_reenter_plugged_wellbore: "C2 · re-enter a plugged wellbore", C3_new_vertical: "C3 · new vertical well", C4_new_horizontal: "C4 · new horizontal well", C_unknown: "Cost tier not set" };
export const ECONOMICS_LABEL: Record<string, string> = { assessed: "Assessed", not_assessable: "Not assessable" };
export const TOPIC_STATUS_LABEL: Record<TopicStatus, string> = { established: "Established", partial: "Partly established", not_established: "Not established" };
const MEASURED_ROCK: RockTier[] = ["R1_measured_subject", "R2_measured_offsets"];

export interface Statement { text: string; basis: StatementBasis[]; refs: string[] }
export type TopicStatus = "established" | "partial" | "not_established";
export type TopicKey = "overview" | "inventory" | "structure" | "completions" | "offsets" | "hydrocarbons" | "quality" | "resource" | "development" | "economics" | "risks" | "action" | "references";
export interface Topic {
  key: TopicKey; n: string; title: string; status: TopicStatus; statements: Statement[];
  /** Why the topic is not (fully) established; null when it is. */
  reason: string | null;
  /** The investigation report's sections that hold the detail. */
  detail: { key: SectionKey; n: string; title: string }[];
}
export interface Standing {
  classification: CandidateClass; label: string; statement: string;
  /** Set when the stored class claimed more than the rock evidence allows and the report states less. */
  adjusted: string | null;
}
export interface ProfileRow { formation: string; isCandidate: boolean; cells: { label: string; text: string; basis: StatementBasis[] }[] }
export interface OpportunityReport {
  id: string; campaignId: string; title: string; subtitle: string; preparedAt: string;
  campaign: { query: string; area: string };
  candidate: { rank: number; subject: string; formation: string | null; opportunity: string; activity: string | null };
  standing: Standing;
  investigation: { id: string; title: string; status: string; statusText: string; recommendation: { label: string; reasoning: string } | null } | null;
  assessment: { factor: string; tier: string; basis: string; statements: Statement[] }[];
  screening: { basis: Statement[]; cautions: Statement[]; against: Statement[]; reasons: Statement[] };
  profile: { source: string; rows: ProfileRow[]; gaps: string[] } | { source: null; reason: string };
  topics: Topic[];
  references: { id: string; basis: StatementBasis; kind: string; label: string; url?: string; locator?: string; sha256?: string }[];
  evidenceClasses: EvidenceClass[];
  /** The deep investigation's report, unchanged; null when no accepted result exists. */
  base: ReportModel | null;
  provenance: string;
}

export interface OpportunityInput {
  campaign: { id: string; query: string; spec: CampaignSpec };
  candidate: { id: string; rank: number; classification: string; deepStatus: string; investigationId: string | null; data: ScreenedCandidate };
  /** The linked deep investigation: its state, and its stored result when it finished. */
  investigation: { id: string; title: string; status: string; outcome: string | null; errorSummary?: string | null; input: InvestigationInput | null } | null;
  preparedAt?: string;
}

// ─── helpers ──────────────────────────────────────────────────────────────
const fmtApi = (a: string) => a.replace(/^42(\d{3})(\d{5})$/, "42-$1-$2");
const usd = (n: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(n);
const ft = (n: number) => `${Math.round(n).toLocaleString("en-US")} ft`;
const uniq = <T,>(xs: T[]) => [...new Set(xs)];
const sortBasis = (b: StatementBasis[]) => uniq(b).sort((x, y) => BASIS_ORDER.indexOf(x) - BASIS_ORDER.indexOf(y));
const st = (text: string, basis: StatementBasis[], refs: string[] = []): Statement => ({ text, basis: sortBasis(basis.length ? basis : ["screening"]), refs: uniq(refs.filter(Boolean)) });
const rockLabel = (t: string) => ROCK_LABEL[t as RockTier] ?? t, costLabel = (t: string) => COST_LABEL[t as CostTier] ?? t;
const known = <T,>(m: Maybe<T> | undefined | null): m is Extract<Maybe<T>, { provenance: Provenance }> => !!m && m.value !== null && m.value !== undefined && "provenance" in m;
const reasonOf = <T,>(m: Maybe<T> | undefined | null) => (m && m.value === null && "reason" in m ? m.reason : "not recorded");
const REC_LABEL: Record<string, string> = { pursue: "Pursue", investigate_further: "Investigate further", reject: "Reject", not_applicable: "Research finding" };

export function subjectLabel(s: Subject): string {
  switch (s.kind) {
    case "well": return `Well ${fmtApi(s.api10)}`;
    case "field": return `${s.fieldName} field${s.county ? ` (county ${s.county})` : ""}`;
    case "location": return `Location ${s.lat.toFixed(5)}, ${s.lng.toFixed(5)} (${s.radiusMiles} mi)`;
    case "lease": return `Lease ${s.district}-${s.lease}`;
  }
}

/** Same formation, or one inside the other (a member of the unit); as-filed names match only themselves. */
export function sameFormation(a: string, b: string): boolean {
  const ka = formationKey(a), kb = formationKey(b);
  if (ka && kb) return within(ka, kb) || within(kb, ka);
  return a.trim().toUpperCase() === b.trim().toUpperCase();
}

/**
 * The standing a candidate may be described with. The stored class is used unless it claims more than the evidence
 * allows: anything found against it rejects it, and without measured rock (R1/R2) and hydrocarbon evidence it is at
 * most a research lead.
 */
export function opportunityStanding(x: { classification: string; assessment: { rock: { tier: RockTier; basis?: string } } | null; hydrocarbons?: boolean; against?: string[]; reasons?: string[] }): Standing {
  const stored = (["supported_opportunity", "research_lead", "rejected"] as const).find(k => k === x.classification) ?? "research_lead";
  const tier = x.assessment?.rock.tier ?? null, measured = !!tier && MEASURED_ROCK.includes(tier), against = x.against ?? [];
  let k: CandidateClass = stored, adjusted: string | null = null;
  if (against.length && k !== "rejected") { k = "rejected"; adjusted = `Stored as ${CLASS_LABEL[stored].toLowerCase()}, but facts were found against it; the report treats it as rejected.`; }
  else if (k === "supported_opportunity" && (!measured || !x.hydrocarbons)) {
    k = "research_lead";
    adjusted = `Stored as a supported opportunity, but ${!measured ? `its rock is not measured (${tier ? ROCK_LABEL[tier] ?? tier : "no rock tier recorded"})` : "no hydrocarbon evidence in the formation is recorded"}; the report describes it as a research lead.`;
  }
  const statement = k === "supported_opportunity"
    ? `Supported opportunity: rock measured ${tier === "R1_measured_subject" ? "on the subject interval" : "in the formation on offsets within the screening radius"}, hydrocarbon evidence in the formation, and nothing found against it. A screening result, not a reserves estimate or an appraisal.`
    : k === "research_lead"
      ? `Research lead: ${measured ? "rock is measured, but no hydrocarbon evidence in the formation was found" : `rock is not measured (${tier ? ROCK_LABEL[tier] ?? tier : "no rock tier recorded"})`}. A research lead is a question for the next test, not a drilling or recompletion target.`
      : `Rejected: ${against[0] ?? x.reasons?.[0] ?? "the screen found no rock or hydrocarbon evidence for the formation"}`;
  return { classification: k, label: CLASS_LABEL[k], statement, adjusted };
}

// ─── evidence classes of the investigation's evidence ─────────────────────
export interface SubjectKeys { kind: Subject["kind"]; api10: string | null; leases: Set<string>; fieldName: string | null; fieldWells: Set<string> }
const normLease = (s: string) => s.toUpperCase().replace(/\s+/g, "");

/** What the investigation knows to be the subject: the well and its leases, or the field and its listed wells. */
export function subjectKeys(subject: Subject, ev: Ev[]): SubjectKeys {
  const api10 = subject.kind === "well" ? subject.api10 : null;
  const leases = new Set<string>(), fieldWells = new Set<string>();
  for (const e of ev.filter(x => x.tool === "lookup_well" && api10 && x.scope.subject.replace(/\D/g, "") === api10)) {
    for (const a of (e.data as { associations?: { district?: string; lease?: string | null }[] })?.associations ?? []) if (a.district && a.lease) leases.add(normLease(`${a.district}-${a.lease}`));
  }
  if (subject.kind === "field") for (const e of ev.filter(x => x.tool === "list_field_wells")) for (const w of (e.data as { wells?: { api10?: string }[] })?.wells ?? []) if (w.api10) fieldWells.add(w.api10);
  return { kind: subject.kind, api10, leases, fieldName: subject.kind === "field" ? subject.fieldName.toUpperCase() : null, fieldWells };
}

/**
 * The evidence class of one evidence item, as the report labels it: published items are published regional,
 * calculations are calculated, and records are measured when they are the subject's own (its well and leases, or a
 * field subject's own record and listed wells) and offset analog otherwise. A location subject has no well of its own.
 */
export function evidenceClassOf(e: Pick<Ev, "kind" | "scope" | "data">, k: SubjectKeys): EvidenceClass {
  if (e.kind === "published" || e.scope?.level === "regional") return "published_regional";
  if (e.kind === "calculated") return "calculated";
  const subj = String(e.scope?.subject ?? ""), level = e.scope?.level ?? "";
  const api = typeof (e.data as { api10?: unknown } | null)?.api10 === "string" ? (e.data as { api10: string }).api10 : null;
  const digits = subj.replace(/\D/g, "");
  if (k.kind === "well" && k.api10) {
    if (api === k.api10 || digits === k.api10) return "measured";
    if (level === "lease" && k.leases.has(normLease(subj))) return "measured";
    return "offset_analog";
  }
  if (k.kind === "field") {
    if (level === "field" && k.fieldName && subj.toUpperCase().includes(k.fieldName)) return "measured";
    if ((api && k.fieldWells.has(api)) || (digits.length === 10 && k.fieldWells.has(digits))) return "measured";
    return "offset_analog";
  }
  return "offset_analog";
}

// ─── the stage-1 formation profile ────────────────────────────────────────
/** The candidate's profile: stored with the candidate, else the investigation's formation_profile of the same subject. */
function profileFor(c: ScreenedCandidate, ev: Ev[]): { profile: SubjectFormationProfile; source: string } | { profile: null; reason: string } {
  if (c.profile && Array.isArray(c.profile.formations)) return { profile: c.profile, source: "Stage-1 formation profile stored with the candidate" };
  const same = (s: Subject | undefined) => !!s && s.kind === c.subject.kind && (s.kind === "well" ? s.api10 === (c.subject as { api10: string }).api10
    : s.kind === "field" ? s.fieldName.toUpperCase() === (c.subject as { fieldName: string }).fieldName.toUpperCase()
      : s.kind === "location" ? Math.abs(s.lat - (c.subject as { lat: number }).lat) < 1e-4 && Math.abs(s.lng - (c.subject as { lng: number }).lng) < 1e-4
        : s.district === (c.subject as { district: string }).district && s.lease === (c.subject as { lease: string }).lease);
  const e = [...ev].reverse().find(x => x.tool === "formation_profile" && same((x.data as SubjectFormationProfile | null)?.subject));
  if (e) return { profile: e.data as SubjectFormationProfile, source: `Formation profile built in the deep investigation [${e.id}]` };
  return { profile: null, reason: "The stage-1 formation profile was not stored with the campaign's candidate record, and the deep investigation did not build one for this subject. The rock-first assessment records what the profile established." };
}

function profileRows(p: SubjectFormationProfile, formation: string | null): ProfileRow[] {
  const cls = (pr: Provenance | null | undefined): StatementBasis[] => (pr ? [pr.class] : []);
  const m = <T,>(x: Maybe<T>, f: (v: T) => string) => (known(x) ? { text: f(x.value), basis: cls(x.provenance) } : { text: `Not established: ${reasonOf(x)}`, basis: [] as StatementBasis[] });
  return p.formations.map((f: FormationAtSubject) => ({
    formation: f.formation, isCandidate: !!formation && sameFormation(f.formation, formation),
    cells: [
      { label: "Penetration", text: `${f.penetration.status.replace("_", " ")}: ${f.penetration.basis}`, basis: cls(f.penetration.provenance) },
      { label: "Top", ...m(f.topTvdFt, v => `${ft(v)} TVD`) },
      { label: "Completion", text: `${f.completion.status.replace(/_/g, " ")}${f.completion.intervals.length ? ` (${f.completion.intervals.map(i => `${ft(i.fromFt)}–${ft(i.toFt)}${i.result ? `, ${i.result}` : ""}`).join("; ")})` : ""}`, basis: cls(f.completion.provenance) },
      { label: "Hydrocarbons", text: f.hydrocarbons.length ? f.hydrocarbons.map(h => `${h.kind.replace(/_/g, " ")}: ${h.detail}`).join("; ") : "None recorded", basis: uniq(f.hydrocarbons.map(h => h.provenance.class)) },
      { label: "Reservoir quality", ...m(f.reservoirQuality, v => v.summary) },
      { label: "Offset production", ...m(f.offsetProduction, v => v.summary) },
      { label: "Structure", ...m(f.structure, v => `${v.position === "within_uncertainty" ? "within the surface's uncertainty" : `structurally ${v.position}`}: residual ${fmtNum(v.residualFt)} ft against ±${fmtNum(v.uncertaintyFt)} ft`) },
      { label: "Remaining potential", ...m(f.remainingPotential, v => v.summary) },
    ],
  }));
}

// ─── the report ───────────────────────────────────────────────────────────
const TOPICS: [TopicKey, string, SectionKey[]][] = [
  ["overview", "Geographic and geological overview", ["subject", "setting"]],
  ["inventory", "Formation inventory", ["strat", "formations"]],
  ["structure", "Structural maps and cross-sections", ["structure", "xsec"]],
  ["completions", "Historical completion intervals", ["completions"]],
  ["offsets", "Offset well performance", ["completions", "production"]],
  ["hydrocarbons", "Hydrocarbon evidence", ["hc"]],
  ["quality", "Reservoir quality", ["petro", "logs"]],
  ["resource", "Remaining resource potential", ["calcs", "recovery"]],
  ["development", "Development scenarios", ["recovery", "development"]],
  ["economics", "Economics", ["economics"]],
  ["risks", "Risks and uncertainties", ["uncertainty", "requests"]],
  ["action", "Recommended next action", ["development", "requests"]],
  ["references", "Evidence references", ["sources"]],
];

export function buildOpportunityReport(o: OpportunityInput): OpportunityReport {
  const c = o.candidate.data, a = c.assessment;
  const formation = c.formation ?? null;
  const inv = o.investigation, input = inv?.input ?? null;
  const base = input?.result ? buildReport(input) : null;
  const ev = input?.result?.ledger.evidence ?? [];
  const keys = subjectKeys(c.subject, ev);
  const classOf = new Map(ev.map(e => [e.id, evidenceClassOf(e, keys)]));
  const basisOf = (refs: string[]): StatementBasis[] => sortBasis(refs.map(r => classOf.get(r)).filter((x): x is EvidenceClass => !!x));
  const comp = (k: string) => base?.assessment.components.find(x => x.key === k);
  const standing = opportunityStanding({ classification: o.candidate.classification, assessment: a, hydrocarbons: c.hydrocarbons, against: c.against, reasons: c.reasons });
  const provClasses = (ps: Provenance[] | undefined): StatementBasis[] => sortBasis((ps ?? []).map(p => p.class));
  const provRefs = (ps: Provenance[] | undefined) => (ps ?? []).flatMap(p => p.sources.map(s => `${s.dataset}${s.ref ? ` [${s.ref}]` : ""}`));

  // The deep investigation, and why its result may be missing.
  const statusText = !inv ? "not run" : inv.status === "complete" && inv.outcome === "concluded" ? "concluded with an accepted finding"
    : inv.status === "unavailable" ? "could not be read for this report"
    : inv.status === "queued" || inv.status === "running" ? `${inv.status === "queued" ? "is queued" : "is running"}; its result is not yet available`
      : `ended without an accepted finding (${inv.outcome ?? inv.status}${inv.errorSummary ? `: ${inv.errorSummary}` : ""})`;
  const noDeep = !inv ? "No deep investigation was run on this candidate; only its screening and stage-1 assessment are available." : `The deep investigation ${statusText}.`;
  const rec = base?.recommendation ?? null;

  // Profile.
  const pf = profileFor(c, ev);
  const rows = pf.profile ? profileRows(pf.profile, formation) : [];
  const fa = pf.profile && formation ? pf.profile.formations.find(f => sameFormation(f.formation, formation)) ?? null : null;
  const profileNote = pf.profile ? (fa ? null : formation ? `The formation profile holds no entry for ${formation}.` : null) : pf.reason;

  // Readings of the investigation's evidence the report model does not expose as rows.
  type W2 = { api10: string; perforations?: { fromFt: number; toFt: number }[]; potentialTest?: { oilBopd: number | null; waterBwpd: number | null; gasMcfd: number | null } | null };
  const filings = ev.filter(e => e.tool === "get_completion_records" && e.kind === "record");
  const subjectFilings = keys.api10 ? filings.filter(e => (e.data as W2).api10 === keys.api10) : [];
  const offsetTests = filings.filter(e => (e.data as W2).api10 !== keys.api10 && (e.data as W2).potentialTest && ((e.data as W2).potentialTest!.oilBopd != null || (e.data as W2).potentialTest!.waterBwpd != null));
  const candRow = base && formation ? base.formations.find(f => sameFormation(f.name, formation)) ?? null : null;

  const topics: Topic[] = TOPICS.map(([key, title, detail], k) => {
    const S: Statement[] = [];
    let status = "not_established" as TopicStatus, reason = null as string | null;
    const fromComps = (ks: string[]) => {
      const cs = ks.map(comp).filter((x): x is NonNullable<ReturnType<typeof comp>> => !!x);
      if (!cs.length) return { status: "not_established" as TopicStatus, reason: noDeep };
      const done = cs.filter(x => x.status === "completed").length, some = cs.some(x => x.status !== "not_completed");
      const missing = cs.filter(x => x.status !== "completed").map(x => `${x.name}: ${x.detail}`).join(" ");
      return { status: (done === cs.length ? "established" : some ? "partial" : "not_established") as TopicStatus, reason: done === cs.length ? null : missing };
    };
    const set = (r: { status: TopicStatus; reason: string | null }) => { status = r.status; reason = r.reason; };
    const atLeastPartial = (why: string) => { if (status === "not_established" && S.some(x => x.basis.some(b => b !== "screening" && b !== "record"))) { status = "partial"; reason = reason ?? why; } };

    switch (key) {
      case "overview": {
        S.push(st(`Subject: ${subjectLabel(c.subject)}; campaign area ${describeArea(o.campaign.spec.area)}.`, ["screening"]));
        if (base?.subject) {
          const ref = base.subject.rows.find(r => r.ref)?.ref;
          for (const r of base.subject.rows.filter(r => r.label === "Location" || r.label === "Field, lease and operator")) if (r.value && r.value !== "Not mapped") S.push(st(`${r.label}: ${r.value}.`, ["measured"], ref ? [ref] : []));
        } else if (base?.subtitle) S.push(st(`Investigated as ${base.subtitle}.`, ["record"]));
        if (base?.regional?.setting) S.push(st(`Regional setting: ${base.regional.setting}`, ["published_regional"], base.regional.refs));
        for (const r of (base?.regional?.rows ?? []).slice(0, 5)) S.push(st(`${r.formation} (${r.basin}): mapped top ${r.mappedTopSubseaFt !== null ? `${r.mappedTopSubseaFt.toLocaleString("en-US")} ft subsea (${r.status})` : "not mapped here"}${r.depthBelowGroundFt !== null ? `, about ${ft(r.depthBelowGroundFt)} below ground` : ""}; map error ${r.validated}.`, ["published_regional"], [r.ref]));
        if (base) { const x = fromComps(["setting"]); set(x.status === "not_established" && base.subject ? { status: "partial", reason: x.reason } : x); } else reason = noDeep;
        break;
      }
      case "inventory": {
        for (const f of base?.formations ?? []) {
          const b: StatementBasis[] = f.subjectDepthBasis === "filed" ? ["measured"] : ["offset_analog"];
          S.push(st(`${f.name}: ${f.subjectStatus}${f.subjectDepthFt !== null ? ` at ${ft(f.subjectDepthFt)} (${f.subjectDepthBasis === "filed" ? "filed at the subject" : f.subjectDepthBasis ?? "offsets"})` : ""}${f.offsetDepthFt ? `; offset tops ${ft(f.offsetDepthFt[0])}–${ft(f.offsetDepthFt[1])}` : ""}${formation && sameFormation(f.name, formation) ? " (the candidate formation)" : ""}.`, b));
        }
        for (const t of base?.targets ?? []) if (t.items.length) S.push(st(`${t.label}: ${t.items.join("; ")}. ${t.note}`, ["calculated"], comp("overlooked")?.refs ?? []));
        if (pf.profile) {
          const by = (s: string) => pf.profile!.formations.filter(f => f.penetration.status === s).length;
          S.push(st(`${pf.source}: ${pf.profile.formations.length} formation${pf.profile.formations.length === 1 ? "" : "s"} (${by("penetrated")} penetrated, ${by("not_reached")} not reached, ${by("uncertain")} uncertain).`, ["calculated"]));
          if (fa) S.push(st(`${fa.formation} in the profile: ${fa.penetration.status.replace("_", " ")} — ${fa.penetration.basis}`, [fa.penetration.provenance.class]));
        }
        if (base) set(fromComps(["formations"])); else reason = noDeep;
        if (profileNote && !fa) reason = [reason, profileNote].filter(Boolean).join(" ");
        atLeastPartial(reason ?? noDeep);
        break;
      }
      case "structure": {
        for (const x of (base?.calculations ?? []).filter(x => x.title.startsWith("Structure"))) S.push(st(`${x.title}: ${x.lines[0]}`, ["calculated"], [x.ref]));
        if (base?.panels.xsec.kind === "figure") S.push(st(`Cross-section of the subject and its nearest offsets from filed tops (section ${base.sections.find(s => s.key === "xsec")!.n}).`, base.formations.some(f => f.subjectDepthBasis === "filed") ? ["measured", "offset_analog"] : ["offset_analog"]));
        if (base?.panels.regional.length) S.push(st(`${base.panels.regional.length} published regional structure map${base.panels.regional.length > 1 ? "s" : ""} drawn at the subject.`, ["published_regional"], base.regional?.refs ?? []));
        if (base?.panels.regionalProfiles.length) S.push(st(`${base.panels.regionalProfiles.length} regional profile${base.panels.regionalProfiles.length > 1 ? "s" : ""} sampled from published structure maps.`, ["published_regional"]));
        if (fa && known(fa.structure)) S.push(st(`${fa.formation} against the regional surface: ${fa.structure.value.position === "within_uncertainty" ? "within the surface's uncertainty" : `structurally ${fa.structure.value.position}`} (residual ${fmtNum(fa.structure.value.residualFt)} ft, uncertainty ±${fmtNum(fa.structure.value.uncertaintyFt)} ft).`, [fa.structure.provenance.class]));
        if (base) set(fromComps(["structure"])); else reason = noDeep;
        if (fa && !known(fa.structure)) reason = [reason, `Profile structure for ${fa.formation}: ${reasonOf(fa.structure)}`].filter(Boolean).join(" ");
        atLeastPartial(reason ?? noDeep);
        break;
      }
      case "completions": {
        for (const e of subjectFilings) { const d = e.data as W2; S.push(st(`Subject filing: ${d.perforations?.length ? `perforated ${d.perforations.map(p => `${ft(p.fromFt)}–${ft(p.toFt)}`).join(", ")}` : "no perforations recorded"}${d.potentialTest ? `; initial potential ${[d.potentialTest.oilBopd != null ? `${fmtNum(d.potentialTest.oilBopd)} bbl/d oil` : null, d.potentialTest.waterBwpd != null ? `${fmtNum(d.potentialTest.waterBwpd)} bbl/d water` : null, d.potentialTest.gasMcfd != null ? `${fmtNum(d.potentialTest.gasMcfd)} Mcf/d gas` : null].filter(Boolean).join(", ")}` : ""}.`, ["measured"], [e.id])); }
        if (candRow) {
          S.push(st(`${candRow.name} at the subject: ${candRow.subjectStatus}.`, candRow.subjectDepthBasis === "filed" ? ["measured"] : ["offset_analog"]));
          S.push(st(`${candRow.name} in the offsets: ${candRow.offsetsPerforated} perforated it, ${candRow.offsetsOilOnTest} recovered oil on an initial test, ${candRow.offsetsIsolatedOil} on a test isolating it.`, ["offset_analog"], comp("overlooked")?.refs ?? []));
        }
        if (fa) S.push(st(`${fa.formation} completion in the profile: ${fa.completion.status.replace(/_/g, " ")}${fa.completion.intervals.length ? ` (${fa.completion.intervals.map(i => `${ft(i.fromFt)}–${ft(i.toFt)}${i.result ? `, ${i.result}` : ""}`).join("; ")})` : ""}.`, fa.completion.provenance ? [fa.completion.provenance.class] : []));
        if (base) set(fromComps(["completions"])); else reason = noDeep;
        atLeastPartial(reason ?? noDeep);
        break;
      }
      case "offsets": {
        if (offsetTests.length) {
          const t = offsetTests.map(e => (e.data as W2).potentialTest!), oil = t.map(x => x.oilBopd).filter((x): x is number => x != null), water = t.map(x => x.waterBwpd).filter((x): x is number => x != null);
          S.push(st(`Initial-potential tests filed on ${offsetTests.length} offset well${offsetTests.length > 1 ? "s" : ""}${oil.length ? `: oil ${fmtNum(Math.min(...oil))}–${fmtNum(Math.max(...oil))} bbl/d` : ""}${water.length ? `, water ${fmtNum(Math.min(...water))}–${fmtNum(Math.max(...water))} bbl/d` : ""}.`, ["offset_analog"], offsetTests.map(e => e.id).slice(0, 12)));
        }
        for (const x of (base?.calculations ?? []).filter(x => x.title === "Test rates against structure")) S.push(st(`${x.title}: ${x.lines.join(" ")}`, ["calculated"], [x.ref]));
        for (const l of base?.production.leases ?? []) S.push(st(`Lease ${l.lease}: ${l.months} reported months (${l.span}); cumulative oil ${l.cumulativeOil}. Lease totals, not a single well's production.`, basisOf([l.ref]), [l.ref]));
        for (const d of base?.production.declines ?? []) S.push(st(`Decline fit, lease ${d.lease} (${d.window}): b ${d.b}, current decline ${d.currentDecline}, R² ${d.rSquared}; ${d.remaining}.`, ["calculated"], [d.ref]));
        for (const f of base?.production.fields ?? []) S.push(st(`Field ${f.name} (${f.number}): cumulative oil ${f.cumulativeOil} as of ${f.asOf}. Field totals, not the subject's own production.`, basisOf([f.ref]), [f.ref]));
        if (fa && known(fa.offsetProduction)) S.push(st(`${fa.formation} production nearby (profile): ${fa.offsetProduction.value.summary}`, [fa.offsetProduction.provenance.class]));
        if (base) { const x = fromComps(["production"]); set(x.status === "not_established" && offsetTests.length ? { status: "partial", reason: x.reason } : x); } else reason = noDeep;
        atLeastPartial(reason ?? noDeep);
        break;
      }
      case "hydrocarbons": {
        for (const h of base?.hcIntervals ?? []) S.push(st(`${h.formation} ${fmtNum(h.topFt)}–${fmtNum(h.baseFt)} ft (API ${h.well}): ${fmtNum(h.thicknessFt)} ft, mean porosity ${h.meanPorosity}, mean Sw ${h.meanSw}. Fluid evidence: ${h.fluidEvidence}`, ["calculated"], [h.ref]));
        if (a?.rock.tier === "R3_hydrocarbons_no_rock") S.push(st(a.rock.basis, provClasses(a.rock.evidence)));
        else if (c.hydrocarbons) S.push(st(`The screen found hydrocarbon evidence in the ${formation ?? "candidate formation"} at the subject or its offsets.`, provClasses(a?.rock.evidence)));
        for (const h of fa?.hydrocarbons ?? []) S.push(st(`${h.kind.replace(/_/g, " ")}${h.where.api10 ? ` on ${fmtApi(h.where.api10)}` : h.where.field ? ` in ${h.where.field}` : ""}${h.where.distanceMiles != null ? ` (${h.where.distanceMiles} mi)` : ""}: ${h.detail}`, [h.provenance.class]));
        if (base) set(fromComps(["hydrocarbons"])); else reason = noDeep;
        if (!c.hydrocarbons && !S.length) reason = `No hydrocarbon evidence in the formation was found by the screen. ${reason ?? ""}`.trim();
        atLeastPartial(reason ?? noDeep);
        break;
      }
      case "quality": {
        if (a) S.push(st(`${rockLabel(a.rock.tier)}: ${a.rock.basis}`, provClasses(a.rock.evidence).length ? provClasses(a.rock.evidence) : ["screening"], []));
        for (const p of base?.petro ?? []) { const mean = (k2: string) => p.stats.find(x => x.property.startsWith(k2))?.mean ?? "—"; S.push(st(`${p.title} (${p.well}${p.digitized ? ", digitized curves" : ""}): mean porosity ${mean("Porosity")}, mean water saturation ${mean("Water")}; net pay ${p.netPay}`, ["calculated"], [p.ref])); }
        if (fa && known(fa.reservoirQuality)) S.push(st(`${fa.formation} reservoir quality (profile): ${fa.reservoirQuality.value.summary}`, [fa.reservoirQuality.provenance.class]));
        const measured = !!a && MEASURED_ROCK.includes(a.rock.tier), rockComp = comp("rock");
        if (measured || rockComp?.status === "completed") { status = "established"; reason = null; }
        else if (rockComp?.status === "partial" || (fa && known(fa.reservoirQuality)) || a?.rock.tier === "R4_regional_only") { status = "partial"; reason = `Rock is not measured on the subject or on offsets in the formation.${rockComp ? ` ${rockComp.name}: ${rockComp.detail}` : ""}`; }
        else reason = `Rock is not measured on the subject or on offsets in the formation${a ? ` (${rockLabel(a.rock.tier)})` : ""}.${rockComp ? ` ${rockComp.detail}` : ` ${noDeep}`}${fa && !known(fa.reservoirQuality) ? ` Profile: ${reasonOf(fa.reservoirQuality)}` : ""}`;
        break;
      }
      case "resource": {
        const eng = base?.engineering ?? [];
        for (const x of eng.filter(x => (x.group === "volumetrics" || x.group === "legacy_oip" || x.group === "depletion") && x.status === "calculated")) S.push(st(`${x.title}: ${x.quantity} ${x.result} (${x.classificationLabel.toLowerCase()}).`, ["calculated"], [x.ref]));
        for (const x of eng.filter(x => (x.group === "recovery" || x.group === "eor") && x.status === "calculated")) S.push(st(`${x.title}: ${x.result} (${x.classificationLabel.toLowerCase()}; an estimate, not reserves).`, ["calculated"], [x.ref]));
        for (const x of base?.stoppedCalculations.filter(s => /volum|oil in place|recover|material balance/i.test(s.title)) ?? []) S.push(st(`${x.title} not calculated: ${x.missing}.`, ["record"], [x.ref]));
        if (fa && known(fa.remainingPotential)) S.push(st(`Remaining potential (profile): ${fa.remainingPotential.value.summary}`, [fa.remainingPotential.provenance.class], fa.remainingPotential.value.evidence));
        if (base) set(fromComps(["volumes", "recovery"])); else reason = noDeep;
        if (base?.volumesNote && status !== "established") reason = [base.volumesNote, reason].filter(Boolean).join(" ");
        if (fa && !known(fa.remainingPotential) && status !== "established") reason = [reason, `Profile: ${reasonOf(fa.remainingPotential)}`].filter(Boolean).join(" ");
        break;
      }
      case "development": {
        if (a) {
          S.push(st(`${costLabel(a.cost.tier)}: ${a.cost.basis}`, ["screening"]));
          const e2 = a.cost.estimateUsd;
          if (known(e2)) S.push(st(`Published cost reference for the activity: ${usd(e2.value.low)}${e2.value.high !== e2.value.low ? `–${usd(e2.value.high)}` : ""}${e2.provenance.note ? ` (${e2.provenance.note})` : ""}.`, [e2.provenance.class], provRefs([e2.provenance])));
          else S.push(st(`No dollar figure: ${reasonOf(e2)}`, ["record"]));
        }
        const eng = base?.engineering ?? [];
        for (const x of eng.filter(x => x.tool === "development_cost")) S.push(st(`${x.title}: ${x.result ?? `not calculated — ${x.stop?.reason ?? "no reason recorded"}`}`, x.status === "calculated" ? ["calculated"] : ["record"], [x.ref]));
        const rec2 = eng.filter(x => (x.group === "recovery" || x.group === "eor") && x.status === "calculated");
        if (rec2.length) S.push(st(`Recovery scenarios calculated: ${rec2.map(x => x.title).join("; ")} (section ${base!.sections.find(s => s.key === "recovery")!.n}).`, ["calculated"], rec2.map(x => x.ref)));
        for (const u of a?.upside.notes ?? []) S.push(st(u, [u.startsWith("Hypothesis") ? "hypothesis" : "screening"]));
        const costed = !!a && a.cost.tier !== "C_unknown", dollars = !!a && known(a.cost.estimateUsd) || eng.some(x => x.tool === "development_cost" && x.status === "calculated");
        if (costed && (dollars || rec2.length)) { status = "established"; reason = null; }
        else if (costed || rec2.length || dollars) { status = "partial"; reason = !costed ? `Cost tier not set: ${a?.cost.basis ?? "no assessment"}` : !dollars ? `No cited development cost: ${a && !known(a.cost.estimateUsd) ? reasonOf(a.cost.estimateUsd) : "none in evidence"}` : "No recovery scenario was calculated."; }
        else reason = a ? `No development activity is costed: ${a.cost.basis}` : noDeep;
        break;
      }
      case "economics": {
        if (a) { S.push(st(`${ECONOMICS_LABEL[a.economics.status] ?? a.economics.status}: ${a.economics.basis}`, ["screening"])); if (a.economics.summary) S.push(st(a.economics.summary, ["record"])); }
        for (const x of (base?.engineering ?? []).filter(x => (x.group === "economics" || x.group === "sensitivity") && x.tool !== "development_cost" && x.status === "calculated")) S.push(st(`${x.title}: ${x.quantity} ${x.result}. Screening under the stated assumptions, not an appraisal.`, ["calculated"], [x.ref]));
        if (base) set(fromComps(["economics"])); else reason = noDeep;
        if (a?.economics.status === "assessed" && status === "not_established") { status = "partial"; }
        if (status !== "established" && a) reason = [reason, a.economics.status === "not_assessable" ? a.economics.basis : null].filter(Boolean).join(" ");
        break;
      }
      case "risks": {
        for (const x of c.against ?? []) S.push(st(x, [/^Deep investigation/.test(x) ? "record" : "screening"]));
        for (const x of c.cautions ?? []) S.push(st(x, ["screening"]));
        if (base?.risks.uncertainty) S.push(st(base.risks.uncertainty, ["record"]));
        for (const x of base?.risks.limitations ?? []) S.push(st(x, ["record"]));
        for (const x of base?.risks.gaps ?? []) S.push(st(`Not obtained: ${x}`, ["record"]));
        for (const x of base?.risks.contradictions ?? []) S.push(st(`Contradiction: ${x}`, ["record"]));
        for (const x of base?.risks.openHypotheses ?? []) S.push(st(`Unresolved: ${x}`, ["hypothesis"]));
        for (const x of pf.profile?.gaps ?? []) S.push(st(`Profile gap: ${x}`, ["record"]));
        if (base?.assessment.partial) S.push(st(base.assessment.statement, ["record"]));
        if (S.length) { status = "established"; reason = null; } else reason = "No risk, limitation or gap was recorded for this candidate.";
        break;
      }
      case "action": {
        if (standing.classification === "rejected") S.push(st(`${standing.statement} Rejected candidates are not investigated further by the campaign.`, ["screening"]));
        else for (const x of (c.reasons ?? []).filter(r => /next test|not measured|no hydrocarbon/i.test(r))) S.push(st(x, ["screening"]));
        if (rec) {
          S.push(st(`The deep investigation recommends: ${rec.label}. ${rec.reasoning}`, ["record"]));
          for (const x of rec.nextSteps) S.push(st(`Next step: ${x}`, ["record"]));
          if ((rec.code === "pursue" || rec.code === "investigate_further") && standing.classification !== "supported_opportunity") S.push(st(`The recommendation does not raise the candidate's standing: it remains a ${standing.label.toLowerCase()}${standing.classification === "research_lead" ? " until rock is measured on the subject or on offsets in the formation (R1/R2) and hydrocarbon evidence is in hand" : ""}.`, ["record"]));
        }
        for (const r of base?.dataRequests ?? []) S.push(st(`Data request: ${r.item} (from ${r.from}). Would change: ${r.wouldChange}`, ["record"]));
        if (rec && rec.nextSteps.length) { status = "established"; reason = null; }
        else if (S.length) { status = "partial"; reason = rec ? "The investigation stated no next steps." : `No recommendation was accepted. ${noDeep}`.trim(); }
        else reason = noDeep;
        break;
      }
      case "references": {
        if (ev.length) { const counts = new Map<EvidenceClass, number>(); for (const e of ev) { const x = classOf.get(e.id)!; counts.set(x, (counts.get(x) ?? 0) + 1); } S.push(st(`${ev.length} evidence items from the deep investigation: ${[...counts.entries()].sort((p, q) => BASIS_ORDER.indexOf(p[0]) - BASIS_ORDER.indexOf(q[0])).map(([x, n]) => `${n} ${BASIS_LABEL[x].toLowerCase()}`).join(", ")}.`, [...counts.keys()])); }
        const sp = [...(a?.rock.evidence ?? []), ...(a && known(a.cost.estimateUsd) ? [a.cost.estimateUsd.provenance] : [])];
        if (sp.length) S.push(st(`${sp.length} screening source${sp.length > 1 ? "s" : ""} behind the rock-first assessment, listed below with their evidence class.`, provClasses(sp)));
        if (pf.profile?.datasets.length) S.push(st(`Formation profile datasets: ${pf.profile.datasets.map(d => `${d.name}${d.asOf ? ` (as of ${d.asOf})` : ""}`).join("; ")}.`, ["record"]));
        if (ev.length) { status = "established"; reason = null; } else if (sp.length) { status = "partial"; reason = noDeep; } else reason = "No evidence is recorded for this candidate.";
        break;
      }
    }
    return { key, n: `A${String(k + 1).padStart(2, "0")}`, title, status, statements: S, reason,
      detail: base ? detail.map(d => { const s2 = base.sections.find(x => x.key === d)!; return { key: d, n: s2.n, title: s2.title }; }) : [] };
  });

  // Rock-first assessment rows (rock → cost → economics → upside).
  const assessment: OpportunityReport["assessment"] = a ? [
    { factor: "Rock quality", tier: rockLabel(a.rock.tier), basis: a.rock.basis, statements: a.rock.evidence.map(p => st(`${p.note ?? "Evidence"}: ${p.sources.map(s => `${s.dataset}${s.ref ? ` [${s.ref}]` : ""}${s.asOf ? `, as of ${s.asOf}` : ""}`).join("; ")}`, [p.class])) },
    { factor: "Development cost", tier: costLabel(a.cost.tier), basis: a.cost.basis, statements: known(a.cost.estimateUsd) ? [st(`${usd(a.cost.estimateUsd.value.low)}${a.cost.estimateUsd.value.high !== a.cost.estimateUsd.value.low ? `–${usd(a.cost.estimateUsd.value.high)}` : ""}: ${provRefs([a.cost.estimateUsd.provenance]).join("; ")}${a.cost.estimateUsd.provenance.note ? ` (${a.cost.estimateUsd.provenance.note})` : ""}`, [a.cost.estimateUsd.provenance.class])] : [st(`No dollar figure: ${reasonOf(a.cost.estimateUsd)}`, ["record"])] },
    { factor: "Economics", tier: ECONOMICS_LABEL[a.economics.status] ?? a.economics.status, basis: a.economics.basis, statements: a.economics.summary ? [st(a.economics.summary, ["record"])] : [] },
    { factor: "Upside", tier: a.upside.notes.length ? `${a.upside.notes.length} note${a.upside.notes.length > 1 ? "s" : ""}` : "None noted", basis: a.upside.notes.length ? "Other formations or types screened on this subject, and the profile's hypotheses with the test that would decide each." : "Nothing further was screened on this subject.", statements: a.upside.notes.map(u => st(u, [u.startsWith("Hypothesis") ? "hypothesis" : "screening"])) },
  ] : [];

  const references: OpportunityReport["references"] = [
    ...ev.map(e => ({ id: e.id, basis: classOf.get(e.id)! as StatementBasis, kind: e.kind, label: e.source.label, url: e.source.url, locator: e.source.locator, sha256: e.source.sha256 })),
    ...[...(a?.rock.evidence ?? []), ...(a && known(a.cost.estimateUsd) ? [a.cost.estimateUsd.provenance] : [])].flatMap(p => p.sources.map(s => ({ basis: p.class as StatementBasis, kind: "screening", label: `${s.dataset}${s.ref ? ` · ${s.ref}` : ""}${s.asOf ? ` · as of ${s.asOf}` : ""}${p.note ? ` · ${p.note}` : ""}` })))
      .filter((x, i, all) => all.findIndex(y => y.label === x.label) === i).map((x, i) => ({ id: `S${i + 1}`, ...x })),
  ];
  const all = [...topics.flatMap(t => t.statements), ...assessment.flatMap(x => x.statements)].flatMap(x => x.basis);
  const evidenceClasses = (["measured", "calculated", "published_regional", "offset_analog", "hypothesis"] as EvidenceClass[]).filter(x => all.includes(x) || (c.evidenceClasses ?? []).includes(x));

  const what = `${OPPORTUNITY_LABEL[c.opportunityType] ?? c.opportunityType}${formation ? ` · ${formation}` : ""}`;
  return {
    id: o.candidate.id, campaignId: o.campaign.id, title: what, subtitle: [subjectLabel(c.subject), describeArea(o.campaign.spec.area)].join(" · "),
    preparedAt: o.preparedAt ?? input?.finishedAt ?? new Date().toISOString(),
    campaign: { query: o.campaign.query, area: describeArea(o.campaign.spec.area) },
    candidate: { rank: o.candidate.rank, subject: subjectLabel(c.subject), formation, opportunity: OPPORTUNITY_LABEL[c.opportunityType] ?? c.opportunityType, activity: c.activity ? c.activity.replace(/_/g, " ") : null },
    standing,
    investigation: inv ? { id: inv.id, title: inv.title, status: inv.status, statusText, recommendation: rec ? { label: rec.label, reasoning: rec.reasoning } : base?.finding?.recommendation ? { label: REC_LABEL[base.finding.recommendation] ?? base.finding.recommendation, reasoning: base.finding.recommendationReasoning ?? "" } : null } : null,
    assessment,
    screening: { basis: (c.screeningBasis ?? []).map(x => st(x, ["screening"])), cautions: (c.cautions ?? []).map(x => st(x, ["screening"])), against: (c.against ?? []).map(x => st(x, [/^Deep investigation/.test(x) ? "record" : "screening"])), reasons: (c.reasons ?? []).map(x => st(x, ["screening"])) },
    profile: pf.profile ? { source: pf.source, rows, gaps: pf.profile.gaps ?? [] } : { source: null, reason: pf.reason },
    topics, references, evidenceClasses, base,
    provenance: `Prepared by MineralFlow from discovery campaign ${o.campaign.id.slice(0, 8)}: the candidate's screening basis and rock-first assessment as stored with the campaign${base ? `, and the accepted result of deep investigation ${inv!.id.slice(0, 8)} (Part II, unchanged).` : `; ${noDeep.charAt(0).toLowerCase()}${noDeep.slice(1)}`} The report adds no facts. Every statement carries its evidence class; a topic the evidence does not support is marked not established with the reason. A screening report, not a reserves report, an appraisal or a title opinion. Professional review is required before any decision.`,
  };
}
