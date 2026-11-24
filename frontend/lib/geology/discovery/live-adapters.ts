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
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fetchAnalogProduction } from "../../trrc/offset-analytics/production-loader";
import type { Adapters, FieldWell } from "./research-field";
import { extractZipEntry, readZipDirectory, type ZipDirectory } from "./remote-zip";
import { discoverCompletionFilings } from "./trrc-completions";
import { parseUsgsIndex, USGS_LOG_RELEASE } from "./usgs-logs";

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

export function liveAdapters(o: LiveOptions): Adapters {
  const docsDir = path.join(o.outDir, "documents");
  mkdirSync(docsDir, { recursive: true });
  const log = o.log ?? (() => {});
  const maxScanMb = o.maxScanMb ?? 150;
  let usgsItem: { files: { name: string; publishedS3Uri?: string }[] } | null = null;
  const archives = new Map<string, Promise<ZipDirectory>>();
  const archive = async (name: string) => {
    usgsItem ??= await (await fetch(`https://www.sciencebase.gov/catalog/item/${USGS_LOG_RELEASE.itemId}?format=json`)).json();
    const url = usgsItem!.files.find(f => f.name === `${name}.zip`)?.publishedS3Uri;
    if (!url) throw Error(`The USGS release lists no public archive named ${name}.zip.`);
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
      const p = await fetchAnalogProduction(lease, district, undefined, { startYear: 1993 });
      if (!p.found) return null;
      return { rows: p.rows.map(r => ({ month: r.productionMonth, oilBbl: r.oilBbl, gasMcf: r.gasMcf, casingheadGasMcf: r.casingheadGasMcf })), detail: `TRRC Production Data Query (${p.scope}, ${p.allocationMethod})` };
    },
    async usgsIndex() {
      const cache = path.join(o.outDir, "usgs-log-index.csv");
      if (!existsSync(cache)) {
        const item = await (await fetch(`https://www.sciencebase.gov/catalog/item/${USGS_LOG_RELEASE.itemId}?format=json`)).json();
        const url = item.files.find((f: { name: string }) => f.name === USGS_LOG_RELEASE.indexFile).url;
        writeFileSync(cache, Buffer.from(await (await fetch(url)).arrayBuffer()));
      }
      const bytes = readFileSync(cache);
      return { rows: parseUsgsIndex(bytes.toString("utf8")), sha256: createHash("sha256").update(bytes).digest("hex") };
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
  };
}
