/**
 * Build the statewide TRRC well-log catalog from the Commission's monthly Well Log Lists.
 *
 *   npx tsx scripts/build-well-log-catalog.ts --store <bulk-store dir> [--offline] [--db]
 *
 * 1. Reads the "Well Records – GIS Well Logs" page and the month links on it (unless --offline).
 * 2. Downloads each monthly list not already cached under <store>/sources/well-log-lists/files,
 *    one at a time, a second apart. These are files TRRC publishes for download on its website;
 *    no query system is used.
 * 3. Parses every list (xls, xlsx, zip, and the one month TRRC published as an Outlook message),
 *    normalizes the rows (one record per imaged log file) and writes
 *      <store>/welllogs/catalog.ndjson.gz, <store>/welllogs/by-county/<code>.ndjson.gz,
 *      <store>/welllogs/manifest.json (every list's URL, SHA-256, size, rows read, rows skipped, errors).
 * 4. With --db, upserts the records into public.trrc_well_logs and the list manifest into
 *    public.trrc_well_log_lists (service role from frontend/.env.local).
 *
 * A list that cannot be read is recorded with its error; it is never silently dropped.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { listLinks, recordsOfSheet, type WellLogRecord } from "../lib/geology/welllogs/catalog";
import { readWorkbook } from "../lib/geology/welllogs/sheets";

const PAGE = "https://www.rrc.texas.gov/oil-and-gas/research-and-statistics/obtaining-commission-records/oil-gas-well-records-gis-well-logs/";
const UA = "MineralFlow-catalog/1.0 (TRRC well log list download)";

const args = process.argv.slice(2);
const opt = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const store = path.resolve(opt("--store") ?? process.env.MINERALFLOW_BULK_DIR ?? "../../bulk-store");
const offline = args.includes("--offline"), toDb = args.includes("--db");
const srcDir = path.join(store, "sources/well-log-lists"), filesDir = path.join(srcDir, "files"), outDir = path.join(store, "welllogs");
mkdirSync(filesDir, { recursive: true }); mkdirSync(path.join(outDir, "by-county"), { recursive: true });
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function main() {
  const indexPath = path.join(srcDir, "index.html");
  let indexRetrieved: string | null = null;
  if (!offline) {
    const r = await fetch(PAGE, { headers: { "User-Agent": UA } });
    if (!r.ok) throw Error(`The TRRC well log list page answered ${r.status}.`);
    writeFileSync(indexPath, Buffer.from(await r.arrayBuffer()));
    indexRetrieved = new Date().toISOString();
  }
  if (!existsSync(indexPath)) throw Error("No cached index page; run without --offline once.");
  const indexHtml = readFileSync(indexPath, "utf8");
  const links = listLinks(indexHtml);
  console.log(`${links.length} monthly lists linked`);

  const lists: { month: string; label: string; url: string; file: string; bytes: number | null; sha256: string | null; records: number; skipped: number; sheets: number; error: string | null }[] = [];
  const byId = new Map<string, WellLogRecord & { listedIn: string[] }>();
  for (const l of links) {
    const u = new URL(l.url), parts = u.pathname.split("/").filter(Boolean);
    const file = path.join(filesDir, `${parts.at(-2)}_${parts.at(-1)}`);
    const entry = { month: l.month, label: l.label, url: l.url, file: path.relative(store, file), bytes: null as number | null, sha256: null as string | null, records: 0, skipped: 0, sheets: 0, error: null as string | null };
    lists.push(entry);
    try {
      if (!existsSync(file)) {
        if (offline) throw Error("not cached and --offline given");
        const r = await fetch(l.url, { headers: { "User-Agent": UA } });
        if (!r.ok) throw Error(`download answered ${r.status}`);
        writeFileSync(file, Buffer.from(await r.arrayBuffer()));
        await sleep(1000);
      }
      const bytes = readFileSync(file);
      entry.bytes = bytes.length; entry.sha256 = sha(bytes);
      for (const wb of readWorkbook(bytes)) for (const s of wb.sheets) {
        entry.sheets++;
        const r = recordsOfSheet(s, { month: l.month, sourceUrl: l.url, sourceSha256: entry.sha256, file: wb.file });
        entry.skipped += r.skipped;
        for (const rec of r.records) {
          entry.records++;
          const prev = byId.get(rec.id);
          if (!prev) byId.set(rec.id, { ...rec, listedIn: [rec.listing.month] });
          else if (!prev.listedIn.includes(rec.listing.month)) prev.listedIn.push(rec.listing.month);
        }
      }
      if (!entry.records) entry.error = "no rows with an API number or file name were found";
    } catch (e) { entry.error = e instanceof Error ? e.message : String(e); }
    console.log(`${l.month} ${entry.records} records${entry.error ? ` — ${entry.error}` : ""}`);
  }

  const records = [...byId.values()].sort((a, b) => (a.api10 ?? "").localeCompare(b.api10 ?? "") || (a.logDate ?? "").localeCompare(b.logDate ?? "") || a.id.localeCompare(b.id));
  writeFileSync(path.join(outDir, "catalog.ndjson.gz"), gzipSync(records.map(r => JSON.stringify(r)).join("\n") + "\n"));
  const byCounty = new Map<string, typeof records>();
  for (const r of records) { const c = r.api10?.slice(2, 5) ?? "unknown"; (byCounty.get(c) ?? byCounty.set(c, []).get(c)!).push(r); }
  for (const [c, rs] of byCounty) writeFileSync(path.join(outDir, "by-county", `${c}.ndjson.gz`), gzipSync(rs.map(r => JSON.stringify(r)).join("\n") + "\n"));
  const count = <K extends string>(f: (r: (typeof records)[number]) => K[]) => { const m: Record<string, number> = {}; for (const r of records) for (const k of f(r)) m[k] = (m[k] ?? 0) + 1; return m; };
  const manifest = {
    built: new Date().toISOString(), source: { page: PAGE, retrieved: indexRetrieved, sha256: sha(readFileSync(indexPath)) },
    totals: { lists: lists.length, listsRead: lists.filter(l => !l.error).length, records: records.length, wells: new Set(records.map(r => r.api10)).size, counties: byCounty.size,
      firstMonth: lists.map(l => l.month).sort()[0], lastMonth: lists.map(l => l.month).sort().at(-1) },
    formats: count(r => [r.format]), families: count(r => r.families), lists,
  };
  writeFileSync(path.join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2));
  console.log(JSON.stringify(manifest.totals), JSON.stringify(manifest.formats));
  const failed = lists.filter(l => l.error);
  if (failed.length) console.log(`Unreadable lists: ${failed.map(f => `${f.month} (${f.error})`).join("; ")}`);
  if (toDb) await upsert(records, manifest);
}

async function upsert(records: (WellLogRecord & { listedIn: string[] })[], manifest: { built: string; lists: { month: string; url: string; bytes: number | null; sha256: string | null; records: number; skipped: number; error: string | null }[] }) {
  const { createClient } = await import("@supabase/supabase-js");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw Error("--db needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (run with --env-file=.env.local).");
  const db = createClient(url, key, { auth: { persistSession: false } });
  const { error: le } = await db.from("trrc_well_log_lists").upsert(manifest.lists.map(l => ({ month: l.month, url: l.url, bytes: l.bytes, sha256: l.sha256, records: l.records, skipped: l.skipped, error: l.error, catalog_built: manifest.built })), { onConflict: "url" });
  if (le) throw Error(`trrc_well_log_lists: ${le.message}`);
  for (let i = 0; i < records.length; i += 1000) {
    const rows = records.slice(i, i + 1000).map(r => ({
      id: r.id, api10: r.api10, district: r.district, county: r.county, county_code: r.countyCode, field_name: r.fieldName, field_number: r.fieldNumber, lease_number: r.leaseNumber, lease_name: r.leaseName,
      well_number: r.wellNumber, operator: r.operator, operator_number: r.operatorNumber, permit_number: r.permitNumber, survey: r.survey, section: r.section, abstract: r.abstract, block: r.block,
      oil_gas_code: r.oilGasCode, top_ft: r.topFt, bottom_ft: r.bottomFt, total_depth_ft: r.totalDepthFt, log_date: r.logDate, scan_date: r.scanDate, image_mb: r.imageMb, description: r.description,
      type_code: r.typeCode, type_label: r.typeLabel, families: r.families, format: r.format, scales: r.scales, list_month: r.listing.month, listed_in: r.listedIn,
      source_url: r.listing.sourceUrl, source_sha256: r.listing.sourceSha256, source_file: r.listing.file, source_sheet: r.listing.sheet, source_row: r.listing.row, catalog_built: manifest.built,
    }));
    for (let attempt = 1; ; attempt++) {
      const { error } = await db.from("trrc_well_logs").upsert(rows, { onConflict: "id" });
      if (!error) break;
      if (attempt >= 3) throw Error(`trrc_well_logs rows ${i}–${i + rows.length}: ${error.message}`);
      await sleep(2000 * attempt);
    }
    if (i % 20000 === 0) console.log(`db ${i + rows.length}/${records.length}`);
  }
  console.log(`db: ${records.length} records upserted`);
}

main().catch(e => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
