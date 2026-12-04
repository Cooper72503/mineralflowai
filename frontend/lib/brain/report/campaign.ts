/**
 * The Discovery Campaign Report: one campaign's request as parsed, what each stage found, profiled and rejected and
 * why, the candidates ranked rock first, and for each candidate what was discovered, rejected, calculated and could not
 * be established, with links to the individual opportunity reports (opportunity.ts) of the deeply investigated ones.
 *
 * It reads only the stored campaign row, its candidate rows (candidate_json) and the linked investigations' stored
 * results; it adds no facts and recomputes no ranking (stage 3's stored rank is the ranking). Every candidate is
 * described through opportunityStanding, so a candidate without measured rock is never more than a research lead.
 * Browser-safe and JSON-serializable: the website and the PDF render the same model.
 */
import type { CampaignSpec, CandidateClass, EvidenceClass } from "../../intelligence/contracts";
import type { ScreenedCandidate } from "../../intelligence/discovery/stage1";
import { describeArea } from "../../intelligence/discovery/parse";
import { OPPORTUNITY_LABEL } from "../../intelligence/discovery/vocab";
import type { InvestigationInput } from "./model";
import { BASIS_LABEL, BASIS_NOTE, buildOpportunityReport, CLASS_LABEL, COST_LABEL, ECONOMICS_LABEL, ROCK_LABEL, subjectLabel, type Standing, type Statement } from "./opportunity";

export interface Stage0Summary { area: string; counties?: { screened: string[]; offsetsOnly: string[] }; radiusMiles?: number; hits: Record<string, number>; profiled: number; beyondCeiling: number; examined: Record<string, number>; limitations: string[]; datasets: { name: string; asOf: string | null }[]; runtimeMs?: number }
export interface Stage1Summary { counts: Record<string, number>; assessed: number; kept: number; profiles?: { built: number; failed: number; notWired: boolean }; limitations: string[]; runtimeMs?: number }
export interface CampaignReportInput {
  campaign: { id: string; query: string; spec: CampaignSpec; status: string; phase: string; stage: string; stage0: Stage0Summary | null; stage1: Stage1Summary | null; deepPlanned: number; deepDone: number; notes: string[]; errorSummary: string | null; createdAt: string; finishedAt: string | null };
  candidates: { id: string; rank: number; classification: string; deepStatus: string; investigationId: string | null; data: ScreenedCandidate }[];
  /** The linked investigations, with their stored results when they finished (owner-only reads). */
  investigations: { id: string; title: string; status: string; outcome: string | null; errorSummary?: string | null; input: InvestigationInput | null }[];
  preparedAt?: string;
}

export type CampaignSectionKey = "request" | "stages" | "ranking" | "supported" | "leads" | "rejected" | "candidates" | "methods" | "gaps" | "references";
const SECTION_TITLES: [CampaignSectionKey, string][] = [
  ["request", "Request and area"], ["stages", "What each stage found"], ["ranking", "Candidates ranked rock first"], ["supported", "Supported opportunities"], ["leads", "Research leads"],
  ["rejected", "Rejected candidates"], ["candidates", "Candidate findings"], ["methods", "Methods"], ["gaps", "Data gaps and limitations"], ["references", "Evidence references"],
];

export interface RankRow {
  id: string; rank: number; subject: string; formation: string | null; opportunity: string; standing: Standing;
  rock: string; cost: string; costEstimate: string | null; economics: string; upside: number; evidence: EvidenceClass[];
  deep: string; reportHref: string | null; pdfHref: string | null;
}
export interface CandidateFinding {
  id: string; rank: number; title: string; subject: string; standing: Standing;
  discovered: Statement[]; rejected: Statement[]; calculated: Statement[]; notEstablished: Statement[];
  investigation: { id: string; title: string; status: string; recommendation: string | null } | null;
  reportHref: string | null; pdfHref: string | null;
}
export interface CampaignReport {
  id: string; title: string; subtitle: string; preparedAt: string;
  status: { label: string; stage: string; complete: boolean; statement: string };
  request: { query: string; rows: { label: string; value: string }[]; notUnderstood: string[]; area: string };
  stages: { title: string; status: "complete" | "in_progress" | "not_reached" | "stopped"; lines: string[] }[];
  counts: { hits: number | null; profiled: number | null; beyondCeiling: number | null; assessed: number | null; kept: number; supported: number; leads: number; rejected: number; deepPlanned: number; deepDone: number };
  rejection: { reason: string; candidates: number }[];
  ranking: RankRow[];
  groups: Record<CandidateClass, { note: string; items: { id: string; rank: number; title: string; subject: string; reasons: string[]; reportHref: string | null }[] }>;
  candidates: CandidateFinding[];
  methods: string[];
  evidenceLegend: { label: string; note: string }[];
  gaps: string[]; limitations: string[]; notes: string[];
  references: { label: string; detail: string; href?: string }[];
  sections: { key: CampaignSectionKey; n: string; title: string }[];
  provenance: string;
}

const STATUS_LABEL: Record<string, string> = { queued: "Queued", running: "In progress", waiting: "In progress", complete: "Complete", failed: "Stopped" };
const DEEP_LABEL: Record<string, string> = { none: "Not investigated", queued: "Investigation queued", running: "Investigation running", complete: "Investigated", failed: "Investigation ended without a finding" };
const REC_LABEL: Record<string, string> = { pursue: "Pursue", investigate_further: "Investigate further", reject: "Reject", not_applicable: "Research finding" };
const HYDROCARBON: Record<string, string> = { oil: "Oil", gas: "Gas", either: "Oil or gas" };
const REJECTIONS: [RegExp, string][] = [
  [/already completed in/i, "The well is already completed in the formation"],
  [/short of|not reached/i, "The well does not reach the formation"],
  [/net pay measured at the subject is zero/i, "Net pay measured at the subject is zero"],
  [/disposal or injection/i, "The formation takes injected water near the well"],
  [/recommends rejecting/i, "The deep investigation recommends rejecting it"],
  [/no rock or hydrocarbon evidence/i, "No rock or hydrocarbon evidence for the formation"],
];
const n = (v: number) => v.toLocaleString("en-US");
const plural = (k: number, one: string, many = `${one}s`) => `${n(k)} ${k === 1 ? one : many}`;

export const opportunityHref = (campaignId: string, candidateId: string) => `/mineral-finder/campaigns/${campaignId}/candidates/${candidateId}`;
export const opportunityPdfHref = (campaignId: string, candidateId: string) => `/api/discovery/campaigns/${campaignId}/candidates/${candidateId}/report`;

export function buildCampaignReport(i: CampaignReportInput): CampaignReport {
  const C = i.campaign, spec = C.spec, s0 = C.stage0, s1 = C.stage1;
  const invs = new Map(i.investigations.map(x => [x.id, x]));
  const complete = C.status === "complete", failed = C.status === "failed";
  const ranked = [...i.candidates].sort((a, b) => a.rank - b.rank);

  // Every candidate through the opportunity report: its standing, its topics and what could not be established.
  const ops = ranked.map(k => {
    const inv = k.investigationId ? invs.get(k.investigationId) ?? null : null;
    const op = buildOpportunityReport({ campaign: { id: C.id, query: C.query, spec }, candidate: { id: k.id, rank: k.rank, classification: k.classification, deepStatus: k.deepStatus, investigationId: k.investigationId, data: k.data },
      investigation: inv ? { id: inv.id, title: inv.title, status: inv.status, outcome: inv.outcome, errorSummary: inv.errorSummary, input: inv.input } : k.investigationId ? { id: k.investigationId, title: "Deep investigation", status: k.deepStatus === "queued" || k.deepStatus === "running" ? k.deepStatus : "unavailable", outcome: null, input: null } : null, preparedAt: i.preparedAt });
    const investigated = !!k.investigationId;
    return { k, op, inv, reportHref: investigated ? opportunityHref(C.id, k.id) : null, pdfHref: investigated ? opportunityPdfHref(C.id, k.id) : null };
  });

  const ranking: RankRow[] = ops.map(({ k, op, inv, reportHref, pdfHref }) => {
    const a = k.data.assessment, est = a?.cost.estimateUsd;
    return { id: k.id, rank: k.rank, subject: op.candidate.subject, formation: op.candidate.formation, opportunity: op.candidate.opportunity, standing: op.standing,
      rock: a ? ROCK_LABEL[a.rock.tier] ?? a.rock.tier : "Not assessed", cost: a ? COST_LABEL[a.cost.tier] ?? a.cost.tier : "Not assessed",
      costEstimate: est && est.value ? `${usd(est.value.low)}${est.value.high !== est.value.low ? `–${usd(est.value.high)}` : ""} (published reference)` : null,
      economics: a ? ECONOMICS_LABEL[a.economics.status] ?? a.economics.status : "Not assessed", upside: a?.upside.notes.length ?? 0,
      evidence: op.evidenceClasses, deep: inv?.input?.result?.finding?.recommendation ? `${DEEP_LABEL[k.deepStatus] ?? k.deepStatus}: ${REC_LABEL[inv.input.result.finding.recommendation] ?? inv.input.result.finding.recommendation}` : DEEP_LABEL[k.deepStatus] ?? k.deepStatus,
      reportHref, pdfHref };
  });

  const count = (c: CandidateClass) => ops.filter(x => x.op.standing.classification === c).length;
  const groupNote: Record<CandidateClass, string> = {
    supported_opportunity: "Rock measured on the subject or on offsets in the formation (R1/R2), hydrocarbon evidence in the formation, and nothing found against it. Screening results, not reserves estimates or appraisals.",
    research_lead: "Worth research; the rock evidence does not yet make them targets. Each names the test that would decide it.",
    rejected: "A fact was found against each, or there is no rock or hydrocarbon evidence. Rejected candidates are not investigated further.",
  };
  const groups = Object.fromEntries((["supported_opportunity", "research_lead", "rejected"] as CandidateClass[]).map(c => [c, {
    note: groupNote[c],
    items: ops.filter(x => x.op.standing.classification === c).map(({ k, op, reportHref }) => ({ id: k.id, rank: k.rank, title: op.title, subject: op.candidate.subject, reportHref,
      reasons: [...(op.standing.adjusted ? [op.standing.adjusted] : []), ...(c === "rejected" ? (k.data.against?.length ? k.data.against : [op.standing.statement]) : (k.data.reasons ?? []))] })),
  }])) as CampaignReport["groups"];

  // Why candidates were rejected, by reason (a candidate counts once per reason).
  const rejectedOps = ops.filter(x => x.op.standing.classification === "rejected");
  const reasonCounts = new Map<string, number>();
  for (const { k, op } of rejectedOps) {
    const texts = k.data.against?.length ? k.data.against : [op.standing.statement, ...(k.data.reasons ?? [])];
    const cats = new Set(texts.map(t => REJECTIONS.find(([re]) => re.test(t))?.[1] ?? "Other facts found against it (stated per candidate)"));
    for (const r of cats) reasonCounts.set(r, (reasonCounts.get(r) ?? 0) + 1);
  }
  const rejection = [...reasonCounts.entries()].map(([reason, candidates]) => ({ reason, candidates })).sort((a, b) => b.candidates - a.candidates || a.reason.localeCompare(b.reason));

  // Per candidate: discovered, rejected, calculated, not established.
  const candidates: CandidateFinding[] = ops.map(({ k, op, inv, reportHref, pdfHref }) => {
    const a = k.data.assessment;
    const discovered = [...op.screening.basis, ...(a ? [{ text: `${ROCK_LABEL[a.rock.tier] ?? a.rock.tier}: ${a.rock.basis}`, basis: op.assessment[0]?.statements.flatMap(s => s.basis).filter((b, j, all) => all.indexOf(b) === j) ?? [], refs: [] }] : [])]
      .map(s => (s.basis.length ? s : { ...s, basis: ["screening" as const] }));
    const rejected = op.standing.classification === "rejected" ? (op.screening.against.length ? op.screening.against : [{ text: op.standing.statement, basis: ["screening" as const], refs: [] }]) : op.screening.against;
    const seen = new Set<string>();
    const calculated = [...op.assessment.filter(x => x.factor === "Development cost").flatMap(x => x.statements.filter(s => !s.basis.includes("record"))), ...op.topics.flatMap(t => t.statements.filter(s => s.basis.length === 1 && s.basis[0] === "calculated"))]
      .filter(s => (seen.has(s.text) ? false : (seen.add(s.text), true))).slice(0, 14);
    // Topics not established, with identical reasons (typically "no deep investigation") stated once.
    const byReason = new Map<string, string[]>();
    for (const t of op.topics.filter(t => t.status !== "established")) { const r = t.reason ?? "No reason recorded."; byReason.set(r, [...(byReason.get(r) ?? []), `${t.title}${t.status === "partial" ? " (partly)" : ""}`]); }
    const notEstablished: Statement[] = [...byReason.entries()].map(([r, titles]) => ({ text: `${titles.join("; ")}: ${r}`, basis: ["record"], refs: [] }));
    const rec = inv?.input?.result?.finding?.recommendation;
    return { id: k.id, rank: k.rank, title: op.title, subject: op.candidate.subject, standing: op.standing, discovered, rejected, calculated, notEstablished,
      investigation: k.investigationId ? { id: k.investigationId, title: inv?.title ?? "Deep investigation", status: op.investigation?.statusText ?? DEEP_LABEL[k.deepStatus] ?? k.deepStatus, recommendation: rec ? REC_LABEL[rec] ?? rec : null } : null,
      reportHref, pdfHref };
  });

  // Stages.
  const PHASES = ["screen", "deep", "rank", "done"], reached = (p: string) => PHASES.indexOf(C.phase) > PHASES.indexOf(p) || complete;
  const types = spec.opportunityTypes;
  const hitsTotal = s0 ? Object.entries(s0.hits).filter(([t]) => types.includes(t as never)).reduce((s, [, v]) => s + v, 0) : null;
  const running = C.status === "running" || C.status === "waiting";
  const stageStatus = (done: boolean, active: boolean): CampaignReport["stages"][number]["status"] => (done ? "complete" : failed ? "stopped" : active && running ? "in_progress" : "not_reached");
  const investigatedOps = ops.filter(x => x.k.investigationId);
  const stages: CampaignReport["stages"] = [
    { title: "Stage 0 · Candidates from TRRC bulk records", status: stageStatus(!!s0, C.phase === "screen" && !s0),
      lines: s0 ? [
        `Area screened: ${s0.area}.${s0.counties?.screened.length ? ` Counties screened: ${s0.counties.screened.join(", ")}.` : ""}${s0.counties?.offsetsOnly.length ? ` Read for offsets only: ${s0.counties.offsetsOnly.join(", ")}.` : ""}`,
        ...(s0.radiusMiles ? [`Offset evidence within ${s0.radiusMiles} mi of each subject.`] : []),
        ...types.map(t => `${OPPORTUNITY_LABEL[t]}: ${plural(s0.hits[t] ?? 0, "hit")}.`),
        `${plural(hitsTotal ?? 0, "hit")} in all; ${n(s0.profiled)} carried to stage 1${s0.beyondCeiling ? `; ${n(s0.beyondCeiling)} not profiled because of the profiling ceiling` : ""}.`,
        ...Object.entries(s0.examined).map(([k2, v]) => `Examined: ${n(v)} ${k2}.`),
      ] : [failed ? "Stage 0 did not complete." : "Stage 0 has not run yet."] },
    { title: "Stage 1 · Rock-first screen", status: stageStatus(!!s1, !!s0 && !s1),
      lines: s1 ? [
        `${plural(s1.assessed, "candidate")} assessed rock first; ${n(s1.kept)} kept (the request's limit is ${n(spec.limits.candidates)}).`,
        `At stage 1: ${n(s1.counts.supported_opportunity ?? 0)} supported, ${n(s1.counts.research_lead ?? 0)} research leads, ${n(s1.counts.rejected ?? 0)} rejected.`,
        ...(s1.profiles ? [s1.profiles.notWired ? "Formation profiles were not wired on this deployment: rock tiers rest on stage 0's screening facts." : `${plural(s1.profiles.built, "formation profile")} built${s1.profiles.failed ? `; ${n(s1.profiles.failed)} could not be built` : ""}.`] : []),
      ] : [failed ? "Stage 1 did not complete." : "Stage 1 has not run yet."] },
    { title: "Stage 2 · Deep investigations", status: C.deepPlanned === 0 ? stageStatus(!!s1, false) : stageStatus(reached("deep"), C.phase === "deep"),
      lines: C.deepPlanned === 0 ? ["No deep investigations were planned for this campaign; the ranking rests on stages 0 and 1."]
        : [`${n(C.deepDone)} of ${n(C.deepPlanned)} planned deep investigations finished.`, ...investigatedOps.map(({ k, op }) => `Rank ${k.rank}, ${op.candidate.subject}${op.candidate.formation ? `, ${op.candidate.formation}` : ""}: ${op.investigation?.statusText ?? k.deepStatus}${op.investigation?.recommendation ? `; recommends ${op.investigation.recommendation.label.toLowerCase()}` : ""}.`)] },
    { title: "Stage 3 · Final ranking", status: stageStatus(C.phase === "done" || complete, C.phase === "rank"),
      lines: C.phase === "done" || complete ? [`${plural(ranked.length, "candidate")} ranked: ${n(count("supported_opportunity"))} supported, ${n(count("research_lead"))} research leads, ${n(count("rejected"))} rejected.`] : ["Not reached: the ranking below is the current one and will change."] },
  ];

  const rows: CampaignReport["request"]["rows"] = [
    { label: "Area", value: describeArea(spec.area) },
    { label: "Opportunity types", value: types.map(t => OPPORTUNITY_LABEL[t]).join(", ") },
    { label: "Formations", value: spec.formations.length ? spec.formations.join(", ") : "Any formation" },
    { label: "Well status", value: spec.wellStatuses.length ? spec.wellStatuses.map(s => s.replace("_", "-")).join(", ") : "Any" },
    { label: "Hydrocarbon", value: HYDROCARBON[spec.hydrocarbon] ?? spec.hydrocarbon },
    ...(spec.conventional ? [{ label: "Conventional", value: "Vertical wellbores and vertical offset completions only" }] : []),
    ...(spec.radiusMiles ? [{ label: "Offset radius", value: `${spec.radiusMiles} mi` }] : []),
    { label: "Limits", value: `${n(spec.limits.candidates)} candidates; ${plural(spec.limits.deepInvestigations, "deep investigation")}` },
  ];

  const statement = complete ? `Complete. ${plural(ranked.length, "candidate")} ranked; ${plural(investigatedOps.length, "deep investigation")}.`
    : failed ? `The campaign stopped${C.errorSummary ? `: ${C.errorSummary}` : ""}. The stages it completed are reported as they stand.`
      : C.status === "queued" ? "Queued: no stage has run yet. This report states the request as parsed; nothing has been screened."
        : `In progress (${C.stage}). The counts and ranking below are as of preparation and will change.`;

  // References: datasets, investigations, and the screening sources behind the assessments, by dataset.
  const bySet = new Map<string, Set<string>>();
  for (const { k } of ops) for (const p of [...(k.data.assessment?.rock.evidence ?? []), ...(k.data.assessment?.cost.estimateUsd.value ? [(k.data.assessment.cost.estimateUsd as { provenance: { class: EvidenceClass; sources: { dataset: string; ref: string }[] } }).provenance] : [])])
    for (const s of p.sources) { const key = `${s.dataset}|${p.class}`; bySet.set(key, (bySet.get(key) ?? new Set()).add(s.ref)); }
  const references: CampaignReport["references"] = [
    ...(s0?.datasets ?? []).map(d => ({ label: d.name, detail: d.asOf ? `Dataset, as of ${d.asOf}` : "Dataset" })),
    ...investigatedOps.map(({ k, op, reportHref }) => ({ label: `Deep investigation ${k.investigationId!.slice(0, 8)} · ${op.candidate.subject}${op.candidate.formation ? `, ${op.candidate.formation}` : ""}`, detail: `${op.investigation?.statusText ?? k.deepStatus}${op.base ? `; ${op.base.sources.length} evidence items, listed in its opportunity report` : ""}`, ...(reportHref ? { href: reportHref } : {}) })),
    ...[...bySet.entries()].map(([key, refs]) => { const [dataset, cls] = key.split("|"); return { label: dataset, detail: `${BASIS_LABEL[cls as EvidenceClass] ?? cls} · cited by ${plural(refs.size, "screening record")}` }; }),
  ];

  const gaps = [
    ...(s0 ? [] : ["Stage 0 has not produced candidates yet."]),
    ...(s1?.profiles?.notWired ? ["Formation profiles were not available to stage 1; no candidate could reach R1 or R2 before a deep investigation."] : []),
    ...(ranked.length && !investigatedOps.length ? ["No candidate was investigated in depth: every finding below rests on the screen and the rock-first assessment."] : []),
    ...(investigatedOps.length ? [`${plural(ranked.length - investigatedOps.length, "candidate")} ${ranked.length - investigatedOps.length === 1 ? "was" : "were"} not investigated in depth; ${ranked.length - investigatedOps.length === 1 ? "its findings rest" : "their findings rest"} on the screen and the rock-first assessment.`] : []),
    ...(ops.some(x => x.k.data.assessment?.economics.status !== "assessed") ? [`Economics could not be assessed at screening for ${plural(ops.filter(x => x.k.data.assessment?.economics.status !== "assessed").length, "candidate")}: a remaining-volume estimate, a cited cost and an economics run are needed.`] : []),
  ];
  const sections = SECTION_TITLES.map(([key, title], k) => ({ key, n: String(k + 1).padStart(2, "0"), title }));
  return {
    id: C.id, title: "Discovery Campaign Report", subtitle: `${describeArea(spec.area)} · ${types.map(t => OPPORTUNITY_LABEL[t]).join(", ")}`,
    preparedAt: i.preparedAt ?? C.finishedAt ?? new Date().toISOString(),
    status: { label: STATUS_LABEL[C.status] ?? C.status, stage: C.stage, complete, statement },
    request: { query: C.query, rows, notUnderstood: spec.notUnderstood ?? [], area: describeArea(spec.area) },
    stages,
    counts: { hits: hitsTotal, profiled: s0?.profiled ?? null, beyondCeiling: s0?.beyondCeiling ?? null, assessed: s1?.assessed ?? null, kept: ranked.length, supported: count("supported_opportunity"), leads: count("research_lead"), rejected: count("rejected"), deepPlanned: C.deepPlanned, deepDone: C.deepDone },
    rejection, ranking, groups, candidates,
    methods: [
      "Stage 0 finds candidates deterministically from MineralFlow's TRRC bulk store (filed completions, formation tops, perforations, tests, field tables) and the published studies it holds. It queries no TRRC online system and calls no model. Each candidate records the rule it met and its inputs: its screening basis, which is context to verify, not evidence.",
      "Stage 1 builds a formation profile per subject where profiles are available and assesses each candidate rock first: rock quality (R1 measured on the subject interval; R2 measured in the formation on offsets within the screening radius; R3 hydrocarbons demonstrated without rock measurements; R4 published regional or analog properties only; R5 none), then development cost (C1 recomplete an open wellbore; C2 re-enter a plugged wellbore; C3 a new vertical well; C4 a new horizontal well), then economics, then upside.",
      "A supported opportunity has rock measured on the subject or on offsets in the formation (R1/R2), hydrocarbon evidence in the formation, and nothing found against it. A research lead is worth research, but its rock evidence does not make it a target. A rejected candidate has a fact against it, or no rock or hydrocarbon evidence. A candidate without measured rock is never described as more than a research lead.",
      "The ranking is strictly in order: class, then rock tier, then cost tier, then economics status, then upside. There is no weighted score. Age, wellbore status and distance to offsets find candidates; they do not rank them.",
      "Stage 2 investigates the best-ranked candidates that are not rejected, one at a time, as ordinary deep investigations under their own evidence gates; the screening is passed to them as context to verify, never as evidence. Stage 3 updates each candidate from its investigation (a log evaluation of the formation on the subject raises the rock tier; a recommendation to reject rejects it) and ranks again.",
      "Dollar figures appear only from cited development-cost references whose activity, basin and depth apply; otherwise the cost tier is stated without a figure. Economics are screening calculations under stated assumptions, not appraisals; no figure in this report is a reserves estimate.",
    ],
    evidenceLegend: (["measured", "calculated", "published_regional", "offset_analog", "hypothesis", "screening", "record"] as const).map(b => ({ label: BASIS_LABEL[b], note: BASIS_NOTE[b] })),
    gaps, limitations: [...(s0?.limitations ?? []), ...(s1?.limitations ?? [])], notes: [...C.notes, ...(C.errorSummary ? [C.errorSummary] : [])],
    references, sections,
    provenance: `Prepared by MineralFlow from discovery campaign ${C.id.slice(0, 8)}: the request as stored, the stage summaries, ${plural(ranked.length, "candidate record")} and ${plural(investigatedOps.length, "linked deep investigation")}. The report adds no facts and recomputes no ranking. A screening report, not a reserves report, an appraisal or a title opinion. Professional review is required before any decision.`,
  };
}
const usd = (v: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(v);
