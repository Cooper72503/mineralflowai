/**
 * Build MineralFlow's TRRC bulk store from the downloaded TRRC bulk files.
 *
 *   npx tsx scripts/build-bulk-store.ts --raw <dir> [--wells <dir> ...] [--out <dir>] [--only completions,wellbore,locations,fields]
 *
 * <raw> holds TRRC's files as downloaded: cmpl/*.zip (Completion Information in
 * Data Format, daily), fullwb/dbf900.txt.gz (Full Wellbore), fields/olf334*
 * (Oil Annual Report Field Tables) and fields/fldtpe.txt.gz (field names and
 * numbers), wells/well<county>.zip (Well Layers by County). Extra --wells
 * directories add county layers fetched later. The build is re-runnable: each
 * part is rewritten from whatever raw files are present.
 *
 * Output (default ~/Mineral-ai-worktrees/bulk-store, outside git):
 *   completions/<county>.ndjson.gz   one packet per line (latest filing per tracking number), with its daily zip and SHA-256
 *   wellbore/<county>.ndjson.gz      one Full Wellbore record per line (root, filings, perforations, formations, location, plugging)
 *   locations/<county>.ndjson.gz     well surface and bottom-hole points (NAD83) from the county well layers
 *   fields/fields.json.gz            every field name and number (fldtpe)
 *   fields/production.json.gz        oil field annual report rows, with field numbers joined by district and name
 *   index/leases/<nn>.json.gz        "district-lease" → API list, sharded by the lease number's last two digits
 *   index/fields.json.gz             field number → name and wells by county (from completion packets)
 *   manifest.json                    datasets (source files, SHA-256, as-of, row counts), counties (rows, extent), datum fit
 */
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, type WriteStream } from "node:fs";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { createGunzip, createGzip, gunzipSync, gzipSync, type Gzip } from "node:zlib";
import { latestPerTracking, readDailyZip, type BulkCompletion } from "../lib/geology/discovery/trrc-bulk-completions";
import { hasRecord, parseWellbore, type BulkWellbore } from "../lib/geology/bulk/full-wellbore";
import { readShapefile } from "../lib/geology/regional/shapefile";
import { fitDatumShift, nad27ToNad83, type DatumShiftFit } from "../lib/geology/regional/datum-shift";
import { parseFieldNames, parseOilFieldTable, type BulkField, type BulkFieldProduction } from "../lib/geology/bulk/fields";
import { leaseKey, leaseShard, type StoreManifest } from "../lib/geology/bulk/store";

const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const args = (k: string) => process.argv.flatMap((a, i) => (a === k ? [process.argv[i + 1]] : []));
const raw = arg("--raw");
if (!raw || !existsSync(raw)) { console.error("usage: build-bulk-store.ts --raw <dir> [--wells <dir>] [--out <dir>] [--only parts]"); process.exit(1); }
const out = arg("--out") ?? path.join(os.homedir(), "Mineral-ai-worktrees/bulk-store");
const only = new Set((arg("--only") ?? "completions,wellbore,locations,fields").split(","));
mkdirSync(out, { recursive: true });
const manifestPath = path.join(out, "manifest.json");
const manifest: StoreManifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, "utf8")) : { version: 1, builtAt: "", datasets: {}, counties: {}, datumShift: null };
const sha = (p: string) => createHash("sha256").update(readFileSync(p)).digest("hex");
const county = (api10: string) => api10.slice(2, 5);
const log = (s: string) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${s}`);
const touch = (c: string) => (manifest.counties[c] ??= { completions: 0, wellbores: 0, locations: 0, extent: null });
const grow = (c: string, lat: number, lng: number) => { const t = touch(c); const e = t.extent; t.extent = e ? [Math.min(e[0], lng), Math.min(e[1], lat), Math.max(e[2], lng), Math.max(e[3], lat)] : [lng, lat, lng, lat]; };

/** One gzip NDJSON writer per county, with back-pressure. */
class CountyWriters {
  private open = new Map<string, { gz: Gzip; file: WriteStream }>();
  constructor(private dir: string) { rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true }); }
  async write(c: string, line: string) {
    let w = this.open.get(c);
    if (!w) { const gz = createGzip({ level: 6 }), file = createWriteStream(path.join(this.dir, `${c}.ndjson.gz`)); gz.pipe(file); w = { gz, file }; this.open.set(c, w); }
    if (!w.gz.write(`${line}\n`)) await new Promise(r => w!.gz.once("drain", r));
  }
  async close() { await Promise.all([...this.open.values()].map(w => new Promise<void>(r => { w.file.once("close", () => r()); w.gz.end(); }))); }
}

const leases = new Map<string, Set<string>>();
const addLease = (district: string, lease: string, api10: string) => { const k = leaseKey(district, lease); if (!k) return; let s = leases.get(k); if (!s) leases.set(k, (s = new Set())); s.add(api10); };

async function completions() {
  const dir = path.join(raw!, "cmpl");
  const zips = readdirSync(dir).filter(f => /^\d{2}-\d{2}-\d{4}\.zip$/.test(f)).sort((a, b) => a.slice(6, 10).localeCompare(b.slice(6, 10)) || a.localeCompare(b));
  const all: (BulkCompletion & { source: { file: string; sha256: string } })[] = [];
  const unreadable: string[] = [];
  for (const z of zips) {
    const p = path.join(dir, z), s = sha(p), r = await readDailyZip(p);
    unreadable.push(...r.unreadable.map(u => `${z}: ${u}`));
    for (const c of r.completions) all.push({ ...c, source: { file: z, sha256: s } });
  }
  const kept = latestPerTracking(all) as typeof all;
  const w = new CountyWriters(path.join(out, "completions"));
  for (const c of Object.values(manifest.counties)) c.completions = 0;
  const fields = new Map<string, { name: string; district: string; counties: Record<string, number> }>();
  for (const c of kept) {
    if (!/^42\d{8}$/.test(c.api10)) continue;
    const k = county(c.api10);
    await w.write(k, JSON.stringify(c));
    touch(k).completions++;
    if (c.leaseNo) addLease(c.district, c.leaseNo, c.api10);
    if (c.fieldNo) { const f = fields.get(c.fieldNo) ?? { name: c.fieldName, district: c.district, counties: {} }; f.counties[k] = (f.counties[k] ?? 0) + 1; fields.set(c.fieldNo, f); }
    if (c.lat != null && c.lng != null && (c.latLongDatum === "NAD83" || c.latLongDatum === "WGS84")) grow(k, c.lat, c.lng);
  }
  await w.close();
  mkdirSync(path.join(out, "index"), { recursive: true });
  writeFileSync(path.join(out, "index/fields.json.gz"), gzipSync(JSON.stringify(Object.fromEntries(fields))));
  const dates = zips.map(z => `${z.slice(6, 10)}-${z.slice(0, 2)}-${z.slice(3, 5)}`).sort();
  manifest.datasets.completions = { name: "TRRC Completion Information in Data Format (daily)", files: `${zips.length} daily zips ${zips[0]} … ${zips.at(-1)}`, sha256: createHash("sha256").update(zips.join("\n")).digest("hex"), sha256Note: "per-packet SHA-256 of each daily zip is stored on every record; this is the SHA-256 of the sorted file list",
    asOf: dates.at(-1)!, coverage: `approvals and submissions ${dates[0]} → ${dates.at(-1)}`, rows: kept.length, detail: { packetsRead: all.length, unreadable: unreadable.length, withProblems: kept.filter(c => c.problems.length).length } };
  log(`completions: ${all.length} packets read, ${kept.length} kept (latest per tracking number), ${unreadable.length} unreadable`);
}

async function wellbore() {
  const file = path.join(raw!, "fullwb/dbf900.txt.gz");
  const hash = createHash("sha256");
  const input = createReadStream(file);
  input.on("data", b => hash.update(b as Buffer));
  const rl = createInterface({ input: input.pipe(createGunzip()), crlfDelay: Infinity });
  const w = new CountyWriters(path.join(out, "wellbore"));
  for (const c of Object.values(manifest.counties)) c.wellbores = 0;
  const source = { dataset: "TRRC Full Wellbore (dbf900)" as const, file: "dbf900.txt.gz", sha256: "(see manifest)", asOf: "" };
  let group: string[] = [], roots = 0, kept = 0, lines = 0, latest = "";
  const flush = async () => {
    if (!group.length) return;
    roots++;
    const wb = parseWellbore(group, source);
    group = [];
    if (!wb || !hasRecord(wb)) return;
    kept++;
    const k = wb.county ?? wb.api10.slice(2, 5);
    touch(k).wellbores++;
    for (const l of wb.leases) addLease(l.district, l.leaseNo, wb.api10);
    for (const c of wb.completions) if (c.filedOn && c.filedOn > latest && c.filedOn <= new Date().toISOString().slice(0, 10)) latest = c.filedOn;
    if (wb.location) grow(k, wb.location.lat, wb.location.lng);
    const { source: _s, ...rest } = wb as BulkWellbore;
    await w.write(k, JSON.stringify(rest));
  };
  for await (const line of rl) {
    lines++;
    if (line.startsWith("01")) await flush();
    if (line.length >= 2) group.push(line);
    if (lines % 5_000_000 === 0) log(`wellbore: ${lines} lines, ${roots} roots`);
  }
  await flush();
  await w.close();
  const st = statSync(file);
  manifest.datasets.wellbore = { name: "TRRC Full Wellbore (dbf900)", files: "fullwb/dbf900.txt.gz", sha256: hash.digest("hex"), asOf: latest, coverage: `statewide; retrieved ${st.mtime.toISOString().slice(0, 10)}; latest filing date in the file ${latest}`, rows: kept, detail: { lines, wellbores: roots, stored: kept } };
  log(`wellbore: ${lines} lines, ${roots} wellbores, ${kept} with records stored`);
}

async function locations() {
  const dirs = [path.join(raw!, "wells"), ...args("--wells")].filter(d => existsSync(d));
  const zips = new Map<string, string>();
  for (const d of dirs) for (const f of readdirSync(d)) { const m = f.match(/^well(\d{3})\.zip$/); if (m && !zips.has(m[1])) zips.set(m[1], path.join(d, f)); }
  const unzip = (z: string, name: string) => execFileSync("unzip", ["-p", z, name], { maxBuffer: 2e9 });
  // Pass 1: TRRC's own NAD27→NAD83 conversions, for the wells whose two coordinates differ, fit the datum shift.
  const pairs: [number, number, number, number][] = [];
  const surface = new Map<string, { rows: { api10: string; x27: number; y27: number; x83: number; y83: number; symnum: number | null; reliab: string | null }[]; bottoms: Map<string, [number, number][]>; sha: string }>();
  for (const [c, z] of [...zips].sort()) {
    const s = readShapefile(unzip(z, `well${c}s.shp`), unzip(z, `well${c}s.dbf`));
    const rows = s.filter(r => r.type === "point" && /^\d{8}$/.test(String(r.attributes.API ?? ""))).map(r => ({ api10: `42${r.attributes.API}`, x27: Number(r.attributes.LONG27), y27: Number(r.attributes.LAT27), x83: Number(r.attributes.LONG83), y83: Number(r.attributes.LAT83), symnum: typeof r.attributes.SYMNUM === "number" ? r.attributes.SYMNUM : null, reliab: (r.attributes.RELIAB as string) ?? null }));
    // Up to 1,500 pairs per county, evenly spread, so every county shapes the fit.
    const distinct = rows.filter(r => Number.isFinite(r.x27 + r.y27 + r.x83 + r.y83) && (r.x27 !== r.x83 || r.y27 !== r.y83) && Math.abs(r.x83 - r.x27) < 0.01 && Math.abs(r.y83 - r.y27) < 0.01);
    const step = Math.max(1, Math.floor(distinct.length / 1500));
    for (let i = 0; i < distinct.length; i += step) { const r = distinct[i]; pairs.push([r.x27, r.y27, r.x83, r.y83]); }
    const bottoms = new Map<string, [number, number][]>();
    try {
      const b = readShapefile(unzip(z, `well${c}b.shp`), unzip(z, `well${c}b.dbf`));
      for (const r of b) { const a = String(r.attributes.API ?? ""), x = Number(r.attributes.LONG83), y = Number(r.attributes.LAT83); if (/^\d{8}$/.test(a) && Number.isFinite(x + y) && x !== Number(r.attributes.LONG27)) { const l = bottoms.get(`42${a}`) ?? []; l.push([+x.toFixed(6), +y.toFixed(6)]); bottoms.set(`42${a}`, l); } }
    } catch { /* county without a bottom-hole layer */ }
    surface.set(c, { rows, bottoms, sha: sha(z) });
  }
  // Fit, drop pairs more than 25 m from the first fit (TRRC conversion errors), refit; report both.
  const first = fitDatumShift(pairs, { source: "first pass" });
  const clean = pairs.filter(([x27, y27, x83, y83]) => { const [x, y] = nad27ToNad83(first, x27, y27, true)!; return Math.hypot((y - y83) * 110_574, (x - x83) * 111_320 * Math.cos((y27 * Math.PI) / 180)) <= 25; });
  const fit: DatumShiftFit = fitDatumShift(clean, { source: `TRRC Well Layers by County: wells carrying distinct LAT27/LONG27 and LAT83/LONG83 attributes (${zips.size} counties; ${pairs.length} pairs sampled, ${pairs.length - clean.length} more than 25 m from a first fit excluded as conversion errors; first-fit residual RMS ${first.residualM.rms.toFixed(2)} m)` });
  manifest.datumShift = fit;
  log(`datum fit from ${fit.points} pairs: residual RMS ${fit.residualM.rms.toFixed(2)} m, p95 ${fit.residualM.p95.toFixed(2)} m, max ${fit.residualM.max.toFixed(2)} m`);
  const w = new CountyWriters(path.join(out, "locations"));
  // County extents come from the surveyed well layer where a county has one (filed coordinates can be coarse).
  for (const [c, t] of Object.entries(manifest.counties)) { t.locations = 0; if (surface.has(c)) t.extent = null; }
  let trrc = 0, fitted = 0;
  for (const [c, s] of surface) {
    for (const r of s.rows) {
      let lng = r.x83, lat = r.y83, conversion = "TRRC";
      if (r.x27 === r.x83 && r.y27 === r.y83) { const p = nad27ToNad83(fit, r.x27, r.y27); if (!p) continue; [lng, lat] = p; conversion = "MineralFlow fit (TRRC layer carries identical NAD27 and NAD83 values)"; fitted++; } else trrc++;
      if (!(lat > 25 && lat < 37 && lng < -93 && lng > -107)) continue;
      grow(c, lat, lng);
      touch(c).locations++;
      await w.write(c, JSON.stringify({ api10: r.api10, lat: +lat.toFixed(6), lng: +lng.toFixed(6), datum: "NAD83", conversion, symnum: r.symnum, reliab: r.reliab, bottoms: s.bottoms.get(r.api10) ?? [], source: { file: `well${c}.zip`, sha256: s.sha } }));
    }
  }
  await w.close();
  manifest.datasets.locations = { name: "TRRC Well Layers by County (surface and bottom-hole points)", files: `${zips.size} county zips`, sha256: createHash("sha256").update([...surface].map(([c, s]) => `${c}:${s.sha}`).join("\n")).digest("hex"), sha256Note: "SHA-256 of each county zip is stored on every record", asOf: new Date(Math.max(...[...zips.values()].map(z => statSync(z).mtimeMs))).toISOString().slice(0, 10), coverage: `counties ${[...zips.keys()].join(",")}`, rows: trrc + fitted, detail: { trrcConversion: trrc, fittedConversion: fitted } };
  log(`locations: ${trrc + fitted} wells in ${zips.size} counties (${fitted} converted with the fit)`);
}

function fields() {
  const fp = path.join(raw!, "fields/fldtpe.txt.gz");
  const names: BulkField[] = parseFieldNames(gunzipSync(readFileSync(fp)).toString("latin1"));
  const files = readdirSync(path.join(raw!, "fields")).filter(f => /^olf334[0-9a-z]$/.test(f)).sort();
  const prod: BulkFieldProduction[] = [];
  for (const f of files) prod.push(...parseOilFieldTable(readFileSync(path.join(raw!, "fields", f)).toString("latin1"), names, { file: f, sha256: sha(path.join(raw!, "fields", f)) }));
  mkdirSync(path.join(out, "fields"), { recursive: true });
  writeFileSync(path.join(out, "fields/fields.json.gz"), gzipSync(JSON.stringify(names)));
  writeFileSync(path.join(out, "fields/production.json.gz"), gzipSync(JSON.stringify(prod)));
  manifest.datasets.fieldNames = { name: "TRRC Oil and Gas Field Names and Numbers (fldtpe)", files: "fields/fldtpe.txt.gz", sha256: sha(fp), asOf: statSync(fp).mtime.toISOString().slice(0, 10), coverage: "statewide", rows: names.length };
  const years = [...new Set(prod.map(p => p.year))].sort();
  manifest.datasets.fieldProduction = { name: "TRRC Oil Annual Report Field Tables (olf334)", files: files.join(","), sha256: createHash("sha256").update(files.map(f => sha(path.join(raw!, "fields", f))).join("\n")).digest("hex"), sha256Note: "SHA-256 of each district file is stored on every row", asOf: String(years.at(-1) ?? ""), coverage: `oil fields, report year(s) ${years.join(", ")}`, rows: prod.length, detail: { joinedToFieldNumber: prod.filter(p => p.fieldNo).length } };
  log(`fields: ${names.length} names, ${prod.length} oil field rows (${prod.filter(p => p.fieldNo).length} joined to a field number)`);
}

function writeLeases() {
  const shards = new Map<string, Record<string, string[]>>();
  for (const [k, s] of leases) { const n = leaseShard(k); const m = shards.get(n) ?? {}; m[k] = [...s].sort(); shards.set(n, m); }
  const dir = path.join(out, "index/leases");
  rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  for (const [n, m] of shards) writeFileSync(path.join(dir, `${n}.json.gz`), gzipSync(JSON.stringify(m)));
  manifest.datasets.leaseIndex = { name: "Lease index (district-lease → wells), from completion packets and Full Wellbore completion segments", files: "index/leases", sha256: "", asOf: manifest.datasets.wellbore?.asOf ?? manifest.datasets.completions?.asOf ?? "", coverage: "statewide", rows: leases.size };
  log(`lease index: ${leases.size} leases`);
}

(async () => {
  // The lease index needs both completions and wellbore; rebuild it only when both ran.
  if (only.has("completions")) await completions();
  if (only.has("wellbore")) await wellbore();
  if (only.has("completions") && only.has("wellbore")) writeLeases();
  if (only.has("locations")) await locations();
  if (only.has("fields")) fields();
  manifest.builtAt = new Date().toISOString();
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 1));
  log(`wrote ${manifestPath}`);
})();
