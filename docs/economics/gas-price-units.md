# Gas price units: Henry Hub $/MMBtu to $/Mcf (pricing method v2)

Phase 0 P0-C, December 2026. Code: `frontend/lib/trrc/eia-pricing.ts` (the deck and the conversion) and `frontend/lib/trrc/price-deck-label.ts` (the price-assumption line). Tests: `frontend/lib/trrc/__tests__/gas-price-units.test.ts`, `eia-pricing.test.ts`, `eia-snapshot-fallback.test.ts` and `frontend/lib/trrc/deal/__tests__/price-assumption-line.test.ts`.

## The problem
EIA publishes the Henry Hub spot price (series `RNGWHHD`) in dollars per million Btu ($/MMBtu), which is a price per unit of energy. The retrieval worker stores the same $/MMBtu values in `eia_price_snapshots.henry_hub_usd_mmbtu` and `henry_hub_trailing_12_usd_mmbtu` (migration 040). Every economics consumer prices gas volumes in dollars per thousand cubic feet ($/Mcf). Before this change, the deck put the $/MMBtu figure straight into `henryHubUsdMcf` and every `scenarios.*.gasUsdMcf`. That treated one Mcf as exactly 1.000 MMBtu.

## The conversion
`$/Mcf = $/MMBtu × heat content (MMBtu/Mcf)`

- `usdPerMmbtuToUsdPerMcf(usdPerMmbtu, heatContentMmbtuPerMcf)` in `eia-pricing.ts` is the only place a gas price changes unit.
- On both EIA paths (live, and the recorded snapshot), it is applied to the Henry Hub spot and the trailing 12-month average. The stress (× 0.75) and upside (× 1.25) multipliers are applied after the conversion. A scenario output is never converted.
- Oil prices are not touched.
- The retrieval worker and the snapshot schema are unchanged. The stored $/MMBtu columns are correct as stored.

## The factor, cited
`EIA_AVG_HEAT_CONTENT_MMBTU_PER_MCF = 1.037`

| | |
|---|---|
| Publisher | U.S. Energy Information Administration (EIA) |
| URL | https://www.eia.gov/dnav/ng/ng_cons_heat_dcu_nus_a.htm |
| Table | "Heat Content of Natural Gas Consumed" (annual), Area: U.S., row "Total Consumption". The "Delivered to Consumers" row shows the same 2025 figure. |
| Data vintage | 2025 annual value; the table's release date is 11/30/2026 |
| Figure as published | 1,037 Btu per cubic foot |
| As used | 1,037 Btu/cf × 1,000 cf/Mcf ÷ 1,000,000 Btu/MMBtu = 1.037 MMBtu/Mcf |
| Date read | 2026-12-07 |

The same citation is in the constant's code comment and in `EIA_HEAT_CONTENT_CITATION`. A unit test pins both.

Every converted deck records `heatContentMmbtuPerMcf: 1.037` and `heatContentSource: "eia_us_average"`.

### Caveat: rich gas
This is one U.S. average. Casinghead gas and rich Permian gas can carry more heat than the U.S. average, so for those leases this factor can understate heat content and therefore the gas value. A lease's own heating value is not measured anywhere in the pipeline. The Decision Record's gas-price basis says so and asks for a realized $/Mcf price when one is known.

### Not included (TBD-Cooper)
- No per-run, per-basin or per-lease heat-content override.
- No environment variable or other configurability.
- No plausibility bounds or tolerances on the factor.

`getPriceDeck` takes only the database client. A test checks that `eia-pricing.ts` reads no environment variable other than `EIA_API_KEY`.

## Decks that are not converted
- **Static placeholder** (`static_fallback`): `STATIC_HH_USD_MCF = 3.0` is declared in $/Mcf and is not converted. It is labeled `gasUnitBasis: "static_placeholder_usd_per_mcf"`, as of 2026-08-04. As before, nothing is valued on it: `computeEconomics`, the interest valuation and the flip analysis all return "unavailable". A test pins this.
- **User input** (`user_input`): a supplied gas price is $/Mcf by contract and is not converted. It is labeled `gasUnitBasis: "user_supplied_usd_per_mcf"`. These decks are built in three places: the package price overrides (`deal/build.ts`, `deckWithOverrides`), the interactive recalculation (`recalculate-economics/route.ts`) and `frontend/scripts/buttercup-econ-check.ts`.

## Labels on every deck
| Field | Live EIA | Recorded EIA snapshot | Static placeholder | User input |
|---|---|---|---|---|
| `source` | `eia_live` | `eia_snapshot` (was `eia_live`) | `static_fallback` | `user_input` |
| `asOf` | EIA period | EIA period | `2026-08-04` | as supplied |
| `retrievedAt` | yes | yes | no | no |
| `fromSnapshot` | no | `true` (kept for compatibility) | no | no |
| `gasUnitBasis` | `converted_from_usd_per_mmbtu` | `converted_from_usd_per_mmbtu` | `static_placeholder_usd_per_mcf` | `user_supplied_usd_per_mcf` |
| `heatContentMmbtuPerMcf`, `heatContentSource` | 1.037, `eia_us_average` | 1.037, `eia_us_average` | no | no |
| `pricingMethodVersion` | 2 | 2 | 2 | 2 |

The price-assumption line (`describePriceDeck`) is printed in the single-well report PDF, in the Decision Record and acquisition report (through the deal's `deckLabel` and its "Price deck" source), in the deal JSON, in every price assumption's basis, in the interest valuation's price basis, and in the recalculation response. Example:

`EIA recorded snapshot, period 2026-08, retrieved 2026-12-07 06:00 UTC; Henry Hub $/MMBtu converted to $/Mcf at 1.037 MMBtu/Mcf (EIA U.S. average heat content); Pricing method v2`

## Pricing method v1 and v2
- **v2** (`PRICING_METHOD_VERSION = 2`): this change. Every new deck carries `pricingMethodVersion: 2`. A user-initiated recalculation builds a v2 user-input deck and returns its labels.
- **v1**: any stored deck or report without `pricingMethodVersion`. On an EIA deck, that means EIA's $/MMBtu was used as $/Mcf, with no conversion. When such a payload is re-rendered or exported, it is labeled `Pricing method v1 (before the 2026-12 gas-unit fix)` and never v2. A stored recorded pull (`eia_live` + `fromSnapshot: true`) is still described as an EIA recorded snapshot.
- Saved reports are not recalculated or altered. The version is part of the deck JSON, so no database migration is needed.

## Before and after, one sample deck
The deck is a recorded EIA snapshot for period 2026-08: WTI $83.90/bbl spot and $80.00/bbl trailing; Henry Hub $2.78/MMBtu spot and $3.00/MMBtu trailing. The lease is the synthetic oil + gas test lease from `economics.test.ts` (Arps b 0.8, Di 0.04/month; oil qi 2,000 bbl/month, gas qi 8,000 Mcf/month, 36 months), run through `computeEconomics`.

| Gas price ($/Mcf) | v1 (no conversion) | v2 (× 1.037) |
|---|---|---|
| Stress | 2.0850 | 2.1621 |
| Base | 2.7800 | 2.8829 |
| Strip (trailing 12) | 3.0000 | 3.1110 |
| Upside | 3.4750 | 3.6036 |

| Base scenario | v1 | v2 | Change |
|---|---|---|---|
| Oil revenue | $4,749,173.71 | $4,749,173.71 | none |
| Gas revenue | $671,865.03 | $696,724.04 | +$24,859.01 (× 1.037000000000) |
| PV-10 | $2,361,464.97 | $2,375,289.32 | +$13,824.36, all from gas |

The test `AC2: golden lease` checks the same relationships: gas revenue scales by exactly 1.037 (relative error below 1e-9), oil revenue is unchanged, and the PV-10 change equals the gas-only lease's change.
