/**
 * Campaign stage 1: a formation profile per subject, then a rock-first assessment and a class per candidate.
 *
 * The hierarchy is strict: rock quality → development cost → economics → upside. Candidates are ordered
 * lexicographically on (class, rock tier, cost tier, economics status, upside count); there is no weighted score.
 * Age, wellbore status and proximity find candidates in stage 0; they never rank them, and a candidate's distance to
 * its offsets or the year it was drilled is not an input to anything here.
 *
 * Classes:
 *  - supported_opportunity: rock measured on the subject or on offsets in the formation within the radius (R1/R2),
 *    hydrocarbon evidence in the formation, and nothing found against it;
 *  - research_lead: worth research, the rock evidence does not yet make it a target;
 *  - rejected: something found against it (the profile places the well short of the formation or finds it already
 *    completed there, a measured zero net pay), or no rock or hydrocarbon evidence at all.
 *
 * Dollar figures come only from the development-cost references (lib/engineering/development-cost.ts), injected as a
 * CostModel, and only when a reference's activity, basin and depth apply. No model is called here.
 */
import type {
  Candidate, CandidateClass, CostTier, EvidenceClass, FormationAtSubject, Maybe, Provenance, RockFirstAssessment, RockTier, Subject, SubjectFormationProfile,
} from "../contracts";
import { CLASS_ORDER, COST_ORDER, ROCK_ORDER } from "../contracts";
import { formationKey, within } from "./formation-key";
import { neutralOrder, type Activity, type Stage0Candidate, type Stage0Result } from "./stage0";
import { OPPORTUNITY_LABEL } from "./vocab";
import { yieldToEventLoop } from "../cooperative";

/** The formation profile (WS-F's profileSubject); injected so stage 1 runs on whichever profile is wired. */
export type ProfileSubject = (subject: Subject) => Promise<SubjectFormationProfile>;

export type CostBasin = "midland" | "delaware" | "permian_other" | "other";
/**
 * lib/engineering/development-cost.ts, as stage 1 uses it: COST_TIER, matchCostReferences and referenceRange.
 * Injected so the references stay in one place (see wiring.ts).
 */
export interface CostModel {
  tier: Record<Activity, Exclude<CostTier, "C_unknown">>;
  match(q: { activity: Activity; basin: CostBasin; tvdFt: number | null; lateralFt?: number | null }): {
    reference: { id: string; year: number; lowUsd: number; highUsd: number; citation: string; page: string; well: { play: string } };
    applicable: boolean; reasons: string[];
  }[];
  range(matches: ReturnType<CostModel["match"]>): { lowUsd: number; highUsd: number; years: number[]; ids: string[] } | null;
}
/** The sub-basin, only from evidence (e.g. regional geology at the subject); null leaves it "other" and says so. */
export type BasinOf = (c: Stage0Candidate, profile: SubjectFormationProfile | null) => { basin: CostBasin; basis: string } | null;

export interface Stage1Options {
  profile: ProfileSubject | null;
  cost: CostModel | null;
  basinOf?: BasinOf | null;
  /** Offset radius for R2 (default: stage 0's). */
  radiusMiles?: number;
  /** Profiles built at once (default 4). */
  concurrency?: number;
}

export interface ScreenedCandidate extends Candidate {
  rank: number;
  cautions: string[];
  /** Facts against it (stage 0, the profile, a deep investigation); any one rejects. */
  against: string[];
  /** Hydrocarbon evidence in the formation was found (subject or offsets). */
  hydrocarbons: boolean;
  /** Every evidence class the assessment rests on, strongest first. */
  evidenceClasses: EvidenceClass[];
  activity: Activity | null;
}
export interface Stage1Result {
  version: "discovery-stage1-v1";
  candidates: ScreenedCandidate[];
  counts: Record<CandidateClass, number>;
  profiles: { built: number; failed: number; notWired: boolean };
  limitations: string[];
  runtimeMs: number;
}

const ECONOMICS_ORDER = ["assessed", "not_assessable"] as const;
const EV_ORDER: EvidenceClass[] = ["measured", "calculated", "published_regional", "offset_analog", "hypothesis"];
const ROCK_KINDS = new Set(["log_evaluation", "core"]);
const HC_KINDS = new Set(["production", "potential_test", "drill_stem_test", "show"]);

export const subjectKey = (s: Subject) => s.kind === "well" ? `well:${s.api10}` : s.kind === "field" ? `field:${s.fieldNumber ?? s.fieldName}` : s.kind === "lease" ? `lease:${s.district}-${s.lease}` : `loc:${s.lat},${s.lng},${s.radiusMiles}`;
const known = <T>(m: Maybe<T> | undefined): m is Extract<Maybe<T>, { provenance: Provenance }> => !!m && m.value !== null;

/** The profile's entry for the candidate's formation (same unit, or one inside the other). */
export function formationEntry(profile: SubjectFormationProfile | null, c: Pick<Stage0Candidate, "formation" | "formationAsFiled">): FormationAtSubject | null {
  if (!profile || !c.formation) return null;
  const want = c.formationAsFiled ? { key: `~${c.formation}`, canonical: null } : { key: c.formation, canonical: c.formation };
  for (const f of profile.formations) {
    const k = formationKey(f.formation);
    if (k && (within(k, want) || within(want, k))) return f;
    if (f.formation.trim().toUpperCase() === c.formation.toUpperCase()) return f;
  }
  return null;
}

interface RockCall { tier: RockTier; basis: string; evidence: Provenance[]; hydrocarbons: boolean; against: string[]; gaps: string[] }

/** Rock tier from the profile, falling back to stage 0's screening facts for what the profile does not hold. */
export function rockTier(c: Stage0Candidate, fa: FormationAtSubject | null, R: number): RockCall {
  const evidence: Provenance[] = [], against: string[] = [], gaps: string[] = [];
  const subjectApi = c.subject.kind === "well" ? c.subject.api10 : null;
  const atSubject = (w: { api10?: string; distanceMiles?: number | null }) => (subjectApi && w.api10 === subjectApi) || w.distanceMiles === 0;
  let rockSubject: string | null = null, rockOffsets: string | null = null, regional: string | null = null, hc: string | null = null;

  if (fa) {
    if (fa.penetration.status === "not_reached") against.push(`The formation profile places the well short of ${fa.formation}: ${fa.penetration.basis}`);
    if (fa.completion.status === "completed" && c.subject.kind === "well" && c.opportunityType !== "marginal_optimization")
      against.push(`The formation profile finds the well already completed in ${fa.formation}${fa.completion.intervals.length ? ` (${fa.completion.intervals.map(i => `${i.fromFt}–${i.toFt} ft`).join(", ")})` : ""}.`);
    for (const h of fa.hydrocarbons) {
      if (ROCK_KINDS.has(h.kind) && (h.provenance.class === "measured" || h.provenance.class === "calculated")) {
        if (atSubject(h.where)) { rockSubject ??= `${h.kind.replace("_", " ")} on the subject: ${h.detail}`; evidence.push(h.provenance); }
        else if (h.where.distanceMiles != null && h.where.distanceMiles <= R) { rockOffsets ??= `${h.kind.replace("_", " ")} on offset ${h.where.api10 ?? h.where.field ?? ""} at ${h.where.distanceMiles} mi: ${h.detail}`; evidence.push(h.provenance); }
      } else if (HC_KINDS.has(h.kind)) { hc ??= `${h.kind.replace("_", " ")}${atSubject(h.where) ? " at the subject" : h.where.distanceMiles != null ? ` ${h.where.distanceMiles} mi away` : ""}: ${h.detail}`; evidence.push(h.provenance); }
      else if (h.kind === "published") { regional ??= h.detail; evidence.push(h.provenance); }
    }
    const rq = fa.reservoirQuality;
    if (known(rq)) {
      if (rq.provenance.class === "measured" || rq.provenance.class === "calculated") {
        rockSubject ??= `reservoir quality at the subject (${rq.provenance.class}): ${rq.value.summary}`; evidence.push(rq.provenance);
        if (rq.value.netPayFt === 0) against.push(`Net pay measured at the subject is zero: ${rq.value.summary}`);
      } else { regional ??= `${rq.provenance.class === "offset_analog" ? "analog" : "published regional"} properties: ${rq.value.summary}`; evidence.push(rq.provenance); }
    } else if (rq) gaps.push(`Reservoir quality: ${rq.reason}`);
    if (known(fa.offsetProduction) && fa.offsetProduction.value.fields.length) { hc ??= `offset production: ${fa.offsetProduction.value.summary}`; evidence.push(fa.offsetProduction.provenance); }
  }
  // Stage 0's screening facts: filed tests, completions and field records in the formation, or a published study.
  if (!hc && c.hydrocarbonEvidence && c.hydrocarbonEvidence !== "published") {
    const line = c.screeningBasis.find(l => /recovered hydrocarbons|is completed in|cumulative oil|named for it/.test(l)) ?? c.screeningBasis[0];
    hc = `stage-0 screen: ${line}`;
    const fieldSubject = c.subject.kind === "field";
    evidence.push({ class: fieldSubject ? "measured" : "offset_analog", sources: [{ dataset: "TRRC bulk store (stage-0 screen)", ref: c.id }], note: fieldSubject ? "Field production as filed" : "Measured on offsets, carried to the subject" });
  }
  if (!regional && c.hydrocarbonEvidence === "published") {
    regional = c.screeningBasis.find(l => /Published/.test(l)) ?? c.screeningBasis[0];
    evidence.push({ class: "published_regional", sources: [{ dataset: "published study (stage-0 screen)", ref: c.id }] });
  }

  const tier: RockTier = rockSubject ? "R1_measured_subject" : rockOffsets ? "R2_measured_offsets" : hc ? "R3_hydrocarbons_no_rock" : regional ? "R4_regional_only" : "R5_none";
  const basis = tier === "R1_measured_subject" ? `Rock measured on the subject interval: ${rockSubject}.`
    : tier === "R2_measured_offsets" ? `Rock measured in the formation on offsets within ${R} mi: ${rockOffsets}.`
      : tier === "R3_hydrocarbons_no_rock" ? `Hydrocarbons demonstrated in the formation, rock not measured: ${hc}`
        : tier === "R4_regional_only" ? `Only published regional or analog properties: ${regional}`
          : "No rock or hydrocarbon evidence for the formation at the subject or its offsets.";
  if (!fa) gaps.push(c.formation ? `The formation profile holds no entry for ${c.formation}.` : "The candidate names no single formation.");
  return { tier, basis, evidence, hydrocarbons: !!hc, against, gaps };
}

/** Cost tier from the activity; dollars only from an applicable cited reference. */
export function costOf(c: Stage0Candidate, fa: FormationAtSubject | null, model: CostModel | null, basin: { basin: CostBasin; basis: string }): RockFirstAssessment["cost"] {
  if (!c.activity) return { tier: "C_unknown", basis: c.opportunityType === "secondary_tertiary_recovery" || c.opportunityType === "residual_oil_zone" ? "A field-wide recovery project (waterflood or CO2) is not one of the costed activities." : "No development activity is defined for this candidate.", estimateUsd: { value: null, reason: "No development activity to cost." } };
  if (!model) return { tier: "C_unknown", basis: `Activity: ${c.activity.replace("_", " ")}. The development-cost references are not wired on this deployment, so the tier is not set.`, estimateUsd: { value: null, reason: "Development-cost references not wired." } };
  const tier = model.tier[c.activity];
  const tvdFt = fa && known(fa.topTvdFt) ? fa.topTvdFt.value : c.wellbore?.topFt ?? null;
  const matches = model.match({ activity: c.activity, basin: basin.basin, tvdFt });
  const range = model.range(matches);
  const activityText = { recompletion: "recomplete the open wellbore", workover: "work over existing wells", reentry_plugged: "re-enter the plugged wellbore", new_vertical: "drill a new vertical well", new_horizontal: "drill a new horizontal well" }[c.activity];
  const basis = `Activity: ${activityText}${tvdFt ? ` to about ${Math.round(tvdFt).toLocaleString("en-US")} ft` : ""}. ${basin.basis}`;
  if (!range) {
    const why = !matches.length ? `no published cost reference for this activity is held` : `no reference applies (${[...new Set(matches.flatMap(m => m.reasons))].join("; ")})`;
    return { tier, basis, estimateUsd: { value: null, reason: `Tier only: ${why}.` } };
  }
  const refs = matches.filter(m => m.applicable).map(m => m.reference);
  return { tier, basis, estimateUsd: { value: { low: range.lowUsd, high: range.highUsd }, provenance: { class: "published_regional", sources: refs.map(r => ({ dataset: r.citation, ref: `${r.id}: ${r.page}`, asOf: String(r.year) })), note: `Nominal ${range.years.join("/")} dollars, not escalated (no cost index is held); ${refs.map(r => r.well.play).join("; ")}.` } } };
}

/** Assess one candidate. `others` are the other stage-0 hits on the same subject (other formations or types). */
export function assess(c: Stage0Candidate, profile: SubjectFormationProfile | null, profileGap: string | null, o: { cost: CostModel | null; basinOf?: BasinOf | null; radiusMiles: number }, others: Stage0Candidate[] = []): ScreenedCandidate {
  const fa = formationEntry(profile, c);
  const rock = rockTier(c, fa, o.radiusMiles);
  const basin = o.basinOf?.(c, profile) ?? { basin: "other" as const, basis: "Sub-basin not established from evidence: Midland and Delaware Basin cost references are not applied." };
  const cost = costOf(c, fa, o.cost, basin);
  const missing = [
    fa && known(fa.remainingPotential) ? null : "a remaining-volume estimate from evidence-based inputs",
    cost.estimateUsd.value ? null : "a cited development cost",
    "a deep investigation's economics run (price deck, operating cost, decline)",
  ].filter(Boolean);
  const economics: RockFirstAssessment["economics"] = { status: "not_assessable", basis: `Not assessable at screening: missing ${missing.join("; ")}.`, summary: null };
  const upside = [
    ...c.screeningBasis.filter(l => l.startsWith("Also ")),
    ...others.map(x => `Also screened on this subject: ${x.formation ?? "no single formation"} (${OPPORTUNITY_LABEL[x.opportunityType].toLowerCase()}).`),
    ...(fa?.hypotheses ?? []).map(h => `Hypothesis: ${h.statement} (test: ${h.tests})`),
  ];
  const against = [...c.against, ...rock.against];
  const { classification: cls, reasons } = classify({ tier: rock.tier, basis: rock.basis, hydrocarbons: rock.hydrocarbons, against });
  if (profileGap) reasons.push(profileGap);
  reasons.push(...rock.gaps);
  const evidenceClasses = [...new Set([...rock.evidence.map(p => p.class), ...(cost.estimateUsd.value ? [cost.estimateUsd.provenance.class] : []), ...(upside.some(u => u.startsWith("Hypothesis")) ? ["hypothesis" as const] : [])])]
    .sort((a, b) => EV_ORDER.indexOf(a) - EV_ORDER.indexOf(b));
  return {
    id: c.id, subject: c.subject, opportunityType: c.opportunityType, formation: c.formation, screeningBasis: c.screeningBasis, profile,
    assessment: { rock: { tier: rock.tier, basis: rock.basis, evidence: rock.evidence }, cost, economics, upside: { notes: upside } },
    classification: cls, reasons, investigationId: null, rank: 0, cautions: c.cautions, against, hydrocarbons: rock.hydrocarbons, evidenceClasses, activity: c.activity,
  };
}

/** The class from the rock tier, hydrocarbon evidence and anything against it (stage 1, and again after stage 2). */
export function classify(x: { tier: RockTier; basis: string; hydrocarbons: boolean; against: string[] }): { classification: CandidateClass; reasons: string[] } {
  const measured = x.tier === "R1_measured_subject" || x.tier === "R2_measured_offsets";
  if (x.against.length) return { classification: "rejected", reasons: [...x.against] };
  if (x.tier === "R5_none") return { classification: "rejected", reasons: ["No rock or hydrocarbon evidence for the formation at the subject or its offsets."] };
  if (measured && x.hydrocarbons) return { classification: "supported_opportunity", reasons: [x.basis, "Hydrocarbon evidence in the formation and nothing found against it."] };
  return { classification: "research_lead", reasons: [measured ? "Rock is measured, but no hydrocarbon evidence in the formation was found." : `Rock not measured (${x.tier.slice(0, 2)}): the next test is a log evaluation of the interval or of offsets in it.`] };
}

/**
 * Strict lexicographic order: class, rock tier, cost tier, economics status, upside count (more first). Ties are
 * broken by a fixed pseudo-random order of the candidate id (not the id itself, whose API number follows a well's
 * age). Distance, age and wellbore status are not keys.
 */
export function compareCandidates(a: ScreenedCandidate, b: ScreenedCandidate): number {
  const ra = a.assessment!, rb = b.assessment!;
  return CLASS_ORDER.indexOf(a.classification) - CLASS_ORDER.indexOf(b.classification)
    || ROCK_ORDER.indexOf(ra.rock.tier) - ROCK_ORDER.indexOf(rb.rock.tier)
    || COST_ORDER.indexOf(ra.cost.tier) - COST_ORDER.indexOf(rb.cost.tier)
    || ECONOMICS_ORDER.indexOf(ra.economics.status) - ECONOMICS_ORDER.indexOf(rb.economics.status)
    || rb.upside.notes.length - ra.upside.notes.length
    || neutralOrder(a.id) - neutralOrder(b.id)
    || a.id.localeCompare(b.id);
}
export function rankCandidates(cs: ScreenedCandidate[]): ScreenedCandidate[] {
  return [...cs].sort(compareCandidates).map((c, i) => ({ ...c, rank: i + 1 }));
}

/** Stage 0's candidates by subject, in the order stage 0 found them: each subject is profiled once. */
export function stage1Subjects(candidates: Stage0Candidate[]): Map<string, Stage0Candidate[]> {
  const bySubject = new Map<string, Stage0Candidate[]>();
  for (const c of candidates) { const k = subjectKey(c.subject); (bySubject.get(k) ?? bySubject.set(k, []).get(k)!).push(c); }
  return bySubject;
}

/**
 * The order to profile subjects in: by 0.25° cell (about 17 miles), cells in Z order, so that consecutive profiles
 * read the same counties and the bulk store's county cache is not thrashed. Subjects without a point (a field or a
 * lease stage 0 did not place) follow in stage 0's order. Only the work order changes: each subject's profile and
 * assessment are independent of it, and the ranking is a total order.
 */
export function spatialOrder(keys: string[], bySubject: Map<string, Stage0Candidate[]>): string[] {
  const z = (i: number, j: number) => { let r = 0; for (let b = 0; b < 16; b++) r += (((i >> b) & 1) * 2 + ((j >> b) & 1)) * 4 ** b; return r; };
  const at = keys.map((k, n) => {
    const c = bySubject.get(k)![0], s = c.subject;
    const p = s.kind === "location" ? { lat: s.lat, lng: s.lng } : c.location ?? null;
    return { k, n, z: p && Number.isFinite(p.lat) && Number.isFinite(p.lng) ? z(Math.floor((p.lat + 90) * 4), Math.floor((p.lng + 180) * 4)) : Infinity };
  });
  return at.sort((a, b) => a.z - b.z || a.n - b.n).map(x => x.k);
}

export interface ScreenedSubjects { assessed: Map<string, ScreenedCandidate[]>; built: number; failed: number }
/**
 * Profile some subjects (at most `concurrency` at once, yielding the event loop between them) and assess their
 * candidates. Subjects are independent: screening them in batches, in any order, gives the same assessments.
 */
export async function screenSubjects(keys: string[], bySubject: Map<string, Stage0Candidate[]>, o: Stage1Options, radiusMiles: number): Promise<ScreenedSubjects> {
  const profiles = new Map<string, { profile: SubjectFormationProfile | null; gap: string | null }>();
  let built = 0, failed = 0;
  if (o.profile) {
    let next = 0;
    const worker = async () => {
      while (next < keys.length) {
        const k = keys[next++];
        try { profiles.set(k, { profile: await o.profile!(bySubject.get(k)![0].subject), gap: null }); built++; }
        catch (e) { failed++; profiles.set(k, { profile: null, gap: `The formation profile could not be built: ${e instanceof Error ? e.message : String(e)}` }); }
        await yieldToEventLoop();
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, o.concurrency ?? 4) }, worker));
  }
  const assessed = new Map<string, ScreenedCandidate[]>();
  for (const k of keys) {
    const cs = bySubject.get(k)!, p = profiles.get(k) ?? { profile: null, gap: null };
    assessed.set(k, cs.map(c => assess(c, p.profile, p.gap, { cost: o.cost, basinOf: o.basinOf, radiusMiles: o.radiusMiles ?? radiusMiles }, cs.filter(x => x !== c))));
  }
  return { assessed, built, failed };
}

/** Rank every assessed candidate (in stage 0's subject order) and state what limited the screen. */
export function finishStage1(bySubject: Map<string, Stage0Candidate[]>, assessedBySubject: Map<string, ScreenedCandidate[]>, totals: { built: number; failed: number }, o: Pick<Stage1Options, "profile" | "cost">, runtimeMs: number): Stage1Result {
  const limitations: string[] = [];
  if (!o.profile) limitations.push("Formation profiles are not wired on this deployment: rock tiers rest on stage 0's screening facts, so no candidate reaches R1 or R2.");
  else if (totals.failed) limitations.push(`${totals.failed} of ${bySubject.size} formation profiles could not be built; those candidates rest on stage 0's screening facts.`);
  if (!o.cost) limitations.push("Development-cost references are not wired on this deployment: cost tiers are not set.");
  const assessed = [...bySubject.keys()].flatMap(k => assessedBySubject.get(k) ?? []);
  const candidates = rankCandidates(assessed);
  const counts = { supported_opportunity: 0, research_lead: 0, rejected: 0 } as Record<CandidateClass, number>;
  for (const c of candidates) counts[c.classification]++;
  return { version: "discovery-stage1-v1", candidates, counts, profiles: { built: totals.built, failed: totals.failed, notWired: !o.profile }, limitations, runtimeMs };
}

/** Profile every subject once, assess every candidate, rank. */
export async function runStage1(s0: Pick<Stage0Result, "candidates" | "radiusMiles">, o: Stage1Options): Promise<Stage1Result> {
  const t0 = Date.now();
  const bySubject = stage1Subjects(s0.candidates);
  const r = await screenSubjects(spatialOrder([...bySubject.keys()], bySubject), bySubject, o, s0.radiusMiles);
  return finishStage1(bySubject, r.assessed, r, o, Date.now() - t0);
}
