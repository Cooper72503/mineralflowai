/**
 * Discovery campaign orchestration: one step per worker claim (worker/src/campaign-jobs.ts).
 *
 *  screen  stage 0 (candidates) and stage 1 (profiles, rock-first assessment, ranking); the top candidates are stored.
 *          Stage 0's candidates and each batch of stage-1 subjects are saved as they finish (CampaignDb.screen,
 *          migration 051), so a step that is interrupted (a worker restart, a lost lease) resumes after the last
 *          saved batch. Subjects are independent and the ranking is a total order, so a resumed screen ranks the
 *          same candidates exactly as an uninterrupted one
 *  deep    stage 2: deep investigations of the best-ranked candidates that are not rejected, one at a time, as
 *          ordinary Brain investigations owned by the campaign's owner (kinds api, location, field). The screening
 *          is passed as context to verify, never as evidence. A step queues one, then waits for it; it never queues
 *          while the owner has another investigation queued or running, respects the ten-per-day limit, and stops when
 *          the budget ($5 per planned investigation) is spent
 *  rank    stage 3: each candidate updated from its investigation's conclusion and evidence, then ranked again
 *
 * The database is injected (CampaignDb), so the same step runs in the worker and in tests.
 */
import type { CampaignSpec, Provenance, RockTier } from "../contracts";
import { ROCK_ORDER } from "../contracts";
import { fmtApi, OBJECTIVE_MAX, titleFor, type InvestigationRequest } from "../../brain/requests";
import type { StoreRef } from "./area";
import { runStage0, type Stage0Result } from "./stage0";
import { classify, compareCandidates, finishStage1, spatialOrder, stage1Subjects, subjectKey, type BasinOf, type CostModel, type ProfileSubject, type ScreenedCandidate } from "./stage1";
import type { Stage0Candidate } from "./stage0";
import { campaignConfig, type CampaignConfig } from "./config";
import { inlineRunner, type ScreenRunner } from "./screen-runner";
import { OPPORTUNITY_LABEL } from "./vocab";

export const HARD_CAP_USD = 5;
/** Brain claims need at least this much budget left (045: max_usd - cost_usd >= 0.5). */
export const MIN_INVESTIGATION_USD = 0.5;
export const RECHECK_SECONDS = { running: 60, busy: 120 } as const;

export type Phase = "screen" | "deep" | "rank" | "done";
export interface CampaignRow {
  id: string; user_id: string; query: string; spec_json: CampaignSpec;
  phase: Phase; deep_planned: number; budget_usd: number | string; spent_usd: number | string; notes_json: string[];
}
export type DeepStatus = "none" | "queued" | "running" | "complete" | "failed";
export interface CandidateRow {
  id: string; candidate_key: string; rank: number; opportunity_type: string; formation: string | null; classification: string; rock_tier: string; cost_tier: string; economics_status: string;
  subject_json: unknown; candidate_json: ScreenedCandidate; investigation_id: string | null; deep_status: DeepStatus;
}
export interface InvestigationRow { id: string; status: "queued" | "running" | "complete" | "failed"; outcome: string | null; cost_usd: number | string; result_json: Record<string, unknown> | null; error_summary: string | null; title?: string }
export type EnqueueOutcome = { outcome: "queued"; investigationId: string } | { outcome: "busy" } | { outcome: "daily_limit"; retryAt: string | null } | { outcome: "not_operator" };

/** Stage 0's output as stage 1 needs it, saved once stage 0 finishes. */
export interface SavedStage0 { candidates: Stage0Candidate[]; radiusMiles: number; total: number }
/** One batch of stage-1 subjects: their assessed candidates (profiles are not kept, as in the stored rows). */
export interface ScreenBatch { batch: number; subjects: string[]; candidates: ScreenedCandidate[]; built: number; failed: number; runtimeMs: number }
/** Screening progress of the claimed campaign (migration 051). Every write is fenced by the claim. */
export interface ScreenStore {
  load(): Promise<{ stage0: SavedStage0 | null; batches: ScreenBatch[] }>;
  saveStage0(s: SavedStage0): Promise<void>;
  saveBatch(b: ScreenBatch): Promise<void>;
  /** Drop the saved progress once the ranked candidates are stored. */
  clear(): Promise<void>;
}

export interface CampaignDb {
  /** Fenced update of the claimed campaign (throws when the claim is lost). */
  update(patch: Partial<Record<string, unknown>>): Promise<void>;
  insertCandidates(rows: Omit<CandidateRow, "id" | "investigation_id" | "deep_status">[]): Promise<void>;
  candidates(): Promise<CandidateRow[]>;
  updateCandidate(id: string, patch: Partial<CandidateRow>): Promise<void>;
  investigations(ids: string[]): Promise<InvestigationRow[]>;
  enqueueInvestigation(a: { candidateId: string; kind: "api" | "location" | "field"; request: InvestigationRequest; title: string; maxUsd: number }): Promise<EnqueueOutcome>;
  /** Screening progress; without it the screen runs in one step and an interrupted step starts again. */
  screen?: ScreenStore;
}
export interface StepDeps {
  db: CampaignDb;
  store: StoreRef | null;
  profile: ProfileSubject | null;
  cost: CostModel | null;
  /** The Permian sub-basin at a candidate, from published boundaries (wiring.ts); absent leaves cost references unapplied. */
  basinOf?: BasinOf | null;
  /** Deep investigations run on this deployment (the Brain worker is enabled). */
  deepEnabled: boolean;
  now?: () => Date;
  stage0?: typeof runStage0;
  progress?: (stage: string) => Promise<void>;
  /** Resource limits (default: campaignConfig(), from the environment). */
  config?: CampaignConfig;
  /** Where stages 0 and 1 run (default: in this process with profile, cost and basinOf; the worker uses a child process). */
  runner?: ScreenRunner;
}
export type StepResult =
  | { status: "waiting"; stage: string; nextCheck: Date }
  | { status: "complete"; stage: string }
  | { status: "failed"; stage: string; error: string };

const usd = (n: number) => `$${n.toFixed(2)}`;
const num = (v: number | string | null | undefined) => Number(v ?? 0);
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** Run the campaign's current phase (and the next ones, while nothing needs waiting for). */
export async function stepCampaign(c: CampaignRow, d: StepDeps): Promise<StepResult> {
  const now = d.now ?? (() => new Date());
  const notes = [...(c.notes_json ?? [])];
  let phase = c.phase;
  const say = async (stage: string) => { await d.progress?.(stage); };

  if (phase === "screen") {
    if (!d.store) return { status: "failed", stage: "Screening could not start", error: "The TRRC bulk store is not installed on this worker (MINERALFLOW_BULK_DIR)." };
    const cfg = d.config ?? campaignConfig();
    const runner = d.runner ?? inlineRunner({ profile: d.profile, cost: d.cost, basinOf: d.basinOf, stage0: d.stage0, heapBudgetBytes: cfg.heapBudgetBytes });
    const saved = d.db.screen ? await d.db.screen.load() : { stage0: null, batches: [] };
    let s0 = saved.stage0;
    if (!s0) {
      await say("Stage 0: screening the TRRC bulk store for candidates");
      const full = await runner.stage0(c.spec_json, d.store);
      s0 = { candidates: full.candidates, radiusMiles: full.radiusMiles, total: full.candidates.length + full.beyondCeiling };
      await d.db.update({ stage0_json: stage0Summary(full), stage: `Stage 1: profiling ${full.candidates.length} candidates rock first` });
      await d.db.screen?.saveStage0(s0);
    }
    // Stage 1, a batch of subjects at a time; batches saved by an earlier, interrupted step are not run again.
    const bySubject = stage1Subjects(s0.candidates);
    const assessed = new Map<string, ScreenedCandidate[]>();
    const totals = { built: 0, failed: 0 };
    let runtimeMs = 0, nextBatch = 0;
    for (const b of saved.batches) {
      for (const k of b.subjects) assessed.set(k, []);
      for (const x of b.candidates) assessed.get(subjectKey(x.subject))?.push(x);
      totals.built += b.built; totals.failed += b.failed; runtimeMs += b.runtimeMs; nextBatch = Math.max(nextBatch, b.batch + 1);
    }
    const todo = spatialOrder([...bySubject.keys()].filter(k => !assessed.has(k)), bySubject);
    const of = `${s0.candidates.length} of ${s0.total} candidates (${bySubject.size} subjects)`;
    await say(assessed.size ? `Stage 1: resuming after ${assessed.size} of ${bySubject.size} subjects profiled; profiling ${of} rock first` : `Stage 1: profiling ${of} rock first`);
    for (let i = 0; i < todo.length; i += cfg.screenBatch) {
      const t0 = Date.now(), keys = todo.slice(i, i + cfg.screenBatch);
      const r = await runner.screen(d.store, keys, keys.map(k => [k, bySubject.get(k)!]), s0.radiusMiles, cfg.profileConcurrency);
      // Profiles are not stored with the candidates (row() drops them); dropping them here frees them batch by batch.
      const batch: ScreenBatch = { batch: nextBatch++, subjects: keys, candidates: keys.flatMap(k => r.assessed.get(k)!.map(x => ({ ...x, profile: null }))), built: r.built, failed: r.failed, runtimeMs: Date.now() - t0 };
      await d.db.screen?.saveBatch(batch);
      for (const k of keys) assessed.set(k, batch.candidates.filter(x => subjectKey(x.subject) === k));
      totals.built += r.built; totals.failed += r.failed; runtimeMs += batch.runtimeMs;
      if (i + cfg.screenBatch < todo.length) await say(`Stage 1: profiled ${assessed.size} of ${bySubject.size} subjects rock first`);
    }
    const s1 = finishStage1(bySubject, assessed, totals, { profile: d.profile, cost: d.cost }, runtimeMs);
    const kept = s1.candidates.slice(0, c.spec_json.limits.candidates);
    await d.db.insertCandidates(kept.map(x => row(x)));
    const deep = d.deepEnabled ? c.deep_planned : 0;
    if (c.deep_planned > 0 && !d.deepEnabled) notes.push("Deep investigations are not enabled on this deployment; the ranking rests on stages 0 and 1.");
    phase = deep > 0 ? "deep" : "rank";
    await d.db.update({ stage1_json: { counts: s1.counts, assessed: s1.candidates.length, kept: kept.length, profiles: s1.profiles, limitations: s1.limitations, runtimeMs: s1.runtimeMs }, phase, notes_json: notes });
    // Housekeeping only: progress left behind is deleted with the campaign.
    await d.db.screen?.clear().catch(() => undefined);
  }

  if (phase === "deep") {
    const r = await deepStep(c, d, notes, now());
    if (r) return r;
    phase = "rank";
    await d.db.update({ phase, notes_json: notes });
  }

  // Stage 3: rank again on the updated assessments.
  const rows = await d.db.candidates();
  const ranked = [...rows].sort((a, b) => compareCandidates(a.candidate_json, b.candidate_json));
  for (const [i, r] of ranked.entries()) if (r.rank !== i + 1) await d.db.updateCandidate(r.id, { rank: i + 1, candidate_json: { ...r.candidate_json, rank: i + 1 } });
  const n = (k: string) => rows.filter(r => r.classification === k).length;
  const deepDone = rows.filter(r => r.deep_status === "complete" || r.deep_status === "failed").length;
  await d.db.update({ phase: "done", deep_done: deepDone, notes_json: notes });
  return { status: "complete", stage: `Complete: ${n("supported_opportunity")} supported, ${n("research_lead")} research leads, ${n("rejected")} rejected; ${deepDone} deep investigation${deepDone === 1 ? "" : "s"}.` };
}

/** Stage 2. Returns a waiting result, or null when the phase is finished. */
async function deepStep(c: CampaignRow, d: StepDeps, notes: string[], now: Date): Promise<StepResult | null> {
  const later = (s: number) => new Date(now.getTime() + s * 1000);
  const rows = await d.db.candidates();
  const linked = rows.filter(r => r.investigation_id);
  const invs = new Map((linked.length ? await d.db.investigations(linked.map(r => r.investigation_id!)) : []).map(i => [i.id, i]));
  const R = c.spec_json.radiusMiles ?? 2;

  // Update candidates whose investigation finished.
  for (const r of linked) {
    const inv = invs.get(r.investigation_id!);
    if (!inv || r.deep_status === "complete" || r.deep_status === "failed") continue;
    if (inv.status === "queued" || inv.status === "running") { if (r.deep_status !== inv.status) await d.db.updateCandidate(r.id, { deep_status: inv.status }); r.deep_status = inv.status; continue; }
    const updated = applyConclusion(r.candidate_json, inv, R);
    const patch = { deep_status: inv.status, candidate_json: updated, classification: updated.classification, rock_tier: updated.assessment!.rock.tier, cost_tier: updated.assessment!.cost.tier, economics_status: updated.assessment!.economics.status } as Partial<CandidateRow>;
    await d.db.updateCandidate(r.id, patch);
    Object.assign(r, patch);
  }
  const spent = [...invs.values()].reduce((s, i) => s + num(i.cost_usd), 0);
  const done = rows.filter(r => r.deep_status === "complete" || r.deep_status === "failed").length;
  await d.db.update({ spent_usd: Math.round(spent * 1e4) / 1e4, deep_done: done });

  const active = rows.find(r => r.deep_status === "queued" || r.deep_status === "running");
  if (active) return { status: "waiting", stage: `Stage 2: deep investigation ${done + 1} of ${c.deep_planned} ${active.deep_status} (${subjectText(active.candidate_json)})`, nextCheck: later(RECHECK_SECONDS.running) };
  if (done >= c.deep_planned) return null;
  const remaining = num(c.budget_usd) - spent;
  if (remaining < MIN_INVESTIGATION_USD) { notes.push(`Budget reached: ${usd(spent)} of ${usd(num(c.budget_usd))} spent; ${done} of ${c.deep_planned} deep investigations run.`); return null; }

  const next = rows.filter(r => !r.investigation_id && r.classification !== "rejected" && requestFor(r.candidate_json)).sort((a, b) => a.rank - b.rank)[0];
  if (!next) { notes.push(`${done} of ${c.deep_planned} deep investigations run: no further candidate is eligible (rejected candidates are not investigated).`); return null; }
  const req = requestFor(next.candidate_json)!;
  const maxUsd = Math.floor(Math.min(HARD_CAP_USD, remaining) * 100) / 100;
  const q = await d.db.enqueueInvestigation({ candidateId: next.id, kind: req.kind as "api" | "location" | "field", request: req, title: titleFor(req), maxUsd });
  if (q.outcome === "queued") return { status: "waiting", stage: `Stage 2: deep investigation ${done + 1} of ${c.deep_planned} queued (${subjectText(next.candidate_json)}; at most ${usd(maxUsd)})`, nextCheck: later(RECHECK_SECONDS.running) };
  if (q.outcome === "busy") return { status: "waiting", stage: "Stage 2: waiting for an investigation already in progress on this account to finish (one runs at a time)", nextCheck: later(RECHECK_SECONDS.busy) };
  if (q.outcome === "daily_limit") {
    const at = q.retryAt ? new Date(q.retryAt) : later(3600);
    return { status: "waiting", stage: `Stage 2: the daily limit of ten investigations is reached; the next starts after ${at.toISOString().slice(0, 16).replace("T", " ")} UTC`, nextCheck: at };
  }
  notes.push("Deep investigations are not enabled for this account; the ranking rests on stages 0 and 1.");
  return null;
}

function stage0Summary(s0: Stage0Result) {
  const { candidates, ...rest } = s0;
  return { ...rest, profiled: candidates.length };
}

/** A stored candidate row (the profile is not stored; it is rebuilt from the bulk store when needed). */
export function row(x: ScreenedCandidate): Omit<CandidateRow, "id" | "investigation_id" | "deep_status"> {
  const stored = { ...x, profile: null };
  return { candidate_key: x.id, rank: x.rank, opportunity_type: x.opportunityType, formation: x.formation ?? null, classification: x.classification, rock_tier: x.assessment!.rock.tier, cost_tier: x.assessment!.cost.tier, economics_status: x.assessment!.economics.status, subject_json: x.subject, candidate_json: stored };
}

export function subjectText(c: Pick<ScreenedCandidate, "subject" | "formation">): string {
  const s = c.subject;
  const where = s.kind === "well" ? `well ${fmtApi(s.api10)}` : s.kind === "field" ? `${s.fieldName} field` : s.kind === "location" ? `location ${s.lat}, ${s.lng}` : `lease ${s.district}-${s.lease}`;
  return c.formation ? `${where}, ${c.formation}` : where;
}

/**
 * The Brain request for a candidate: an existing request kind with the screening as context to verify, not evidence.
 * Null when the subject cannot be investigated by an existing kind (a field without a county).
 */
export function requestFor(c: ScreenedCandidate): InvestigationRequest | null {
  const what = `${OPPORTUNITY_LABEL[c.opportunityType]}${c.formation ? ` in the ${c.formation}` : ""}`;
  const ask = `Discovery campaign candidate: ${what}. Assess it rock first — the rock quality of ${c.formation ? `the ${c.formation} interval` : "the candidate interval"} (evaluate digital logs with evaluate_log_interval where logs exist), then development cost, then economics, then upside — and recommend pursue, investigate further or reject.`;
  const context = `Screening context to verify, not evidence: ${c.screeningBasis.join(" ")}`;
  const objective = clip(`${ask} ${context}`, OBJECTIVE_MAX);
  const s = c.subject;
  if (s.kind === "well") return { kind: "api", api10: s.api10, objective };
  if (s.kind === "location") return { kind: "location", lat: s.lat, lng: s.lng, radiusMiles: Math.min(5, Math.max(0.1, s.radiusMiles)), objective };
  if (s.kind === "field" && s.county) return { kind: "field", field: s.fieldName.toUpperCase(), county: s.county.toUpperCase(), question: objective };
  return null;
}

interface LedgerEvidence { id: string; tool: string; summary?: string; scope?: { level?: string; subject?: string }; data?: unknown }
interface Component { component: string; status: string; note?: string }

/**
 * Stage 3 for one candidate: what its deep investigation concluded. A log evaluation of the candidate's formation on
 * the subject raises the rock tier to R1 (on wells of a location or field subject, R2); a reject recommendation
 * rejects it with the investigation's reasoning; a completed development-economics component makes economics
 * assessed. Tiers only rise; nothing is taken from the screening.
 */
export function applyConclusion(c: ScreenedCandidate, inv: InvestigationRow, radiusMiles: number): ScreenedCandidate {
  const a = structuredClone(c.assessment!);
  const reasons: string[] = [];
  const against = [...c.against];
  const out = { ...c, investigationId: inv.id };
  if (inv.status !== "complete" || inv.outcome !== "concluded" || !inv.result_json) {
    return { ...out, reasons: [...c.reasons, `Deep investigation ${inv.id.slice(0, 8)} ended without an accepted finding (${inv.outcome ?? inv.status}${inv.error_summary ? `: ${inv.error_summary}` : ""}); the screening assessment stands.`] };
  }
  const result = inv.result_json as { finding?: { recommendation?: string; recommendationReasoning?: string; assessment?: { components?: Component[] } }; ledger?: { evidence?: LedgerEvidence[] } };
  const evidence = result.ledger?.evidence ?? [];
  const formation = c.formation?.toUpperCase() ?? null;
  const api = c.subject.kind === "well" ? c.subject.api10 : null;
  let tier: RockTier = a.rock.tier;
  const raise = (t: RockTier, basis: string, e: LedgerEvidence) => {
    a.rock.evidence.push({ class: "calculated", sources: [{ dataset: `Brain investigation ${inv.id}`, ref: e.id }], note: e.summary } satisfies Provenance);
    if (ROCK_ORDER.indexOf(t) < ROCK_ORDER.indexOf(tier)) { tier = t; a.rock.basis = basis; }
  };
  for (const e of evidence.filter(x => x.tool === "evaluate_log_interval")) {
    const text = `${e.summary ?? ""} ${JSON.stringify(e.data ?? "")}`.toUpperCase();
    if (!formation || !text.includes(formation)) continue;
    const onSubject = !!api && (text.includes(api) || text.includes(fmtApi(api)) || (e.scope?.subject ?? "").replace(/[^0-9]/g, "").includes(api.slice(2)));
    if (api && onSubject) raise("R1_measured_subject", `Rock measured on the subject interval: log evaluation in deep investigation ${inv.id.slice(0, 8)} (${e.summary ?? e.id}).`, e);
    else if (!api) raise("R2_measured_offsets", `Rock measured in the formation on wells of the investigated ${c.subject.kind === "location" ? `area (within ${(c.subject as { radiusMiles: number }).radiusMiles} mi)` : "field"}: log evaluation in deep investigation ${inv.id.slice(0, 8)} (${e.summary ?? e.id}).`, e);
    else reasons.push(`The deep investigation evaluated logs of another well in the ${c.formation} (${e.summary ?? e.id}); its distance from the subject is not established here (screening radius ${radiusMiles} mi), so the rock tier is not raised.`);
  }
  a.rock.tier = tier;
  const f = result.finding ?? {};
  if (f.recommendation === "reject") against.push(`Deep investigation ${inv.id.slice(0, 8)} recommends rejecting it: ${f.recommendationReasoning ?? "reasoning not recorded"}`);
  else if (f.recommendation) reasons.push(`Deep investigation ${inv.id.slice(0, 8)} recommends ${f.recommendation.replace(/_/g, " ")}: ${f.recommendationReasoning ?? ""}`.trim());
  const econ = f.assessment?.components?.find(x => x.component === "development_economics");
  if (econ?.status === "completed") a.economics = { status: "assessed", basis: `Development and economic screening completed in deep investigation ${inv.id.slice(0, 8)}.`, summary: econ.note ?? null };
  const k = classify({ tier, basis: a.rock.basis, hydrocarbons: c.hydrocarbons, against });
  const classes = new Set(c.evidenceClasses);
  if (a.rock.evidence.some(p => p.class === "calculated")) classes.add("calculated");
  return { ...out, assessment: a, against, classification: k.classification, reasons: [...k.reasons, ...reasons], evidenceClasses: [...classes].sort((x, y) => ["measured", "calculated", "published_regional", "offset_analog", "hypothesis"].indexOf(x) - ["measured", "calculated", "published_regional", "offset_analog", "hypothesis"].indexOf(y)) };
}
