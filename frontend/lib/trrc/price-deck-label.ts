/**
 * The price-assumption line: how every surface (report PDF, Decision Record,
 * deal JSON, interest valuation, assumption basis) says where a deck's
 * numbers came from, the unit basis of its gas price, the heat content used
 * and the pricing method. Pure, with type-only imports, so it never needs the
 * EIA fetch module at run time. A deck or report stored without
 * pricingMethodVersion is described as pricing method v1, never v2.
 */
import type { PriceDeck } from "./eia-pricing";

/** True when the deck's prices came from EIA, live or recorded (including decks stored before pricing method v2). */
export function isEiaDeck(deck: Pick<PriceDeck, "source">): boolean {
  return deck.source === "eia_live" || deck.source === "eia_snapshot";
}

/** The pricing method a deck or stored report was built under: 1 when it carries no version. */
export function pricingMethodVersionOf(deck: Pick<PriceDeck, "pricingMethodVersion">): number {
  return typeof deck.pricingMethodVersion === "number" && Number.isFinite(deck.pricingMethodVersion) ? deck.pricingMethodVersion : 1;
}

/** "Pricing method v2", or for a deck stored without a version, "Pricing method v1 (before the 2026-12 gas-unit fix)". */
export function pricingMethodLabel(deck: Pick<PriceDeck, "pricingMethodVersion">): string {
  const v = pricingMethodVersionOf(deck);
  return v === 1 ? "Pricing method v1 (before the 2026-12 gas-unit fix)" : `Pricing method v${v}`;
}

const HEAT_CONTENT_SOURCE_LABEL: Record<NonNullable<PriceDeck["heatContentSource"]>, string> = { eia_us_average: "EIA U.S. average heat content" };

const utc = (iso: string) => { const t = Date.parse(iso); return Number.isFinite(t) ? `${new Date(t).toISOString().slice(0, 16).replace("T", " ")} UTC` : iso; };

/**
 * The price-assumption line printed wherever a deck is displayed or
 * exported: source, as-of (the EIA period for EIA decks), retrieval time,
 * gas unit basis, heat content and pricing method, e.g.
 * "EIA recorded snapshot, period 2026-08, retrieved 2026-12-07 06:00 UTC;
 * Henry Hub $/MMBtu converted to $/Mcf at 1.037 MMBtu/Mcf (EIA U.S. average
 * heat content); Pricing method v2". A deck stored without a version is
 * described as v1, never v2.
 */
export function describePriceDeck(deck: PriceDeck): string {
  const recorded = deck.source === "eia_snapshot" || (deck.source === "eia_live" && deck.fromSnapshot === true);
  const eia = isEiaDeck(deck);
  const source = recorded ? "EIA recorded snapshot" : eia ? "Live EIA" : deck.source === "user_input" ? "User-supplied prices" : "Static placeholder prices (not a live quote; not valued)";
  const when = eia ? `period ${deck.asOf}` : deck.source === "user_input" ? deck.asOf : `as of ${deck.asOf}`;
  const retrieved = deck.retrievedAt ? `, retrieved ${utc(deck.retrievedAt)}` : "";
  const v1 = pricingMethodVersionOf(deck) === 1;
  const unit =
    deck.gasUnitBasis === "converted_from_usd_per_mmbtu" ? `Henry Hub $/MMBtu converted to $/Mcf at ${deck.heatContentMmbtuPerMcf} MMBtu/Mcf (${deck.heatContentSource ? HEAT_CONTENT_SOURCE_LABEL[deck.heatContentSource] : "heat content source not recorded"})`
    : deck.gasUnitBasis === "static_placeholder_usd_per_mcf" ? "gas is a $/Mcf placeholder, not converted"
    : deck.gasUnitBasis === "user_supplied_usd_per_mcf" ? "gas supplied in $/Mcf, not converted"
    : v1 && eia ? "EIA Henry Hub $/MMBtu used as $/Mcf, no conversion"
    : "gas unit basis not recorded";
  return `${source}, ${when}${retrieved}; ${unit}; ${pricingMethodLabel(deck)}`;
}
