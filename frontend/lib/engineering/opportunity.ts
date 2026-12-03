/**
 * Risked economics of a capital opportunity (a recompletion, a re-entry, a new well): an analog type curve from
 * offset wells' production, a chance of success from offset outcomes, a cost from cited evidence, and a monthly
 * cash flow with Texas production taxes. Every input is supplied by the caller with its source. Nothing here is
 * a default except the statutory tax rates.
 *
 * Expected monetary value: EMV = Pc · NPV(success) − (1 − Pc) · cost of a failed attempt.
 * Not reserves: a screening of a hypothetical project.
 */
import { fitArpsDecline, forecastToTerminalRate } from "../trrc/decline-curve";
import { AD_VALOREM_PCT_OF_REVENUE, monthlyDiscountRate, TX_SEVERANCE_TAX_OIL } from "../trrc/economics";

export interface TypeCurve {
  /** Months of observed analog production shared by every analog. */
  observedMonths: number;
  analogs: number;
  /** Per-month 10th, 50th and 90th percentile oil rate across analogs (bbl/month per well). */
  low: number[]; mid: number[]; high: number[];
}

const pct = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b), i = (s.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i); return s[lo] + (s[hi] - s[lo]) * (i - lo); };

/** Analog series start at each well's first producing month. At least 3 analogs with `minMonths` each. */
export function typeCurve(series: number[][], minMonths = 12): TypeCurve | string {
  const started = series.map(s => { const k = s.findIndex(v => v > 0); return k < 0 ? [] : s.slice(k); }).filter(s => s.length >= minMonths);
  if (started.length < 3) return `a type curve needs at least 3 analog wells with ${minMonths} or more months of production from first production; ${started.length} qualify`;
  const n = Math.min(...started.map(s => s.length));
  const at = (p: number) => Array.from({ length: n }, (_, m) => pct(started.map(s => s[m]), p));
  return { observedMonths: n, analogs: started.length, low: at(0.1), mid: at(0.5), high: at(0.9) };
}

/** Observed months followed by the Arps forecast of that series to the terminal rate; null when no decline fits. */
export function extend(series: number[], terminalBblPerMonth: number): number[] | null {
  const fit = fitArpsDecline(series);
  if (!fit) return null;
  return [...series, ...forecastToTerminalRate(fit, terminalBblPerMonth).map(p => p.rate)];
}

/** Wilson score interval for k successes in n attempts at the given z (1.2816 ≈ 80% two-sided). */
export function wilson(k: number, n: number, z = 1.2816): { p: number; low: number; high: number } {
  if (n <= 0) return { p: NaN, low: NaN, high: NaN };
  const p = k / n, d = 1 + (z * z) / n, c = p + (z * z) / (2 * n), r = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return { p, low: Math.max(0, (c - r) / d), high: Math.min(1, (c + r) / d) };
}

export interface ProjectInputs {
  /** Oil per well per month from the first month (bbl). */
  oilBblPerMonth: number[];
  oilPriceUsdBbl: number;
  netRevenueInterest: number;
  workingInterest: number;
  loeUsdPerBbl: number;
  fixedUsdPerWellMonth: number;
  capexUsd: number;
  failureCostUsd: number;
  chanceOfSuccess: number;
  discountRatePct: number;
}

export interface ProjectResult {
  npvSuccessUsd: number;
  emvUsd: number;
  undiscountedNetUsd: number;
  lifeMonths: number;
  grossOilBbl: number;
  paybackMonths: number | null;
}

/** Monthly cash flow to the month the operating cash flow turns negative (economic limit); capex at time zero. */
export function projectEconomics(x: ProjectInputs): ProjectResult {
  const r = 1 + monthlyDiscountRate(x.discountRatePct / 100);
  let pv = 0, und = 0, life = 0, oil = 0, cum = -x.capexUsd * x.workingInterest, payback: number | null = null;
  for (let m = 0; m < x.oilBblPerMonth.length; m++) {
    const q = x.oilBblPerMonth[m], rev = q * x.oilPriceUsdBbl * x.netRevenueInterest;
    const taxes = rev * (TX_SEVERANCE_TAX_OIL + AD_VALOREM_PCT_OF_REVENUE);
    const costs = (q * x.loeUsdPerBbl + x.fixedUsdPerWellMonth) * x.workingInterest;
    const net = rev - taxes - costs;
    if (net <= 0 && m > 0) break;
    pv += net / Math.pow(r, m + 1); und += net; life = m + 1; oil += q; cum += net;
    if (payback === null && cum >= 0) payback = m + 1;
  }
  const npv = pv - x.capexUsd * x.workingInterest;
  return { npvSuccessUsd: npv, emvUsd: x.chanceOfSuccess * npv - (1 - x.chanceOfSuccess) * x.failureCostUsd * x.workingInterest, undiscountedNetUsd: und - x.capexUsd * x.workingInterest, lifeMonths: life, grossOilBbl: oil, paybackMonths: payback };
}

export type Swing = { input: string; lowEmvUsd: number; highEmvUsd: number; lowValue: number | string; highValue: number | string };

/** One-at-a-time swings of the EMV over each uncertain input's stated range (a tornado), widest first. */
export function tornado(base: ProjectInputs, ranges: { name: string; low: Partial<ProjectInputs>; high: Partial<ProjectInputs>; lowValue: number | string; highValue: number | string }[]): Swing[] {
  return ranges.map(rg => ({ input: rg.name, lowEmvUsd: projectEconomics({ ...base, ...rg.low }).emvUsd, highEmvUsd: projectEconomics({ ...base, ...rg.high }).emvUsd, lowValue: rg.lowValue, highValue: rg.highValue }))
    .sort((a, b) => Math.abs(b.highEmvUsd - b.lowEmvUsd) - Math.abs(a.highEmvUsd - a.lowEmvUsd));
}
