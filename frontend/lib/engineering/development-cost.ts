/**
 * Development cost from cited references only.
 *
 * A cost enters an assessment from (in order) the operator's own figures in evidence (an AFE, a filing), the
 * requester, or a published cost reference whose well type, basin and depth match the activity. Otherwise the
 * activity is described by its tier and no dollar figure is given. References are nominal dollars of their year
 * and are never escalated here: no cost index is held.
 */
export type Activity = "recompletion" | "workover" | "reentry_plugged" | "new_vertical" | "new_horizontal";
export type CostBasin = "midland" | "delaware" | "permian_other" | "other";

export interface CostReference {
  id: string;
  activity: Activity;
  basin: CostBasin;
  /** What the figure is (average, range, operator-reported). */
  kind: "study_average" | "study_range" | "operator_reported_range" | "operator_reported";
  year: number;
  lowUsd: number;
  highUsd: number;
  /** The typical well the figure describes. */
  well: { play: string; tvdFt: number | null; lateralFt: number | null; fracStages: number | null };
  citation: string;
  page: string;
  url: string;
  note?: string;
}

const EIA_2016 = "U.S. Energy Information Administration, Trends in U.S. Oil and Natural Gas Upstream Costs (study prepared by IHS), released March 23, 2016";
const EIA_URL = "https://www.eia.gov/analysis/studies/drilling/pdf/upstream.pdf";

/** Verified against the report text (pdftotext of the EIA PDF, 2 December 2026). U.S. government work. */
export const COST_REFERENCES: CostReference[] = [
  { id: "eia2016-midland-wolfcamp-2014", activity: "new_horizontal", basin: "midland", kind: "study_average", year: 2014, lowUsd: 7.7e6, highUsd: 7.7e6,
    well: { play: "Wolfcamp, Midland Basin (horizontal)", tvdFt: 7952, lateralFt: 7257, fracStages: 28 }, citation: EIA_2016, page: "IHS p. 20 (PDF p. 30); typical well, Table 8-1, p. 86", url: EIA_URL,
    note: "Average well cost 2014; the study projected $7.2 MM for 2015." },
  { id: "eia2016-delaware-2014", activity: "new_horizontal", basin: "delaware", kind: "study_average", year: 2014, lowUsd: 6.6e6, highUsd: 6.6e6,
    well: { play: "Wolfcamp and Bone Spring, Delaware Basin (horizontal)", tvdFt: 10644, lateralFt: 5578, fracStages: 20 }, citation: EIA_2016, page: "IHS p. 20 (PDF p. 30); typical Wolfcamp Delaware well, Table 8-1, p. 86", url: EIA_URL,
    note: "Average well cost 2014; the study projected $5.2 MM for 2015. Bone Spring typical well: TVD 9,715 ft, lateral 4,967 ft." },
  { id: "eia2016-midland-wolfcamp-operators-2014", activity: "new_horizontal", basin: "midland", kind: "operator_reported_range", year: 2014, lowUsd: 5.5e6, highUsd: 8.6e6,
    well: { play: "Wolfcamp, Midland Basin (horizontal)", tvdFt: 7952, lateralFt: 7257, fracStages: 28 }, citation: EIA_2016, page: "IHS p. 86", url: EIA_URL, note: "Costs operators reported in 2014, as compiled by the study." },
  { id: "eia2016-delaware-wolfcamp-operators-2014", activity: "new_horizontal", basin: "delaware", kind: "operator_reported_range", year: 2014, lowUsd: 7.0e6, highUsd: 8.5e6,
    well: { play: "Wolfcamp, Delaware Basin (horizontal)", tvdFt: 10644, lateralFt: 5578, fracStages: 20 }, citation: EIA_2016, page: "IHS p. 86", url: EIA_URL, note: "Costs operators reported in 2014, as compiled by the study." },
  { id: "eia2016-bone-spring-operators-2014", activity: "new_horizontal", basin: "delaware", kind: "operator_reported_range", year: 2014, lowUsd: 5.0e6, highUsd: 7.0e6,
    well: { play: "Bone Spring, Delaware Basin (horizontal)", tvdFt: 9715, lateralFt: 4967, fracStages: 12 }, citation: EIA_2016, page: "IHS p. 86", url: EIA_URL, note: "One operator's reported range (2014), as compiled by the study." },
  { id: "eia2016-spraberry-vertical-operators-2014", activity: "new_vertical", basin: "midland", kind: "operator_reported", year: 2014, lowUsd: 2.5e6, highUsd: 2.5e6,
    well: { play: "Spraberry, Midland Basin (vertical, fracture-stimulated)", tvdFt: 8996, lateralFt: 0, fracStages: 8 }, citation: EIA_2016, page: "IHS p. 86; typical well, Table 8-1, p. 86", url: EIA_URL,
    note: "Reported by two operators for 2014; the study excluded vertical Spraberry wells from its averages." },
];

export interface CostQuery { activity: Activity; basin: CostBasin; tvdFt: number | null; lateralFt?: number | null }
export interface CostMatch { reference: CostReference; applicable: boolean; reasons: string[] }

/** Depth may differ from the reference's typical well by at most this fraction for the figure to apply. */
export const DEPTH_TOLERANCE = 0.3;

/** Every reference for the activity, each marked applicable or not with the reasons. */
export function matchCostReferences(q: CostQuery, refs: CostReference[] = COST_REFERENCES): CostMatch[] {
  return refs.filter(r => r.activity === q.activity).map(r => {
    const reasons: string[] = [];
    if (r.basin !== q.basin) reasons.push(`the reference is for the ${r.basin} basin, the activity is in ${q.basin === "other" ? "another basin" : `the ${q.basin} area`}`);
    if (q.tvdFt === null) reasons.push("the activity's depth is not known");
    else if (r.well.tvdFt && Math.abs(q.tvdFt - r.well.tvdFt) / r.well.tvdFt > DEPTH_TOLERANCE)
      reasons.push(`depth ${Math.round(q.tvdFt)} ft differs from the reference well's ${r.well.tvdFt} ft by more than ${DEPTH_TOLERANCE * 100}%`);
    if (q.activity === "new_horizontal" && q.lateralFt && r.well.lateralFt && Math.abs(q.lateralFt - r.well.lateralFt) / r.well.lateralFt > DEPTH_TOLERANCE)
      reasons.push(`lateral ${Math.round(q.lateralFt)} ft differs from the reference's ${r.well.lateralFt} ft by more than ${DEPTH_TOLERANCE * 100}%`);
    return { reference: r, applicable: reasons.length === 0, reasons };
  });
}

/** Activity → cost tier of the rock-first hierarchy (contracts' CostTier names). */
export const COST_TIER: Record<Activity, "C1_recomplete_open_wellbore" | "C2_reenter_plugged_wellbore" | "C3_new_vertical" | "C4_new_horizontal"> = {
  recompletion: "C1_recomplete_open_wellbore", workover: "C1_recomplete_open_wellbore", reentry_plugged: "C2_reenter_plugged_wellbore", new_vertical: "C3_new_vertical", new_horizontal: "C4_new_horizontal",
};

/** The range spanned by the applicable references, or null. Nominal dollars of the references' years. */
export function referenceRange(matches: CostMatch[]): { lowUsd: number; highUsd: number; years: number[]; ids: string[] } | null {
  const ok = matches.filter(m => m.applicable);
  if (!ok.length) return null;
  return { lowUsd: Math.min(...ok.map(m => m.reference.lowUsd)), highUsd: Math.max(...ok.map(m => m.reference.highUsd)), years: [...new Set(ok.map(m => m.reference.year))], ids: ok.map(m => m.reference.id) };
}
