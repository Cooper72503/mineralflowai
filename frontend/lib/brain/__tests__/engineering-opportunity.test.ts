import { beforeAll, describe, expect, it, vi } from "vitest";

// The opportunity tools are registered only with the flag; set it before the tool registry loads.
vi.hoisted(() => { process.env.MINERALFLOW_INTELLIGENCE_TOOLS = "true"; });

import { add, ctxFor, fails, leaseProduction, out } from "./engineering-fixtures";
import type { ToolContext } from "../tools";
import { COST_REFERENCES, COST_TIER, matchCostReferences, referenceRange } from "../../engineering/development-cost";
import { projectEconomics, tornado, typeCurve, wilson, type ProjectInputs } from "../../engineering/opportunity";

beforeAll(() => { delete process.env.EIA_API_KEY; });

describe("development-cost references", () => {
  it("apply only for the same activity and basin, at a depth within 30% of the reference well", () => {
    const m = matchCostReferences({ activity: "new_horizontal", basin: "midland", tvdFt: 8_000, lateralFt: 7_500 });
    expect(m.filter(x => x.applicable).map(x => x.reference.id).sort()).toEqual(["eia2016-midland-wolfcamp-2014", "eia2016-midland-wolfcamp-operators-2014"]);
    expect(referenceRange(m)).toMatchObject({ lowUsd: 5.5e6, highUsd: 8.6e6, years: [2014] });
    const shallow = matchCostReferences({ activity: "new_horizontal", basin: "midland", tvdFt: 4_500 });
    expect(referenceRange(shallow)).toBeNull();
    expect(shallow.find(x => x.reference.basin === "midland")!.reasons.join(" ")).toMatch(/differs from the reference well's 7952 ft/);
    expect(referenceRange(matchCostReferences({ activity: "new_horizontal", basin: "permian_other", tvdFt: 8_000 }))).toBeNull();
    expect(referenceRange(matchCostReferences({ activity: "new_horizontal", basin: "midland", tvdFt: null }))).toBeNull();
  });

  it("hold no recompletion, workover or re-entry figure, and every reference cites a page", () => {
    for (const a of ["recompletion", "workover", "reentry_plugged"] as const) expect(matchCostReferences({ activity: a, basin: "midland", tvdFt: 5_000 })).toEqual([]);
    for (const r of COST_REFERENCES) { expect(r.citation).toMatch(/Energy Information Administration/); expect(r.page).toMatch(/p\. \d+/); expect(r.lowUsd).toBeLessThanOrEqual(r.highUsd); }
    expect(COST_TIER.reentry_plugged).toBe("C2_reenter_plugged_wellbore");
  });
});

describe("opportunity engine", () => {
  it("aligns analogs at first production and needs three with a year of production", () => {
    const decl = (q0: number, lead = 0) => [...Array(lead).fill(0), ...Array.from({ length: 24 }, (_, t) => q0 * Math.exp(-0.04 * t))];
    expect(typeCurve([decl(500), decl(400)])).toMatch(/at least 3 analog wells .* 2 qualify/);
    const tc = typeCurve([decl(500, 6), decl(400), decl(300, 2), decl(600).slice(0, 18)]);
    if (typeof tc === "string") throw Error(tc);
    expect(tc).toMatchObject({ analogs: 4, observedMonths: 18 });
    expect(tc.mid[0]).toBeCloseTo(450, 6);
    tc.mid.forEach((v, k) => { expect(tc.low[k]).toBeLessThanOrEqual(v); expect(v).toBeLessThanOrEqual(tc.high[k]); });
  });

  it("gives the Wilson interval around the offset success rate", () => {
    const w = wilson(3, 10);
    expect(w.p).toBe(0.3);
    // (p + z²/2n ± z·√(p(1−p)/n + z²/4n²)) / (1 + z²/n), z = 1.2816
    expect(w.low).toBeCloseTo(0.1538, 3); expect(w.high).toBeCloseTo(0.5026, 3);
    const wide = wilson(3, 10), narrow = wilson(30, 100);
    expect(narrow.high - narrow.low).toBeLessThan(wide.high - wide.low);
    expect(wilson(0, 8).low).toBe(0);
  });

  const BASE: ProjectInputs = { oilBblPerMonth: Array(12).fill(100), oilPriceUsdBbl: 50, netRevenueInterest: 1, workingInterest: 1, loeUsdPerBbl: 10, fixedUsdPerWellMonth: 0, capexUsd: 0, failureCostUsd: 0, chanceOfSuccess: 1, discountRatePct: 0 };

  it("nets Texas severance and ad valorem and operating costs month by month", () => {
    const r = projectEconomics(BASE);
    const perMonth = 100 * 50 * (1 - 0.046 - 0.02) - 100 * 10;
    expect(r.npvSuccessUsd).toBeCloseTo(12 * perMonth, 6);
    expect(r).toMatchObject({ lifeMonths: 12, grossOilBbl: 1200, paybackMonths: 1 });
    const risked = projectEconomics({ ...BASE, capexUsd: 20_000, failureCostUsd: 20_000, chanceOfSuccess: 0.4 });
    expect(risked.emvUsd).toBeCloseTo(0.4 * (12 * perMonth - 20_000) - 0.6 * 20_000, 6);
    expect(risked.paybackMonths).toBe(Math.ceil(20_000 / perMonth));
  });

  it("stops at the economic limit and ranks the tornado by swing", () => {
    const r = projectEconomics({ ...BASE, oilBblPerMonth: [100, 80, 60, 40, 20, 10, 5], fixedUsdPerWellMonth: 500 });
    expect(r.lifeMonths).toBe(5);
    const s = tornado({ ...BASE, capexUsd: 10_000, failureCostUsd: 10_000, chanceOfSuccess: 0.5 }, [
      { name: "small", low: { loeUsdPerBbl: 9 }, high: { loeUsdPerBbl: 11 }, lowValue: 9, highValue: 11 },
      { name: "large", low: { chanceOfSuccess: 0.2 }, high: { chanceOfSuccess: 0.8 }, lowValue: 0.2, highValue: 0.8 },
    ]);
    expect(s.map(x => x.input)).toEqual(["large", "small"]);
  });
});

// ── tools ──────────────────────────────────────────────────────────────────

const decline = (q0: number, d = 0.05, n = 36) => Array.from({ length: n }, (_, t) => Math.round(q0 * Math.exp(-d * t)));
const leaseWells = (ctx: ToolContext, lease: string, total: number) => add(ctx, { tool: "find_lease_wells", kind: "index", source: { label: "TRRC bulk lease index (test)" }, scope: { level: "lease", subject: lease }, units: { total: "count" },
  data: { total, wells: Array.from({ length: total }, (_, k) => ({ api10: `42003${String(10000 + k)}` })) } });
const completion = (ctx: ToolContext, lease: string) => add(ctx, { tool: "get_completion_records", kind: "record", source: { label: "TRRC completion packet (test)" }, scope: { level: "well", subject: lease }, units: {}, data: { formation: "CLEAR FORK" } });
function analog(ctx: ToolContext, lease: string, q0: number, total = 1) {
  const p = leaseProduction(ctx, "2019-01", decline(q0), lease);
  return { production_evidence: p.id, lease_wells_evidence: leaseWells(ctx, lease.toUpperCase(), total).id, formation_evidence: completion(ctx, lease).id };
}
const outcomes = (ctx: ToolContext) => add(ctx, { tool: "find_lease_wells", kind: "index", source: { label: "Offset recompletion outcomes (test)" }, scope: { level: "wells", subject: "offset Clear Fork recompletions" }, units: { total: "count" }, data: { total: 10 } });

const costArgs = (o: Record<string, unknown>) => ({ subject: "Recompletion of the test well in the Clear Fork", activity: "recompletion", basin: "permian_other", basin_evidence: "", inputs: [], requester_assumptions: [], ...o });
const econArgs = (o: Record<string, unknown>) => ({ subject: "Recompletion of the test well in the Clear Fork", formation: "Clear Fork", county: "ANDREWS", field_name: "", analogs: [], successes: 0, attempts: 0, success_definition: "", outcome_evidence: [], inputs: [], requester_assumptions: [], discount_rate_pct: 10, ...o });
const Q = "Screen a Clear Fork recompletion with an AFE of $450,000, an NRI of 0.75 and $65 oil.";
const REQ = [{ name: "net_revenue_interest", value: 0.75, unit: "fraction", quote: "an NRI of 0.75" }, { name: "oil_price_usd_bbl", value: 65, unit: "USD/bbl", quote: "$65 oil" }];

describe("development_cost tool", () => {
  it("gives a matching published range in nominal dollars with its tier, and says so", async () => {
    const ctx = ctxFor("What would a 7,500 ft lateral at 8,200 ft TVD cost in the Midland Basin?");
    const r = await out(ctx, "development_cost", costArgs({ subject: "New Wolfcamp horizontal", activity: "new_horizontal", basin: "midland",
      requester_assumptions: [{ name: "tvd_ft", value: 8200, unit: "ft", quote: "8,200 ft TVD" }, { name: "lateral_ft", value: 7500, unit: "ft", quote: "7,500 ft lateral" }] }));
    expect(r.calc.status).toBe("calculated");
    expect(r.calc.value).toMatchObject({ tier: "C4_new_horizontal", low: 5.5e6, high: 8.6e6, basis: "published_regional" });
    expect(r.calc.flags.join(" ")).toMatch(/nominal 2014 dollars, not escalated; the central figure is the midpoint/);
    expect(r.table.rows.length).toBe(COST_REFERENCES.filter(x => x.activity === "new_horizontal").length);
    expect(r.table.rows.filter((x: unknown[]) => x[5] === "yes").length).toBe(2);
  });

  it("gives the tier and no dollars when nothing applies, and takes the requester's AFE when stated", async () => {
    const ctx = ctxFor(Q);
    const none = await out(ctx, "development_cost", costArgs({}));
    expect(none.calc.status).toBe("stopped");
    expect(none.calc.missing.join(" ")).toMatch(/operator \(AFE\).* no published reference covers this activity/);
    expect(none.applicability[0]).toMatch(/Cost tier C1_recomplete_open_wellbore/);
    const afe = await out(ctx, "development_cost", costArgs({ requester_assumptions: [{ name: "capex_usd", value: 450000, unit: "USD", quote: "an AFE of $450,000" }] }));
    expect(afe.calc.value).toMatchObject({ tier: "C1_recomplete_open_wellbore", central: 450000, basis: "requester" });
    expect(await fails(ctx, "development_cost", costArgs({ subject: "PUD booking" }))).toMatch(/never classifies/);
  });
});

describe("opportunity_economics tool", () => {
  async function ready(question = Q) {
    const ctx = ctxFor(question);
    const cost = await out(ctx, "development_cost", costArgs({ requester_assumptions: [{ name: "capex_usd", value: 450000, unit: "USD", quote: "an AFE of $450,000" }] }));
    return { ctx, cost: cost.evidence as string, analogs: [analog(ctx, "8a-01001", 900), analog(ctx, "8A-1002", 600), analog(ctx, "8A-1003", 1200)] };
  }

  it("risks the analog type curve by the offset success rate and the stated cost", async () => {
    const { ctx, cost, analogs } = await ready();
    const o = outcomes(ctx);
    const r = await out(ctx, "opportunity_economics", econArgs({ analogs, successes: 4, attempts: 10, success_definition: "produced 12+ months after recompletion", outcome_evidence: [o.id],
      inputs: [{ name: "capex_usd", evidence: cost, path: "calc.value.central" }], requester_assumptions: REQ }));
    expect(r.calc.status).toBe("calculated");
    const v = r.calc.value;
    expect(v.chanceOfSuccess.p).toBe(0.4);
    expect(v.chanceOfSuccess.basis).toMatch(/4 of 10 offset attempts .* 80% Wilson interval/);
    expect(v.emvUsd).toBeCloseTo(0.4 * v.npvSuccessUsd - 0.6 * 450000, -1);
    expect(v.typeCurve).toEqual({ analogs: 3, observedMonths: 36 });
    expect(v.tornado.map((t: { input: string }) => t.input)).toEqual(expect.arrayContaining(["chance of success", "type curve (10th–90th percentile of analogs)", "oil price ±25%"]));
    expect(r.classification).toBe("economic_screening");
    const by = (n: string) => r.assumptions.find((a: { name: string }) => a.name === n);
    expect(by("operating cost")).toMatchObject({ basis: "published_default" });
    expect(by("cost of a failed attempt").source).toMatch(/full development cost is lost/);
    expect(r.calc.flags.join(" ")).toMatch(/Oil only/);
  });

  it("refuses a multi-well analog lease and needs three single-well analogs", async () => {
    const { ctx, cost, analogs } = await ready();
    const shared = analog(ctx, "8A-2000", 800, 3);
    const r = await out(ctx, "opportunity_economics", econArgs({ analogs: [analogs[0], analogs[1], shared], successes: 4, attempts: 10, success_definition: "produced", outcome_evidence: [outcomes(ctx).id],
      inputs: [{ name: "capex_usd", evidence: cost, path: "calc.value.central" }], requester_assumptions: REQ }));
    expect(r.calc.status).toBe("stopped");
    expect(r.calc.invalid.join(" ")).toMatch(/carries 3 wells; its production cannot be attributed to one well/);
    expect(r.calc.missing.join(" ")).toMatch(/at least 3 analog wells .* 2 qualify/);
  });

  it("never assumes a chance of success or a price", async () => {
    const { ctx, cost, analogs } = await ready();
    const r = await out(ctx, "opportunity_economics", econArgs({ analogs, successes: 2, attempts: 3, success_definition: "produced", outcome_evidence: [outcomes(ctx).id],
      inputs: [{ name: "capex_usd", evidence: cost, path: "calc.value.central" }], requester_assumptions: REQ.slice(0, 1) }));
    expect(r.calc.status).toBe("stopped");
    expect(r.calc.missing.join(" ")).toMatch(/chance of success: at least 5 counted offset attempts/);
    expect(r.calc.missing.join(" ")).toMatch(/oil price from the requester or evidence \(no live EIA price/);
  });
});

describe("registration", () => {
  it("keeps the opportunity tools out of the tool list unless MINERALFLOW_INTELLIGENCE_TOOLS is true", async () => {
    const on = (await import("../tools")).TOOLS.map(t => t.spec.name);
    expect(on).toEqual(expect.arrayContaining(["development_cost", "opportunity_economics"]));
    vi.resetModules();
    delete process.env.MINERALFLOW_INTELLIGENCE_TOOLS;
    const off = (await import("../tools")).TOOLS.map(t => t.spec.name);
    expect(off).not.toContain("development_cost");
    expect(off).not.toContain("opportunity_economics");
    process.env.MINERALFLOW_INTELLIGENCE_TOOLS = "true";
  });
});
