/**
 * The visual-metadata layer of the scanned-log digitizer (protocol: docs/validation/raster-log-hybrid-protocol-2026-12-02.md).
 *
 * A multimodal model looks at images of a scanned log and proposes its layout — tracks, where each curve's scale
 * numbers are printed, curve names and units, linear or log, shared tracks, the depth column, scale changes. It never
 * gives a value at a depth. Every part of a proposal the extraction uses is confirmed from the pixels by the existing
 * deterministic code (rules H1–H7); the extraction itself is the existing digitizer.
 *
 * The model is reached through `LogVisionModel`, which any provider can implement (Anthropic, an OpenAI-compatible
 * API, a self-hosted model).
 */
import type { GrayImage } from "../raster-log-image";
import type { DepthLabel, OcrEngine, QcCheck, ScaleInput, TrackInfo } from "../raster-log";
import type { SeparationSpec } from "../raster-separate";

/** One image shown to the model. `id` is how the prompt and the proposal name it. */
export interface VisionImage { id: string; description: string; png: Buffer; width: number; height: number }

/** Token usage in the form the spending cap prices (see lib/brain/inference/budget.ts). */
export interface VisionUsage { inputTokens: number; outputTokens: number; cachedInputTokens: number; cacheWriteTokens?: number }

export interface VisionReply {
  /** The model's JSON output, parsed but not yet validated against the proposal schema; null when it gave none. */
  json: unknown;
  usage: VisionUsage;
  /** The model that answered, as the provider reports it. */
  model: string;
  stop: "end" | "length" | "refusal";
  detail?: string;
}

export interface LogVisionModel {
  /** e.g. "anthropic", "openai", "self-hosted". */
  readonly provider: string;
  /** The model identifier the provider serves. */
  readonly id: string;
  /** Ask for a layout proposal. `schema` is the JSON schema the output must follow. Throws on transport errors. */
  propose(images: VisionImage[], prompt: string, schema: Record<string, unknown>): Promise<VisionReply>;
}

/** What the digitizer knows when it asks for visual metadata: the working image, the chosen section and its deterministic layout. */
export interface HybridContext {
  /** The working image (straightened); a colour scan carries its hue plane. */
  img: GrayImage;
  dpi: number;
  /** The digitizer's ink threshold for this image. */
  threshold: number;
  section: { index: number; y0: number; y1: number };
  /** Centres (x, px) of every vertical ruling the digitizer detected in the section. */
  rulings: number[];
  tracks: TrackInfo[];
  depthCol: { x0: number; x1: number } | null;
  labels: DepthLabel[];
  /** Depth (ft) at an image row, from the OCR depth calibration. */
  depthAt(y: number): number;
  /** Feet per pixel row of the depth calibration. */
  ftPerPx: number;
  /** The depth calibration's tie tolerance (px). */
  tieTolPx: number;
  family: string;
  mnemonic: string;
  unit: string;
  /** Requested track (0 = find it) and span. */
  track: number;
  trackSpan: number;
  /** Rows [from, to) of the requested window in this section. */
  rows: [number, number];
  ocr: OcrEngine;
}

export type RuleId = "H0" | "H1" | "H2" | "H3" | "H4" | "H5" | "H6" | "H7";
export interface RuleResult { rule: RuleId; passed: boolean; detail: string }

/** What the evidence records about the visual metadata used (or refused) for one digitization. */
export interface HybridRecord {
  provider: string;
  /** The model asked, and the model the provider reports as having answered. */
  modelId: string;
  answeredBy: string | null;
  promptVersion: string;
  images: { id: string; widthPx: number; heightPx: number; factor: number; x0: number; y0: number }[];
  usage: VisionUsage | null;
  costUsd: number | null;
  /** True when the proposal came from this investigation's cache (no new model call). */
  cached: boolean;
  /** The proposal as validated against the schema (fields outside the schema dropped), in the images' pixel coordinates. */
  proposal: unknown;
  /** The proposed curve the extraction would use, if one names the requested family. */
  curve: string | null;
  rules: RuleResult[];
  outcome: "verified" | "refused";
}

export type HybridOutcome =
  | { kind: "unavailable"; reason: string }
  | { kind: "refused"; checks: QcCheck[]; record: HybridRecord }
  | { kind: "verified"; track: number; span: number; scale: ScaleInput; rows: [number, number]; checks: QcCheck[]; record: HybridRecord;
      /** H5: the curve shares its track and is traced on the pixels of its own colour or line style only. */
      separation?: SeparationSpec };

/** The digitizer's entry point to the visual layer. */
export interface VisionHook {
  readonly provider: string;
  readonly modelId: string;
  readonly promptVersion: string;
  resolve(ctx: HybridContext): Promise<HybridOutcome>;
}
