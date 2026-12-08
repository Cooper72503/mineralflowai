/**
 * Phase 0 P0-C: Henry Hub $/MMBtu → $/Mcf at EIA's published U.S. average
 * heat content, exactly once, with truthful price-source labels.
 * Synthetic decline curves and synthetic owners only; fetch and the
 * database are mocked, so nothing here touches the network.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  getPriceDeck, usdPerMmbtuToUsdPerMcf, EIA_AVG_HEAT_CONTENT_MMBTU_PER_MCF, EIA_HEAT_CONTENT_CITATION, PRICING_METHOD_VERSION, USER_INPUT_DECK_BASIS,
  type PriceDeck,
} from "../eia-pricing";
import { describePriceDeck, pricingMethodLabel, pricingMethodVersionOf } from "../price-deck-label";
import { computeEconomics, forecastNetCashFlowSeries, monthlyDiscountRate, TX_SEVERANCE_TAX_GAS, AD_VALOREM_PCT_OF_REVENUE } from "../economics";
import { evaluatePrototype, defaultAssumptions } from "../economics-provider";
import { valueLeaseInterests } from "../ownership/interest-value";
import { computeFlipAnalysis } from "../flip";
import { deckLabelFor } from "../deal/build";
import type { LeaseOwnership } from "../ownership/mineral-roll";

const F = EIA_AVG_HEAT_CONTENT_MMBTU_PER_MCF;

// Same synthetic Arps generator as economics.test.ts; the oil+gas lease below is that file's blended-severance lease.
function generateCurve(qi: number, di: number, b: number, months: number): number[] {
  return Array.from({ length: months }, (_, t) => b === 0 ? qi * Math.exp(-di * t) : qi * Math.pow(1 + b * di * t, -1 / b));
}
const LEASE_OIL = generateCurve(2000, 0.04, 0.8, 36);
const LEASE_GAS = generateCurve(8000, 0.04, 0.8, 36);

/** A recorded EIA pull as the retrieval worker stores it: Henry Hub columns in $/MMBtu (migration 040). */
const snapshotDb = (retrievedAt: string, hhSpotUsdMmbtu = 2.78, hhTrailingUsdMmbtu = 3) => ({
  from: () => { const q: Record<string, unknown> = { select: () => q, order: () => q, limit: () => q,
    maybeSingle: async () => ({ data: { period: "2026-08", wti_spot_usd_bbl: 83.9, henry_hub_usd_mmbtu: hhSpotUsdMmbtu, wti_trailing_12_usd_bbl: 80, henry_hub_trailing_12_usd_mmbtu: hhTrailingUsdMmbtu, retrieved_at: retrievedAt }, error: null }) }; return q; },
}) as never;

/** The deck the pre-fix code built from the same snapshot row: $/MMBtu used as $/Mcf, no version (pricing method v1). */
const v1DeckFromSameRow = (retrievedAt: string): PriceDeck => ({
  source: "eia_live", asOf: "2026-08", retrievedAt, fromSnapshot: true, wtiSpotUsdBbl: 83.9, henryHubUsdMcf: 2.78,
  scenarios: { stress: { oilUsdBbl: 83.9 * 0.75, gasUsdMcf: 2.78 * 0.75 }, base: { oilUsdBbl: 83.9, gasUsdMcf: 2.78 }, strip: { oilUsdBbl: 80, gasUsdMcf: 3 }, upside: { oilUsdBbl: 83.9 * 1.25, gasUsdMcf: 2.78 * 1.25 } },
});

const owner = (ownerName: string, interestType: "royalty" | "working_interest", decimal: number, sourceRow: number) => ({ ownerName, interestType, decimal, cadLeaseNumber: "T", inCareOf: null, interestTypeCode: null, acres: null, marketValue: null, rollLeaseName: null, operatorName: null, legalDescription: null, mineralAccountNumber: null, sourceRow });
const tract = { cadLeaseNumber: "T", leaseName: "TEST LEASE", operatorName: null, legalDescription: null, irregular: false, marketValue: 0, productionShare: 1,
  owners: [owner("TEST OWNER A", "royalty", 0.25, 1), owner("TEST OWNER B", "working_interest", 0.75, 2)],
  totals: { royalty: 0.25, overriding_royalty: 0, working_interest: 0.75, unknown: 0, all: 1 } };
const OWNERSHIP: LeaseOwnership = { status: "matched", rrcLeaseNumber: "1", sources: [], tracts: [tract], rejectedTracts: [], nameVerified: true, productionShareBasis: null, owners: tract.owners, reason: null } as never;

let savedKey: string | undefined;
beforeEach(() => { savedKey = process.env.EIA_API_KEY; delete process.env.EIA_API_KEY; });
afterEach(() => { if (savedKey === undefined) delete process.env.EIA_API_KEY; else process.env.EIA_API_KEY = savedKey; vi.useRealTimers(); });
const recent = () => new Date(Date.now() - 3 * 3600_000).toISOString();

describe("AC1: the conversion factor is EIA's published U.S. average, cited", () => {
  it("pins the heat content to the figure read from EIA's table, with its source, vintage and read date", () => {
    // Read 2026-12-07 from https://www.eia.gov/dnav/ng/ng_cons_heat_dcu_nus_a.htm:
    // "Heat Content of Natural Gas Consumed", U.S., Total Consumption, 2025 = 1,037 Btu per cubic foot (release date 11/30/2026).
    expect(EIA_AVG_HEAT_CONTENT_MMBTU_PER_MCF).toBe(1.037);
    expect(EIA_HEAT_CONTENT_CITATION).toEqual({
      publisher: "U.S. Energy Information Administration (EIA)",
      url: "https://www.eia.gov/dnav/ng/ng_cons_heat_dcu_nus_a.htm",
      table: "Heat Content of Natural Gas Consumed",
      area: "U.S.",
      row: "Total Consumption",
      vintage: "2025 annual value; table release date 11/30/2026",
      publishedFigure: 1037,
      publishedUnit: "Btu per cubic foot",
      readOn: "2026-12-07",
    });
    // Btu/cf → MMBtu/Mcf: × 1,000 cf per Mcf, ÷ 1,000,000 Btu per MMBtu.
    expect(EIA_HEAT_CONTENT_CITATION.publishedFigure * 1000 / 1_000_000).toBe(EIA_AVG_HEAT_CONTENT_MMBTU_PER_MCF);
  });

  it("converts $3.00/MMBtu to 3.00 × F $/Mcf, to the cent", () => {
    const out = usdPerMmbtuToUsdPerMcf(3.0, F);
    expect(out).toBeCloseTo(3.0 * F, 10);
    expect(Math.round(out * 100) / 100).toBe(3.11);
    expect(usdPerMmbtuToUsdPerMcf(2.78, F)).toBe(2.78 * F);
  });

  it("offers no heat-content override: getPriceDeck takes only the database client and reads no env switch for it", () => {
    expect(getPriceDeck.length).toBe(1);
    const src = readFileSync(path.join(__dirname, "..", "eia-pricing.ts"), "utf8");
    const envReads = [...src.matchAll(/process\.env\.([A-Za-z0-9_]+)/g)].map(m => m[1]);
    expect(new Set(envReads)).toEqual(new Set(["EIA_API_KEY"]));
    expect(src).not.toMatch(/process\.env\[/);
  });
});

describe("AC2: golden lease — gas revenue scales by exactly F, oil is unchanged, PV moves only through gas", () => {
  it("on the oil+gas test lease, v2 versus the v1 deck built from the same recorded EIA row", async () => {
    const retrievedAt = recent();
    const v2 = await getPriceDeck(snapshotDb(retrievedAt));
    const v1 = v1DeckFromSameRow(retrievedAt);
    expect(v2.henryHubUsdMcf).toBe(2.78 * F);

    const run = (oil: number[], gas: number[], deck: PriceDeck) => computeEconomics(oil, gas, deck);
    const both = { v1: run(LEASE_OIL, LEASE_GAS, v1), v2: run(LEASE_OIL, LEASE_GAS, v2) };
    const oilOnly = { v1: run(LEASE_OIL, [], v1), v2: run(LEASE_OIL, [], v2) };
    const gasOnly = { v1: run([], LEASE_GAS, v1), v2: run([], LEASE_GAS, v2) };

    // Oil revenue, and everything else on an oil-only lease, is identical.
    expect(oilOnly.v2.scenarios).toEqual(oilOnly.v1.scenarios);
    for (const s of ["stress", "base", "strip", "upside"] as const) {
      const at = (r: ReturnType<typeof run>) => r.scenarios.find(x => x.scenario === s)!;
      // Gas revenue on the combined lease = combined gross − oil-only gross (the oil stream is the same volume series).
      const gasRev = (k: "v1" | "v2") => at(both[k]).grossRevenue - at(oilOnly[k]).grossRevenue;
      expect(Math.abs(gasRev("v2") / gasRev("v1") / F - 1)).toBeLessThan(1e-9);
      expect(Math.abs(at(gasOnly.v2).grossRevenue / at(gasOnly.v1).grossRevenue / F - 1)).toBeLessThan(1e-9);
      // PV changes only through gas: the combined lease's PV-10 change equals the gas-only lease's.
      const dBoth = at(both.v2).pv10 - at(both.v1).pv10, dGas = at(gasOnly.v2).pv10 - at(gasOnly.v1).pv10;
      expect(dBoth).toBeGreaterThan(0);
      expect(Math.abs(dBoth / dGas - 1)).toBeLessThan(1e-9);
    }
  });
});

describe("AC4: a static_fallback deck is still never valued", () => {
  it("computeEconomics, the interest valuation and the flip analysis all refuse the placeholder deck", async () => {
    const deck = await getPriceDeck();
    expect(deck.source).toBe("static_fallback");
    const econ = computeEconomics(LEASE_OIL, LEASE_GAS, deck);
    expect(econ.sufficientData).toBe(false);
    expect(econ.offerRangeMid).toBeNull();
    expect(econ.unavailableReason).toContain("placeholder");
    const v = valueLeaseInterests(OWNERSHIP, { monthlyOilBbl: LEASE_OIL, monthlyGasMcf: LEASE_GAS, fieldName: "SPRABERRY (TREND AREA)", county: "MIDLAND" }, deck, 2);
    expect(v.status).toBe("unavailable");
    expect(v.reason).toContain("placeholder prices are not valued");
    expect(v.owners.every(o => o.pv10 === null)).toBe(true);
    expect(v.priceBasis).toContain("Static placeholder");
    expect(computeFlipAnalysis({ monthlyOilBbl: LEASE_OIL, monthlyGasMcf: LEASE_GAS }, deck, null).sufficientData).toBe(false);
  });
});

describe("AC5: one conversion site — every consumer uses the deck's $/Mcf unchanged", () => {
  it("computeEconomics, evaluatePrototype and the interest valuation price gas at exactly deck $/Mcf × volume", async () => {
    // $6.00/MMBtu keeps this gas-only lease above the operator's economic limit, so every path has volumes to price.
    const deck = await getPriceDeck(snapshotDb(recent(), 6, 6));
    const g = deck.scenarios.base.gasUsdMcf;
    expect(g).toBe(6 * F); // converted once, in eia-pricing.ts

    // computeEconomics: base gross revenue of a gas-only lease = forecast volume × g (same windowed fit and terminal rate).
    const econ = computeEconomics([], LEASE_GAS, deck);
    const volume = forecastNetCashFlowSeries({ monthlyOilBbl: [], monthlyGasMcf: LEASE_GAS }, deck.scenarios.base).forecastGasByMonth.reduce((a, b) => a + b, 0);
    expect(Math.abs(econ.scenarios.find(s => s.scenario === "base")!.grossRevenue / (volume * g) - 1)).toBeLessThan(1e-12);

    // evaluatePrototype: a full royalty (NRI 1) on a gas-only asset earns gross gas × the assumption's $/Mcf.
    const asset = { key: "TX:8:G:1", name: "TEST", monthlyOilBbl: [], monthlyGasMcf: LEASE_GAS, lastReportedMonth: "2026-07", producingWells: 2, fieldName: "SPRABERRY (TREND AREA)", county: "MIDLAND" };
    const a = { ...defaultAssumptions({ oilPriceUsdBbl: deck.scenarios.base.oilUsdBbl, gasPriceUsdMcf: g, priceBasis: describePriceDeck(deck), fieldName: asset.fieldName, county: asset.county, operatorNri: 0.75, operatorNriBasis: null }).assumptions, gasPriceUsdMcf: g, netRevenueInterest: 1 };
    const proto = evaluatePrototype(asset, a);
    expect(proto.status).toBe("calculated");
    const base = proto.scenarios!.base;
    expect(base.gasPriceUsdMcf).toBe(g);
    expect(base.lifeMonths).toBeGreaterThan(12);
    const rev = base.annual.reduce((t, y) => t + y.revenue, 0), mcf = base.annual.reduce((t, y) => t + y.grossGasMcf, 0);
    expect(Math.abs(rev / (mcf * g) - 1)).toBeLessThan(1e-12);

    // Interest valuation: one full royalty decimal = Σ gas × g × (1 − gas severance − ad valorem), discounted monthly at 10%.
    const v = valueLeaseInterests(OWNERSHIP, { monthlyOilBbl: [], monthlyGasMcf: LEASE_GAS, fieldName: "SPRABERRY (TREND AREA)", county: "MIDLAND" }, deck, 2);
    expect(v.status).toBe("valued");
    expect(v.baseForecast!.gasMcf.length).toBeGreaterThan(12);
    const r = monthlyDiscountRate(0.10);
    const expected = v.baseForecast!.gasMcf.reduce((t, q, i) => t + q * g * (1 - TX_SEVERANCE_TAX_GAS - AD_VALOREM_PCT_OF_REVENUE) / Math.pow(1 + r, i + 1), 0);
    expect(Math.abs(v.royaltyUnitPv10!.base / expected - 1)).toBeLessThan(1e-9);
  });

  it("an EIA-converted deck and a user-supplied deck at the same $/Mcf value identically (no source-dependent re-conversion)", async () => {
    const eia = await getPriceDeck(snapshotDb(recent()));
    const supplied: PriceDeck = { ...eia, source: "user_input", asOf: "supplied", ...USER_INPUT_DECK_BASIS, heatContentMmbtuPerMcf: undefined, heatContentSource: undefined, fromSnapshot: undefined, retrievedAt: undefined };
    expect(computeEconomics(LEASE_OIL, LEASE_GAS, supplied).scenarios).toEqual(computeEconomics(LEASE_OIL, LEASE_GAS, eia).scenarios);
    const input = { monthlyOilBbl: LEASE_OIL, monthlyGasMcf: LEASE_GAS, fieldName: "SPRABERRY (TREND AREA)", county: "MIDLAND" };
    expect(valueLeaseInterests(OWNERSHIP, input, supplied, 2).royaltyUnitPv10).toEqual(valueLeaseInterests(OWNERSHIP, input, eia, 2).royaltyUnitPv10);
  });
});

describe("AC3: price-assumption labels", () => {
  it("prints source, as-of (EIA period), retrieved-at, unit basis, heat content and method for each kind of deck", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-07T12:00:00Z"));
    const snap = await getPriceDeck(snapshotDb("2026-12-07T06:00:00.000Z"));
    expect(describePriceDeck(snap)).toBe("EIA recorded snapshot, period 2026-08, retrieved 2026-12-07 06:00 UTC; Henry Hub $/MMBtu converted to $/Mcf at 1.037 MMBtu/Mcf (EIA U.S. average heat content); Pricing method v2");
    const live: PriceDeck = { ...snap, source: "eia_live", fromSnapshot: undefined, asOf: "2026-11", retrievedAt: "2026-12-07T11:59:00.000Z" };
    expect(describePriceDeck(live)).toBe("Live EIA, period 2026-11, retrieved 2026-12-07 11:59 UTC; Henry Hub $/MMBtu converted to $/Mcf at 1.037 MMBtu/Mcf (EIA U.S. average heat content); Pricing method v2");
    expect(describePriceDeck(await getPriceDeck())).toBe("Static placeholder prices (not a live quote; not valued), as of 2026-08-04; gas is a $/Mcf placeholder, not converted; Pricing method v2");
    const supplied: PriceDeck = { source: "user_input", asOf: "supplied 2026-12-07", ...USER_INPUT_DECK_BASIS, wtiSpotUsdBbl: 70, henryHubUsdMcf: 3, scenarios: snap.scenarios };
    expect(describePriceDeck(supplied)).toBe("User-supplied prices, supplied 2026-12-07; gas supplied in $/Mcf, not converted; Pricing method v2");
  });

  it("puts the line on the interest valuation's price basis", async () => {
    const deck = await getPriceDeck(snapshotDb(recent()));
    const v = valueLeaseInterests(OWNERSHIP, { monthlyOilBbl: LEASE_OIL, monthlyGasMcf: LEASE_GAS, fieldName: "SPRABERRY (TREND AREA)", county: "MIDLAND" }, deck, 2);
    expect(v.priceBasis).toBe(`price deck: ${describePriceDeck(deck)}`);
  });
});

describe("AC6: a stored deck or report without pricingMethodVersion is pricing method v1, never v2", () => {
  // As stored before the fix: a recorded pull labeled eia_live + fromSnapshot, no unit basis, no version.
  const stored = JSON.stringify(v1DeckFromSameRow("2026-11-20T06:00:00.000Z"));

  it("labels the legacy payload v1 on every surface that prints a deck", () => {
    const legacy = JSON.parse(stored) as PriceDeck;
    expect(pricingMethodVersionOf(legacy)).toBe(1);
    expect(pricingMethodLabel(legacy)).toBe("Pricing method v1 (before the 2026-12 gas-unit fix)");
    const line = describePriceDeck(legacy);
    expect(line).toBe("EIA recorded snapshot, period 2026-08, retrieved 2026-11-20 06:00 UTC; EIA Henry Hub $/MMBtu used as $/Mcf, no conversion; Pricing method v1 (before the 2026-12 gas-unit fix)");
    expect(deckLabelFor(legacy)).toContain("Pricing method v1 (before the 2026-12 gas-unit fix)");
    const v = valueLeaseInterests(OWNERSHIP, { monthlyOilBbl: LEASE_OIL, monthlyGasMcf: LEASE_GAS, fieldName: "SPRABERRY (TREND AREA)", county: "MIDLAND" }, legacy, 2);
    for (const text of [line, deckLabelFor(legacy), v.priceBasis]) {
      expect(text).toContain("Pricing method v1");
      expect(text).not.toMatch(/v2/);
    }
  });

  it("an explicit version is kept as stored; only new decks carry v2", async () => {
    expect(pricingMethodLabel({ pricingMethodVersion: 1 })).toBe("Pricing method v1 (before the 2026-12 gas-unit fix)");
    expect(pricingMethodLabel({})).toBe("Pricing method v1 (before the 2026-12 gas-unit fix)");
    expect(PRICING_METHOD_VERSION).toBe(2);
    expect((await getPriceDeck()).pricingMethodVersion).toBe(2);
    expect((await getPriceDeck(snapshotDb(recent()))).pricingMethodVersion).toBe(2);
  });
});
