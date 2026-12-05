import { rmSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bulkStore } from "../../../geology/bulk/store";
import type { CampaignSpec } from "../../contracts";
import { formationProfiler } from "../../formation/profile";
import type { StoreRef } from "../area";
import { stepCampaign, type CampaignDb, type CampaignRow, type CandidateRow } from "../campaign";
import { processRunner } from "../screen-process";
import { basinOf, developmentCost } from "../wiring";
import { buildFixtureStore } from "./fixture-store";

/**
 * Screening in the child process (the worker's default) stores exactly what screening in the worker's own process
 * stores, keeps the worker's timers firing while it runs, and when the child dies the step fails without taking the
 * worker with it. The one-CPU latency numbers are measured by scripts/perf/isolation-bench.mjs
 * (docs/infrastructure/discovery-capacity-2026-12-03.md).
 */
let store: StoreRef;
beforeAll(() => { store = buildFixtureStore(); });
afterAll(() => rmSync(store.dir, { recursive: true, force: true }));

const spec: CampaignSpec = {
  query: "Find bypassed pay and plugged wells in Fisher County", area: { kind: "county", counties: ["Fisher"] }, formations: [],
  opportunityTypes: ["bypassed_pay", "plugged_redevelopment", "untested_formation", "infill"], wellStatuses: [], hydrocarbon: "oil", notUnderstood: [],
  limits: { candidates: 25, deepInvestigations: 0, budgetUsd: 0 },
};
class Db implements CampaignDb {
  campaign: CampaignRow & Record<string, unknown> = { id: "c1", user_id: "u1", query: "q", spec_json: spec, phase: "screen", deep_planned: 0, budget_usd: 0, spent_usd: 0, notes_json: [] };
  rows: CandidateRow[] = [];
  async update(p: Record<string, unknown>) { Object.assign(this.campaign, p); }
  async insertCandidates(rows: Omit<CandidateRow, "id" | "investigation_id" | "deep_status">[]) { rows.forEach((r, i) => this.rows.push({ ...r, id: `cand-${i}`, investigation_id: null, deep_status: "none" })); }
  async candidates() { return this.rows.map(r => ({ ...r })); }
  async updateCandidate(id: string, p: Partial<CandidateRow>) { Object.assign(this.rows.find(r => r.id === id)!, p); }
  async investigations() { return []; }
  async enqueueInvestigation() { return { outcome: "busy" as const }; }
}
const config = { profileConcurrency: 1, screenBatch: 2, heapBudgetBytes: Infinity };
const deps = (db: Db, runner?: ReturnType<typeof processRunner>) => ({ db, store, profile: formationProfiler(bulkStore(store.dir)!), cost: developmentCost, basinOf, deepEnabled: false, config, runner, now: () => new Date("2026-12-04T12:00:00Z") });
/** What the step stored, without run times. */
const stored = (db: Db) => JSON.parse(JSON.stringify({ rows: db.rows, stage0: db.campaign.stage0_json, stage1: db.campaign.stage1_json }, (k, v) => (k === "runtimeMs" ? undefined : v)));

describe("screening in a child process", () => {
  it("stores exactly what screening in the worker process stores, while the worker's timers keep firing", async () => {
    const inline = new Db();
    expect((await stepCampaign(inline.campaign, deps(inline))).status).toBe("complete");
    expect(inline.rows.length).toBeGreaterThan(3);

    const late: number[] = [];
    let due = performance.now() + 10;
    const timer = setInterval(() => { const t = performance.now(); late.push(t - due); due = t + 10; }, 10);
    const runner = processRunner({ nice: 10 });
    const isolated = new Db();
    try { expect((await stepCampaign(isolated.campaign, deps(isolated, runner))).status).toBe("complete"); }
    finally { clearInterval(timer); runner.close(); }
    expect(stored(isolated)).toEqual(stored(inline));
    expect(late.length).toBeGreaterThan(5);
    expect(Math.max(...late)).toBeLessThan(250);
  }, 60_000);

  it("fails the step, not the worker, when the child dies (here: out of memory)", async () => {
    const runner = processRunner({ heapMb: 4 });
    const db = new Db();
    try { await expect(stepCampaign(db.campaign, deps(db, runner))).rejects.toThrow(/screening process stopped/i); }
    finally { runner.close(); }
    expect(db.rows).toHaveLength(0);
  }, 60_000);
});
