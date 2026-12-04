/**
 * Contracts of MineralFlow's reservoir-intelligence layer (docs/architecture/reservoir-intelligence-2026-12-02.md).
 *
 * Two parts meet here:
 *  - formation intelligence (lib/intelligence/formation/): what is known about each formation at a subject, and how,
 *  - discovery campaigns (lib/intelligence/discovery/): a request → staged screening → deep investigations → ranking.
 *
 * Every statement about the subsurface carries an EvidenceClass, so a reader can tell a measurement from an analog
 * or a hypothesis. Nothing here assigns a value that the evidence does not hold: an unknown is null with a reason.
 */

/** How a statement is known. Ordered from strongest to weakest. */
export type EvidenceClass =
  /** Measured on the subject: filed tops, perforations, tests, production, log or core measurements. */
  | "measured"
  /** Calculated by a MineralFlow engine from measured inputs (petrophysics, volumetrics, decline …). */
  | "calculated"
  /** A published regional estimate: a map surface, a play-level property, a report's figure. */
  | "published_regional"
  /** Measured on other wells, fields or reservoirs and carried to the subject by analogy or correlation. */
  | "offset_analog"
  /** A geological interpretation that the evidence permits but does not establish. */
  | "hypothesis";
export const EVIDENCE_CLASSES: EvidenceClass[] = ["measured", "calculated", "published_regional", "offset_analog", "hypothesis"];

/** Where a value came from: dataset rows (bulk store, catalog) or Brain evidence ids. */
export interface Provenance { class: EvidenceClass; sources: { dataset: string; ref: string; asOf?: string | null }[]; note?: string }
export interface Known<T> { value: T; provenance: Provenance }
/** A value that may be unknown; when null, `reason` says why (never a silent gap). */
export type Maybe<T> = Known<T> | { value: null; reason: string };

export type Subject =
  | { kind: "well"; api10: string }
  | { kind: "lease"; district: string; lease: string; leaseType: "oil" | "gas" }
  | { kind: "field"; fieldNumber?: string | null; fieldName: string; county?: string | null }
  | { kind: "location"; lat: number; lng: number; radiusMiles: number };

// ── formation intelligence ────────────────────────────────────────────────

/** A formation-top surface from filed tops, with its uncertainty measured by spatial cross-validation. */
export interface SurfaceEstimate {
  formation: string;
  /** Subsea elevation of the top (ft, negative below sea level). */
  subseaFt: number;
  /**
   * Cross-validated absolute error for this formation and area (P50 and P90, ft), the median signed error
   * (surface − filed, ft; positive when the surface is shallower), the sample it rests on, and where it is recorded.
   */
  uncertainty: { p50Ft: number; p90Ft: number; n: number; area: string; method: string; biasFt: number; citation: string };
  /** Control wells used, and the nearest one's distance. */
  control: { n: number; nearestMiles: number };
  provenance: Provenance;
}

export type PenetrationStatus = "penetrated" | "not_reached" | "uncertain";
export type CompletionStatus = "completed" | "partly_completed" | "never_completed" | "unknown";

export interface HydrocarbonIndication {
  kind: "production" | "potential_test" | "drill_stem_test" | "log_evaluation" | "core" | "show" | "published";
  /** Subject well or offset (with distance). */
  where: { api10?: string; field?: string; distanceMiles?: number | null };
  detail: string;
  provenance: Provenance;
}

export interface FormationAtSubject {
  formation: string;
  penetration: { status: PenetrationStatus; basis: string; provenance: Provenance };
  topTvdFt: Maybe<number>;
  baseTvdFt: Maybe<number>;
  thicknessFt: Maybe<number>;
  subseaTopFt: Maybe<number>;
  completion: { status: CompletionStatus; intervals: { fromFt: number; toFt: number; result: string | null }[]; provenance: Provenance | null };
  hydrocarbons: HydrocarbonIndication[];
  /** Porosity, saturation, net pay … only from logs, core or published studies; otherwise null with the reason. */
  reservoirQuality: Maybe<{ porosity?: number | null; waterSaturation?: number | null; netPayFt?: number | null; permeabilityMd?: number | null; summary: string }>;
  /** Production from the same formation nearby (fields whose name or filed intervals denote it). */
  offsetProduction: Maybe<{ fields: { name: string; number?: string | null; cumulativeOilBbl?: number | null; lastYearOilBbl?: number | null; distanceMiles?: number | null }[]; summary: string }>;
  /** Position against the regional surface: a structural high or low by more than the surface's uncertainty, or neither. */
  structure: Maybe<{ residualFt: number; position: "high" | "low" | "within_uncertainty"; uncertaintyFt: number }>;
  /** Offsets within the radius that penetrated the formation, and how many filed a top or completed in it. */
  continuity: Maybe<{ radiusMiles: number; offsetsPenetrating: number; offsetsWithTop: number; offsetsCompleted: number; thicknessCv: number | null; summary: string }>;
  depletion: Maybe<{ summary: string; cumulativeOilBbl?: number | null; declineNote?: string | null }>;
  /** Remaining potential only from an engine with evidence-based inputs; never from proximity. */
  remainingPotential: Maybe<{ summary: string; evidence: string[] }>;
  hypotheses: { statement: string; tests: string }[];
}

export interface SubjectFormationProfile {
  subject: Subject;
  wells: { api10: string; status: string | null; tdFt: number | null; lat: number | null; lng: number | null }[];
  formations: FormationAtSubject[];
  gaps: string[];
  builtAt: string;
  datasets: { name: string; asOf: string | null }[];
}

// ── discovery campaigns ───────────────────────────────────────────────────

export type OpportunityType =
  | "bypassed_pay"
  | "untested_formation"
  | "residual_oil_zone"
  | "secondary_tertiary_recovery"
  | "plugged_redevelopment"
  | "marginal_optimization"
  | "reservoir_extension"
  | "infill";
export const OPPORTUNITY_TYPES: OpportunityType[] = ["bypassed_pay", "untested_formation", "residual_oil_zone", "secondary_tertiary_recovery", "plugged_redevelopment", "marginal_optimization", "reservoir_extension", "infill"];

export type CampaignArea =
  | { kind: "county"; counties: string[] }
  | { kind: "district"; districts: string[] }
  | { kind: "field"; fields: { name: string; number?: string | null }[] }
  | { kind: "circle"; lat: number; lng: number; radiusMiles: number }
  | { kind: "polygon"; ring: [number, number][] }
  /** Field-level screens only (e.g. "San Andres reservoirs with additional-recovery evidence"). */
  | { kind: "statewide" };

export interface CampaignSpec {
  query: string;
  area: CampaignArea;
  formations: string[];
  opportunityTypes: OpportunityType[];
  wellStatuses: ("plugged" | "shut_in" | "inactive" | "producing" | "dry" | "permitted")[];
  hydrocarbon: "oil" | "gas" | "either";
  /** Words of the request the parser did not use, shown to the requester (never silently dropped). */
  notUnderstood: string[];
  limits: { candidates: number; deepInvestigations: number; budgetUsd: number };
  /**
   * Additive (WS-D): "conventional" in the request — vertical wellbores and vertical offset completions only; horizontal
   * completions are not used as evidence and no horizontal development is proposed. Absent = no restriction.
   */
  conventional?: boolean;
  /** Additive (WS-D): screening radius for offset evidence (miles), from "within N miles"; absent = the screen's default. */
  radiusMiles?: number;
}

/** Rock-first hierarchy (the advisor's order): rock quality → development cost → economics → upside. */
export type RockTier =
  /** R1 rock measured on the subject interval (log evaluation or core). */
  | "R1_measured_subject"
  /** R2 rock measured in the same formation on offsets within the screening radius. */
  | "R2_measured_offsets"
  /** R3 hydrocarbons demonstrated in the formation (production, tests) at the subject or offsets, rock not measured. */
  | "R3_hydrocarbons_no_rock"
  /** R4 only published regional properties or analog fields. */
  | "R4_regional_only"
  /** R5 no rock or hydrocarbon evidence. */
  | "R5_none";
export type CostTier =
  | "C1_recomplete_open_wellbore"
  | "C2_reenter_plugged_wellbore"
  | "C3_new_vertical"
  | "C4_new_horizontal"
  | "C_unknown";
export type EconomicsStatus = "assessed" | "not_assessable";

export interface RockFirstAssessment {
  rock: { tier: RockTier; basis: string; evidence: Provenance[] };
  cost: { tier: CostTier; basis: string; /** Dollar figures only with a cited source. */ estimateUsd: Maybe<{ low: number; high: number }> };
  economics: { status: EconomicsStatus; basis: string; summary: string | null };
  upside: { notes: string[] };
}

export type CandidateClass =
  /** Measured rock (R1/R2) and hydrocarbon evidence, and nothing found against it. */
  | "supported_opportunity"
  /** Worth research; rock evidence insufficient to call it a target. */
  | "research_lead"
  | "rejected";

export interface Candidate {
  id: string;
  subject: Subject;
  opportunityType: OpportunityType;
  formation: string | null;
  /** Why stage 0 found it (deterministic rule and its inputs). */
  screeningBasis: string[];
  profile: SubjectFormationProfile | null;
  assessment: RockFirstAssessment | null;
  classification: CandidateClass;
  reasons: string[];
  /** Set when a deep (Brain) investigation was run on it. */
  investigationId: string | null;
}

/** Strict lexicographic order on the hierarchy; never a weighted score. Lower sorts first. */
export const ROCK_ORDER: RockTier[] = ["R1_measured_subject", "R2_measured_offsets", "R3_hydrocarbons_no_rock", "R4_regional_only", "R5_none"];
export const COST_ORDER: CostTier[] = ["C1_recomplete_open_wellbore", "C2_reenter_plugged_wellbore", "C3_new_vertical", "C4_new_horizontal", "C_unknown"];
export const CLASS_ORDER: CandidateClass[] = ["supported_opportunity", "research_lead", "rejected"];
