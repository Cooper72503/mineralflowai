/**
 * Bringing a well-log file into MineralFlow's library: what the file is, which catalog record it is,
 * and the provenance row that travels with it. Pure functions; scripts/import-well-logs.ts does the I/O.
 *
 * A file is attributed to a TRRC catalog record only by TRRC's own image file name (the catalog id).
 * A well is attributed from the catalog record, the LAS header's API, or the importer's explicit
 * --api10, never guessed; a file whose well cannot be established is refused.
 */
import { createHash } from "node:crypto";
import { parseLas } from "../ingest/las";
import { api10Of } from "./catalog";

export type LibraryFormat = "las" | "tiff" | "pdf" | "other";
export const SOURCE_KINDS = ["trrc_imaged_records_manual", "energy_depot", "trrc_records_request", "operator", "requester_upload", "kgs", "usgs", "other"] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

/** The file's format from its first bytes; the extension is only a fallback. */
export function sniffFormat(bytes: Uint8Array, name: string): LibraryFormat {
  const b = bytes;
  if (b.length >= 4 && ((b[0] === 0x49 && b[1] === 0x49 && b[2] === 42 && b[3] === 0) || (b[0] === 0x4d && b[1] === 0x4d && b[2] === 0 && b[3] === 42) || (b[0] === 0x49 && b[1] === 0x49 && b[2] === 43) || (b[0] === 0x4d && b[1] === 0x4d && b[2] === 0 && b[3] === 43))) return "tiff";
  if (b.length >= 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d) return "pdf";
  const head = Buffer.from(b.subarray(0, 4096)).toString("latin1");
  if (/^\s*~V/m.test(head) && /~(W|C)/i.test(head)) return "las";
  const ext = name.toLowerCase().split(".").pop() ?? "";
  return ext === "las" ? "las" : ext === "tif" || ext === "tiff" ? "tiff" : ext === "pdf" ? "pdf" : "other";
}

/** TRRC image file names look like "<30 hex>_<10-digit epoch>.<ext>" (since 2018) or "<district>-<county>-<serial>-<n>-<n>.tif". */
const TRRC_NAME = /([0-9a-f]{24,40}_\d{9,11}\.(?:tif|tiff|las|pdf))|(\d{3}-\d{3}-\d{4,8}-\d{1,3}-\d{1,3}\.(?:tif|tiff|las|pdf))/i;

/** Catalog ids a file name could be: the name itself, then a TRRC file name embedded in it. */
export function catalogIdCandidates(fileName: string): string[] {
  const base = fileName.split(/[\\/]/).pop() ?? fileName;
  // A browser saving the same name twice appends " (1)" before the extension.
  const undup = base.replace(/\s*\(\d+\)(?=\.[^.]+$)/, "");
  const out = [base, undup];
  for (const b of [base, undup]) { const m = b.match(TRRC_NAME); if (m) out.push(m[0]); }
  return [...new Set(out.flatMap(x => [x, x.toLowerCase()]))];
}

export interface CatalogHit { id: string; api10: string | null; format: string }
export interface ImportInput { name: string; bytes: Uint8Array; source: SourceKind; detail: Record<string, string>; ownerId: string | null; api10?: string | null }
export interface ImportPlan {
  ok: boolean; reason?: string;
  row?: { sha256: string; name: string; format: LibraryFormat; bytes: number; api10: string; catalog_id: string | null; storage_path: string; owner_id: string | null; source_kind: SourceKind; source_detail: Record<string, unknown> };
  warnings: string[];
}

/** Decide what a file is and the library row for it, given the catalog record its name matches (if any). */
export function planImport(i: ImportInput, hit: CatalogHit | null): ImportPlan {
  const warnings: string[] = [];
  const format = sniffFormat(i.bytes, i.name);
  const sha256 = createHash("sha256").update(i.bytes).digest("hex");
  if (format === "other") return { ok: false, reason: "not a LAS, TIFF or PDF file", warnings };
  let headerApi: string | null = null;
  if (format === "las") {
    const las = parseLas(Buffer.from(i.bytes).toString("latin1"));
    headerApi = las.api10 ?? null;
    if (!las.curves?.length) warnings.push("LAS file has no curve section entries");
    if (las.errors?.length) warnings.push(...las.errors.map(e => `LAS: ${e}`));
  }
  const given = i.api10 ? api10Of(i.api10) : null;
  if (i.api10 && !given) return { ok: false, reason: `--api10 ${i.api10} is not a Texas API number`, warnings };
  const apis = [hit?.api10 ?? null, headerApi, given].filter((a): a is string => !!a);
  if (new Set(apis).size > 1) return { ok: false, reason: `well identity disagrees: catalog ${hit?.api10 ?? "—"}, LAS header ${headerApi ?? "—"}, given ${given ?? "—"}`, warnings };
  const api10 = apis[0];
  if (!api10) return { ok: false, reason: "the well cannot be established (no catalog match by TRRC file name, no API in a LAS header, no --api10)", warnings };
  if (hit && hit.format !== format && !(hit.format === "tiff" && format === "tiff")) warnings.push(`catalog lists ${hit.id} as ${hit.format}; the file is ${format}`);
  if (!hit) warnings.push("no TRRC catalog record matches this file name; stored against the well only");
  const ext = format === "tiff" ? "tif" : format;
  const detail: Record<string, unknown> = { ...i.detail, originalName: i.name };
  if (hit) detail.catalogMatch = "TRRC image file name";
  if (headerApi) detail.lasHeaderApi = headerApi;
  return { ok: true, warnings, row: { sha256, name: hit?.id ?? i.name.split(/[\\/]/).pop()!, format, bytes: i.bytes.length, api10, catalog_id: hit?.id ?? null,
    storage_path: `${i.ownerId ?? "public"}/${sha256}.${ext}`, owner_id: i.ownerId, source_kind: i.source, source_detail: detail } };
}
