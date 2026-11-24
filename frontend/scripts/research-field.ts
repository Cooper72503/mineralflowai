/**
 * Independent field research run: retrieve the public evidence for one reservoir
 * and write the inventory plus every retrieved document (named by SHA-256).
 *
 *   tsx --env-file=.env.local scripts/research-field.ts <reservoirId> <outDir> [--max-wells N]
 *
 * Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to read the
 * Mineral Finder's TRRC well index (reads only). Every other source is public.
 */
import { createClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { reservoirById } from "../lib/geology/reservoirs";
import { researchField, type FieldWell } from "../lib/geology/discovery/research-field";
import { discoverCompletionFilings } from "../lib/geology/discovery/trrc-completions";
import { parseUsgsIndex, USGS_LOG_RELEASE } from "../lib/geology/discovery/usgs-logs";
import { extractZipEntry, readZipDirectory, type ZipDirectory } from "../lib/geology/discovery/remote-zip";
import { fetchAnalogProduction } from "../lib/trrc/offset-analytics/production-loader";

const GIS = "https://gis.rrc.texas.gov/server/rest/services/rrc_public/RRC_Public_Viewer_Srvs/MapServer/24/query";
const GIS_WELL_LOGS = "https://gis.rrc.texas.gov/server/rest/services/rrc_public/RRC_Public_Viewer_Srvs/MapServer/8/query";
const PAGE = 1000; // PostgREST returns at most 1,000 rows per request

interface WellRow { api10: string; latitude: number; longitude: number; status: string; well_json: { associations?: { fieldName?: string; lease?: string; district?: string }[] } | null }

async function main() {
  const [id, outDir, ...rest] = process.argv.slice(2);
  const maxWells = rest.includes("--max-wells") ? Number(rest[rest.indexOf("--max-wells") + 1]) : undefined;
  // A single scan larger than this is listed but not fetched (one 1956 radiation log is ~100 MB).
  const maxScanMb = rest.includes("--max-scan-mb") ? Number(rest[rest.indexOf("--max-scan-mb") + 1]) : 150;
  const reservoir = id ? reservoirById(id) : null;
  if (!reservoir || !outDir) throw Error("usage: research-field.ts <reservoirId> <outDir> [--max-wells N]");
  const docsDir = path.join(outDir, "documents");
  mkdirSync(docsDir, { recursive: true });

  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const rows: WellRow[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db.from("mineral_finder_wells").select("api10,latitude,longitude,status,well_json")
      .eq("county", "GAINES").not("latitude", "is", null).order("api10").range(from, from + PAGE - 1);
    if (error) throw Error(`well index: ${error.message}`);
    rows.push(...((data ?? []) as WellRow[]));
    if (!data || data.length < PAGE) break;
  }
  console.log(`TRRC well index: ${rows.length} Gaines wells with locations`);
  const candidates: FieldWell[] = rows.flatMap(w => (w.well_json?.associations ?? []).map(a => ({
    api10: w.api10, lat: w.latitude, lng: w.longitude, status: w.status, field: a.fieldName ?? "", lease: a.lease ?? null, district: a.district ?? null })));

  let usgsItem: { files: { name: string; publishedS3Uri?: string }[] } | null = null;
  const archives = new Map<string, Promise<ZipDirectory>>();
  const archive = async (name: string) => {
    usgsItem ??= await (await fetch(`https://www.sciencebase.gov/catalog/item/${USGS_LOG_RELEASE.itemId}?format=json`)).json();
    const url = usgsItem!.files.find(f => f.name === `${name}.zip`)?.publishedS3Uri;
    if (!url) throw Error(`The USGS release lists no public archive named ${name}.zip.`);
    if (!archives.has(name)) archives.set(name, readZipDirectory(url));
    return archives.get(name)!;
  };

  const inventory = await researchField(reservoir, candidates, {
    async surveyCell(lat, lng) {
      const q = new URLSearchParams({ geometry: `${lng},${lat}`, geometryType: "esriGeometryPoint", inSR: "4326", spatialRel: "esriSpatialRelIntersects", outFields: "LEVEL1_SURVEY_NAME,LEVEL2_BLOCK_NUMBER,LEVEL3_SURVEY_NUMBER", returnGeometry: "false", f: "json" });
      const a = (await (await fetch(`${GIS}?${q}`)).json()).features?.[0]?.attributes;
      return a ? { survey: a.LEVEL1_SURVEY_NAME, block: a.LEVEL2_BLOCK_NUMBER, section: a.LEVEL3_SURVEY_NUMBER } : null;
    },
    async completions(api10) {
      const c = await discoverCompletionFilings(api10);
      for (const f of c.filings) if (f.bytes) writeFileSync(path.join(docsDir, `${f.sha256}.pdf`), f.pdf);
      process.stdout.write(`${api10}: ${c.status} (${c.filings.length})${c.status === "failed" ? ` ${c.detail}` : ""}\n`);
      return c;
    },
    async leaseProduction(lease, district) {
      const p = await fetchAnalogProduction(lease, district, undefined, { startYear: 1993 });
      if (!p.found) return null;
      return { rows: p.rows.map(r => ({ month: r.productionMonth, oilBbl: r.oilBbl, gasMcf: r.gasMcf, casingheadGasMcf: r.casingheadGasMcf })), detail: `TRRC Production Data Query (${p.scope}, ${p.allocationMethod})` };
    },
    async usgsIndex() {
      const cache = path.join(outDir, "usgs-log-index.csv");
      if (!existsSync(cache)) {
        const item = await (await fetch(`https://www.sciencebase.gov/catalog/item/${USGS_LOG_RELEASE.itemId}?format=json`)).json();
        const url = item.files.find((f: { name: string }) => f.name === USGS_LOG_RELEASE.indexFile).url;
        writeFileSync(cache, Buffer.from(await (await fetch(url)).arrayBuffer()));
      }
      const bytes = readFileSync(cache);
      return { rows: parseUsgsIndex(bytes.toString("utf8")), sha256: createHash("sha256").update(bytes).digest("hex") };
    },
    async usgsScan(log) {
      const dir = await archive(log.archive);
      const entry = dir.entries.find(e => e.name.endsWith(`/${log.scanId}.pdf`));
      if (!entry) throw Error(`${log.scanId}.pdf is not in ${log.archive}.zip.`);
      if (entry.size > maxScanMb * 1e6) return { status: "skipped", bytes: entry.size, sha256: null, detail: `${log.scanId} is ${(entry.size / 1e6).toFixed(1)} MB, over the ${maxScanMb} MB limit` };
      const pdf = await extractZipEntry(dir, entry);
      const sha256 = createHash("sha256").update(pdf).digest("hex");
      writeFileSync(path.join(docsDir, `${sha256}.pdf`), pdf);
      process.stdout.write(`USGS ${log.scanId}: ${(pdf.length / 1e6).toFixed(1)} MB\n`);
      return { status: "retrieved", bytes: pdf.length, sha256, detail: `${log.archive}.zip → ${entry.name}` };
    },
    async trrcLogIndex(api8s) {
      const counts = new Map<string, number>();
      for (let i = 0; i < api8s.length; i += 200) {
        const where = `API IN (${api8s.slice(i, i + 200).filter(a => /^\d{8}$/.test(a)).map(a => `'${a}'`).join(",")})`;
        const r = await fetch(GIS_WELL_LOGS, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ where, outFields: "API", returnGeometry: "false", f: "json" }) });
        const d = await r.json();
        if (d.error || !Array.isArray(d.features)) throw Error(`TRRC Well Logs layer: ${d.error?.message ?? "no features array"}`);
        for (const f of d.features as { attributes: { API: string } }[]) counts.set(f.attributes.API, (counts.get(f.attributes.API) ?? 0) + 1);
      }
      return counts;
    },
    begAllowed: process.env.MINERAL_FINDER_BEG_METADATA_ACCESS === "approved",
  }, { maxWells, pauseMs: 250 });

  writeFileSync(path.join(outDir, "inventory.json"), JSON.stringify(inventory, null, 2));
  console.log(`\n${inventory.reservoir.name}: ${inventory.wells.length} wells`);
  for (const s of inventory.sources) console.log(`  [${s.status}] ${s.label}: ${s.detail}`);
  console.log("\nEngine inputs:");
  for (const n of inventory.needs) console.log(`  ${n.status === "supplied" ? "SUPPLIED " : "NOT FOUND"} ${n.input} — ${n.evidence}`);
}

main().catch(e => { console.error(e); process.exit(1); });
