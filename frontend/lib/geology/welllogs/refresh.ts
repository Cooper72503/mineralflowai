/**
 * Keep the TRRC well-log catalog current: read the Commission's "Well Records – GIS Well Logs" page,
 * download each monthly Well Log List not yet in public.trrc_well_log_lists (one at a time, a second
 * apart; these are files TRRC publishes for download), and add its records.
 *
 * A record already in the catalog from an earlier list keeps its first listing; the new month is
 * appended to listed_in. A list that cannot be read is recorded with its error and retried on the
 * next refresh.
 */
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { listLinks, recordsOfSheet, type WellLogRecord } from "./catalog";
import { readWorkbook } from "./sheets";

export const WELL_LOG_LIST_PAGE = "https://www.rrc.texas.gov/oil-and-gas/research-and-statistics/obtaining-commission-records/oil-gas-well-records-gis-well-logs/";
export const WELL_LOG_LIST_UA = "MineralFlow-catalog/1.0 (TRRC well log list download)";

/** The public.trrc_well_logs row for a record. */
export function dbRowOf(r: WellLogRecord, listedIn: string[], built: string) {
  return {
    id: r.id, api10: r.api10, district: r.district, county: r.county, county_code: r.countyCode, field_name: r.fieldName, field_number: r.fieldNumber, lease_number: r.leaseNumber, lease_name: r.leaseName,
    well_number: r.wellNumber, operator: r.operator, operator_number: r.operatorNumber, permit_number: r.permitNumber, survey: r.survey, section: r.section, abstract: r.abstract, block: r.block,
    oil_gas_code: r.oilGasCode, top_ft: r.topFt, bottom_ft: r.bottomFt, total_depth_ft: r.totalDepthFt, log_date: r.logDate, scan_date: r.scanDate, image_mb: r.imageMb, description: r.description,
    type_code: r.typeCode, type_label: r.typeLabel, families: r.families, format: r.format, scales: r.scales, list_month: r.listing.month, listed_in: listedIn,
    source_url: r.listing.sourceUrl, source_sha256: r.listing.sourceSha256, source_file: r.listing.file, source_sheet: r.listing.sheet, source_row: r.listing.row, catalog_built: built,
  };
}

export interface RefreshResult { linked: number; known: number; read: { month: string; url: string; records: number; added: number; relisted: number; error: string | null }[] }

export async function refreshWellLogLists(db: SupabaseClient, o: { fetchImpl?: typeof fetch; maxLists?: number; pauseMs?: number; log?: (s: string) => void } = {}): Promise<RefreshResult> {
  const f = o.fetchImpl ?? fetch, log = o.log ?? (() => {}), pause = o.pauseMs ?? 1000;
  const page = await f(WELL_LOG_LIST_PAGE, { headers: { "User-Agent": WELL_LOG_LIST_UA } });
  if (!page.ok) throw Error(`TRRC well log list page answered ${page.status}`);
  const links = listLinks(await page.text());
  if (!links.length) throw Error("TRRC well log list page has no monthly list links (page layout may have changed)");
  const { data: known, error: ke } = await db.from("trrc_well_log_lists").select("url,error");
  if (ke) throw Error(`trrc_well_log_lists: ${ke.message}`);
  const done = new Set((known ?? []).filter(k => !k.error).map(k => k.url as string));
  const todo = links.filter(l => !done.has(l.url)).slice(0, o.maxLists ?? 3);
  const result: RefreshResult = { linked: links.length, known: done.size, read: [] };
  for (const l of todo) {
    const built = new Date().toISOString();
    const entry = { month: l.month, url: l.url, records: 0, added: 0, relisted: 0, error: null as string | null };
    let bytes: Buffer | null = null, skipped = 0;
    try {
      const r = await f(l.url, { headers: { "User-Agent": WELL_LOG_LIST_UA } });
      if (!r.ok) throw Error(`download answered ${r.status}`);
      bytes = Buffer.from(await r.arrayBuffer());
      const sha = createHash("sha256").update(bytes).digest("hex");
      const byId = new Map<string, WellLogRecord>();
      for (const wb of readWorkbook(bytes)) for (const s of wb.sheets) {
        const got = recordsOfSheet(s, { month: l.month, sourceUrl: l.url, sourceSha256: sha, file: wb.file });
        skipped += got.skipped;
        for (const rec of got.records) { entry.records++; if (!byId.has(rec.id)) byId.set(rec.id, rec); }
      }
      if (!entry.records) throw Error("no rows with an API number or file name were found");
      const ids = [...byId.keys()];
      const existing = new Map<string, string[]>();
      for (let i = 0; i < ids.length; i += 300) {
        const { data, error } = await db.from("trrc_well_logs").select("id,listed_in").in("id", ids.slice(i, i + 300));
        if (error) throw Error(`trrc_well_logs: ${error.message}`);
        for (const row of data ?? []) existing.set(row.id as string, (row.listed_in as string[] | null) ?? []);
      }
      const fresh = [...byId.values()].filter(r => !existing.has(r.id)).map(r => dbRowOf(r, [l.month], built));
      for (let i = 0; i < fresh.length; i += 1000) {
        const { error } = await db.from("trrc_well_logs").upsert(fresh.slice(i, i + 1000), { onConflict: "id", ignoreDuplicates: true });
        if (error) throw Error(`trrc_well_logs insert: ${error.message}`);
      }
      for (const [id, months] of existing) {
        if (months.includes(l.month)) continue;
        const { error } = await db.from("trrc_well_logs").update({ listed_in: [...months, l.month].sort() }).eq("id", id);
        if (error) throw Error(`trrc_well_logs ${id}: ${error.message}`);
        entry.relisted++;
      }
      entry.added = fresh.length;
    } catch (e) { entry.error = e instanceof Error ? e.message : String(e); }
    const { error: le } = await db.from("trrc_well_log_lists").upsert({ month: l.month, url: l.url, bytes: bytes?.length ?? null, sha256: bytes ? createHash("sha256").update(bytes).digest("hex") : null,
      records: entry.records, skipped, error: entry.error, catalog_built: built }, { onConflict: "url" });
    if (le) entry.error = `${entry.error ? `${entry.error}; ` : ""}list record: ${le.message}`;
    log(`well log list ${l.month}: ${entry.records} records, ${entry.added} new, ${entry.relisted} re-listed${entry.error ? ` — ${entry.error}` : ""}`);
    result.read.push(entry);
    await new Promise(r => setTimeout(r, pause));
  }
  return result;
}
