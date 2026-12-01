import { beforeAll, describe, expect, it } from "vitest";
import { add, ctxFor, fails, leaseProduction, noRange, out } from "./engineering-fixtures";
import { defaultAssumptions, evaluatePrototype } from "../../trrc/economics-provider";

beforeAll(() => { delete process.env.EIA_API_KEY; });
const oil = Array.from({ length: 60 }, (_, t) => 3_000 * Math.exp(-0.015 * t)), gas = oil.map(q => q * 0.8);
const wells = (ctx: ReturnType<typeof ctxFor>) => add(ctx, { tool: "list_field_wells", kind: "index", units: { totalWells: "count" }, data: { totalWells: 6, statuses: { oil: 4, injection: 2 }, wells: [] } });
const args = (o: Record<string, unknown>) => ({ subject: "Test lease", production_evidence: [], producing_wells: noRange, interest_type: "gross_8_8ths", county: "GAINES", field_name: "TEST (SAN ANDRES)", assumptions: [], requester_assumptions: [], ...o });
const PRICES = [{ name: "oilPriceUsdBbl", value: 70, unit: "USD/bbl", quote: "$70 oil" }, { name: "gasPriceUsdMcf", value: 3, unit: "USD/mcf", quote: "$3 gas" }];

describe("economic_screening", () => {
  it("never values on the placeholder price deck: without a stated or live price it stops", async () => {
    const ctx = ctxFor();
    const p = leaseProduction(ctx, "2020-01", oil, "8A-1", gas);
    const r = await out(ctx, "economic_screening", args({ production_evidence: [p.id], producing_wells: { evidence: wells(ctx).id, path: "statuses.oil" } }));
    expect(r.calc.status).toBe("stopped");
    expect(r.calc.missing[0]).toMatch(/oil price and a gas price .* placeholder deck is never used/);
  });

  it("runs the economics provider on requester prices, listing every assumption with its basis, and matches the provider called directly", async () => {
    const ctx = ctxFor("Screen the lease at $70 oil and $3 gas.");
    const p = leaseProduction(ctx, "2020-01", oil, "8A-1", gas);
    const r = await out(ctx, "economic_screening", args({ production_evidence: [p.id], producing_wells: { evidence: wells(ctx).id, path: "statuses.oil" }, requester_assumptions: PRICES }));
    expect(r.classification).toBe("economic_screening");
    const s = r.calc.value.scenarios;
    expect(s.downside.presentValueUsd).toBeLessThan(s.base.presentValueUsd);
    expect(s.base.presentValueUsd).toBeLessThan(s.upside.presentValueUsd);
    const d = defaultAssumptions({ oilPriceUsdBbl: 70, gasPriceUsdMcf: 3, priceBasis: "", fieldName: "TEST (SAN ANDRES)", county: "GAINES", operatorNri: null, operatorNriBasis: null }).assumptions;
    const direct = evaluatePrototype({ key: "x", name: "x", monthlyOilBbl: oil, monthlyGasMcf: gas, lastReportedMonth: "2024-12", producingWells: 4, fieldName: "TEST (SAN ANDRES)", county: "GAINES" }, { ...d, interestType: "working", workingInterest: 1, netRevenueInterest: d.operatorNri });
    expect(s.base.presentValueUsd).toBe(Math.round(direct.scenarios!.base.presentValue));
    const by = (n: string) => r.assumptions.find((a: { name: string }) => a.name === n);
    expect(by("oilPriceUsdBbl")).toMatchObject({ basis: "requester", value: 70 });
    expect(by("oilSeverancePct")).toMatchObject({ basis: "published_default", value: 4.6 });
    expect(by("oilSeverancePct").source).toMatch(/Tax Code §202\.052/);
    expect(by("loeUsdPerBoe").source).toMatch(/match no basin reference range/);
    expect(r.calc.flags.join(" ")).toMatch(/Published defaults in use .*loeUsdPerBoe/);
    expect(r.calc.flags.join(" ")).toMatch(/not an appraisal, a fair-market value or reserves/);
    expect(r.table.rows.map((x: unknown[]) => x[0])).toEqual(["downside", "base", "upside"]);
  });

  it("needs the interest's decimals for a royalty or working interest, and the producing-well count", async () => {
    const ctx = ctxFor("Value a royalty decimal of 0.125 at $70 oil and $3 gas.");
    const p = leaseProduction(ctx, "2020-01", oil, "8A-1", gas);
    const noWells = await out(ctx, "economic_screening", args({ production_evidence: [p.id], requester_assumptions: PRICES }));
    expect(noWells.calc.missing.join(" ")).toMatch(/number of producing wells/);
    const noNri = await out(ctx, "economic_screening", args({ production_evidence: [p.id], interest_type: "royalty", producing_wells: { evidence: wells(ctx).id, path: "statuses.oil" }, requester_assumptions: PRICES }));
    expect(noNri.calc.missing.join(" ")).toMatch(/royalty interest's net revenue interest/);
    const ok = await out(ctx, "economic_screening", args({ production_evidence: [p.id], interest_type: "royalty", producing_wells: { evidence: wells(ctx).id, path: "statuses.oil" }, requester_assumptions: [...PRICES, { name: "netRevenueInterest", value: 0.125, unit: "fraction", quote: "royalty decimal of 0.125" }] }));
    expect(ok.calc.value.scenarios.base.presentValueUsd).toBeGreaterThan(0);
    expect(await fails(ctx, "economic_screening", args({ subject: "PDP reserves value", production_evidence: [p.id] }))).toMatch(/never classifies/);
  });
});
