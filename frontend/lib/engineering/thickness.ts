/**
 * Thickness aggregation across wells (additive helper for the Brain's
 * reservoir_thickness tool).
 *
 * The reservoir-average thickness is the unweighted mean of the wells' values;
 * its low/high are the two-sided 90% confidence interval of that mean (Student's
 * t, n − 1 degrees of freedom), which is what an areal-average input to a
 * volumetric calculation carries. The well-to-well spread (minimum, maximum and,
 * with five or more wells, the 10th and 90th percentiles) is reported beside it.
 * Unweighted: wells clustered in one part of the reservoir bias the mean.
 */

/** Two-sided 90% Student-t quantiles (t at 0.95), df 1–30; standard published table values. */
const T95 = [6.314, 2.92, 2.353, 2.132, 2.015, 1.943, 1.895, 1.86, 1.833, 1.812, 1.796, 1.782, 1.771, 1.761, 1.753, 1.746, 1.74, 1.734, 1.729, 1.725, 1.721, 1.717, 1.714, 1.711, 1.708, 1.706, 1.703, 1.701, 1.699, 1.697];
export const t95 = (df: number) => (df < 1 ? NaN : df <= 30 ? T95[df - 1] : df <= 40 ? 1.684 : df <= 60 ? 1.671 : df <= 120 ? 1.658 : 1.645);

export interface ThicknessStats {
  n: number;
  /** Mean of the wells, and the 90% confidence interval of that mean (null for one well). */
  central: number; low: number | null; high: number | null;
  sd: number | null; median: number; min: number; max: number;
  /** Well-to-well percentiles (linear interpolation), with five or more wells. */
  pct10: number | null; pct90: number | null;
}

function percentile(sorted: number[], p: number): number {
  const h = (sorted.length - 1) * p, lo = Math.floor(h);
  return sorted[lo] + (h - lo) * ((sorted[Math.min(lo + 1, sorted.length - 1)] ?? sorted[lo]) - sorted[lo]);
}

export function thicknessStats(xs: number[]): ThicknessStats {
  const n = xs.length, s = [...xs].sort((a, b) => a - b), mean = xs.reduce((a, b) => a + b, 0) / n;
  const sd = n > 1 ? Math.sqrt(xs.reduce((a, x) => a + (x - mean) ** 2, 0) / (n - 1)) : null;
  const half = sd !== null ? (t95(n - 1) * sd) / Math.sqrt(n) : null;
  return { n, central: mean, low: half === null ? null : mean - half, high: half === null ? null : mean + half, sd, median: percentile(s, 0.5), min: s[0], max: s[n - 1], pct10: n >= 5 ? percentile(s, 0.1) : null, pct90: n >= 5 ? percentile(s, 0.9) : null };
}
