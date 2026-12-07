import { describe, expect, it } from "vitest";
import { buildReport } from "../report/model";
import { dataRequests } from "../report/science";
import { fixtureInvestigation, type partialInvestigation } from "../report/__tests__/fixture";

/**
 * The ledger stores a gap's targeted data request under `request` (ledger.ts, record_gap). The report read only
 * `dataRequest`, so every stored request was dropped and every report said "recorded no targeted data request"
 * (all production investigations to 2026-12-07 store `request`; none store `dataRequest`).
 */
const req = { item: "W-10 well tests for the subject's offsets", from: "TRRC Central Records", why: "Water cut of the zone", wouldChange: "A low water cut moves the call toward pursue" };
type Entry = Record<string, unknown> & { seq: number; type: string };
const withEntries = (base: ReturnType<typeof partialInvestigation>, edit: (e: Entry[]) => Entry[]) => {
  const r = structuredClone(base);
  r.result.ledger.entries = edit(r.result.ledger.entries as unknown as Entry[]) as never;
  return r;
};
const noGaps = (e: Entry[]) => e.filter(x => x.type !== "gap");
const NO_REQUEST = /recorded no targeted data request/;

describe("data requests reach the report", () => {
  it("a gap carrying `request` (the ledger's field) yields exactly one request row", () => {
    const rows = dataRequests([{ seq: 1, type: "gap", missing: "Well tests", request: req }] as never);
    expect(rows).toEqual([{ ...req, gap: "Well tests", seq: 1 }]);
    const inv = withEntries(fixtureInvestigation(), e => [...noGaps(e), { seq: 9001, at: "2026-12-05T00:00:00Z", type: "gap", missing: "Well tests", why: "w", alternatives: "a", effect: "e", toolsTried: ["get_completion_records"], request: req }]);
    const m = buildReport(inv);
    expect(m.dataRequests).toHaveLength(1);
    expect(m.dataRequests[0].item).toBe(req.item);
    expect(m.requestsNote).toBeNull();
  });

  it("a legacy gap carrying `dataRequest` still renders", () => {
    expect(dataRequests([{ seq: 2, type: "gap", missing: "Core", dataRequest: req }] as never)).toHaveLength(1);
  });

  it("never says no data request was recorded when a calculation stopped", () => {
    const inv = withEntries(fixtureInvestigation(), noGaps);
    const m = buildReport(inv);
    expect(m.dataRequests).toHaveLength(0);
    expect(m.stoppedCalculations.length).toBeGreaterThan(0);
    expect(m.requestsNote ?? "").not.toMatch(NO_REQUEST);
    expect(m.requestsNote).toMatch(/stopped calculations/);
  });
});
