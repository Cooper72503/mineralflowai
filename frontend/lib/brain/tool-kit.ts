/** Shared types and schema helpers for the investigator's tools. */
import type { JsonSchema, ToolSpec } from "./schema";
import type { VisionService } from "../geology/ingest/log-vision/hybrid";
import type { VisionReply } from "../geology/ingest/log-vision/types";
import type { EvidenceItem, Ledger } from "./ledger";
import type { Adapters, FieldWell } from "../geology/discovery/research-field";
import type { UsgsLogRow } from "../geology/discovery/usgs-logs";
import type { GisWell, TrrcField, WellboreRow } from "../geology/discovery/trrc-wells";
import type { InvestigationRequest } from "./requests";
import type { SurfaceElevation } from "../geology/regional/query";
import type { UploadedLog } from "./tools-petro";
import type { BulkSources } from "./contracts";

/** Statewide TRRC well sources (GIS locations and map status, Wellbore Query, field search). */
export interface WellSources {
  locate(api10s: string[]): Promise<Map<string, GisWell>>;
  near(lat: number, lng: number, radiusMiles: number): Promise<(GisWell & { distanceMiles: number; bearingDeg: number })[]>;
  inBox(box: { latMin: number; latMax: number; lngMin: number; lngMax: number }): Promise<GisWell[]>;
  wellbore(api10: string): Promise<WellboreRow[]>;
  fieldWells(fieldNumber: string, countyCode: string | null): Promise<{ rows: WellboreRow[]; reported: number | null }>;
  searchFields(name: string, rule: "beginsWith" | "contains" | "exactMatch"): Promise<TrrcField[]>;
  countyCode(county: string): Promise<string | null>;
  countyName(code: string): Promise<string | null>;
}

/** A scanned log's first-page header, read by OCR. */
export interface LogHeaderReading { scanId: string; sha256: string | null; bytes: number | null; imageSha256: string | null; text: string; confidence: number | null; detail: string }

export interface BrainAdapters extends Adapters {
  /** Every indexed well in a county, one row per well–lease association (the Mineral Finder index; Gaines and Fisher). */
  wellIndex(county: string): Promise<FieldWell[]>;
  /** Statewide well sources. */
  wells?: WellSources;
  /** Retrieve a scanned log and read its header by OCR. */
  logHeader?(log: UsgsLogRow): Promise<LogHeaderReading>;
  /** Ground elevation at a point (USGS 3DEP); null where the service has none. */
  surfaceElevation?(lat: number, lng: number): Promise<SurfaceElevation | null>;
  /** Digital logs (LAS) the requester attached to this investigation. */
  uploadedLogs?(): Promise<UploadedLog[]>;
  /** TRRC bulk datasets mirrored on the worker (completions since 2020-08-31, Full Wellbore, field production, field names). */
  bulk?: BulkSources;
  /** The full scanned log (PDF) from the USGS release, for curve digitization; null when it exceeds the server's size limit. */
  scannedLog?(row: UsgsLogRow): Promise<{ bytes: Uint8Array; sha256: string; name: string } | null>;
  /** The statewide TRRC well-log catalog (monthly Well Log Lists). */
  wellLogCatalog?: WellLogCatalogSource;
  /** Well-log files MineralFlow holds (acquired from TRRC or another source, or attached by the requester), with provenance. */
  logLibrary?: LogLibrary;
  /**
   * A multimodal model that proposes a scanned log's layout for digitize_scanned_log (metadata only, verified from the
   * pixels by rules H1–H7), charged to the investigation's budget. Absent: logs are read without visual metadata.
   */
  logVision?: VisionService;
}

/** One imaged log in TRRC's catalog (see lib/geology/welllogs/catalog.ts for the full record). */
export interface CatalogLog { id: string; api10: string | null; county: string | null; countyCode: string | null; district: string | null; fieldName: string | null; leaseNumber: string | null; leaseName: string | null; wellNumber: string | null; operator: string | null;
  topFt: number | null; bottomFt: number | null; logDate: string | null; scanDate: string | null; imageMb: number | null; description: string | null; typeLabel: string | null; families: string[]; format: string;
  listing: { month: string; sourceUrl: string; sourceSha256: string | null; sheet: string; row: number } }
export interface WellLogCatalogSource {
  /** Logs by catalog id, well, field (name contains), county name or county code, and measurement family. At most `limit` rows. */
  search(q: { ids?: string[]; api10s?: string[]; field?: string; county?: string; families?: string[]; formats?: string[]; limit?: number }): Promise<{ logs: CatalogLog[]; truncated: boolean; source: string }>;
}

/** A log file in MineralFlow's library: the bytes and where they came from. */
export interface LibraryLogFile {
  sha256: string; name: string; format: "las" | "tiff" | "pdf" | "other"; bytes: number; api10: string | null; catalogId: string | null;
  /** How it was obtained: e.g. "trrc_imaged_records_manual", "energy_depot", "operator", "requester_upload", "kgs". */
  sourceKind: string;
  /** Human-readable provenance: who retrieved it, from where, when, and under what terms. */
  provenance: string;
}
export interface LogLibrary {
  /** Files held for these catalog ids or wells (public records, and the requester's own private files). */
  find(q: { catalogIds?: string[]; api10s?: string[] }): Promise<LibraryLogFile[]>;
  /** The file's bytes, checked against its SHA-256. */
  read(sha256: string): Promise<{ file: LibraryLogFile; bytes: Uint8Array }>;
}

export interface KnownWell { api10: string; county: string; lat: number; lng: number; status: string; field: string; leases: { lease: string; district: string }[]; category?: string }

export interface ToolContext {
  ledger: Ledger;
  adapters: BrainAdapters;
  question: string;
  /** The structured request, when the investigation came from the product rather than free text. */
  request?: InvestigationRequest;
  /** Wells seen in well results, by API — the only source of coordinates. */
  wells: Map<string, KnownWell>;
  cache: { index?: Map<string, FieldWell[]>; usgs?: UsgsLogRow[] | null; usgsSource?: string; fieldWells?: Map<string, FieldWellSet>;
    /** Log files acquire_well_logs loaded from MineralFlow's library into this investigation. */
    acquiredLogs?: UploadedLog[];
    /** The investigation's parsed digital logs (tools-petro). */
    parsedLogs?: Promise<unknown>;
    /** Image log files acquire_well_logs loaded for digitizing, by SHA-256. */
    acquiredImages?: Map<string, { name: string; format: string; bytes: Uint8Array; provenance: string; api10: string | null; catalogId: string | null }>;
    /** Layout proposals already paid for in this investigation, by request hash (log-vision/hybrid.ts). */
    visionReplies?: Map<string, VisionReply> };
  /** The current model turn and the turn budget, maintained by the reasoning loop. */
  turn?: number;
  maxTurns?: number;
}

export interface FieldWellSet { field: string; fieldNumber: string | null; county: string | null; source: string; wells: { api10: string; lat: number | null; lng: number | null; category: string; symbol: string | null; leases: { district: string; lease: string }[]; operators: string[]; apiDepthFt: number | null; onSchedule: boolean | null }[]; reported: number | null }

export interface ToolOutcome { content: string; evidence: string[]; isError?: boolean; concluded?: boolean }
export interface ToolDef { spec: ToolSpec; run(input: never, ctx: ToolContext): Promise<ToolOutcome> }

export const obj = (properties: Record<string, JsonSchema>): JsonSchema => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
export const str = (description: string): JsonSchema => ({ type: "string", description });
export const strs = (description: string): JsonSchema => ({ type: "array", items: { type: "string" }, description });
export const int = (description: string): JsonSchema => ({ type: "integer", description });
export const num = (description: string): JsonSchema => ({ type: "number", description });
export const grade = (description: string): JsonSchema => ({ type: "string", enum: ["high", "medium", "low"], description });
export const fmtApi = (a: string) => a.replace(/^42(\d{3})(\d{5})$/, "42-$1-$2");
export const json = (v: unknown) => JSON.stringify(v);
export const err = (content: string): ToolOutcome => ({ content, evidence: [], isError: true });
export const round = (v: number, d = 1) => Math.round(v * 10 ** d) / 10 ** d;

/**
 * Evidence that may never be a direct calculation input. A scanned-log digitization is a picture of a curve:
 * its numbers (confidence, scale ends, traced values) reach a calculation only through evaluate_log_interval,
 * which admits digitized curves of validated kinds alone.
 */
export const notAnInput = (e: EvidenceItem, label: string): string | null =>
  e.tool === "digitize_scanned_log" ? `${label}: ${e.id} is a scanned-log digitization; its values are not rock or fluid properties and enter calculations only through evaluate_log_interval, for curve kinds validated against original digital logs` : null;

export function evidenceOf(ctx: ToolContext, id: string): EvidenceItem {
  const e = ctx.ledger.evidence.get(id);
  if (!e) throw Error(`${id} is not in the ledger.`);
  return e;
}

/** Normalized formation name for grouping picks across operators ("TOP CLEAR FORK LOWER" ≈ "LOWER CLEARFORK"). */
export const formationKey = (name: string) => name.toUpperCase().replace(/\bTOP( OF)?\b/g, "").replace(/[^A-Z0-9]/g, "");

export const W2_UNITS = { "elevation.ft": "ft", totalDepthTvdFt: "ft", plugBackTvdFt: "ft", "perforations[].fromFt": "ft", "perforations[].toFt": "ft", "formationTops[].tvdFt": "ft", "formationTops[].mdFt": "ft",
  leaseAcres: "acres", "potentialTest.oilBopd": "bbl/day", "potentialTest.gasMcfd": "mcf/day", "potentialTest.waterBwpd": "bbl/day", "potentialTest.gravityApi": "degAPI", "potentialTest.gor": "scf/bbl", "potentialTest.hours": "hours" };
