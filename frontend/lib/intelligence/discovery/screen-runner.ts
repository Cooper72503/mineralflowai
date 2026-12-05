/**
 * Where a campaign's screening work runs: stage 0 (candidates) and stage 1's profiles and assessments. Both are pure
 * functions of the campaign spec, the bulk store and the subjects, so where they run does not change their results.
 *
 *  inlineRunner   in this process (tests, scripts, and the worker when DISCOVERY_SCREEN_ISOLATION=inline)
 *  processRunner  in a child process at lower CPU priority (screen-process.ts; the worker's default), so screening
 *                 cannot hold the worker's event loop or its CPU from Brain turns, heartbeats, lease renewals and TRRC
 *                 package jobs, and running out of memory ends only the child.
 *
 * Campaign orchestration (campaign.ts) stays in the worker: it saves progress, ranks and stores the candidates.
 */
import type { CampaignSpec } from "../contracts";
import { clearProfileCaches } from "../formation/profile";
import type { StoreRef } from "./area";
import { runStage0, type Stage0Candidate, type Stage0Result } from "./stage0";
import { screenSubjects, type BasinOf, type CostModel, type ProfileSubject, type ScreenedSubjects } from "./stage1";

export interface ScreenRunner {
  stage0(spec: CampaignSpec, store: StoreRef): Promise<Stage0Result>;
  /**
   * Profile and assess these subjects (their stage-0 candidates given with them) on the store, at most `concurrency`
   * profiles at once. The assessed candidates come back without their formation profiles, as the campaign stores them.
   * (The inline runner profiles with the profile function it was given; the child process wires one to the store.)
   */
  screen(store: StoreRef, keys: string[], subjects: [string, Stage0Candidate[]][], radiusMiles: number, concurrency: number): Promise<ScreenedSubjects>;
  /** Release what the runner holds (the child process). */
  close(): void;
}

export interface InlineRunnerOptions {
  profile: ProfileSubject | null; cost: CostModel | null; basinOf?: BasinOf | null;
  stage0?: typeof runStage0;
  /** Heap in use above which the shared profile caches are emptied after a batch (campaignConfig().heapBudgetBytes). */
  heapBudgetBytes: number;
}

export function inlineRunner(o: InlineRunnerOptions): ScreenRunner {
  return {
    stage0: (spec, store) => (o.stage0 ?? runStage0)(spec, { store }),
    async screen(_store, keys, subjects, radiusMiles, concurrency) {
      const r = await screenSubjects(keys, new Map(subjects), { profile: o.profile, cost: o.cost, basinOf: o.basinOf, concurrency }, radiusMiles);
      for (const [k, cs] of r.assessed) r.assessed.set(k, cs.map(x => ({ ...x, profile: null })));
      if (process.memoryUsage().heapUsed > o.heapBudgetBytes) clearProfileCaches();
      return r;
    },
    close() {},
  };
}
