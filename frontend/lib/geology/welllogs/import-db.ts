/**
 * Store one obtained log file in MineralFlow's library: match it to TRRC's catalog, plan the row
 * (import.ts), upload the bytes once under their SHA-256 to the private well-logs bucket and record
 * the provenance in public.log_library_files. Used by scripts/import-well-logs.ts and the inbox.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { catalogIdCandidates, planImport, type CatalogHit, type SourceKind } from "./import";

export interface ImportOutcome { file: string; status: "imported" | "would_import" | "already_held" | "refused" | "failed"; sha256?: string; catalogId?: string | null; api10?: string; format?: string; bytes?: number; reason?: string; warnings?: string[] }

export async function importLogFile(db: SupabaseClient, f: { name: string; bytes: Uint8Array }, o: { source: SourceKind; detail: Record<string, string>; ownerId: string | null; api10?: string | null; dryRun?: boolean }): Promise<ImportOutcome> {
  const { data: hits, error } = await db.from("trrc_well_logs").select("id,api10,format").in("id", catalogIdCandidates(f.name));
  if (error) return { file: f.name, status: "failed", reason: `catalog lookup: ${error.message}` };
  const hit = (hits?.[0] as CatalogHit | undefined) ?? null;
  const plan = planImport({ name: f.name, bytes: f.bytes, source: o.source, detail: o.detail, ownerId: o.ownerId, api10: o.api10 ?? null }, hit);
  if (!plan.ok || !plan.row) return { file: f.name, status: "refused", reason: plan.reason, warnings: plan.warnings };
  const r = plan.row;
  const { data: existing, error: ee } = await db.from("log_library_files").select("sha256").eq("sha256", r.sha256).maybeSingle();
  if (ee) return { file: f.name, status: "failed", reason: `library lookup: ${ee.message}` };
  const base = { file: f.name, sha256: r.sha256, catalogId: r.catalog_id, api10: r.api10, format: r.format, bytes: r.bytes, warnings: plan.warnings };
  if (existing) return { ...base, status: "already_held" };
  if (o.dryRun) return { ...base, status: "would_import" };
  const contentType = r.format === "las" ? "text/plain" : r.format === "tiff" ? "image/tiff" : "application/pdf";
  const up = await db.storage.from("well-logs").upload(r.storage_path, f.bytes, { contentType, upsert: false });
  if (up.error && !/exists|duplicate/i.test(up.error.message)) return { ...base, status: "failed", reason: `storage: ${up.error.message}` };
  const ins = await db.from("log_library_files").insert(r);
  if (ins.error) return { ...base, status: "failed", reason: `record: ${ins.error.message}` };
  return { ...base, status: "imported" };
}
