/**
 * Measured error of the published regional layers against operator-filed tops, by layer and area, and for the three
 * Bone Spring layers by the member the filed top names. Read from data/measured-error.json, which
 * scripts/build-measured-error.ts copies from the committed validation results:
 *  - docs/validation/regional-layer-bulk-results-2026-12-02.md (every layer; county cells);
 *  - docs/validation/bone-spring-discrepancy-results-2026-12-03.md (Bone Spring, by class of filed name).
 *
 * The published map value is never adjusted. This error is stated beside it.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { COUNTY_DISTRICTS } from "../../trrc/county-districts";

/** [n, P50 absolute ft, P90 absolute ft, median signed ft (map − filed)]. */
export type ErrCell = [number, number, number, number];
export type NameClass = "carbonate" | "sand" | "unqualified" | "shale";
export interface LayerError {
  formation: string; basin: string; contourIntervalFt: number | null; publishedOn: string; citation: string;
  interpolated: ErrCell | null; extrapolated: ErrCell | null;
  /** TRRC county code → interpolated error there (n ≥ minN.county). */
  counties: Record<string, { name: string; cell: ErrCell }>;
  byFiledName?: { citation: string; layerWide: Partial<Record<NameClass, ErrCell>>; counties: Record<string, Partial<Record<NameClass, ErrCell>>>; definitionVerdict: string; nomenclatureVerdict: string };
}
export interface MeasuredErrorFile { version: 1; builtAt: string; minN: { layer: number; county: number }; sign: string; population: string; layers: Record<string, LayerError> }

export interface FiledNameBias { filedNameClass: NameClass; meaning: string; area: string; n: number; medianBiasFt: number; p50AbsFt: number; p90AbsFt: number }
export interface MeasuredError {
  layer: string;
  /** The map status this error was measured for (an extrapolated value with too few scored tops gets the interpolated error, said in `note`). */
  status: "interpolated" | "extrapolated";
  area: string; n: number; p50AbsFt: number; p90AbsFt: number; medianBiasFt: number;
  sign: string; population: string; citation: string;
  /** Bone Spring layers only: the median error by the member the filed top names, most local area first. */
  byFiledName: FiledNameBias[] | null;
  byFiledNameCitation: string | null;
  note: string;
}

const MEANING: Record<NameClass, string> = {
  carbonate: "filed as the cycle's carbonate or lime member",
  sand: "filed as the cycle's sand or sandstone member",
  unqualified: "filed under the bare cycle name (e.g. \"3RD BONE SPRING\")",
  shale: "filed as the cycle's shale",
};

let cached: MeasuredErrorFile | null | undefined;
export function loadMeasuredError(explicit?: string): MeasuredErrorFile | null {
  if (!explicit && cached !== undefined) return cached;
  const p = [explicit, process.env.MINERALFLOW_MEASURED_ERROR_PATH, path.join(process.cwd(), "lib/geology/regional/data/measured-error.json"), path.join(process.cwd(), "frontend/lib/geology/regional/data/measured-error.json"),
    path.join(process.cwd(), "dist/data/measured-error.json")].filter((x): x is string => !!x).find(x => existsSync(x));
  const f = p ? (JSON.parse(readFileSync(p, "utf8")) as MeasuredErrorFile) : null;
  if (!explicit) cached = f;
  return f;
}

/** TRRC county code of a Texas API number (42-CCC-NNNNN), or null. */
export const countyOfApi = (api10: string | null | undefined): string | null => (api10 && /^42\d{8}$/.test(api10) ? api10.slice(2, 5) : null);
const countyName = (code: string) => `${COUNTY_DISTRICTS[code]?.county ?? code} County`;

/**
 * The measured error of a layer for a map reading: the county's own cell when the reading is interpolated and the
 * county has one, otherwise the layer-wide figure for the reading's status. Null for a value outside the map or a
 * layer never scored.
 */
export function measuredError(layerId: string, at: { county?: string | null; status: string }, file: MeasuredErrorFile | null = loadMeasuredError()): MeasuredError | null {
  const L = file?.layers[layerId];
  if (!file || !L || (at.status !== "interpolated" && at.status !== "extrapolated")) return null;
  const county = at.county ?? null, local = at.status === "interpolated" && county ? L.counties[county] : undefined;
  const wide = at.status === "extrapolated" && L.extrapolated && L.extrapolated[0] >= file.minN.layer ? L.extrapolated : L.interpolated;
  const c = local?.cell ?? wide;
  if (!c) return null;
  const status = local || wide === L.interpolated ? "interpolated" : "extrapolated";
  const area = local ? `${countyName(county!)} (${L.basin})` : `${L.basin}, every county scored`;
  const caveats = [
    at.status === "extrapolated" && status === "interpolated" ? `This value is extrapolated beyond the last contour; extrapolated readings of this layer were scored ${L.extrapolated?.[0] ?? 0} times (fewer than ${file.minN.layer}), so the interpolated error is given and is a lower bound.` : null,
    !local && county && at.status === "interpolated" ? `${countyName(county)} has fewer than ${file.minN.county} scored tops for this layer, so the layer-wide figure is given.` : null,
  ].filter(Boolean);

  let byFiledName: FiledNameBias[] | null = null;
  if (L.byFiledName) {
    const b = L.byFiledName;
    byFiledName = (["carbonate", "sand", "unqualified", "shale"] as NameClass[]).flatMap(k => {
      const lc = county ? b.counties[county]?.[k] : undefined, wc = b.layerWide[k], x = lc ?? wc;
      return x ? [{ filedNameClass: k, meaning: MEANING[k], area: lc ? countyName(county!) : `${L.basin}, every county scored`, n: x[0], medianBiasFt: x[3], p50AbsFt: x[1], p90AbsFt: x[2] }] : [];
    });
  }
  const bsNote = byFiledName?.length
    ? ` Which member a filed top names decides how it compares with this map: ${byFiledName.map(x => `${x.filedNameClass} ${x.medianBiasFt >= 0 ? "+" : ""}${x.medianBiasFt} ft (n ${x.n}, ${x.area})`).join("; ")}. Compare a filed top with this map by its class, not with the overall bias. Registered test of "the map's top is the carbonate top": ${L.byFiledName!.definitionVerdict}.`
    : "";
  return {
    layer: layerId, status, area, n: c[0], p50AbsFt: c[1], p90AbsFt: c[2], medianBiasFt: c[3], sign: file.sign, population: file.population, citation: L.citation,
    byFiledName, byFiledNameCitation: L.byFiledName?.citation ?? null,
    note: `Measured against ${c[0]} operator-filed tops (${status}, ${area}): P50 ${c[1]} ft, P90 ${c[2]} ft, median ${c[3] >= 0 ? "+" : ""}${c[3]} ft (map − filed). The map value is reported unchanged; this error is stated beside it and is not applied.${caveats.length ? ` ${caveats.join(" ")}` : ""}${bsNote}`,
  };
}
