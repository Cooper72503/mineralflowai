import { afterEach, expect, it, vi } from "vitest";
import { leaseMinutes, processDiscoveryCampaign } from "../campaign-jobs.js";

function database(job: any, o: { fence?: () => boolean; finished?: boolean } = {}) {
  const writes: any[] = [], rpcs: any[] = [];
  const db: any = {
    rpc: vi.fn(async (name: string, args: any) => {
      rpcs.push([name, args]);
      return { data: name === "claim_discovery_campaign" ? (job ? [job] : []) : (o.finished ?? true), error: null };
    }),
    from: () => {
      const q: any = { update: (p: any) => { writes.push(p); return q; }, eq: () => q, select: async () => ({ data: (o.fence ?? (() => true))() ? [{ id: job.id }] : [], error: null }) };
      return q;
    },
  };
  return { db, writes, rpcs };
}
const job = { id: "aaaaaaaa-2222-3333-4444-555555555555", user_id: "owner", claim_token: "tok", phase: "screen", spec_json: {}, deep_planned: 1, budget_usd: 5, spent_usd: 0, notes_json: [] };
afterEach(() => { delete process.env.MINERALFLOW_BRAIN_ENABLED; vi.restoreAllMocks(); });

it("does nothing when no campaign step is due", async () => {
  const engine = vi.fn();
  await processDiscoveryCampaign(database(null).db, engine as any);
  expect(engine).not.toHaveBeenCalled();
});

it("releases a waiting campaign with its next check through the fenced RPC", async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  const { db, rpcs } = database(job);
  const next = new Date("2026-12-03T12:01:00Z");
  let seen: any;
  await processDiscoveryCampaign(db, (async (o: any) => { seen = o; return { status: "waiting", stage: "Stage 2: deep investigation 1 of 1 queued", nextCheck: next }; }) as any);
  expect(seen.deepEnabled).toBe(false);
  expect(rpcs.at(-1)).toEqual(["finish_discovery_campaign", { p_id: job.id, p_token: "tok", p_status: "waiting", p_stage: "Stage 2: deep investigation 1 of 1 queued", p_next_check: next.toISOString() }]);
});

it("passes whether the Brain worker runs, so stage 2 is skipped rather than left waiting", async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  process.env.MINERALFLOW_BRAIN_ENABLED = "true";
  let seen: any;
  await processDiscoveryCampaign(database(job).db, (async (o: any) => { seen = o; return { status: "complete", stage: "Complete" }; }) as any);
  expect(seen.deepEnabled).toBe(true);
});

it("records a failure and finishes the campaign as failed, keeping completed stages", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { db, writes, rpcs } = database(job);
  await processDiscoveryCampaign(db, (async () => { throw Error("bulk store unreadable"); }) as any);
  expect(writes.some(w => w.error_summary === "bulk store unreadable")).toBe(true);
  expect(rpcs.at(-1)[1]).toMatchObject({ p_status: "failed", p_next_check: null });
});

it("a failed step result is published with its error", async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  const { db, writes, rpcs } = database(job);
  await processDiscoveryCampaign(db, (async () => ({ status: "failed", stage: "Screening could not start", error: "The TRRC bulk store is not installed on this worker (MINERALFLOW_BULK_DIR)." })) as any);
  expect(writes[0].error_summary).toMatch(/MINERALFLOW_BULK_DIR/);
  expect(rpcs.at(-1)[1]).toMatchObject({ p_status: "failed", p_stage: "Screening could not start" });
});

it("renews the lease for DISCOVERY_LEASE_MINUTES (default 5, at least 2)", () => {
  const was = process.env.DISCOVERY_LEASE_MINUTES;
  try {
    delete process.env.DISCOVERY_LEASE_MINUTES; expect(leaseMinutes()).toBe(5);
    process.env.DISCOVERY_LEASE_MINUTES = "12"; expect(leaseMinutes()).toBe(12);
    process.env.DISCOVERY_LEASE_MINUTES = "1"; expect(leaseMinutes()).toBe(5);
    process.env.DISCOVERY_LEASE_MINUTES = "soon"; expect(leaseMinutes()).toBe(5);
  } finally { if (was === undefined) delete process.env.DISCOVERY_LEASE_MINUTES; else process.env.DISCOVERY_LEASE_MINUTES = was; }
});
