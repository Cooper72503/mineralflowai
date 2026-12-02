/**
 * Import well-log files a person obtained into MineralFlow's log library, with their provenance.
 *
 *   npx tsx --env-file=.env.local scripts/import-well-logs.ts --source <kind> [options] <file|dir|zip> ...
 *
 *   --source        trrc_imaged_records_manual | energy_depot | trrc_records_request | operator | requester_upload | kgs | usgs | other
 *   --retrieved-by  who obtained the files (a role or organization, not a private person's name in client copy)
 *   --retrieved-on  YYYY-MM-DD (default today)
 *   --url           where they came from (e.g. the imaged-records search page)
 *   --order         Energy-Depot order or records-request number
 *   --terms         licence or use terms that came with the files
 *   --owner         user id: keep the files private to that user (default: public record)
 *   --api10         the well, when neither the file name nor a LAS header identifies it
 *   --dry-run       report what would be imported without storing anything
 *
 * Files are matched to TRRC's catalog by TRRC's own image file name; zips (e.g. an Energy-Depot
 * delivery) are opened and each file inside is imported. Each file is stored once under its SHA-256 in
 * the private well-logs bucket and recorded in public.log_library_files. A file already held is
 * reported, not overwritten. Nothing here retrieves anything from TRRC.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { planImport, catalogIdCandidates, SOURCE_KINDS, type CatalogHit, type SourceKind } from "../lib/geology/welllogs/import";
import { unzipAll } from "../lib/geology/welllogs/sheets";

const args = process.argv.slice(2);
const FLAGS = new Set(["--source", "--retrieved-by", "--retrieved-on", "--url", "--order", "--terms", "--owner", "--api10"]);
const opt = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const paths = args.filter((a, i) => !a.startsWith("--") && !FLAGS.has(args[i - 1]));
const dry = args.includes("--dry-run");
const sourceArg = opt("--source");
if (!sourceArg || !(SOURCE_KINDS as readonly string[]).includes(sourceArg)) { console.error(`--source must be one of ${SOURCE_KINDS.join(", ")}`); process.exit(2); }
const source = sourceArg as SourceKind;
if (!paths.length) { console.error("Give one or more files, directories or zips to import."); process.exit(2); }
const owner = opt("--owner") ?? null;
if (owner && !/^[0-9a-f-]{36}$/i.test(owner)) { console.error("--owner must be a user id (uuid)."); process.exit(2); }
const detail: Record<string, string> = Object.fromEntries(([["retrievedBy", "--retrieved-by"], ["url", "--url"], ["order", "--order"], ["terms", "--terms"]] as const)
  .map(([k, f]) => [k, opt(f)]).filter((x): x is [string, string] => typeof x[1] === "string"));
detail.retrievedOn = opt("--retrieved-on") ?? new Date().toISOString().slice(0, 10);
detail.importedBy = "scripts/import-well-logs.ts";

function* filesOf(p: string): Generator<{ name: string; bytes: Buffer }> {
  const st = statSync(p);
  if (st.isDirectory()) { for (const f of readdirSync(p).sort()) if (!f.startsWith(".")) yield* filesOf(path.join(p, f)); return; }
  const bytes = readFileSync(p);
  if (bytes.length > 4 && bytes.readUInt32LE(0) === 0x04034b50) { for (const e of unzipAll(bytes)) if (!path.basename(e.name).startsWith(".")) yield { name: path.basename(e.name), bytes: e.bytes }; return; }
  yield { name: path.basename(p), bytes };
}

async function main() {
  const { createClient } = await import("@supabase/supabase-js");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw Error("Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (run with --env-file=.env.local).");
  const db = createClient(url, key, { auth: { persistSession: false } });
  const report: Record<string, unknown>[] = [];
  for (const p of paths) for (const f of filesOf(path.resolve(p))) {
    const ids = catalogIdCandidates(f.name);
    const { data: hits, error } = await db.from("trrc_well_logs").select("id,api10,format").in("id", ids);
    if (error) throw Error(`catalog lookup: ${error.message}`);
    const hit = (hits?.[0] as CatalogHit | undefined) ?? null;
    const plan = planImport({ name: f.name, bytes: f.bytes, source, detail, ownerId: owner, api10: opt("--api10") ?? null }, hit);
    if (!plan.ok || !plan.row) { report.push({ file: f.name, status: "refused", reason: plan.reason, warnings: plan.warnings }); continue; }
    const r = plan.row;
    const { data: existing } = await db.from("log_library_files").select("sha256,source_kind,acquired_at").eq("sha256", r.sha256).maybeSingle();
    if (existing) { report.push({ file: f.name, status: "already_held", sha256: r.sha256, heldAs: existing }); continue; }
    if (dry) { report.push({ file: f.name, status: "would_import", ...r, warnings: plan.warnings }); continue; }
    const contentType = r.format === "las" ? "text/plain" : r.format === "tiff" ? "image/tiff" : "application/pdf";
    const up = await db.storage.from("well-logs").upload(r.storage_path, f.bytes, { contentType, upsert: false });
    if (up.error && !/exists|duplicate/i.test(up.error.message)) { report.push({ file: f.name, status: "failed", reason: `storage: ${up.error.message}` }); continue; }
    const ins = await db.from("log_library_files").insert(r);
    if (ins.error) { report.push({ file: f.name, status: "failed", reason: `record: ${ins.error.message}` }); continue; }
    report.push({ file: f.name, status: "imported", sha256: r.sha256, catalogId: r.catalog_id, api10: r.api10, format: r.format, bytes: r.bytes, warnings: plan.warnings });
  }
  console.log(JSON.stringify(report, null, 2));
  const n = (s: string) => report.filter(x => x.status === s).length;
  console.error(`${n("imported")} imported, ${n("would_import")} would import, ${n("already_held")} already held, ${n("refused")} refused, ${n("failed")} failed`);
  if (n("failed")) process.exit(1);
}

main().catch(e => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
