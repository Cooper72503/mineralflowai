/**
 * Economic evaluation — NPV/PV-10/PV-15, offer range, and breakeven price,
 * built on top of the existing Arps decline-curve engine (decline-curve.ts).
 * This is screening-grade analysis, not a certified reserves report: same
 * caveat that already governs decline-curve.ts (lease-level TRRC
 * production, not certified single-well data) applies here too, plus the
 * cost assumptions below are generic or basin-typical defaults, not
 * lease-specific.
 *
 * IRR and payout months are computed only when the caller supplies a real
 * proposed purchase price (an optional input, threaded from the run's
 * `purchase_price` field — see the due-diligence intake form). Both are
 * derived from the BASE price scenario's forecasted monthly net cash flow
 * with the purchase price as the month-0 outflow — not from PV-10, which
 * needs no purchase price at all. When no purchase price is supplied,
 * `irr`/`payoutMonths` are null with a clear disclosure string, same as
 * before — never a fabricated number against a price nobody entered.
 */

import { fitArpsDecline, fitArpsDeclineWindowed, forecastToTerminalRate, stabilizedRate, MAX_FORECAST_MONTHS, type DeclineCurveFit } from "./decline-curve";
import type { PriceDeck, ScenarioPrice } from "./eia-pricing";
import { classifyBasin, loeMidpoint, checkDeclineAgainstBasin, type BasinBenchmark } from "./basin-benchmarks";

// Real Texas statutory severance tax rates — Texas Tax Code §201 (natural
// gas, 7.5% of market value) and §202 (oil, 4.6% of market value).
export const TX_SEVERANCE_TAX_OIL = 0.046;
export const TX_SEVERANCE_TAX_GAS = 0.075;

// A single transparent LOE (lease operating expense) default, used only
// when the well's basin can't be classified (see basin-benchmarks.ts) —
// when it can, the basin's own typical-range midpoint is used instead of
// this flat figure.
export const DEFAULT_LOE_USD_PER_BOE = 12;

// Generic ad valorem burden, expressed as a fraction of gross revenue —
// Texas ad valorem tax on mineral interests is assessed per-county on
// appraised production value, not a single statewide rate; this is a
// rough, commonly-cited representative figure, not a real per-county
// rate. Always disclosed as such, never presented as county-specific.
export const AD_VALOREM_PCT_OF_REVENUE = 0.02;

// Generic workover reserve — a per-BOE set-aside for periodic remedial
// work (pump/rod replacement, etc.) to sustain production, not a
// lease-specific AFE estimate.
export const WORKOVER_RESERVE_USD_PER_BOE = 2;

// Generic saltwater disposal cost, only applied when water production is
// actually known (see computeEconomics) — most TRRC production queries do
// not report water volume at all, so this commonly evaluates to "not
// modeled" rather than a number, which is the correct, honest behavior,
// not a bug.
export const SWD_DISPOSAL_USD_PER_BBL_WATER = 1.0;

// Generic gas stripper-well economic limit, analogous to decline-curve.ts's
// 150 BBL/month oil terminal rate — not a sourced per-basin figure.
const GAS_TERMINAL_RATE_MCF_PER_MONTH = 500;

const MCF_PER_BOE = 6; // standard oil-equivalent conversion, 6 Mcf gas = 1 BOE

export type Scenario = "stress" | "base" | "strip" | "upside";

export interface ScenarioResult {
  scenario: Scenario;
  pv10: number;
  pv15: number;
  grossRevenue: number;
  severanceTax: number;
  adValorem: number;
  loe: number;
  workoverReserve: number;
  swdDisposal: number;
  netCashFlow: number;
}

export interface EconomicEvaluation {
  unavailableReason?: string;
  sufficientData: boolean; // false when neither oil nor gas had enough history for any Arps fit
  oilFit: DeclineCurveFit | null;
  gasFit: DeclineCurveFit | null;
  priceDeck: PriceDeck;
  scenarios: ScenarioResult[];
  offerRangeLow: number | null;   // = stress scenario PV-10
  offerRangeMid: number | null;   // = base scenario PV-10
  offerRangeHigh: number | null;  // = upside scenario PV-10
  irr: number | null; // annualized %, from monthly IRR compounded — null when no purchase price was supplied or the cash flow never recoups it
  payoutMonths: number | null; // null when no purchase price was supplied, or cumulative undiscounted net cash flow never reaches it within the forecast horizon
  irrPayoutNote: string;
  costAssumptionNote: string;
  // Flat oil price (holding the base scenario's gas price and all cost
  // assumptions fixed) at which cumulative undiscounted net cash flow over
  // the forecast horizon is exactly zero. null when there's no oil
  // production to solve against (e.g. a pure, already-depleted gas well).
  breakevenOilPriceUsdBbl: number | null;
  basin: BasinBenchmark | null;
  loeUsdPerBoe: number; // the LOE figure actually used — basin midpoint if classified, else DEFAULT_LOE_USD_PER_BOE
  declineSanityCheck: { inRange: boolean; typicalAnnualRangePct: [number, number] } | null;
  /** Set when the decline was fit to a window after a production step change (infill wells); disclosed on the report. */
  declineWindowNote: string | null;
  stabilizedOilRateBblPerMonth: number | null;
  swdModeled: boolean; // false when no water production data was available to model disposal cost against
}

export function monthlyDiscountRate(annualRate: number): number {
  return Math.pow(1 + annualRate, 1 / 12) - 1;
}

/** Explicit conditional operating inputs. WI bears costs; NRI receives revenue.
 * Omission preserves the existing gross screening model exactly.
 */
export interface OperatingCashFlowAssumptions {
  workingInterest: number;
  netRevenueInterest: number;
  variableLoeUsdPerBoe: number;
  workoverReserveUsdPerBoe: number;
  adValoremFraction: number;
  oilSeveranceFraction: number;
  gasSeveranceFraction: number;
}

export interface MonthlyEconomics {
  grossRevenue: number; severanceTax: number; adValorem: number;
  loe: number; workoverReserve: number; swdDisposal: number; netCashFlow: number;
}

// NGL and Waha basis — real gaps raised directly in the 2026-08-18 Novi
// call ("What happens if NGLs? What happens if WAHA is this?"). There is
// no live-sourced NGL yield or Waha differential feed anywhere in this
// codebase, and inventing one — a guessed multiplier presented as if it
// were retrieved — would violate the evidence-first rule this entire
// product is built on. So neither is modeled as automated data: both are
// explicit, optional, user-supplied assumptions, entered the same way a
// user already overrides oil/gas price in the interactive Economics tab.
// That's not a lesser version of what Scott asked for — his own framing
// was a "what if assumptions" tool ("here's my different price decks..."),
// which is exactly this.
//
// NGL revenue is folded into the gas-side revenue bucket and taxed at the
// gas severance rate, not modeled as a third independent stream — Texas
// severance tax treats plant-extracted NGLs as part of gas production
// value, and keeping a two-bucket (oil / gas-plus-NGL) model preserves
// solveBreakevenOilPrice's closed-form derivation below without a
// separate re-derivation. Waha differential is subtracted from Henry Hub
// to get the realized gas price BEFORE that revenue is computed —
// deliberately allowed to go negative if the differential exceeds the
// base price, since a negative realized Permian gas price is a real,
// documented market condition, not a bug to clamp away.
export interface NglAndBasisAssumptions {
  nglYieldBblPerMcf: number;
  nglPriceUsdBbl: number;
  wahaDifferentialUsdMcf: number;
}

// Both forecasts are indexed by "months ahead of the last real production
// month," not aligned calendar months — oil and gas decline curves are
// fit independently and can have different history lengths after
// fitArpsDecline drops leading/trailing zero months. Treating "months
// ahead" as a shared go-forward timeline is a documented simplification,
// not an attempt at exact calendar alignment between two independent fits.
//
// Shared by evaluateScenario (PV-10/15, offer range) and the IRR/payout
// solvers below — both need the same per-month cash flow, just used
// differently (discounted-and-summed vs. cumulative-undiscounted / root-
// solved), so this is computed once rather than re-derived per consumer.
function computeMonthlyEconomics(
  price: ScenarioPrice,
  oilForecast: { rate: number }[],
  gasForecast: { rate: number }[],
  loeUsdPerBoe: number,
  avgMonthlyWaterBbl: number | null,
  nglAndBasis: NglAndBasisAssumptions | null = null,
  operating: OperatingCashFlowAssumptions | null = null,
  // Minimum monthly operating cost for the whole lease (8/8ths), applied as
  // max(per-BOE cost, floor). Zero keeps the per-BOE-only model.
  fixedFloorUsdPerMonth = 0,
): MonthlyEconomics[] {
  const effectiveGasPriceUsdMcf = price.gasUsdMcf - (nglAndBasis?.wahaDifferentialUsdMcf ?? 0);
  const horizon = Math.max(oilForecast.length, gasForecast.length);
  const months: MonthlyEconomics[] = [];
  for (let i = 0; i < horizon; i++) {
    const oilRate = oilForecast[i]?.rate ?? 0;
    const gasRate = gasForecast[i]?.rate ?? 0;

    const oilRevenue = oilRate * price.oilUsdBbl * (operating?.netRevenueInterest ?? 1);
    const nglRevenue = nglAndBasis ? gasRate * nglAndBasis.nglYieldBblPerMcf * nglAndBasis.nglPriceUsdBbl : 0;
    const gasRevenue = (gasRate * effectiveGasPriceUsdMcf + nglRevenue) * (operating?.netRevenueInterest ?? 1);
    const grossRevenue = oilRevenue + gasRevenue;
    const severanceTax = oilRevenue * (operating?.oilSeveranceFraction ?? TX_SEVERANCE_TAX_OIL) + gasRevenue * (operating?.gasSeveranceFraction ?? TX_SEVERANCE_TAX_GAS);
    const adValorem = grossRevenue * (operating?.adValoremFraction ?? AD_VALOREM_PCT_OF_REVENUE);
    const boe = oilRate + gasRate / MCF_PER_BOE;
    const loe = Math.max(boe * loeUsdPerBoe, fixedFloorUsdPerMonth) * (operating?.workingInterest ?? 1);
    const workoverReserve = boe * (operating?.workoverReserveUsdPerBoe ?? WORKOVER_RESERVE_USD_PER_BOE) * (operating?.workingInterest ?? 1);
    // Held constant at the historical average water rate for the whole
    // forecast — water cut isn't decline-curve-forecastable the way
    // oil/gas volumes are, and this is a minor line item; only applied at
    // all when real water production data exists (see computeEconomics).
    const swdDisposal = avgMonthlyWaterBbl !== null ? avgMonthlyWaterBbl * SWD_DISPOSAL_USD_PER_BBL_WATER * (operating?.workingInterest ?? 1) : 0;
    const netCashFlow = grossRevenue - severanceTax - adValorem - loe - workoverReserve - swdDisposal;

    months.push({ grossRevenue, severanceTax, adValorem, loe, workoverReserve, swdDisposal, netCashFlow });
  }
  return months;
}

function evaluateScenario(
  scenario: Scenario,
  price: ScenarioPrice,
  oilForecast: { rate: number }[],
  gasForecast: { rate: number }[],
  loeUsdPerBoe: number,
  avgMonthlyWaterBbl: number | null,
  nglAndBasis: NglAndBasisAssumptions | null = null,
): ScenarioResult {
  const months = computeMonthlyEconomics(price, oilForecast, gasForecast, loeUsdPerBoe, avgMonthlyWaterBbl, nglAndBasis);
  const monthlyRate10 = monthlyDiscountRate(0.10);
  const monthlyRate15 = monthlyDiscountRate(0.15);

  let grossRevenue = 0, severanceTax = 0, adValorem = 0, loe = 0, workoverReserve = 0, swdDisposal = 0, netCashFlow = 0, pv10 = 0, pv15 = 0;
  months.forEach((m, i) => {
    const monthsAhead = i + 1;
    grossRevenue += m.grossRevenue;
    severanceTax += m.severanceTax;
    adValorem += m.adValorem;
    loe += m.loe;
    workoverReserve += m.workoverReserve;
    swdDisposal += m.swdDisposal;
    netCashFlow += m.netCashFlow;
    pv10 += m.netCashFlow / Math.pow(1 + monthlyRate10, monthsAhead);
    pv15 += m.netCashFlow / Math.pow(1 + monthlyRate15, monthsAhead);
  });

  return { scenario, pv10, pv15, grossRevenue, severanceTax, adValorem, loe, workoverReserve, swdDisposal, netCashFlow };
}

/**
 * First month (1-indexed) at which cumulative UNDISCOUNTED net cash flow
 * (base scenario) reaches the purchase price. null when the forecast
 * horizon ends before that happens — a well that never pays back within
 * its own forecast doesn't get a fabricated "eventually" answer.
 */
function computePayoutMonths(purchasePriceUsd: number, monthlyNetCashFlow: number[]): number | null {
  let cumulative = 0;
  for (let i = 0; i < monthlyNetCashFlow.length; i++) {
    cumulative += monthlyNetCashFlow[i];
    if (cumulative >= purchasePriceUsd) return i + 1;
  }
  return null;
}

// NPV of {month 0: -purchasePrice, months 1..N: monthlyNetCashFlow} at a
// given MONTHLY discount rate — the function solveIrrAnnualPct finds the
// root of.
function npvAtMonthlyRate(purchasePriceUsd: number, monthlyNetCashFlow: number[], monthlyRate: number): number {
  let npv = -purchasePriceUsd;
  for (let i = 0; i < monthlyNetCashFlow.length; i++) {
    npv += monthlyNetCashFlow[i] / Math.pow(1 + monthlyRate, i + 1);
  }
  return npv;
}

/**
 * Solves for IRR via bisection rather than Newton-Raphson — robust against
 * the flat/near-zero derivatives a declining-then-flattening production
 * cash flow can produce, at the cost of a few more iterations (cheap here,
 * this isn't a hot path). NPV(rate) is monotonically decreasing in rate
 * whenever the cash flow series is predominantly positive after month 0
 * (true for a producing well's forecast), so a single bracketing root is
 * guaranteed once npv(0) > 0 > npv(hi) — which is why the total-undiscounted
 * check below runs first.
 *
 * Returns null, not a fabricated rate, when the forecast cash flow never
 * exceeds the purchase price even undiscounted — there is no real
 * (positive, finite) IRR for an investment that never recoups.
 */
function solveIrrAnnualPct(purchasePriceUsd: number, monthlyNetCashFlow: number[]): number | null {
  if (purchasePriceUsd <= 0 || monthlyNetCashFlow.length === 0) return null;
  const totalUndiscounted = monthlyNetCashFlow.reduce((a, b) => a + b, 0);
  if (totalUndiscounted <= purchasePriceUsd) return null;

  let hi = 1;
  while (npvAtMonthlyRate(purchasePriceUsd, monthlyNetCashFlow, hi) > 0 && hi < 1e6) hi *= 2;
  if (npvAtMonthlyRate(purchasePriceUsd, monthlyNetCashFlow, hi) > 0) return null; // could not bracket a root — extremely unlikely given the check above

  let lo = 0;
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2;
    const npvMid = npvAtMonthlyRate(purchasePriceUsd, monthlyNetCashFlow, mid);
    if (npvMid > 0) lo = mid; else hi = mid;
  }
  const monthlyIrr = (lo + hi) / 2;
  return (Math.pow(1 + monthlyIrr, 12) - 1) * 100;
}

/**
 * Solves for the flat oil price at which cumulative undiscounted net cash
 * flow over the forecast horizon is exactly zero, holding the base
 * scenario's gas price and all cost assumptions fixed. The relationship is
 * linear in oil price, so this has a closed form derived directly from
 * evaluateScenario's own per-month formula (must stay algebraically
 * consistent with it, not a separately-derived approximation):
 *
 *   netCashFlow = oilBbl*P*(1 - severanceOil - adValoremPct)
 *               + gasRevenue*(1 - severanceGas - adValoremPct)
 *               - loe - workover - swd
 *
 * (ad valorem is applied additively alongside severance tax on gross
 * revenue in evaluateScenario, not multiplicatively — this mirrors that
 * exactly.) Summed over the horizon and set to zero, solved for P.
 */
function solveBreakevenOilPrice(
  oilForecast: { rate: number }[],
  gasForecast: { rate: number }[],
  baseGasPriceUsdMcf: number,
  loeUsdPerBoe: number,
  avgMonthlyWaterBbl: number | null,
  nglAndBasis: NglAndBasisAssumptions | null = null,
): number | null {
  const totalOilBbl = oilForecast.reduce((s, p) => s + p.rate, 0);
  if (totalOilBbl <= 0) return null;

  // Must stay algebraically consistent with evaluateScenario's own
  // gas-side formula above (effective price after Waha, NGL revenue
  // folded in and taxed at the gas rate) — not a separately-derived
  // approximation.
  const effectiveGasPriceUsdMcf = baseGasPriceUsdMcf - (nglAndBasis?.wahaDifferentialUsdMcf ?? 0);
  const nglRevenuePerMcf = nglAndBasis ? nglAndBasis.nglYieldBblPerMcf * nglAndBasis.nglPriceUsdBbl : 0;

  let gasRevenueNetOfTaxes = 0;
  let totalCosts = 0;
  const horizon = Math.max(oilForecast.length, gasForecast.length);
  const gasKeepFraction = 1 - TX_SEVERANCE_TAX_GAS - AD_VALOREM_PCT_OF_REVENUE;
  for (let i = 0; i < horizon; i++) {
    const oilRate = oilForecast[i]?.rate ?? 0;
    const gasRate = gasForecast[i]?.rate ?? 0;
    gasRevenueNetOfTaxes += gasRate * (effectiveGasPriceUsdMcf + nglRevenuePerMcf) * gasKeepFraction;
    const boe = oilRate + gasRate / MCF_PER_BOE;
    const swd = avgMonthlyWaterBbl !== null ? avgMonthlyWaterBbl * SWD_DISPOSAL_USD_PER_BBL_WATER : 0;
    totalCosts += boe * (loeUsdPerBoe + WORKOVER_RESERVE_USD_PER_BOE) + swd;
  }

  const oilKeepFraction = 1 - TX_SEVERANCE_TAX_OIL - AD_VALOREM_PCT_OF_REVENUE;
  const oilCoefficient = totalOilBbl * oilKeepFraction;
  if (oilCoefficient <= 0) return null;
  return (totalCosts - gasRevenueNetOfTaxes) / oilCoefficient;
}

// ─── Cash-flow series with optional optimization adjustments ────────────────
//
// Exposed for the buy → optimize → sell module (flip.ts). It runs the SAME
// forecast and per-month cash-flow model computeEconomics uses — same Arps
// fits, same terminal-rate switch, same severance/ad valorem/LOE/workover/
// SWD formulas — with four explicitly-supplied adjustments layered on:
// a uniform rate uplift, a decline-rate multiplier, an LOE multiplier and
// an oil-price adder (a better differential). All default to "no change".
// Nothing here estimates what an operator could achieve; the levers are
// inputs the user states and the report prints.
export interface ForecastAdjustment {
  rateMultiplier?: number;        // 1.10 = +10% to every forecast month's rate (workover / artificial lift)
  declineMultiplier?: number;     // 0.90 = nominal decline rate reduced 10%
  loeMultiplier?: number;         // 0.90 = LOE $/BOE reduced 10%
  oilPriceAdderUsdBbl?: number;   // +1 = realized oil price improved by $1/BBL (differential)
}

export interface CashFlowSeriesInput {
  monthlyOilBbl: number[];
  monthlyGasMcf: number[];
  fieldName?: string | null;
  county?: string | null;
  monthlyWaterBbl?: (number | null)[];
  nglAndBasis?: NglAndBasisAssumptions | null;
  operating?: OperatingCashFlowAssumptions;
  /**
   * When supplied, the forecast runs to the lease's economic limit instead
   * of the fixed 150 bbl/month terminal rate. Operating cost becomes
   * max(per-BOE cost, producingWells x fixed floor) and production stops at
   * the first month the operator's 8/8ths cash flow at leaseNri is not
   * positive — the point the operator would shut in, which ends royalty
   * income too. A lease making 75 bbl/month from two wells that still
   * covers its costs keeps producing; the fixed terminal rate cut it off.
   */
  economicLimit?: EconomicLimitBasis;
  /** Operator's per-BOE cost for the economic limit when the valued interest bears none; the basin midpoint otherwise. */
  operatorLoeUsdPerBoe?: number | null;
}

export const FIXED_OPERATING_FLOOR_USD_PER_WELL_MONTH = 1500;
export interface EconomicLimitBasis {
  producingWells: number;
  /** The operator's revenue share of 8/8ths (the combined working-interest decimal). */
  leaseNri: number;
  fixedFloorUsdPerWellMonth?: number;
}

export interface CashFlowSeries {
  sufficientData: boolean;
  unavailableReason?: string;
  forecastOilByMonth: number[];
  forecastGasByMonth: number[];
  netCashFlowByMonth: number[];   // month 1..N ahead of the last reported month
  loeUsdPerBoe: number;
  oilFit: DeclineCurveFit | null;
  gasFit: DeclineCurveFit | null;
  /** Months to the economic limit when an economicLimit basis was supplied; null otherwise. */
  economicLimitMonths?: number | null;
  /** True when production was still economic at the forecast's 40-year cap. */
  economicLimitAtHorizonCap?: boolean;
  /** The operator's per-BOE operating cost used for the economic limit. */
  operatorLoeUsdPerBoe?: number | null;
  /** Each forecast month's revenue, taxes and costs for the valued interest. */
  components?: MonthlyEconomics[];
}

export function forecastNetCashFlowSeries(
  input: CashFlowSeriesInput,
  price: ScenarioPrice,
  adjust: ForecastAdjustment = {},
): CashFlowSeries {
  if (input.operating) {
    const a=input.operating;
    if(Object.values(a).some(v=>!Number.isFinite(v)||v<0)||a.workingInterest>1||a.netRevenueInterest>a.workingInterest||[a.adValoremFraction,a.oilSeveranceFraction,a.gasSeveranceFraction].some(v=>v>1))throw Error("Invalid explicit operating assumptions");
  }
  const rateMultiplier = adjust.rateMultiplier ?? 1;
  const declineMultiplier = adjust.declineMultiplier ?? 1;
  const loeMultiplier = adjust.loeMultiplier ?? 1;
  const oilPriceAdder = adjust.oilPriceAdderUsdBbl ?? 0;

  const oilWindow = fitArpsDeclineWindowed(input.monthlyOilBbl);
  const baseOilFit = oilWindow.fit;
  const baseGasFit = fitArpsDeclineWindowed(input.monthlyGasMcf).fit;
  const basin = classifyBasin(input.fieldName ?? null, input.county ?? null);
  const loeUsdPerBoe = (input.operating?.variableLoeUsdPerBoe ?? (basin ? loeMidpoint(basin) : DEFAULT_LOE_USD_PER_BOE)) * loeMultiplier;

  if (!baseOilFit && !baseGasFit) {
    return { sufficientData: false, unavailableReason: "Insufficient data: a finite production series with at least six positive observations and a producing final month is required.", forecastOilByMonth: [], forecastGasByMonth: [], netCashFlowByMonth: [], loeUsdPerBoe, oilFit: null, gasFit: null };
  }

  const adjustFit = (fit: DeclineCurveFit | null): DeclineCurveFit | null => fit ? { ...fit, di: fit.di * declineMultiplier } : null;
  const oilFit = adjustFit(baseOilFit);
  const gasFit = adjustFit(baseGasFit);
  const limit = input.economicLimit;
  const wells = limit ? Math.max(1, Math.round(limit.producingWells)) : 0;
  if (limit && !(limit.leaseNri > 0 && limit.leaseNri <= 1)) throw Error("Invalid economic-limit basis");
  const floor = limit ? wells * (limit.fixedFloorUsdPerWellMonth ?? FIXED_OPERATING_FLOOR_USD_PER_WELL_MONTH) : 0;
  // With an economic-limit basis, decline to a technical floor first; the
  // economic limit below decides where production actually stops.
  let oilForecast = oilFit ? forecastToTerminalRate(oilFit, limit ? 1 : undefined).map(p => ({ rate: p.rate * rateMultiplier })) : [];
  let gasForecast = gasFit ? forecastToTerminalRate(gasFit, limit ? 10 : GAS_TERMINAL_RATE_MCF_PER_MONTH).map(p => ({ rate: p.rate * rateMultiplier })) : [];

  const water = input.monthlyWaterBbl ?? [];
  const knownWater = water.filter((v): v is number => v !== null && Number.isFinite(v) && v >= 0);
  const swdModeled = knownWater.length > 0 && knownWater.length === water.length;
  const avgMonthlyWaterBbl = swdModeled ? knownWater.reduce((a, b) => a + b, 0) / knownWater.length : null;

  const adjustedPrice: ScenarioPrice = { ...price, oilUsdBbl: price.oilUsdBbl + oilPriceAdder };
  let economicLimitMonths: number | null = null;
  let economicLimitAtHorizonCap = false;
  let operatorLoeUsdPerBoe: number | null = null;
  if (limit) {
    // The shut-in point is the operator's, whichever interest is being
    // valued: a royalty call supplies zero operating cost, but the operator
    // still bears it, so use the operator's cost here.
    const operatorLoe = input.operating && input.operating.variableLoeUsdPerBoe > 0
      ? input.operating.variableLoeUsdPerBoe * loeMultiplier
      : (input.operatorLoeUsdPerBoe && input.operatorLoeUsdPerBoe > 0 ? input.operatorLoeUsdPerBoe : (basin ? loeMidpoint(basin) : DEFAULT_LOE_USD_PER_BOE)) * loeMultiplier;
    const operator = computeMonthlyEconomics(adjustedPrice, oilForecast, gasForecast, operatorLoe, avgMonthlyWaterBbl, input.nglAndBasis ?? null,
      { workingInterest: 1, netRevenueInterest: limit.leaseNri, variableLoeUsdPerBoe: operatorLoe, workoverReserveUsdPerBoe: WORKOVER_RESERVE_USD_PER_BOE,
        adValoremFraction: input.operating?.adValoremFraction ?? AD_VALOREM_PCT_OF_REVENUE, oilSeveranceFraction: input.operating?.oilSeveranceFraction ?? TX_SEVERANCE_TAX_OIL, gasSeveranceFraction: input.operating?.gasSeveranceFraction ?? TX_SEVERANCE_TAX_GAS }, floor);
    const stop = operator.findIndex(m => !(m.netCashFlow > 0));
    economicLimitMonths = stop === -1 ? operator.length : stop;
    economicLimitAtHorizonCap = stop === -1 && operator.length >= MAX_FORECAST_MONTHS;
    operatorLoeUsdPerBoe = operatorLoe;
    oilForecast = oilForecast.slice(0, economicLimitMonths);
    gasForecast = gasForecast.slice(0, economicLimitMonths);
  }
  // A cost-free interest (royalty: no operating cost supplied) never carries the floor.
  const chargesCost = !input.operating || input.operating.variableLoeUsdPerBoe > 0;
  const months = computeMonthlyEconomics(adjustedPrice, oilForecast, gasForecast, loeUsdPerBoe, avgMonthlyWaterBbl, input.nglAndBasis ?? null, input.operating ?? null, chargesCost ? floor : 0);
  return { sufficientData: true, forecastOilByMonth: oilForecast.map(p=>p.rate), forecastGasByMonth: gasForecast.map(p=>p.rate), netCashFlowByMonth: months.map(m => m.netCashFlow), loeUsdPerBoe, oilFit, gasFit, economicLimitMonths, economicLimitAtHorizonCap, operatorLoeUsdPerBoe, components: months };
}

export function computeEconomics(
  monthlyOilBbl: number[],
  monthlyGasMcf: number[],
  priceDeck: PriceDeck,
  // Optional — when omitted, basin classification falls back to the
  // generic LOE default and no decline sanity check is run, rather than
  // failing. monthlyWaterBbl is nearly always all-null in practice (TRRC's
  // production query doesn't report water for either lease type — see
  // ewa.ts), so swdModeled:false is the expected common case, not a bug.
  fieldName: string | null = null,
  county: string | null = null,
  monthlyWaterBbl: (number | null)[] = [],
  // Optional proposed purchase price — the ONLY input IRR/payout months
  // are computed against. null/omitted (the common case today, since no
  // UI collects this yet for most runs) keeps both null with a disclosure
  // note, exactly as before this parameter existed.
  purchasePriceUsd: number | null = null,
  // Optional, user-supplied only — see NglAndBasisAssumptions above for
  // why this is never automated/inferred. null (the default, and the
  // common case since no UI collected this before the Economics tab's
  // NGL/Waha inputs existed) preserves exact prior behavior — every
  // formula above falls back to a 0 NGL/Waha adjustment when omitted.
  nglAndBasis: NglAndBasisAssumptions | null = null,
): EconomicEvaluation {
  const oilWindow = fitArpsDeclineWindowed(monthlyOilBbl);
  const oilFit = oilWindow.fit;
  const gasFit = fitArpsDeclineWindowed(monthlyGasMcf).fit;
  // Live EIA, recorded EIA (eia_snapshot) and supplied decks are valued, all in $/Mcf; the placeholder never is.
  const validPrices = priceDeck.source !== "static_fallback" && Object.values(priceDeck.scenarios).every(p => Number.isFinite(p.oilUsdBbl) && p.oilUsdBbl >= 0 && Number.isFinite(p.gasUsdMcf) && p.gasUsdMcf >= 0);
  const sufficientData = (oilFit !== null || gasFit !== null) && validPrices;
  const unavailableReason = !validPrices ? "Unavailable: a sourced or explicitly supplied price deck is required; placeholder fallback prices are not valued."
    : "Insufficient data: a finite production series with at least six positive observations and a producing final month is required.";
  const hasPurchasePrice = purchasePriceUsd !== null && purchasePriceUsd > 0;

  const basin = classifyBasin(fieldName, county);
  const loeUsdPerBoe = basin ? loeMidpoint(basin) : DEFAULT_LOE_USD_PER_BOE;
  const loeSourceNote = basin
    ? `an internal reference LOE for ${basin.name} ($${basin.loeUsdPerBoeRange[0]}-$${basin.loeUsdPerBoeRange[1]}/BOE range, midpoint used) — an industry-typical range for this play, not a live-sourced or lease-specific figure`
    : `a generic LOE assumption of $${DEFAULT_LOE_USD_PER_BOE}/BOE, since this well's field/county could not be matched to a known basin`;

  const knownWater = monthlyWaterBbl.filter((v): v is number => v !== null && Number.isFinite(v) && v >= 0);
  const swdModeled = knownWater.length > 0 && knownWater.length === monthlyWaterBbl.length;
  const avgMonthlyWaterBbl = swdModeled ? knownWater.reduce((a, b) => a + b, 0) / knownWater.length : null;

  const costAssumptionNote =
    `Costs modeled: Texas statutory severance tax (${(TX_SEVERANCE_TAX_OIL * 100).toFixed(1)}% oil / ${(TX_SEVERANCE_TAX_GAS * 100).toFixed(1)}% gas, market value), ` +
    `a generic ad valorem estimate of ${(AD_VALOREM_PCT_OF_REVENUE * 100).toFixed(1)}% of gross revenue (real rates are set per-county — verify with the relevant ` +
    `county appraisal district), a generic workover reserve of $${WORKOVER_RESERVE_USD_PER_BOE}/BOE, and ${loeSourceNote}. ` +
    `Saltwater disposal cost is ${swdModeled ? `modeled at $${SWD_DISPOSAL_USD_PER_BBL_WATER}/BBL against this well's known average water production` : "NOT modeled — no water production volume was available for this well/lease"}. ` +
    (nglAndBasis
      ? `NGL modeled at a user-supplied ${nglAndBasis.nglYieldBblPerMcf} BBL/MCF yield and $${nglAndBasis.nglPriceUsdBbl}/BBL, taxed at the gas severance rate; ` +
        `gas price adjusted for a user-supplied Waha differential of $${nglAndBasis.wahaDifferentialUsdMcf}/MCF. Both are explicit assumptions entered for this scenario, not retrieved or inferred data.`
      : "NGL and Waha basis are not modeled for this scenario — no automated source exists for either; both are optional, user-supplied assumptions in the interactive Economics tab.");

  const irrPayoutNote = !sufficientData
    ? unavailableReason
    : hasPurchasePrice
      ? `Computed against the BASE price scenario's forecasted monthly net cash flow, using the proposed purchase price of $${Math.round(purchasePriceUsd!).toLocaleString("en-US")} as the month-0 outflow — not the PV-10 offer range above. Actual returns depend heavily on which price scenario materializes; this is a screening-grade estimate, not a certified return calculation.`
      : "Not computed — IRR and payout months both require a proposed purchase price, which was not provided for this run.";

  const stabilizedOilRateBblPerMonth = stabilizedRate(monthlyOilBbl);

  if (!sufficientData) {
    return {
      sufficientData, unavailableReason, oilFit, gasFit, priceDeck,
      scenarios: [], offerRangeLow: null, offerRangeMid: null, offerRangeHigh: null,
      irr: null, payoutMonths: null, irrPayoutNote, costAssumptionNote,
      breakevenOilPriceUsdBbl: null, basin, loeUsdPerBoe, declineSanityCheck: null,
      stabilizedOilRateBblPerMonth, swdModeled, declineWindowNote: oilWindow.reason,
    };
  }

  const oilForecast = oilFit ? forecastToTerminalRate(oilFit) : [];
  const gasForecast = gasFit ? forecastToTerminalRate(gasFit, GAS_TERMINAL_RATE_MCF_PER_MONTH) : [];

  const scenarios: ScenarioResult[] = (["stress", "base", "strip", "upside"] as Scenario[])
    .map(s => evaluateScenario(s, priceDeck.scenarios[s], oilForecast, gasForecast, loeUsdPerBoe, avgMonthlyWaterBbl, nglAndBasis));

  const byScenario = Object.fromEntries(scenarios.map(s => [s.scenario, s])) as Record<Scenario, ScenarioResult>;

  const breakevenOilPriceUsdBbl = solveBreakevenOilPrice(oilForecast, gasForecast, priceDeck.scenarios.base.gasUsdMcf, loeUsdPerBoe, avgMonthlyWaterBbl, nglAndBasis);

  const declineSanityCheck = basin && oilFit ? checkDeclineAgainstBasin(basin, oilFit.currentAnnualDeclinePct) : null;

  const baseMonthlyNetCashFlow = hasPurchasePrice
    ? computeMonthlyEconomics(priceDeck.scenarios.base, oilForecast, gasForecast, loeUsdPerBoe, avgMonthlyWaterBbl, nglAndBasis).map(m => m.netCashFlow)
    : [];
  const irr = hasPurchasePrice ? solveIrrAnnualPct(purchasePriceUsd!, baseMonthlyNetCashFlow) : null;
  const payoutMonths = hasPurchasePrice ? computePayoutMonths(purchasePriceUsd!, baseMonthlyNetCashFlow) : null;

  return {
    sufficientData, oilFit, gasFit, priceDeck, scenarios,
    offerRangeLow: byScenario.stress.pv10,
    offerRangeMid: byScenario.base.pv10,
    offerRangeHigh: byScenario.upside.pv10,
    irr, payoutMonths, irrPayoutNote, costAssumptionNote,
    breakevenOilPriceUsdBbl, basin, loeUsdPerBoe, declineSanityCheck,
    stabilizedOilRateBblPerMonth, swdModeled, declineWindowNote: oilWindow.reason,
  };
}
