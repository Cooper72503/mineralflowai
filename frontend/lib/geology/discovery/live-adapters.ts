/**
 * Live connectors to the independent sources (server-side only: network and
 * file system). Shared by the field-research runner and the reasoning engine so
 * both read the same evidence the same way.
 *
 *  - TRRC well inventory: the Mineral Finder's county index (Supabase, read-only)
 *  - TRRC GIS: survey sections (layer 24) and the Well Logs index (layer 8)
 *  - TRRC Completions (CMPL): electronic W-2/G-1 filings and packet attachments
 *  - TRRC Production Data Query: lease production (online from 1993)
 *  - USGS scanned-log release: index and single scans by byte range
 */
import { epqsElevation } from "../regional/query";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { fetchAnalogProduction } from "../../trrc/offset-analytics/production-loader";
import type { Adapters, FieldWell } from "./research-field";
import { extractZipEntry, readZipDirectory, type ZipDirectory } from "./remote-zip";
import { discoverCompletionFilings } from "./trrc-completions";
import { ARCHIVED_INDEX, archiveUrl, parseUsgsIndex, USGS_LOG_RELEASE, type UsgsLogRow } from "./usgs-logs";
import { countyCode, countyName, gisWellsByApi, gisWellsInBox, gisWellsNear, searchFields, wellboreByApi, wellboreByField } from "./trrc-wells";
import { headerFields, readLogHeader } from "./log-header";
import type { BrainAdapters } from "../../brain/tool-kit";
import { bulkSources } from "../bulk/store";

const GIS = "https://gis.rrc.texas.gov/server/rest/services/rrc_public/RRC_Public_Viewer_Srvs/MapServer";
const PAGE = 1000; // PostgREST returns at most 1,000 rows per request

interface WellRow { api10: string; latitude: number; longitude: number; status: string; well_json: { associations?: { fieldName?: string; lease?: string; district?: string }[] } | null }

export function serviceClient(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw Error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required to read the TRRC well index.");
  return createClient(url, key);
}

/** Every indexed well in a county with a location, one row per well–lease association. */
export async function countyWellAssociations(db: SupabaseClient, county: string): Promise<FieldWell[]> {
  const rows: WellRow[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db.from("mineral_finder_wells").select("api10,latitude,longitude,status,well_json")
      .eq("county", county.toUpperCase()).not("latitude", "is", null).order("api10").range(from, from + PAGE - 1);
    if (error) throw Error(`TRRC well index: ${error.message}`);
    rows.push(...((data ?? []) as WellRow[]));
    if (!data || data.length < PAGE) break;
  }
  return rows.flatMap(w => (w.well_json?.associations ?? []).map(a => ({
    api10: w.api10, lat: w.latitude, lng: w.longitude, status: w.status, field: a.fieldName ?? "", lease: a.lease ?? null, district: a.district ?? null })));
}

export interface LiveOptions { outDir: string; maxScanMb?: number; log?: (line: string) => void }

/** The archived USGS index, wherever this build placed it. */
function archivedIndex(): { bytes: Buffer; where: string } | null {
  const candidates = [process.env.MINERALFLOW_USGS_INDEX_PATH, path.join(process.cwd(), "lib/geology/discovery", ARCHIVED_INDEX.file), path.join(process.cwd(), "frontend/lib/geology/discovery", ARCHIVED_INDEX.file), path.join(process.cwd(), "dist", ARCHIVED_INDEX.file), path.join(process.cwd(), ARCHIVED_INDEX.file)].filter((p): p is string => !!p);
  for (const p of candidates) if (existsSync(p)) return { bytes: gunzipSync(readFileSync(p)), where: p };
  return null;
}

/**
 * The TRRC bulk store mirrored on this server (MINERALFLOW_BULK_DIR), or undefined when none is installed.
 * One reader per directory for the whole process, so concurrent investigations share one bounded county cache
 * instead of each holding its own (the worker has 1.6 GB of memory).
 */
const bulkReaders = new Map<string, ReturnType<typeof bulkSources>>();
export function bulkStore(dir = process.env.MINERALFLOW_BULK_DIR): ReturnType<typeof bulkSources> | undefined {
  if (!dir || !existsSync(path.join(dir, "manifest.json"))) return undefined;
  let r = bulkReaders.get(dir);
  if (!r) { r = bulkSources(dir); bulkReaders.set(dir, r); }
  return r;
}

export function liveAdapters(o: LiveOptions): Adapters & Pick<Required<BrainAdapters>, "wells" | "logHeader" | "surfaceElevation" | "scannedLog"> & Pick<BrainAdapters, "bulk"> {
  const docsDir = path.join(o.outDir, "documents");
  mkdirSync(docsDir, { recursive: true });
  const log = o.log ?? (() => {});
  const maxScanMb = o.maxScanMb ?? 150;
  let usgsItem: { files: { name: string; publishedS3Uri?: string }[] } | null = null;
  const archives = new Map<string, Promise<ZipDirectory>>();
  const archive = async (name: string) => {
    if (usgsItem === null) usgsItem = await fetch(`https://www.sciencebase.gov/catalog/item/${USGS_LOG_RELEASE.itemId}?format=json`).then(r => r.ok ? r.json() : { files: [] }).catch(() => ({ files: [] }));
    // ScienceBase may refuse scripted requests; the release's county archives stay on its public S3 location.
    const url = usgsItem!.files.find(f => f.name === `${name}.zip`)?.publishedS3Uri ?? archiveUrl(name);
    if (!archives.has(name)) archives.set(name, readZipDirectory(url));
    return archives.get(name)!;
  };
  return {
    async surveyCell(lat, lng) {
      const q = new URLSearchParams({ geometry: `${lng},${lat}`, geometryType: "esriGeometryPoint", inSR: "4326", spatialRel: "esriSpatialRelIntersects", outFields: "LEVEL1_SURVEY_NAME,LEVEL2_BLOCK_NUMBER,LEVEL3_SURVEY_NUMBER", returnGeometry: "false", f: "json" });
      const a = (await (await fetch(`${GIS}/24/query?${q}`)).json()).features?.[0]?.attributes;
      return a ? { survey: a.LEVEL1_SURVEY_NAME, block: a.LEVEL2_BLOCK_NUMBER, section: a.LEVEL3_SURVEY_NUMBER } : null;
    },
    async completions(api10) {
      const c = await discoverCompletionFilings(api10);
      for (const f of c.filings) if (f.bytes) writeFileSync(path.join(docsDir, `${f.sha256}.pdf`), f.pdf);
      log(`${api10}: ${c.status} (${c.filings.length})${c.status === "failed" ? ` ${c.detail}` : ""}`);
      return c;
    },
    async leaseProduction(lease, district) {
      // The shared loader reports a failed or timed-out query as "not found". A source that could not be read is a
      // failure, never an absence: retry, and if TRRC still cannot be read, throw so the investigation records an error.
      for (let attempt = 1; ; attempt++) {
        const p = await fetchAnalogProduction(lease, district, undefined, { startYear: 1993 });
        if (p.found) return { rows: p.rows.map(r => ({ month: r.productionMonth, oilBbl: r.oilBbl, gasMcf: r.gasMcf, casingheadGasMcf: r.casingheadGasMcf })), detail: `TRRC Production Data Query (${p.scope}, ${p.allocationMethod})` };
        const failed = p.warnings.filter(w => w.code === "PRODUCTION_FETCH_FAILED");
        if (!failed.length) return null;
        if (attempt >= 3) throw Error(`TRRC Production Data Query could not be read for lease ${district}-${lease} after three attempts (${failed.map(w => w.message).join("; ")}); whether it has production online is unknown.`);
        await new Promise(r => setTimeout(r, 4000 * attempt));
      }
    },
    async usgsIndex() {
      const cache = path.join(o.outDir, "usgs-log-index.csv");
      let source = `USGS ScienceBase item ${USGS_LOG_RELEASE.itemId}`;
      if (!existsSync(cache)) {
        try {
          const r = await fetch(`https://www.sciencebase.gov/catalog/item/${USGS_LOG_RELEASE.itemId}?format=json`);
          if (!r.ok || !/json/.test(r.headers.get("content-type") ?? "")) throw Error(`ScienceBase answered ${r.status} ${r.headers.get("content-type") ?? ""}`);
          const item = await r.json();
          const url = item.files.find((f: { name: string }) => f.name === USGS_LOG_RELEASE.indexFile).url;
          const csv = await fetch(url);
          if (!csv.ok || !/csv|text|octet/.test(csv.headers.get("content-type") ?? "")) throw Error(`ScienceBase file answered ${csv.status}`);
          writeFileSync(cache, Buffer.from(await csv.arrayBuffer()));
        } catch (e) {
          const a = archivedIndex();
          if (!a) throw Error(`The USGS index could not be read from ScienceBase (${e instanceof Error ? e.message : String(e)}) and no archived copy is installed.`);
          writeFileSync(cache, a.bytes);
          source = `MineralFlow archived copy of the release index (retrieved ${ARCHIVED_INDEX.retrieved}); ScienceBase unreachable: ${e instanceof Error ? e.message : String(e)}`;
          log(`USGS index: ${source}`);
        }
      } else source = "cached for this investigation";
      const bytes = readFileSync(cache);
      return { rows: parseUsgsIndex(bytes.toString("utf8")), sha256: createHash("sha256").update(bytes).digest("hex"), source };
    },
    async usgsScan(scan) {
      const dir = await archive(scan.archive);
      const entry = dir.entries.find(e => e.name.endsWith(`/${scan.scanId}.pdf`));
      if (!entry) throw Error(`${scan.scanId}.pdf is not in ${scan.archive}.zip.`);
      if (entry.size > maxScanMb * 1e6) return { status: "skipped", bytes: entry.size, sha256: null, detail: `${scan.scanId} is ${(entry.size / 1e6).toFixed(1)} MB, over the ${maxScanMb} MB limit` };
      const pdf = await extractZipEntry(dir, entry);
      const sha256 = createHash("sha256").update(pdf).digest("hex");
      writeFileSync(path.join(docsDir, `${sha256}.pdf`), pdf);
      log(`USGS ${scan.scanId}: ${(pdf.length / 1e6).toFixed(1)} MB`);
      return { status: "retrieved", bytes: pdf.length, sha256, detail: `${scan.archive}.zip → ${entry.name}` };
    },
    async trrcLogIndex(api8s) {
      const counts = new Map<string, number>();
      for (let i = 0; i < api8s.length; i += 200) {
        const where = `API IN (${api8s.slice(i, i + 200).filter(a => /^\d{8}$/.test(a)).map(a => `'${a}'`).join(",")})`;
        const r = await fetch(`${GIS}/8/query`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ where, outFields: "API", returnGeometry: "false", f: "json" }) });
        const d = await r.json();
        if (d.error || !Array.isArray(d.features)) throw Error(`TRRC Well Logs layer: ${d.error?.message ?? "no features array"}`);
        for (const f of d.features as { attributes: { API: string } }[]) counts.set(f.attributes.API, (counts.get(f.attributes.API) ?? 0) + 1);
      }
      return counts;
    },
    begAllowed: process.env.MINERAL_FINDER_BEG_METADATA_ACCESS === "approved",
    wells: {
      locate: apis => gisWellsByApi(apis),
      near: (lat, lng, r) => gisWellsNear(lat, lng, r),
      inBox: box => gisWellsInBox(box),
      wellbore: api => wellboreByApi(api),
      fieldWells: (n, c) => wellboreByField(n, c),
      searchFields: (name, rule) => searchFields(name, rule),
      countyCode: c => countyCode(c),
      countyName: c => countyName(c),
    },
    surfaceElevation: (lat, lng) => epqsElevation(lat, lng),
    bulk: bulkStore(),
    async scannedLog(row: UsgsLogRow) {
      const dir = await archive(row.archive);
      const entry = dir.entries.find(e => e.name.endsWith(`/${row.scanId}.pdf`));
      if (!entry) throw Error(`${row.scanId}.pdf is not in ${row.archive}.zip.`);
      const limit = Number(process.env.MINERALFLOW_SCANNED_LOG_MAX_MB ?? 40);
      if (entry.size > limit * 1e6) return null;
      const pdf = await extractZipEntry(dir, entry);
      const sha256 = createHash("sha256").update(pdf).digest("hex");
      writeFileSync(path.join(docsDir, `${sha256}.pdf`), pdf);
      return { bytes: new Uint8Array(pdf), sha256, name: `${row.scanId}.pdf` };
    },
    async logHeader(row: UsgsLogRow) {
      const dir = await archive(row.archive);
      const entry = dir.entries.find(e => e.name.endsWith(`/${row.scanId}.pdf`));
      if (!entry) throw Error(`${row.scanId}.pdf is not in ${row.archive}.zip.`);
      const limit = Number(process.env.MINERALFLOW_LOG_HEADER_MAX_MB ?? 10);
      if (entry.size > limit * 1e6) return { scanId: row.scanId, sha256: null, bytes: entry.size, imageSha256: null, text: "", confidence: null, detail: `The scan is ${(entry.size / 1e6).toFixed(1)} MB; header reading is limited to ${limit} MB on this server.` };
      const pdf = await extractZipEntry(dir, entry);
      const sha256 = createHash("sha256").update(pdf).digest("hex");
      writeFileSync(path.join(docsDir, `${sha256}.pdf`), pdf);
      const h = await readLogHeader(new Uint8Array(pdf), { maxBytes: limit * 1e6 });
      const imageSha256 = createHash("sha256").update(h.png).digest("hex");
      writeFileSync(path.join(docsDir, `${imageSha256}.png`), h.png);
      log(`USGS ${row.scanId} header: OCR confidence ${h.confidence}`);
      return { scanId: row.scanId, sha256, bytes: pdf.length, imageSha256, text: h.text, confidence: h.confidence, detail: `${row.archive}.zip → ${entry.name}; header ${h.widthPx}×${h.heightPx} px; fields ${JSON.stringify(headerFields(h.text))}` };
    },
  };
}
