import { rmSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CampaignSpec } from "../../contracts";
import type { StoreRef } from "../area";
import { applyConclusion, requestFor, stepCampaign, type CampaignDb, type CampaignRow, type CandidateRow, type EnqueueOutcome, type InvestigationRow, type StepDeps } from "../campaign";
import { buildFixtureStore } from "./fixture-store";

let store: StoreRef;
beforeAll(() => { store = buildFixtureStore(); });
afterAll(() => rmSync(store.dir, { recursive: true, force: true }));

const spec = (deep: number): CampaignSpec => ({
  query: "Find bypassed pay and plugged wells in Fisher County", area: { kind: "county", counties: ["Fisher"] }, formations: [],
  opportunityTypes: ["bypassed_pay", "plugged_redevelopment", "untested_formation"], wellStatuses: [], hydrocarbon: "oil", notUnderstood: [],
  limits: { candidates: 25, deepInvestigations: deep, budgetUsd: deep * 5 },
});

/** An in-memory campaign database with the RPCs' rules: one active investigation, ten per day. */
class FakeDb implements CampaignDb {
  campaign: CampaignRow & Record<string, unknown>;
  rows: CandidateRow[] = [];
  invs = new Map<string, InvestigationRow & { candidateId: string; maxUsd: number; request: unknown }>();
  enqueued: { candidateId: string; maxUsd: number; kind: string; request: unknown }[] = [];
  dailyCount = 0;
  constructor(deep: number) {
    this.campaign = { id: "c1", user_id: "u1", query: "q", spec_json: spec(deep), phase: "screen", deep_planned: deep, budget_usd: deep * 5, spent_usd: 0, notes_json: [] };
  }
  async update(p: Record<string, unknown>) { Object.assign(this.campaign, p); }
  async insertCandidates(rows: Omit<CandidateRow, "id" | "investigation_id" | "deep_status">[]) { rows.forEach((r, i) => this.rows.push({ ...r, id: `cand-${i}`, investigation_id: null, deep_status: "none" })); }
  async candidates() { return this.rows.map(r => ({ ...r })); }
  async updateCandidate(id: string, p: Partial<CandidateRow>) { Object.assign(this.rows.find(r => r.id === id)!, p); }
  async investigations(ids: string[]) { return ids.map(id => this.invs.get(id)!).filter(Boolean); }
  async enqueueInvestigation(a: { candidateId: string; kind: "api" | "location" | "field"; request: never; title: string; maxUsd: number }): Promise<EnqueueOutcome> {
    if ([...this.invs.values()].some(i => i.status === "queued" || i.status === "running")) return { outcome: "busy" };
    if (this.dailyCount >= 10) return { outcome: "daily_limit", retryAt: "2026-12-04T09:00:00.000Z" };
    const id = `inv-${this.invs.size + 1}-0000-0000`;
    this.dailyCount++;
    this.invs.set(id, { id, status: "queued", outcome: null, cost_usd: 0, result_json: null, error_summary: null, candidateId: a.candidateId, maxUsd: a.maxUsd, request: a.request });
    this.enqueued.push({ candidateId: a.candidateId, maxUsd: a.maxUsd, kind: a.kind, request: a.request });
    const r = this.rows.find(x => x.id === a.candidateId)!; r.investigation_id = id; r.deep_status = "queued";
    return { outcome: "queued", investigationId: id };
  }
  /** The Brain worker finishing an investigation. */
  finish(id: string, o: { cost: number; recommendation?: string; reasoning?: string; logOn?: string; formation?: string; economics?: boolean; outcome?: string }) {
    const inv = this.invs.get(id)!;
    Object.assign(inv, { status: (o.outcome ?? "concluded") === "concluded" ? "complete" : "failed", outcome: o.outcome ?? "concluded", cost_usd: o.cost,
      result_json: { finding: { recommendation: o.recommendation, recommendationReasoning: o.reasoning, assessment: { components: o.economics ? [{ component: "development_economics", status: "completed", note: "NPV10 negative at the evidence-based decline" }] : [] } },
        ledger: { evidence: o.logOn ? [{ id: "E12", tool: "evaluate_log_interval", summary: `${o.formation} interval of ${o.logOn}: 11% porosity, 14 ft net pay`, scope: { level: "well", subject: o.logOn }, data: { formation: o.formation } }] : [] } } });
  }
}
const deps = (db: FakeDb, o: Partial<StepDeps> = {}): StepDeps => ({ db, store, profile: null, cost: null, deepEnabled: true, now: () => new Date("2026-12-03T12:00:00Z"), ...o });
const step = async (db: FakeDb, o: Partial<StepDeps> = {}) => { const r = await stepCampaign(db.campaign, deps(db, o)); return r; };

describe("campaign orchestration", () => {
  it("screens, stores the ranked candidates and completes when no deep investigation is planned", async () => {
    const db = new FakeDb(0);
    const r = await step(db);
    expect(r.status).toBe("complete");
    expect(db.rows.length).toBeGreaterThan(0);
    expect(db.rows.map(x => x.rank)).toEqual(db.rows.map((_, i) => i + 1));
    expect(db.campaign.stage0_json).toMatchObject({ version: "discovery-stage0-v1", profiled: expect.any(Number) });
    expect(db.campaign.stage1_json).toMatchObject({ profiles: { notWired: true } });
    expect(db.enqueued).toHaveLength(0);
  });

  it("queues one deep investigation at a time and waits for it", async () => {
    const db = new FakeDb(2);
    const r1 = await step(db);
    expect(r1.status).toBe("waiting");
    expect(db.enqueued).toHaveLength(1);
    const first = db.enqueued[0];
    expect(first.maxUsd).toBe(5);
    // The best-ranked candidate that is not rejected, as an existing request kind with screening as context only.
    const top = db.rows.filter(x => x.classification !== "rejected").sort((a, b) => a.rank - b.rank)[0];
    expect(first.candidateId).toBe(top.id);
    expect(first.kind).toBe("api");
    expect((first.request as { objective: string }).objective).toMatch(/Screening context to verify, not evidence:/);
    // Still running: nothing new is queued.
    db.invs.get("inv-1-0000-0000")!.status = "running";
    const r2 = await step(db);
    expect(r2).toMatchObject({ status: "waiting", stage: expect.stringMatching(/deep investigation 1 of 2 running/) });
    expect(db.enqueued).toHaveLength(1);
    // Another investigation of the owner's (not the campaign's) blocks the next one too.
    db.finish("inv-1-0000-0000", { cost: 3.2, recommendation: "investigate_further", reasoning: "Logs are needed." });
    db.invs.set("own-run", { id: "own-run", status: "running", outcome: null, cost_usd: 0, result_json: null, error_summary: null, candidateId: "", maxUsd: 5, request: null });
    const r3 = await step(db);
    expect(r3).toMatchObject({ status: "waiting", stage: expect.stringMatching(/already in progress/) });
    expect(db.enqueued).toHaveLength(1);
    db.invs.delete("own-run");
    const r4 = await step(db);
    expect(r4.status).toBe("waiting");
    expect(db.enqueued).toHaveLength(2);
    expect(db.enqueued[1].maxUsd).toBe(5);
    expect(db.campaign.spent_usd).toBe(3.2);
  });

  it("stops at the budget: the next investigation gets only what is left, and none below $0.50", async () => {
    const db = new FakeDb(3);
    await step(db);
    db.finish("inv-1-0000-0000", { cost: 5 });
    await step(db);
    db.finish("inv-2-0000-0000", { cost: 4.7 });
    await step(db);
    expect(db.enqueued[2].maxUsd).toBe(5);
    db.finish("inv-3-0000-0000", { cost: 5 });
    const done = await step(db);
    expect(done.status).toBe("complete");
    expect(db.enqueued).toHaveLength(3);
    // Whatever an investigation actually spent counts against the budget (an interrupted run resumed with its remainder).
    const db2 = new FakeDb(2);
    await step(db2);
    db2.finish("inv-1-0000-0000", { cost: 6.2 });
    await step(db2);
    expect(db2.enqueued[1].maxUsd).toBe(3.8);
    const db3 = new FakeDb(2);
    await step(db3);
    db3.finish("inv-1-0000-0000", { cost: 9.6 });
    const r = await step(db3);
    expect(r.status).toBe("complete");
    expect(db3.enqueued).toHaveLength(1);
    expect(db3.campaign.notes_json.join(" ")).toMatch(/Budget reached: \$9\.60 of \$10\.00 spent; 1 of 2 deep investigations run/);
  });

  it("respects the daily limit by waiting until the 24-hour window allows another", async () => {
    const db = new FakeDb(2);
    db.dailyCount = 10;
    const r = await step(db);
    expect(r).toMatchObject({ status: "waiting", nextCheck: new Date("2026-12-04T09:00:00.000Z"), stage: expect.stringMatching(/daily limit of ten investigations/) });
    expect(db.enqueued).toHaveLength(0);
  });

  it("skips stage 2 when deep investigations are not enabled, and says so", async () => {
    const db = new FakeDb(2);
    const r = await step(db, { deepEnabled: false });
    expect(r.status).toBe("complete");
    expect(db.campaign.notes_json[0]).toMatch(/not enabled on this deployment/);
  });

  it("updates candidates from conclusions: a log evaluation on the subject raises rock to R1; a reject recommendation rejects", async () => {
    const db = new FakeDb(2);
    await step(db);
    const firstId = db.enqueued[0].candidateId;
    const first = db.rows.find(x => x.id === firstId)!;
    const api = (first.subject_json as { api10: string }).api10;
    db.finish("inv-1-0000-0000", { cost: 2, recommendation: "pursue", reasoning: "Pay measured on logs.", logOn: api.replace(/^42(\d{3})(\d{5})$/, "42-$1-$2"), formation: first.candidate_json.formation!, economics: true });
    await step(db);
    const updated = db.rows.find(x => x.id === firstId)!;
    expect(updated.rock_tier).toBe("R1_measured_subject");
    expect(updated.classification).toBe("supported_opportunity");
    expect(updated.economics_status).toBe("assessed");
    expect(updated.candidate_json.evidenceClasses).toContain("calculated");
    expect(updated.deep_status).toBe("complete");
    const secondId = db.enqueued[1].candidateId;
    db.finish("inv-2-0000-0000", { cost: 2, recommendation: "reject", reasoning: "The offsets' tests recovered water from this zone." });
    const done = await step(db);
    expect(done.status).toBe("complete");
    const rejected = db.rows.find(x => x.id === secondId)!;
    expect(rejected.classification).toBe("rejected");
    expect(rejected.candidate_json.reasons[0]).toMatch(/recommends rejecting it: The offsets' tests recovered water/);
    // Stage 3 ranks again: the supported opportunity is first, the rejected one after every research lead.
    const byRank = [...db.rows].sort((a, b) => a.rank - b.rank);
    expect(byRank[0].id).toBe(firstId);
    expect(byRank.at(-1)!.classification).toBe("rejected");
  });

  it("a log evaluation of another well does not raise a well subject's rock tier", () => {
    const db = new FakeDb(1);
    return step(db).then(() => {
      const c = db.rows[0].candidate_json;
      const inv: InvestigationRow = { id: "inv-x", status: "complete", outcome: "concluded", cost_usd: 1, error_summary: null,
        result_json: { finding: { recommendation: "investigate_further", recommendationReasoning: "Needs logs on the subject." }, ledger: { evidence: [{ id: "E3", tool: "evaluate_log_interval", summary: `${c.formation} on 42-151-90001`, scope: { level: "well", subject: "42-151-90001" }, data: {} }] } } };
      const u = applyConclusion(c, inv, 2);
      expect(u.assessment!.rock.tier).toBe(c.assessment!.rock.tier);
      expect(u.reasons.join(" ")).toMatch(/distance from the subject is not established here/);
      expect(u.investigationId).toBe("inv-x");
    });
  });

  it("builds requests only from existing kinds, within the objective limit", () => {
    const base = { id: "x", screeningBasis: ["a ".repeat(1200)], formation: "Strawn", opportunityType: "infill" } as never as Parameters<typeof requestFor>[0];
    const loc = requestFor({ ...base, subject: { kind: "location", lat: 32.7, lng: -100.3, radiusMiles: 9 } });
    expect(loc).toMatchObject({ kind: "location", radiusMiles: 5 });
    expect((loc as { objective: string }).objective.length).toBeLessThanOrEqual(1500);
    expect(requestFor({ ...base, subject: { kind: "field", fieldName: "FIELD X (STRAWN)", county: "FISHER" } })).toMatchObject({ kind: "field", field: "FIELD X (STRAWN)", county: "FISHER" });
    expect(requestFor({ ...base, subject: { kind: "field", fieldName: "FIELD X (STRAWN)", county: null } })).toBeNull();
  });
});
