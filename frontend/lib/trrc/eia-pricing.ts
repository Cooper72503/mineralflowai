/**
 * Commodity price deck for the Economic Evaluation report section — feeds
 * NPV/PV-10/PV-15 scenario math in economics.ts.
 *
 * Live path (EIA_API_KEY set): pulls WTI Cushing spot (series RWTC,
 * petroleum/pri/spt) and Henry Hub spot (series RNGWHHD, natural-gas/pri/fut)
 * from EIA's free API v2 (api.eia.gov). NOT live-verified against a real key
 * yet — Cooper needs to register a free key at eia.gov/opendata and provide
 * it before this path can be confirmed end-to-end; the route/series IDs
 * here are based on EIA's own published API v2 documentation, not a live
 * capture, unlike every scraper elsewhere in this codebase. Verify this
 * comment can be removed once a real key confirms it live.
 *
 * Fallback path (no key, or the live call fails for any reason): a small,
 * clearly-dated static price row. `source: "static_fallback"` propagates
 * into the report so a reader always knows which basis was used — this is
 * never silently presented as live data.
 *
 * Gas units (pricing method v2, 2026-12): EIA publishes Henry Hub in $/MMBtu,
 * an energy price; every economics consumer prices gas volumes in $/Mcf. The
 * EIA paths convert once, here, with EIA's published U.S. average heat
 * content (usdPerMmbtuToUsdPerMcf is the only place a gas price changes
 * unit). Every deck says where its numbers came from, the unit basis of its
 * gas price and the pricing method it was built under. A stored deck with no
 * pricingMethodVersion is v1: EIA $/MMBtu used as $/Mcf, no conversion.
 * See docs/economics/gas-price-units.md.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

export interface ScenarioPrice {
  oilUsdBbl: number;
  gasUsdMcf: number;
}

/**
 * Pricing method of every deck built by this code. A deck or report stored
 * without `pricingMethodVersion` is version 1 (before the 2026-12 gas-unit
 * fix: EIA Henry Hub $/MMBtu used as $/Mcf, no conversion) and is never
 * stamped as version 2.
 */
export const PRICING_METHOD_VERSION = 2;

/** The unit basis of every gas price on a deck. */
export type GasUnitBasis =
  /** EIA Henry Hub $/MMBtu converted to $/Mcf with the cited heat content. */
  | "converted_from_usd_per_mmbtu"
  /** The static placeholder, declared in $/Mcf; never converted, never valued. */
  | "static_placeholder_usd_per_mcf"
  /** A user-supplied gas price, $/Mcf by contract; never converted. */
  | "user_supplied_usd_per_mcf";

export interface PriceDeck {
  /**
   * eia_live: pulled from EIA at build time. eia_snapshot: the latest
   * recorded EIA pull (eia_price_snapshots), used when live EIA failed.
   * static_fallback: the placeholder, never valued. user_input: supplied.
   * Decks stored before pricing method v2 carry "eia_live" with
   * fromSnapshot: true for a recorded pull.
   */
  source: "eia_live" | "eia_snapshot" | "static_fallback" | "user_input";
  asOf: string; // date (or period label) the price basis reflects; the EIA period for EIA decks
  /** When the EIA values were retrieved (live and snapshot). */
  retrievedAt?: string;
  /** True when live EIA failed and the latest recorded EIA pull was used. Kept for compatibility with source "eia_snapshot". */
  fromSnapshot?: boolean;
  /** Unit basis of every gas price on the deck. Set on every deck built since pricing method v2; absent on decks stored earlier. */
  gasUnitBasis?: GasUnitBasis;
  /** Heat content used to convert $/MMBtu to $/Mcf; present only when converted. */
  heatContentMmbtuPerMcf?: number;
  /** Where that heat content came from; present only when converted. */
  heatContentSource?: "eia_us_average";
  /** PRICING_METHOD_VERSION when built. Absent means version 1 (see PRICING_METHOD_VERSION). */
  pricingMethodVersion?: number;
  wtiSpotUsdBbl: number;
  /** Henry Hub spot in $/Mcf: converted from EIA's $/MMBtu on EIA decks (field name predates the conversion). */
  henryHubUsdMcf: number;
  scenarios: {
    stress: ScenarioPrice;
    base: ScenarioPrice;
    strip: ScenarioPrice;
    upside: ScenarioPrice;
  };
}

/**
 * EIA's published U.S. average heat content of natural gas, as MMBtu per Mcf.
 *
 *   Publisher:  U.S. Energy Information Administration (EIA)
 *   URL:        https://www.eia.gov/dnav/ng/ng_cons_heat_dcu_nus_a.htm
 *   Table:      "Heat Content of Natural Gas Consumed" (annual), Area: U.S.,
 *               row "Total Consumption" (Delivered to Consumers shows the same 2025 figure)
 *   Vintage:    2025 annual value; table release date 11/30/2026
 *   Figure:     1,037 Btu per cubic foot
 *   As used:    1,037 Btu/cf × 1,000 cf/Mcf ÷ 1,000,000 Btu/MMBtu = 1.037 MMBtu/Mcf
 *   Read on:    2026-12-07
 *
 * A single U.S. average: casinghead and rich Permian gas can run above it, so
 * it can understate a lease's heat content. No per-run or per-basin override,
 * bound or tolerance is implemented (TBD-Cooper).
 */
export const EIA_AVG_HEAT_CONTENT_MMBTU_PER_MCF = 1.037;

/** The citation behind EIA_AVG_HEAT_CONTENT_MMBTU_PER_MCF, pinned by a unit test. */
export const EIA_HEAT_CONTENT_CITATION = {
  publisher: "U.S. Energy Information Administration (EIA)",
  url: "https://www.eia.gov/dnav/ng/ng_cons_heat_dcu_nus_a.htm",
  table: "Heat Content of Natural Gas Consumed",
  area: "U.S.",
  row: "Total Consumption",
  vintage: "2025 annual value; table release date 11/30/2026",
  publishedFigure: 1037,
  publishedUnit: "Btu per cubic foot",
  readOn: "2026-12-07",
} as const;

/**
 * The only place a gas price changes unit: $/MMBtu × MMBtu/Mcf = $/Mcf.
 * Applied to EIA's Henry Hub spot and trailing average before any scenario
 * multiplier; a scenario output is never converted.
 */
export function usdPerMmbtuToUsdPerMcf(usdPerMmbtu: number, heatContentMmbtuPerMcf: number): number {
  return usdPerMmbtu * heatContentMmbtuPerMcf;
}

// Placeholder static deck — set 2026-08-04, needs manual refreshing until a
// live EIA_API_KEY is wired in. Deliberately conservative round numbers,
// not a fabricated precise quote.
const STATIC_AS_OF = "2026-08-04";
const STATIC_WTI_USD_BBL = 70;
/** Placeholder gas price declared in $/Mcf (not $/MMBtu); never converted, and a static deck is never valued. */
const STATIC_HH_USD_MCF = 3.0;

const STRESS_FACTOR = 0.75;
const UPSIDE_FACTOR = 1.25;

/** What every user-supplied deck carries: its gas price is $/Mcf by contract and is never converted. */
export const USER_INPUT_DECK_BASIS = { gasUnitBasis: "user_supplied_usd_per_mcf", pricingMethodVersion: PRICING_METHOD_VERSION } as const satisfies Partial<PriceDeck>;

function average(values: number[]): number {
  return values.length > 0 ? values.reduce((a, b) => a + b, 0) / values.length : 0;
}

type UnitFields = Pick<PriceDeck, "gasUnitBasis" | "heatContentMmbtuPerMcf" | "heatContentSource">;

/** Gas inputs are already $/Mcf here; the scenario multipliers apply to $/Mcf. */
function buildDeck(source: PriceDeck["source"], asOf: string, wtiSpot: number, gasSpotUsdMcf: number, wtiStrip: number, gasStripUsdMcf: number, unit: UnitFields): PriceDeck {
  return {
    source,
    asOf,
    ...unit,
    pricingMethodVersion: PRICING_METHOD_VERSION,
    wtiSpotUsdBbl: wtiSpot,
    henryHubUsdMcf: gasSpotUsdMcf,
    scenarios: {
      stress: { oilUsdBbl: wtiSpot * STRESS_FACTOR, gasUsdMcf: gasSpotUsdMcf * STRESS_FACTOR },
      base: { oilUsdBbl: wtiSpot, gasUsdMcf: gasSpotUsdMcf },
      // "Strip" here is a trailing-12-month EIA average, NOT a NYMEX futures
      // forward curve — EIA's free API doesn't expose futures data. Reported
      // as such in the UI; never presented as a real forward strip price.
      strip: { oilUsdBbl: wtiStrip, gasUsdMcf: gasStripUsdMcf },
      upside: { oilUsdBbl: wtiSpot * UPSIDE_FACTOR, gasUsdMcf: gasSpotUsdMcf * UPSIDE_FACTOR },
    },
  };
}

/** EIA's Henry Hub values are $/MMBtu: converted once, before the scenario multipliers. */
function buildEiaDeck(source: "eia_live" | "eia_snapshot", asOf: string, wtiSpot: number, hhSpotUsdMmbtu: number, wtiStrip: number, hhStripUsdMmbtu: number): PriceDeck {
  const heat = EIA_AVG_HEAT_CONTENT_MMBTU_PER_MCF;
  return buildDeck(source, asOf, wtiSpot, usdPerMmbtuToUsdPerMcf(hhSpotUsdMmbtu, heat), wtiStrip, usdPerMmbtuToUsdPerMcf(hhStripUsdMmbtu, heat),
    { gasUnitBasis: "converted_from_usd_per_mmbtu", heatContentMmbtuPerMcf: heat, heatContentSource: "eia_us_average" });
}

async function fetchEiaSeries(route: string, seriesId: string, apiKey: string, points: number): Promise<{ period: string; value: number }[]> {
  const url = `https://api.eia.gov/v2/${route}/data/?api_key=${encodeURIComponent(apiKey)}&frequency=monthly&data[0]=value&facets[series][]=${seriesId}&sort[0][column]=period&sort[0][direction]=desc&length=${points}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`EIA API ${route} returned HTTP ${res.status}`);
  const json = await res.json() as { response?: { data?: Array<{ period?: string; value?: number | string }> } };
  const rows = json.response?.data ?? [];
  return rows
    .map(r => ({ period: String(r.period ?? ""), value: Number(r.value) }))
    .filter(r => r.period && isFinite(r.value));
}

export const EIA_SERIES = [
  { route: "petroleum/pri/spt", series: "RWTC", name: "WTI Cushing spot" },
  { route: "natural-gas/pri/fut", series: "RNGWHHD", name: "Henry Hub spot" },
] as const;

/** A recorded EIA pull older than this is not used for a report. */
export const SNAPSHOT_MAX_AGE_DAYS = 45;

/**
 * Live EIA first. When the live call fails and a database client is given,
 * the latest recorded EIA pull (written by the retrieval worker) is used and
 * labeled as a recorded snapshot with its retrieval time — the same EIA
 * values, not an estimate. Only when neither exists does the placeholder
 * deck appear, and nothing is valued on it. No heat-content override: both
 * EIA paths use EIA_AVG_HEAT_CONTENT_MMBTU_PER_MCF.
 */
export async function getPriceDeck(db?: SupabaseClient): Promise<PriceDeck> {
  const apiKey = process.env.EIA_API_KEY;
  if (apiKey) {
    try {
      const [wtiRows, hhRows] = await Promise.all([
        fetchEiaSeries(EIA_SERIES[0].route, EIA_SERIES[0].series, apiKey, 12),
        fetchEiaSeries(EIA_SERIES[1].route, EIA_SERIES[1].series, apiKey, 12),
      ]);
      if (wtiRows.length > 0 && hhRows.length > 0) {
        return { ...buildEiaDeck(
          "eia_live",
          wtiRows[0].period,
          wtiRows[0].value,
          hhRows[0].value, // $/MMBtu, as EIA publishes RNGWHHD
          average(wtiRows.map(r => r.value)),
          average(hhRows.map(r => r.value)), // $/MMBtu
        ), retrievedAt: new Date().toISOString() };
      }
    } catch {
      // Falls through to the recorded deck, then the placeholder — a
      // live-fetch failure must never surface as a crash or a
      // silently-wrong price, only a clearly labeled fallback.
    }
  }
  if (db) {
    const { data } = await db.from("eia_price_snapshots").select("period, wti_spot_usd_bbl, henry_hub_usd_mmbtu, wti_trailing_12_usd_bbl, henry_hub_trailing_12_usd_mmbtu, retrieved_at")
      .order("retrieved_at", { ascending: false }).limit(1).maybeSingle();
    if (data && Date.now() - Date.parse(String(data.retrieved_at)) <= SNAPSHOT_MAX_AGE_DAYS * 86_400_000) {
      // The snapshot columns are $/MMBtu as stored (migration 040).
      return { ...buildEiaDeck("eia_snapshot", String(data.period), Number(data.wti_spot_usd_bbl), Number(data.henry_hub_usd_mmbtu), Number(data.wti_trailing_12_usd_bbl), Number(data.henry_hub_trailing_12_usd_mmbtu)),
        retrievedAt: String(data.retrieved_at), fromSnapshot: true };
    }
  }
  return buildDeck("static_fallback", STATIC_AS_OF, STATIC_WTI_USD_BBL, STATIC_HH_USD_MCF, STATIC_WTI_USD_BBL, STATIC_HH_USD_MCF, { gasUnitBasis: "static_placeholder_usd_per_mcf" });
}

