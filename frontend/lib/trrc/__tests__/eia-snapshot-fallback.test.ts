import { describe, it, expect, beforeEach } from "vitest";
import { getPriceDeck, usdPerMmbtuToUsdPerMcf, EIA_AVG_HEAT_CONTENT_MMBTU_PER_MCF, PRICING_METHOD_VERSION } from "../eia-pricing";

const snapshot = (retrievedAt: string) => ({
  from: () => { const q: Record<string, unknown> = { select: () => q, order: () => q, limit: () => q,
    maybeSingle: async () => ({ data: { period: "2026-08", wti_spot_usd_bbl: 83.9, henry_hub_usd_mmbtu: 2.78, wti_trailing_12_usd_bbl: 80, henry_hub_trailing_12_usd_mmbtu: 3, retrieved_at: retrievedAt }, error: null }) }; return q; },
});

describe("getPriceDeck without live EIA", () => {
  beforeEach(() => { delete process.env.EIA_API_KEY; });
  it("uses the latest recorded EIA deck and says so", async () => {
    const retrievedAt = new Date(Date.now() - 3 * 3600_000).toISOString();
    const deck = await getPriceDeck(snapshot(retrievedAt) as never);
    // A recorded pull is labeled as one: eia_snapshot, the EIA period as asOf, its retrieval time, fromSnapshot kept.
    expect(deck).toMatchObject({ source: "eia_snapshot", asOf: "2026-08", retrievedAt, wtiSpotUsdBbl: 83.9, fromSnapshot: true,
      gasUnitBasis: "converted_from_usd_per_mmbtu", heatContentMmbtuPerMcf: EIA_AVG_HEAT_CONTENT_MMBTU_PER_MCF, heatContentSource: "eia_us_average", pricingMethodVersion: PRICING_METHOD_VERSION });
    // The stored columns are $/MMBtu: spot 2.78 and trailing 3.00 convert to $/Mcf before any scenario multiplier.
    expect(deck.henryHubUsdMcf).toBe(usdPerMmbtuToUsdPerMcf(2.78, EIA_AVG_HEAT_CONTENT_MMBTU_PER_MCF));
    expect(deck.scenarios.strip.gasUsdMcf).toBe(usdPerMmbtuToUsdPerMcf(3, EIA_AVG_HEAT_CONTENT_MMBTU_PER_MCF));
    expect(deck.scenarios.stress.gasUsdMcf).toBe(usdPerMmbtuToUsdPerMcf(2.78, EIA_AVG_HEAT_CONTENT_MMBTU_PER_MCF) * 0.75);
    expect(deck.scenarios.stress.oilUsdBbl).toBeCloseTo(83.9 * 0.75, 10);
  });
  it("never uses a stale recording, and never values on the placeholder", async () => {
    const deck = await getPriceDeck(snapshot(new Date(Date.now() - 90 * 86_400_000).toISOString()) as never);
    expect(deck.source).toBe("static_fallback");
    expect((await getPriceDeck()).source).toBe("static_fallback");
  });
});
