/**
 * Database-backed well-log sources for the Brain: the TRRC catalog (public.trrc_well_logs) and
 * MineralFlow's library of acquired log files (public.log_library_files + the private well-logs bucket).
 *
 * The worker reads with the service role, which bypasses row-level security, so the library filters
 * by owner itself: public records (owner_id null) and the requester's own private files only.
 */
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CatalogLog, LibraryLogFile, LogLibrary, WellLogCatalogSource } from "../../brain/tool-kit";

const COLUMNS = "id,api10,county,county_code,district,field_name,lease_number,lease_name,well_number,operator,top_ft,bottom_ft,log_date,scan_date,image_mb,description,type_label,families,format,list_month,source_url,source_sha256,source_sheet,source_row,catalog_built";
type Row = { id: string; api10: string | null; county: string | null; county_code: string | null; district: string | null; field_name: string | null; lease_number: string | null; lease_name: string | null; well_number: string | null; operator: string | null;
  top_ft: number | null; bottom_ft: number | null; log_date: string | null; scan_date: string | null; image_mb: number | null; description: string | null; type_label: string | null; families: string[]; format: string;
  list_month: string; source_url: string; source_sha256: string | null; source_sheet: string | null; source_row: number | null; catalog_built: string };

export const toCatalogLog = (r: Row): CatalogLog => ({
  id: r.id, api10: r.api10, county: r.county, countyCode: r.county_code, district: r.district, fieldName: r.field_name, leaseNumber: r.lease_number, leaseName: r.lease_name, wellNumber: r.well_number, operator: r.operator,
  topFt: r.top_ft, bottomFt: r.bottom_ft, logDate: r.log_date, scanDate: r.scan_date, imageMb: r.image_mb, description: r.description, typeLabel: r.type_label, families: r.families ?? [], format: r.format,
  listing: { month: r.list_month, sourceUrl: r.source_url, sourceSha256: r.source_sha256, sheet: r.source_sheet ?? "", row: r.source_row ?? 0 },
});

/** PostgREST filter values must not carry the characters that delimit its syntax. */
const safe = (s: string) => s.replace(/[,()*%\\"]/g, " ").replace(/\s+/g, " ").trim();

export function catalogSource(db: SupabaseClient): WellLogCatalogSource {
  return {
    async search(q) {
      const limit = Math.min(Math.max(q.limit ?? 200, 1), 1000);
      let query = db.from("trrc_well_logs").select(COLUMNS).order("api10").order("log_date").order("id").limit(limit + 1);
      const apis = (q.api10s ?? []).map(a => a.replace(/\D/g, "")).filter(a => /^42\d{8}$/.test(a));
      if (q.api10s?.length && !apis.length) return { logs: [], truncated: false, source: "no valid 10-digit API numbers were given" };
      if (apis.length) query = query.in("api10", apis.slice(0, 500));
      if (q.ids?.length) query = query.in("id", q.ids.slice(0, 500));
      if (q.field?.trim()) query = query.ilike("field_name", `%${safe(q.field)}%`);
      if (q.county?.trim()) { const c = safe(q.county).toUpperCase(); query = /^\d{1,3}$/.test(c) ? query.eq("county_code", c.padStart(3, "0")) : query.eq("county", c); }
      if (q.families?.length) query = query.overlaps("families", q.families);
      if (q.formats?.length) query = query.in("format", q.formats);
      if (!apis.length && !q.ids?.length && !q.field?.trim() && !q.county?.trim()) return { logs: [], truncated: false, source: "a well, field or county is required" };
      const { data, error } = await query;
      if (error) throw Error(`TRRC well-log catalog: ${error.message}`);
      const rows = (data ?? []) as unknown as Row[];
      const built = rows[0]?.catalog_built ?? null;
      return { logs: rows.slice(0, limit).map(toCatalogLog), truncated: rows.length > limit,
        source: `TRRC monthly Well Log Lists (Oil & Gas Well Records – GIS Well Logs, rrc.texas.gov), July 2006 onward; MineralFlow catalog built ${built ? built.slice(0, 10) : "date unknown"}` };
    },
  };
}

type FileRow = { sha256: string; name: string; format: LibraryLogFile["format"]; bytes: number; api10: string | null; catalog_id: string | null; source_kind: string; source_detail: Record<string, unknown>; storage_path: string; owner_id: string | null; acquired_at: string };

/** A one-line provenance statement from the stored source detail. */
export function provenanceOf(r: Pick<FileRow, "source_kind" | "source_detail" | "acquired_at" | "owner_id">): string {
  const d = r.source_detail ?? {};
  const parts = [
    { trrc_imaged_records_manual: "Retrieved by a person from TRRC's imaged-records portal (Neubus)", energy_depot: "Purchased through Energy-Depot (TRRC volume download)", trrc_records_request: "Supplied by TRRC Central Records on request",
      operator: "Supplied by the operator", requester_upload: "Attached by the requester", kgs: "Kansas Geological Survey", usgs: "USGS scanned-log release", other: "Other source" }[r.source_kind] ?? r.source_kind,
    typeof d.retrievedBy === "string" ? `by ${d.retrievedBy}` : null,
    typeof d.retrievedOn === "string" ? `on ${d.retrievedOn}` : `recorded ${r.acquired_at.slice(0, 10)}`,
    typeof d.url === "string" ? `from ${d.url}` : null,
    typeof d.order === "string" ? `order ${d.order}` : null,
    typeof d.terms === "string" ? `terms: ${d.terms}` : null,
    r.owner_id ? "private to its owner" : "public record",
  ];
  return parts.filter(Boolean).join(", ");
}

const toFile = (r: FileRow): LibraryLogFile => ({ sha256: r.sha256, name: r.name, format: r.format, bytes: r.bytes, api10: r.api10, catalogId: r.catalog_id, sourceKind: r.source_kind, provenance: provenanceOf(r) });

export function logLibrary(db: SupabaseClient, ownerId: string | null): LogLibrary {
  const visible = ownerId && /^[0-9a-f-]{36}$/i.test(ownerId) ? `owner_id.is.null,owner_id.eq.${ownerId}` : "owner_id.is.null";
  const rows = new Map<string, FileRow>();
  return {
    async find(q) {
      const ids = (q.catalogIds ?? []).filter(Boolean).slice(0, 500), apis = (q.api10s ?? []).filter(a => /^42\d{8}$/.test(a)).slice(0, 500);
      if (!ids.length && !apis.length) return [];
      const out: FileRow[] = [];
      for (const [col, vals] of [["catalog_id", ids], ["api10", apis]] as const) {
        if (!vals.length) continue;
        const { data, error } = await db.from("log_library_files").select("*").or(visible).in(col, vals);
        if (error) throw Error(`Log library: ${error.message}`);
        out.push(...((data ?? []) as FileRow[]));
      }
      const uniq = [...new Map(out.map(r => [r.sha256, r])).values()];
      for (const r of uniq) rows.set(r.sha256, r);
      return uniq.map(toFile);
    },
    async read(sha256) {
      let r = rows.get(sha256);
      if (!r) {
        const { data, error } = await db.from("log_library_files").select("*").or(visible).eq("sha256", sha256).maybeSingle();
        if (error) throw Error(`Log library: ${error.message}`);
        if (!data) throw Error(`No log file ${sha256.slice(0, 12)}… is held for this requester.`);
        r = data as FileRow; rows.set(sha256, r);
      }
      const { data: blob, error } = await db.storage.from("well-logs").download(r.storage_path);
      if (error || !blob) throw Error(`Log file ${r.name} could not be read from storage: ${error?.message ?? "no data"}`);
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const got = createHash("sha256").update(bytes).digest("hex");
      if (got !== r.sha256) throw Error(`Log file ${r.name} does not match its recorded SHA-256 (stored copy differs).`);
      return { file: toFile(r), bytes };
    },
  };
}
