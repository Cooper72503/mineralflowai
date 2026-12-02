import { mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { processBrainInvestigation } from "../brain-jobs.js";

/** A fake database recording every fenced write; `fence` decides whether the claim still holds. */
function database(job: any, o: { fence?: () => boolean; published?: boolean } = {}) {
  const writes: any[] = [], filters: any[][] = [], uploads: string[] = [], rpcs: any[] = [];
  const db: any = {
    rpc: vi.fn(async (name: string, args: any) => {
      rpcs.push([name, args]);
      return { data: name === "claim_brain_investigation" ? (job ? [job] : []) : (o.published ?? true), error: null };
    }),
    from: () => {
      const f: any[] = [];
      const q: any = {
        update: (p: any) => { writes.push(p); return q; },
        eq: (k: any, v: any) => { f.push([k, v]); return q; },
        select: async () => { filters.push(f); return { data: (o.fence ?? (() => true))() ? [{ id: job.id }] : [], error: null }; },
      };
      return q;
    },
    storage: { from: () => ({ upload: async (key: string) => { uploads.push(key); return { error: null }; } }) },
  };
  return { db, writes, filters, uploads, rpcs };
}
const job = (x: Record<string, unknown> = {}) => ({ id: "11111111-2222-3333-4444-555555555555", user_id: "owner-uid", claim_token: "tok", request_json: { kind: "api", api10: "4216500002", objective: "o" }, cost_usd: 0, max_usd: 5, ...x });
const okEngine = (spy: (o: any) => void, costUsd = 1.25) => async (o: any) => {
  spy(o);
  const dir = path.join(os.tmpdir(), `brain-test-${process.pid}-${Math.random().toString(36).slice(2)}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "report.pdf"), "pdf");
  return { outcome: "concluded", model: "m", turns: 3, costUsd, audit: "a", documentsDir: dir, documents: [{ name: "report.pdf", sha256: "s", bytes: 3, contentType: "application/pdf", label: "Report", evidence: [], url: null }], result: { finding: null } };
};
afterEach(() => { delete process.env.MINERALFLOW_BRAIN_MAX_USD; vi.restoreAllMocks(); });

it("does nothing when no investigation is queued", async () => {
  const { db } = database(null);
  const engine = vi.fn();
  await processBrainInvestigation(db, engine as any);
  expect(engine).not.toHaveBeenCalled();
});

it("caps spending at $5 whatever the environment or the row says, less what an interrupted attempt already spent", async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  const seen: any[] = [];
  process.env.MINERALFLOW_BRAIN_MAX_USD = "50";
  await processBrainInvestigation(database(job({ max_usd: 9 })).db, okEngine(o => seen.push(o)) as any);
  expect(seen[0].maxUsd).toBe(5);
  process.env.MINERALFLOW_BRAIN_MAX_USD = "3";
  await processBrainInvestigation(database(job()).db, okEngine(o => seen.push(o)) as any);
  expect(seen[1].maxUsd).toBe(3);
  delete process.env.MINERALFLOW_BRAIN_MAX_USD;
  await processBrainInvestigation(database(job({ cost_usd: 1.5 })).db, okEngine(o => seen.push(o)) as any);
  expect(seen[2]).toMatchObject({ maxUsd: 3.5, priorCostUsd: 1.5 });
});

it("stores documents under the owner's folder and publishes through the fenced RPC with the claim token", async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  const { db, uploads, rpcs } = database(job());
  await processBrainInvestigation(db, okEngine(() => {}) as any);
  expect(uploads).toEqual(["owner-uid/11111111-2222-3333-4444-555555555555/report.pdf"]);
  const finish = rpcs.find(r => r[0] === "finish_brain_investigation")![1];
  expect(finish).toMatchObject({ p_id: job().id, p_token: "tok", p_outcome: "concluded", p_cost: 1.25, p_turns: 3 });
});

it("records progress only while the claim holds, and fails the run (keeping the money spent) when the engine throws", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { db, writes, filters } = database(job());
  await processBrainInvestigation(db, (async (o: any) => { await o.onProgress({ stage: "turn 1", turn: 1, costUsd: 0.4, events: [] }); throw Error("provider outage"); }) as any);
  expect(writes[0]).toMatchObject({ stage: "turn 1", turns: 1, cost_usd: 0.4 });
  expect(filters.every(f => JSON.stringify(f) === JSON.stringify([["id", job().id], ["claim_token", "tok"], ["status", "running"]]))).toBe(true);
  expect(writes.at(-1)).toMatchObject({ status: "failed", error_summary: "provider outage", cost_usd: 0.4, claim_token: null });
});

it("aborts the engine when another worker has taken the claim (lease expired), and never publishes", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  let held = true;
  const { db, rpcs } = database(job(), { fence: () => held });
  let aborted = false;
  await processBrainInvestigation(db, (async (o: any) => {
    o.signal.addEventListener("abort", () => { aborted = true; });
    held = false;
    await o.onProgress({ stage: "turn 2", turn: 2, costUsd: 0.9, events: [] });
    return okEngine(() => {})(o);
  }) as any);
  expect(aborted).toBe(true);
  expect(rpcs.some(r => r[0] === "finish_brain_investigation")).toBe(false);
});

it("treats a rejected publication (expired or replaced claim) as a failure, not a success", async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { db, writes } = database(job(), { published: false });
  await processBrainInvestigation(db, okEngine(() => {}) as any);
  expect(writes.at(-1)).toMatchObject({ status: "failed", error_summary: expect.stringMatching(/publication rejected/) });
});
