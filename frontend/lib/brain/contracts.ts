/**
 * Shared data contracts for the master integration (lead-owned; change only by
 * agreement). Every workstream builds against these shapes:
 *
 *   WS1 data        → BulkSources, HistoricalWellbore, FieldProductionSummary, DepthPick
 *   WS2 petrophysics→ PetroIntervalEvidence (evaluate_log_interval), DigitizedCurveEvidence (digitize_scanned_log)
 *   WS3 engineering → EngineeringEvidence (every reservoir-engineering tool)
 *   WS4 brain       → DataRequest (on gaps), request kinds (requests.ts)
 *   WS5 report      → reads the evidence shapes below; never recomputes science
 *
 * Rules that apply to every shape: values carry units; every number traces to an
 * evidence id; assumptions are listed with their basis; nothing is a "reserve".
 */
import type { Calc } from "../engineering/evidence";
import type { BulkCompletion } from "../geology/discovery/trrc-bulk-completions";

// ── depth, datum and formation handling (WS1 owns lib/geology/formations.ts and lib/geology/depth.ts) ──
export type DepthReference = "KB" | "RKB" | "DF" | "RT" | "GL" | "GR" | "unknown";
/** One formation pick, normalised: the filed name, its canonical unit, depth and the reference it was measured from. */
export interface DepthPick {
  formation: string;                // as filed
  canonical: string | null;         // canonical unit from lib/geology/formations.ts, null when unmatched
  match: "exact" | "alias" | "interpretive" | null;
  tvdFt: number | null; mdFt: number | null;
  reference: DepthReference;        // what TVD is measured from (KB unless the filing says otherwise)
  elevationFt: number | null;       // elevation of `elevationDatum`
  elevationDatum: DepthReference;
  subseaFt: number | null;          // elevation − TVD, when both are known
  source: string; evidence: string | null; filedOn: string | null;
}

// ── bulk TRRC sources (WS1 implements in live-adapters; tools consume through ctx.adapters.bulk) ──
/** Historical well record from TRRC's Full Wellbore file (all eras). */
export interface HistoricalWellbore {
  api10: string; county: string | null; totalDepthFt: number | null;
  originalCompletionDate: string | null; plugDate: string | null;
  elevations: { ft: number; datum: DepthReference; date: string | null }[];
  formations: { name: string; depthFt: number; date: string | null }[];   // depth as filed (manual: "depth of formation in which well is completed"); reference not stated
  completions: { date: string | null; fieldNo: string | null; leaseNo: string | null; wellType: string | null; perforations: { fromFt: number; toFt: number }[]; potential: { oilBopd: number | null; gasMcfd: number | null; waterBwpd: number | null } | null }[];
  plugging: { date: string | null; depthsFt: number[] } | null;
  source: { dataset: "TRRC Full Wellbore (dbf900)"; file: string; sha256: string; asOf: string };
}
/** Field-level production from TRRC's Oil/Gas Annual Report Field Tables. */
export interface FieldProductionSummary {
  fieldNo: string; fieldName: string; district: string | null; discoveryDate: string | null; depthFt: number | null;
  cumulativeOilBbl: number | null; cumulativeGasMcf: number | null; asOf: string | null;
  annual: { year: number; oilBbl: number | null; gasMcf: number | null; wells?: number | null }[];
  source: { dataset: string; file: string; sha256: string };
}
export interface BulkSources {
  /** Completion packets (W-2/G-1) from TRRC's bulk daily files, approvals since 2020-08-31. */
  completions(api10: string): Promise<BulkCompletion[]>;
  /** The well's historical record from Full Wellbore; null when absent. */
  wellbore(api10: string): Promise<HistoricalWellbore | null>;
  /** Field production summary by TRRC field number or exact field name. */
  fieldProduction(field: { number?: string; name?: string }): Promise<FieldProductionSummary | null>;
  /** Field search over TRRC's bulk field-name file (replaces live queries where possible). */
  searchFields(name: string): Promise<{ name: string; number: string }[]>;
  /** Filed formation picks of wells within a radius (bulk completions + Full Wellbore), for correlation and structure. */
  picksNear(lat: number, lng: number, radiusMiles: number, canonical?: string): Promise<(DepthPick & { api10: string; lat: number; lng: number })[]>;
  /** What the bulk store holds, for limitations text. */
  coverage(): { datasets: { name: string; asOf: string; rows: number }[] };
}

// ── petrophysics (WS2 produces, WS5 renders) ──
export interface Stats { mean: number | null; p10: number | null; p50: number | null; p90: number | null }
export interface PetroParameter { value: number; unit: string; source: string; evidence: string }
/** Data of an evaluate_log_interval evidence item. */
export interface PetroIntervalEvidence {
  log: { id: string; file: string; api10: string | null; digitized?: boolean };
  interval: { formation: string; topFt: number; baseFt: number; grossFt: number };
  models: { porosity: "density" | "neutron-density" | "neutron" | "sonic" | null; shale: string | null; saturation: string | null; lithology: string | null };
  parameters: Record<string, PetroParameter>;
  samples: { evaluated: number; stepFt: number; badHole: number; withoutDensity: number; withSaturation: number };
  porosity: Stats; waterSaturation: Stats | null; oilSaturation: Stats | null; shaleVolume: Stats | null;
  lithology: { label: string; fraction: number }[] | null;
  netReservoirFt: number | null;
  netPay: { netFt?: number; grossEvaluatedFt?: number; netToGross?: number | null; netPorosity?: number | null; netSw?: number | null; method?: string; stopped?: string } | null;
  /** Contiguous intervals meeting the stated pay cutoffs, with the evidence that oil (not just porosity) is present. */
  hydrocarbonIntervals: { topFt: number; baseFt: number; thicknessFt: number; meanPorosity: number; meanSw: number | null; fluidEvidence: string[] }[];
  curve: { d: number; phi: number | null; sw: number | null; vsh: number | null; gr: number | null; rt: number | null; rhob: number | null; nphi?: number | null; lith?: string | null }[];
  flags: string[];
  validation: string | null;        // what this method was validated against, or why not
}
/** Data of a digitize_scanned_log evidence item: curves traced from a raster scan. Never an interpretation by itself. */
export interface DigitizedCurveEvidence {
  scan: { id: string; source: string; sha256: string; page: number };
  curves: { mnemonic: string; unit: string; track: number; scale: { left: number; right: number; log: boolean } }[];
  depthCalibration: { method: string; residualFt: number; tiePoints: number };
  samples: number; stepFt: number;
  confidence: number;               // 0–1, from the QC checks
  qc: { check: string; passed: boolean; detail: string }[];
  usable: boolean;                  // false unless every blocking QC check passed
  validation: string;               // the validation this extractor has passed (dataset, error)
  lasText?: string;                 // digitized curves as LAS 2.0, when usable
}

// ── reservoir engineering (WS3 produces, WS5 renders) ──
export interface Assumption { name: string; value: number | string; unit: string; basis: "evidence" | "requester" | "published_default"; source: string; evidence?: string }
export type EngineeringGroup = "acreage" | "thickness" | "volumetrics" | "depletion" | "material_balance" | "recovery" | "eor" | "forecast" | "economics" | "sensitivity";
/** Data of every reservoir-engineering evidence item. */
export interface EngineeringEvidence<T = unknown> {
  group: EngineeringGroup;
  title: string;
  subject: string;                  // the reservoir, unit, lease or well the result describes
  calc: Calc<T>;                    // the engine's own result: inputs (with sources), equation, method, flags — or stopped with reasons
  assumptions: Assumption[];
  applicability: string[];          // limits of use
  classification: "in_place" | "technically_recoverable" | "historical" | "screening" | "economic_screening" | "forecast";
  table?: { columns: string[]; rows: (string | number | null)[][] };
  series?: { name: string; unit: string; points: [string, number][] }[];
}

// ── reasoning outputs (WS4 produces, WS5 renders) ──
/** A targeted request for evidence the investigation could not obtain. */
export interface DataRequest { item: string; from: string; why: string; wouldChange: string }
