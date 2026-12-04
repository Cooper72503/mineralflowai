/**
 * Synthetic discovery campaign for the opportunity and campaign report tests: four candidates (one supported after a
 * deep investigation, one research lead, one candidate stored as supported without measured rock, one rejected), the
 * investigation fixture of fixture.ts, and the stage summaries the worker stores. Every value is synthetic test data
 * (API numbers in the unused county code 999, generic field names); none describes a real well, lease or reservoir.
 */
import type { CampaignSpec, Provenance, SubjectFormationProfile } from "../../../intelligence/contracts";
import type { ScreenedCandidate } from "../../../intelligence/discovery/stage1";
import type { CampaignReportInput } from "../campaign";
import type { InvestigationInput } from "../model";
import { fixtureInvestigation, partialInvestigation, SUBJECT } from "./fixture";

export const CAMPAIGN_ID = "11111111-1111-4111-8111-111111111111";
export const SPEC: CampaignSpec = {
  query: "Find bypassed San Andres pay within this geographic area, conventional only, frobnicate",
  area: { kind: "circle", lat: 32.7, lng: -102.6, radiusMiles: 3 }, formations: ["San Andres"], opportunityTypes: ["bypassed_pay", "untested_formation"], wellStatuses: [], hydrocarbon: "oil",
  notUnderstood: ["frobnicate"], limits: { candidates: 25, deepInvestigations: 2, budgetUsd: 10 }, conventional: true, radiusMiles: 2,
};
const screen = (ref: string, cls: Provenance["class"], note: string): Provenance => ({ class: cls, sources: [{ dataset: "TRRC bulk store (stage-0 screen)", ref }], note });

const PROFILE: SubjectFormationProfile = {
  subject: { kind: "well", api10: SUBJECT }, wells: [{ api10: SUBJECT, status: "oil", tdFt: 5200, lat: 32.7, lng: -102.6 }],
  formations: [{
    formation: "San Andres",
    penetration: { status: "penetrated", basis: "Filed top 4,875 ft above total depth 5,200 ft.", provenance: { class: "measured", sources: [{ dataset: "TRRC completion filings (synthetic)", ref: SUBJECT }] } },
    topTvdFt: { value: 4875, provenance: { class: "measured", sources: [{ dataset: "TRRC completion filings (synthetic)", ref: SUBJECT }] } },
    baseTvdFt: { value: null, reason: "No deeper top is filed." }, thicknessFt: { value: null, reason: "No base pick." },
    subseaTopFt: { value: -1470, provenance: { class: "calculated", sources: [{ dataset: "elevation minus filed top", ref: SUBJECT }] } },
    completion: { status: "partly_completed", intervals: [{ fromFt: 4950, toFt: 4990, result: "35 bbl/d oil on test" }], provenance: { class: "measured", sources: [{ dataset: "TRRC completion filings (synthetic)", ref: SUBJECT }] } },
    hydrocarbons: [{ kind: "potential_test", where: { api10: "4299900004", distanceMiles: 0.5 }, detail: "65 bbl/d oil from 4,940–5,000 ft", provenance: { class: "offset_analog", sources: [{ dataset: "TRRC completion filings (synthetic)", ref: "4299900004" }] } }],
    reservoirQuality: { value: null, reason: "No core analysis or published study for this formation is held." },
    offsetProduction: { value: { fields: [{ name: "FIXTURE (SAN ANDRES)", cumulativeOilBbl: 25_000_000 }], summary: "FIXTURE (SAN ANDRES) field, 25,000,000 bbl cumulative (synthetic)." }, provenance: { class: "offset_analog", sources: [{ dataset: "TRRC field tables (synthetic)", ref: "99999001" }] } },
    structure: { value: { residualFt: 6, position: "within_uncertainty", uncertaintyFt: 40 }, provenance: { class: "calculated", sources: [{ dataset: "formation surface (synthetic)", ref: "San Andres" }] } },
    continuity: { value: null, reason: "Not computed in the fixture." }, depletion: { value: null, reason: "Not computed in the fixture." },
    remainingPotential: { value: null, reason: "Remaining potential is never estimated by the profile." },
    hypotheses: [{ statement: "A lower San Andres bench is oil-bearing.", tests: "A log through 5,000–5,080 ft." }],
  }],
  gaps: ["No deviation survey is held for the subject."], builtAt: "2026-12-01T00:00:00Z", datasets: [{ name: "TRRC bulk store (synthetic)", asOf: "2026-11-01" }],
};

function candidate(over: Partial<ScreenedCandidate> & Pick<ScreenedCandidate, "id" | "subject" | "formation" | "opportunityType">): ScreenedCandidate {
  return {
    screeningBasis: [`Well penetrated the ${over.formation} (filed top) and was never completed in it; the formation produces within 2 mi.`], profile: null,
    assessment: { rock: { tier: "R3_hydrocarbons_no_rock", basis: "Hydrocarbons demonstrated in the formation, rock not measured: offset tests.", evidence: [screen(over.id, "offset_analog", "Measured on offsets, carried to the subject")] },
      cost: { tier: "C1_recomplete_open_wellbore", basis: "Activity: recomplete the open wellbore to about 4,900 ft. Sub-basin not established from evidence.", estimateUsd: { value: null, reason: "Tier only: no reference applies (basin not established)." } },
      economics: { status: "not_assessable", basis: "Not assessable at screening: missing a remaining-volume estimate from evidence-based inputs; a cited development cost; a deep investigation's economics run (price deck, operating cost, decline).", summary: null },
      upside: { notes: [] } },
    classification: "research_lead", reasons: ["Rock not measured (R3): the next test is a log evaluation of the interval or of offsets in it."], investigationId: null, rank: 1, cautions: [], against: [],
    hydrocarbons: true, evidenceClasses: ["offset_analog"], activity: "recompletion", ...over,
  };
}

export function campaignInput(): CampaignReportInput {
  const inv = fixtureInvestigation(), lead = partialInvestigation();
  const leadInv: InvestigationInput = { ...lead, id: "22222222-2222-4222-8222-222222222222", title: "Synthetic lead investigation", request: { api10: "4299900008" },
    result: { ...lead.result, finding: { ...lead.result.finding!, recommendation: "pursue", recommendationReasoning: "Offsets tested oil.", nextSteps: ["Run a log."] } } };
  const supported = candidate({ id: `bypassed_pay|${SUBJECT}|San Andres`, subject: { kind: "well", api10: SUBJECT }, formation: "San Andres", opportunityType: "bypassed_pay", rank: 1, profile: PROFILE,
    assessment: { ...candidate({ id: "x", subject: { kind: "well", api10: SUBJECT }, formation: "San Andres", opportunityType: "bypassed_pay" }).assessment!,
      rock: { tier: "R1_measured_subject", basis: "Rock measured on the subject interval: log evaluation in deep investigation 00000000 (San Andres 4,880–5,080 ft).", evidence: [{ class: "calculated", sources: [{ dataset: `Brain investigation ${inv.id}`, ref: "E14" }], note: "San Andres 4,880–5,080 ft" }, screen("sp", "offset_analog", "Measured on offsets, carried to the subject")] },
      upside: { notes: ["Also screened on this subject: Glorieta (untested formation).", "Hypothesis: A lower San Andres bench is oil-bearing. (test: A log through 5,000–5,080 ft.)"] } },
    classification: "supported_opportunity", reasons: ["Rock measured on the subject interval: log evaluation.", "Hydrocarbon evidence in the formation and nothing found against it."], investigationId: inv.id, evidenceClasses: ["calculated", "offset_analog", "hypothesis"] });
  const lead2 = candidate({ id: "untested_formation|4299900006|Glorieta", subject: { kind: "well", api10: "4299900006" }, formation: "Glorieta", opportunityType: "untested_formation", rank: 2 });
  // Stored as supported although its rock is not measured: the reports must describe it as a research lead.
  const overclaimed = candidate({ id: "bypassed_pay|4299900008|San Andres", subject: { kind: "well", api10: "4299900008" }, formation: "San Andres", opportunityType: "bypassed_pay", rank: 3, classification: "supported_opportunity", investigationId: leadInv.id });
  const rejected = candidate({ id: "bypassed_pay|4299900007|San Andres", subject: { kind: "well", api10: "4299900007" }, formation: "San Andres", opportunityType: "bypassed_pay", rank: 4, classification: "rejected",
    against: ["The formation profile finds the well already completed in San Andres (4,950–4,990 ft)."], reasons: ["The formation profile finds the well already completed in San Andres (4,950–4,990 ft)."], hydrocarbons: true });
  const row = (x: ScreenedCandidate, id: string, deepStatus: string) => ({ id, rank: x.rank, classification: x.classification, deepStatus, investigationId: x.investigationId, data: x });
  return {
    campaign: { id: CAMPAIGN_ID, query: SPEC.query, spec: SPEC, status: "complete", phase: "done", stage: "Complete: 1 supported, 2 research leads, 1 rejected; 2 deep investigations.",
      stage0: { area: "3 mile circle around 32.7000, -102.6000", counties: { screened: ["county 999 (synthetic)"], offsetsOnly: [] }, radiusMiles: 2, hits: { bypassed_pay: 3, untested_formation: 1 }, profiled: 4, beyondCeiling: 0,
        examined: { "wells in the area": 120, "wells with filed tops": 80 }, limitations: ["Synthetic limitation: well status is plugged or not plugged only."], datasets: [{ name: "TRRC bulk store (synthetic)", asOf: "2026-11-01" }], runtimeMs: 1200 },
      stage1: { counts: { supported_opportunity: 0, research_lead: 3, rejected: 1 }, assessed: 4, kept: 4, profiles: { built: 4, failed: 0, notWired: false }, limitations: [], runtimeMs: 800 },
      deepPlanned: 2, deepDone: 2, notes: [], errorSummary: null, createdAt: "2026-12-01T00:00:00Z", finishedAt: "2026-12-01T02:00:00Z" },
    candidates: [row(supported, "aaaaaaaa-0000-4000-8000-000000000001", "complete"), row(lead2, "aaaaaaaa-0000-4000-8000-000000000002", "none"), row(overclaimed, "aaaaaaaa-0000-4000-8000-000000000003", "complete"), row(rejected, "aaaaaaaa-0000-4000-8000-000000000004", "none")],
    investigations: [
      { id: inv.id, title: inv.title, status: "complete", outcome: "concluded", input: inv },
      { id: leadInv.id, title: leadInv.title, status: "complete", outcome: "concluded", input: leadInv },
    ],
    preparedAt: "2026-12-01T03:00:00Z",
  };
}

/** A campaign queued a moment ago: no stage has run. */
export function emptyCampaignInput(): CampaignReportInput {
  const i = campaignInput();
  return { campaign: { ...i.campaign, status: "queued", phase: "screen", stage: "Queued for screening", stage0: null, stage1: null, deepDone: 0, finishedAt: null }, candidates: [], investigations: [], preparedAt: i.preparedAt };
}
/** A campaign mid stage 2: candidates ranked, one investigation still running. */
export function partialCampaignInput(): CampaignReportInput {
  const i = campaignInput();
  return { ...i, campaign: { ...i.campaign, status: "waiting", phase: "deep", stage: "Stage 2: deep investigation 2 of 2 running", deepDone: 1, finishedAt: null },
    candidates: i.candidates.map(c => (c.rank === 3 ? { ...c, deepStatus: "running" } : c)), investigations: [i.investigations[0], { ...i.investigations[1], status: "running", outcome: null, input: null }] };
}
