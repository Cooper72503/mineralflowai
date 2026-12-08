/**
 * Phase 0 P0-C, AC3 and AC6 on the Decision Record: the deal JSON (what
 * ?format=json returns) and the PDF model carry the price-assumption line —
 * source, as-of, retrieved-at, gas unit basis, heat content and pricing
 * method. Synthetic fixture deal; the database read is mocked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { auditFixture } from "./report-audit-fixture";
import { renderDecisionRecordPdf } from "../decision-record-pdf";
import { getPriceDeck, type PriceDeck } from "../../eia-pricing";

const snapshotDb = (retrievedAt: string) => ({
  from: () => { const q: Record<string, unknown> = { select: () => q, order: () => q, limit: () => q,
    maybeSingle: async () => ({ data: { period: "2026-08", wti_spot_usd_bbl: 83.9, henry_hub_usd_mmbtu: 2.78, wti_trailing_12_usd_bbl: 80, henry_hub_trailing_12_usd_mmbtu: 3, retrieved_at: retrievedAt }, error: null }) }; return q; },
}) as never;

const LINE = "EIA recorded snapshot, period 2026-08, retrieved 2026-12-07 06:00 UTC; Henry Hub $/MMBtu converted to $/Mcf at 1.037 MMBtu/Mcf (EIA U.S. average heat content); Pricing method v2";
const LABEL = `WTI Cushing $83.90/bbl, Henry Hub $2.88/Mcf (live EIA unavailable at report time). Price basis: ${LINE}`;
const flat = (t: string) => t.replace(/\s+/g, "");

async function pdfText(input: Parameters<typeof renderDecisionRecordPdf>[0]) {
  const pdf = await renderDecisionRecordPdf(input);
  const parse = (await import("pdf-parse/lib/pdf-parse.js")).default as (b: Buffer) => Promise<{ text: string }>;
  return (await parse(pdf)).text;
}

let savedKey: string | undefined;
let deck: PriceDeck;
beforeEach(async () => {
  savedKey = process.env.EIA_API_KEY; delete process.env.EIA_API_KEY;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-07T12:00:00Z"));
  deck = await getPriceDeck(snapshotDb("2026-12-07T06:00:00.000Z"));
});
afterEach(() => { vi.useRealTimers(); if (savedKey === undefined) delete process.env.EIA_API_KEY; else process.env.EIA_API_KEY = savedKey; });

describe("Decision Record price-assumption line (pricing method v2)", () => {
  it("the deal JSON carries the deck's labels and the line", () => {
    const { deal } = auditFixture({ deck });
    const json = JSON.parse(JSON.stringify({ ok: true, deal })) as { deal: typeof deal };
    expect(json.deal.deck).toMatchObject({ source: "eia_snapshot", asOf: "2026-08", retrievedAt: "2026-12-07T06:00:00.000Z", fromSnapshot: true,
      gasUnitBasis: "converted_from_usd_per_mmbtu", heatContentMmbtuPerMcf: 1.037, heatContentSource: "eia_us_average", pricingMethodVersion: 2 });
    expect(json.deal.deckLabel).toBe(LABEL);
    expect(json.deal.sources.find(s => s.label === "Price deck")!.detail).toBe(LABEL);
  });

  it("the PDF model's price bases and the rendered PDF carry the line", async () => {
    const input = auditFixture({ deck });
    const basis = input.basisByLease["TX:8:O:1"];
    expect(basis.oilPriceUsdBbl).toBe(LABEL);
    expect(basis.gasPriceUsdMcf).toBe(`${LABEL}. Conversion: $/MMBtu × 1.037 MMBtu/Mcf (EIA U.S. average heat content) = $/Mcf. Lease heating value is unavailable; casinghead and rich gas can run above the U.S. average, so this can understate the lease's gas value; enter a realized $/Mcf price when known.`);
    // Starting gas price is the deck's converted $/Mcf (2.78 × 1.037), rounded to the cent as before.
    expect(input.record.leases[0].economics.assumptions.gasPriceUsdMcf).toBe(2.88);
    const text = flat(await pdfText(input));
    expect(text).toContain(flat(`Price source: ${LABEL}.`));
    expect(text).toContain(flat("1.037 MMBtu/Mcf"));
    expect(text).not.toContain(flat("1.000 MMBtu/Mcf"));
    expect(text).not.toContain(flat("Pricing method v1"));
  }, 30000);
});

describe("a deck stored before pricing method v2 renders as v1", () => {
  it("never stamps v2 on the legacy deck's Decision Record", async () => {
    const legacy = { source: "eia_live", asOf: "2026-08", retrievedAt: "2026-11-20T06:00:00.000Z", fromSnapshot: true, wtiSpotUsdBbl: 83.9, henryHubUsdMcf: 2.78,
      scenarios: Object.fromEntries(["stress", "base", "strip", "upside"].map(k => [k, { oilUsdBbl: 83.9, gasUsdMcf: 2.78 }])) } as unknown as PriceDeck;
    const input = auditFixture({ deck: legacy });
    expect(input.deal.deckLabel).toContain("Pricing method v1 (before the 2026-12 gas-unit fix)");
    expect(input.basisByLease["TX:8:O:1"].gasPriceUsdMcf).toContain("Conversion assumption: 1.000 MMBtu/Mcf");
    const text = flat(await pdfText(input));
    expect(text).toContain(flat("Pricing method v1 (before the 2026-12 gas-unit fix)"));
    expect(text).not.toContain(flat("Pricing method v2"));
  }, 30000);
});
