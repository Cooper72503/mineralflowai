import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { getPriceDeck, usdPerMmbtuToUsdPerMcf, EIA_AVG_HEAT_CONTENT_MMBTU_PER_MCF, PRICING_METHOD_VERSION } from "../eia-pricing";

// The live EIA HTTP call itself is verified live only, once a real
// EIA_API_KEY exists — consistent with this codebase's established
// convention of not unit-testing live third-party fetches (see
// county-records.test.ts's own header comment for the same rationale).
// These tests cover the static-fallback path and the pure scenario math,
// both fully deterministic without a network call.

describe("getPriceDeck — static fallback (no EIA_API_KEY)", () => {
  const originalKey = process.env.EIA_API_KEY;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    delete process.env.EIA_API_KEY;
  });

  afterEach(() => {
    if (originalKey === undefined) delete process.env.EIA_API_KEY;
    else process.env.EIA_API_KEY = originalKey;
    globalThis.fetch = originalFetch;
  });

  it("returns source: static_fallback and never claims to be live", async () => {
    const deck = await getPriceDeck();
    expect(deck.source).toBe("static_fallback");
    expect(deck.wtiSpotUsdBbl).toBeGreaterThan(0);
    expect(deck.henryHubUsdMcf).toBeGreaterThan(0);
  });

  it("scenario ordering is stress <= base <= upside for both commodities", async () => {
    const deck = await getPriceDeck();
    expect(deck.scenarios.stress.oilUsdBbl).toBeLessThanOrEqual(deck.scenarios.base.oilUsdBbl);
    expect(deck.scenarios.base.oilUsdBbl).toBeLessThanOrEqual(deck.scenarios.upside.oilUsdBbl);
    expect(deck.scenarios.stress.gasUsdMcf).toBeLessThanOrEqual(deck.scenarios.base.gasUsdMcf);
    expect(deck.scenarios.base.gasUsdMcf).toBeLessThanOrEqual(deck.scenarios.upside.gasUsdMcf);
  });

  it("base scenario prices match the reported spot prices exactly", async () => {
    const deck = await getPriceDeck();
    expect(deck.scenarios.base.oilUsdBbl).toBe(deck.wtiSpotUsdBbl);
    expect(deck.scenarios.base.gasUsdMcf).toBe(deck.henryHubUsdMcf);
  });

  it("labels the placeholder: static_fallback as of 2026-08-04, a $/Mcf placeholder never converted, pricing method v2", async () => {
    const deck = await getPriceDeck();
    expect(deck).toMatchObject({ source: "static_fallback", asOf: "2026-08-04", gasUnitBasis: "static_placeholder_usd_per_mcf", pricingMethodVersion: PRICING_METHOD_VERSION, henryHubUsdMcf: 3 });
    expect(deck.heatContentMmbtuPerMcf).toBeUndefined();
    expect(deck.heatContentSource).toBeUndefined();
    expect(deck.retrievedAt).toBeUndefined();
  });
});

describe("getPriceDeck — live fetch failure falls back gracefully", () => {
  const originalKey = process.env.EIA_API_KEY;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    process.env.EIA_API_KEY = "test-key-not-real";
    globalThis.fetch = (async () => {
      throw new Error("simulated network failure");
    }) as typeof fetch;
  });

  afterEach(() => {
    if (originalKey === undefined) delete process.env.EIA_API_KEY;
    else process.env.EIA_API_KEY = originalKey;
    globalThis.fetch = originalFetch;
  });

  it("falls back to a static deck rather than throwing when the key is set but the live call fails", async () => {
    const deck = await getPriceDeck();
    expect(deck.source).toBe("static_fallback");
  });
});

describe("getPriceDeck — live fetch success is trusted and labeled correctly", () => {
  const originalKey = process.env.EIA_API_KEY;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    process.env.EIA_API_KEY = "test-key-not-real";
    let call = 0;
    globalThis.fetch = (async () => {
      call++;
      const isWti = call === 1; // Promise.all preserves call order for the two fetches issued
      const body = isWti
        ? { response: { data: [{ period: "2026-07", value: 75 }, { period: "2026-06", value: 65 }] } }
        : { response: { data: [{ period: "2026-07", value: 3.5 }, { period: "2026-06", value: 2.5 }] } };
      return { ok: true, json: async () => body } as unknown as Response;
    }) as typeof fetch;
  });

  afterEach(() => {
    if (originalKey === undefined) delete process.env.EIA_API_KEY;
    else process.env.EIA_API_KEY = originalKey;
    globalThis.fetch = originalFetch;
  });

  it("uses the most recent period as spot and the average of returned points as the strip proxy", async () => {
    const deck = await getPriceDeck();
    expect(deck.source).toBe("eia_live");
    expect(deck.wtiSpotUsdBbl).toBe(75);
    // EIA's Henry Hub is $/MMBtu; the deck carries $/Mcf at the cited heat content.
    expect(deck.henryHubUsdMcf).toBeCloseTo(3.5 * EIA_AVG_HEAT_CONTENT_MMBTU_PER_MCF, 12);
    expect(deck.scenarios.strip.oilUsdBbl).toBeCloseTo(70, 5); // avg(75, 65)
    expect(deck.scenarios.strip.gasUsdMcf).toBeCloseTo(3 * EIA_AVG_HEAT_CONTENT_MMBTU_PER_MCF, 12);  // avg(3.5, 2.5) $/MMBtu, converted
  });

  it("labels the live deck: eia_live with retrievedAt, the converted unit basis, the cited heat content and pricing method v2", async () => {
    const before = Date.now();
    const deck = await getPriceDeck();
    expect(deck).toMatchObject({ source: "eia_live", asOf: "2026-07", gasUnitBasis: "converted_from_usd_per_mmbtu",
      heatContentMmbtuPerMcf: EIA_AVG_HEAT_CONTENT_MMBTU_PER_MCF, heatContentSource: "eia_us_average", pricingMethodVersion: PRICING_METHOD_VERSION });
    expect(deck.fromSnapshot).toBeUndefined();
    expect(Date.parse(deck.retrievedAt!)).toBeGreaterThanOrEqual(before - 1000);
  });

  it("applies the stress and upside multipliers after conversion", async () => {
    const deck = await getPriceDeck();
    const F = EIA_AVG_HEAT_CONTENT_MMBTU_PER_MCF;
    expect(deck.scenarios.base.gasUsdMcf).toBe(usdPerMmbtuToUsdPerMcf(3.5, F));
    expect(deck.scenarios.stress.gasUsdMcf).toBe(usdPerMmbtuToUsdPerMcf(3.5, F) * 0.75);
    expect(deck.scenarios.upside.gasUsdMcf).toBe(usdPerMmbtuToUsdPerMcf(3.5, F) * 1.25);
    // Oil is never touched by the gas conversion.
    expect(deck.scenarios.stress.oilUsdBbl).toBe(75 * 0.75);
    expect(deck.scenarios.upside.oilUsdBbl).toBe(75 * 1.25);
  });
});
