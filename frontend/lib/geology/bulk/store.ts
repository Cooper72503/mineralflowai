/**
 * Reader of MineralFlow's TRRC bulk store (built by scripts/build-bulk-store.ts).
 *
 * Per-county gzip NDJSON files are loaded on first use and kept in a small LRU
 * (three counties by default, MINERALFLOW_BULK_COUNTIES; about 90 MB of heap for
 * the largest Permian county), so the worker's memory stays bounded however many wells an
 * investigation touches. Field names and field production are small and loaded
 * once; the lease index is sharded by the lease number's last two digits.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import type { BulkSources, DepthPick, FieldProductionSummary, HistoricalWellbore } from "../../brain/contracts";
import type { BulkCompletion } from "../discovery/trrc-bulk-completions";
import type { DatumShiftFit } from "../regional/datum-shift";
import { depthPick } from "../depth";
import { normDistrict, normFieldName, type BulkField, type BulkFieldProduction } from "./fields";
import type { BulkWellbore } from "./full-wellbore";

export interface DatasetInfo { name: string; files: string; sha256: string; sha256Note?: string; asOf: string; coverage: string; rows: number; detail?: Record<string, number> }
export interface StoreManifest {
  version: 1; builtAt: string;
  datasets: Partial<Record<"completions" | "wellbore" | "locations" | "fieldNames" | "fieldProduction" | "leaseIndex", DatasetInfo>>;
  counties: Record<string, { completions: number; wellbores: number; locations: number; extent: [number, number, number, number] | null }>;
  datumShift: DatumShiftFit | null;
}
export type StoredCompletion = BulkCompletion & { source: { file: string; sha256: string } };
export interface WellLocation { api10: string; lat: number; lng: number; datum: string; conversion: string; symnum: number | null; reliab: string | null; bottoms: [number, number][]; source: { file: string; sha256: string } }
export type BulkPick = DepthPick & { api10: string; lat: number; lng: number; distanceMiles: number; dataset: "completions" | "wellbore" };

/** "district-lease" with the district as filed ("8A", "08") and the lease number without leading zeros. */
export function leaseKey(district: string, lease: string): string | null {
  const l = String(lease ?? "").trim().replace(/^0+(?=\d)/, "");
  return district?.trim() && /^\d+$/.test(l) ? `${normDistrict(district)}-${l}` : null;
}
export const leaseShard = (key: string) => key.split("-").pop()!.slice(-2).padStart(2, "0");

const R_MI = 3958.8;
export function milesBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 2 * R_MI * Math.asin(Math.min(1, Math.sqrt(h)));
}

export interface BulkStore extends BulkSources {
  manifest: StoreManifest;
  dir: string;
  /** Full Wellbore record with every stored detail (leases, filings, location, plugs). */
  wellboreRecord(api10: string): Promise<BulkWellbore | null>;
  /** Best surface location: county well layer (NAD83), else Full Wellbore (WGS84), else the filing's own NAD83/WGS84 coordinates. */
  location(api10: string): Promise<{ lat: number; lng: number; source: string } | null>;
  locationRecord(api10: string): Promise<WellLocation | null>;
  /** Wells TRRC carries on a lease (district + lease number), from completion packets and Full Wellbore. */
  leaseWells(district: string, lease: string): Promise<string[]>;
  /** Field number → name and the counts of 2020+ completion packets by county. */
  fieldIndex(fieldNo: string): Promise<{ name: string; district: string; counties: Record<string, number> } | null>;
  /** Counties currently held in memory (for tests and diagnostics). */
  loaded(): string[];
}

const openStores = new Map<string, BulkStore>();
/** The bulk store at MINERALFLOW_BULK_DIR (or `dir`), opened once per directory; undefined when none is installed. */
export function bulkStore(dir = process.env.MINERALFLOW_BULK_DIR): BulkStore | undefined {
  if (!dir || !existsSync(path.join(dir, "manifest.json"))) return undefined;
  let r = openStores.get(dir);
  if (!r) { r = bulkSources(dir); openStores.set(dir, r); }
  return r;
}

export function bulkSources(dir: string, o: { maxCounties?: number } = {}): BulkStore {
  const manifest: StoreManifest = JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf8"));
  const max = o.maxCounties ?? Number(process.env.MINERALFLOW_BULK_COUNTIES ?? 3) * 3;
  const lru = new Map<string, Map<string, unknown[]>>();
  const gz = (p: string) => (existsSync(p) ? gunzipSync(readFileSync(p)).toString("utf8") : null);

  /** One part of one county, keyed by API; most recently used last. */
  function part<T extends { api10: string }>(kind: "completions" | "wellbore" | "locations", county: string): Map<string, T[]> {
    const k = `${kind}:${county}`;
    const hit = lru.get(k);
    if (hit) { lru.delete(k); lru.set(k, hit); return hit as Map<string, T[]>; }
    const m = new Map<string, T[]>();
    const text = gz(path.join(dir, kind, `${county}.ndjson.gz`));
    if (text) for (const line of text.split("\n")) { if (!line) continue; const r = JSON.parse(line) as T; const l = m.get(r.api10); if (l) l.push(r); else m.set(r.api10, [r]); }
    lru.set(k, m as Map<string, unknown[]>);
    while (lru.size > max) lru.delete(lru.keys().next().value!);
    return m;
  }
  const cty = (api10: string) => api10.slice(2, 5);
  const wbSource = (): HistoricalWellbore["source"] => ({ dataset: "TRRC Full Wellbore (dbf900)", file: manifest.datasets.wellbore?.files ?? "dbf900.txt.gz", sha256: manifest.datasets.wellbore?.sha256 ?? "", asOf: manifest.datasets.wellbore?.asOf ?? "" });

  let fieldNames: BulkField[] | null = null, production: BulkFieldProduction[] | null = null, fieldIdx: Record<string, { name: string; district: string; counties: Record<string, number> }> | null = null;
  const shards = new Map<string, Record<string, string[]>>();

  const store: BulkStore = {
    manifest, dir,
    async completions(api10) { return ((part<StoredCompletion>("completions", cty(api10)).get(api10) ?? []) as StoredCompletion[]); },
    async wellboreRecord(api10) { const r = part<BulkWellbore>("wellbore", cty(api10)).get(api10)?.[0]; return r ? { ...r, source: wbSource() } : null; },
    async wellbore(api10) { return store.wellboreRecord(api10); },
    async locationRecord(api10) { return part<WellLocation>("locations", cty(api10)).get(api10)?.[0] ?? null; },
    async location(api10) {
      const l = await store.locationRecord(api10);
      if (l) return { lat: l.lat, lng: l.lng, source: `TRRC well layer ${l.source.file} (NAD83; ${l.conversion})` };
      const w = await store.wellboreRecord(api10);
      if (w?.location) return { lat: w.location.lat, lng: w.location.lng, source: "TRRC Full Wellbore new-location segment (WGS84)" };
      const c = (await store.completions(api10)).find(x => x.lat != null && x.lng != null && (x.latLongDatum === "NAD83" || x.latLongDatum === "WGS84"));
      return c ? { lat: c.lat!, lng: c.lng!, source: `TRRC ${c.form ?? "completion"} packet ${c.packetId} (${c.latLongDatum})` } : null;
    },
    async fieldProduction(f) {
      production ??= JSON.parse(gz(path.join(dir, "fields/production.json.gz")) ?? "[]") as BulkFieldProduction[];
      const rows = production.filter(p => (f.number && p.fieldNo === f.number) || (!f.number && f.name && p.fieldName === normFieldName(f.name)));
      if (!rows.length) return null;
      const r = rows.sort((a, b) => b.year - a.year)[0];
      const annual = rows.flatMap(x => x.annual).sort((a, b) => a.year - b.year);
      return { ...r, annual } as FieldProductionSummary;
    },
    async searchFields(name) {
      fieldNames ??= JSON.parse(gz(path.join(dir, "fields/fields.json.gz")) ?? "[]") as BulkField[];
      // Word-aware: "O D C" must not match "COTTONWOOD CREEK" through the letters "ODC" inside a word.
      const spaced = (x: string) => ` ${x.toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim()} `;
      const q = spaced(name).trim();
      if (q.length < 2) return [];
      // Whole words, except that a last word of three or more letters may be a prefix ("SEMIN" → SEMINOLE).
      const prefixOk = (q.split(" ").pop() ?? "").length >= 3;
      const hits = fieldNames.filter(f => spaced(f.name).includes(` ${q} `) || (prefixOk && spaced(f.name).includes(` ${q}`)));
      return hits.sort((a, b) => Number(!spaced(a.name).startsWith(` ${q}`)) - Number(!spaced(b.name).startsWith(` ${q}`)) || a.name.localeCompare(b.name))
        .map(f => ({ name: f.name, number: f.number, district: f.district, county: f.county, classification: f.classification }));
    },
    async fieldIndex(fieldNo) {
      fieldIdx ??= JSON.parse(gz(path.join(dir, "index/fields.json.gz")) ?? "{}");
      return fieldIdx![fieldNo] ?? null;
    },
    async leaseWells(district, lease) {
      const k = leaseKey(district, lease);
      if (!k) return [];
      const n = leaseShard(k);
      if (!shards.has(n)) shards.set(n, JSON.parse(gz(path.join(dir, "index/leases", `${n}.json.gz`)) ?? "{}"));
      return shards.get(n)![k] ?? [];
    },
    async picksNear(lat, lng, radiusMiles, canonical) {
      const dLat = radiusMiles / 69, dLng = radiusMiles / (69 * Math.cos((lat * Math.PI) / 180));
      const counties = Object.entries(manifest.counties).filter(([, c]) => c.extent && c.extent[0] - dLng <= lng && lng <= c.extent[2] + dLng && c.extent[1] - dLat <= lat && lat <= c.extent[3] + dLat).map(([k]) => k);
      const out: BulkPick[] = [];
      for (const c of counties) {
        const locs = part<WellLocation>("locations", c), comps = part<StoredCompletion>("completions", c), wbs = part<BulkWellbore>("wellbore", c);
        const where = new Map<string, { lat: number; lng: number }>();
        for (const [api, [l]] of locs) where.set(api, l);
        for (const [api, [w]] of wbs) if (!where.has(api) && w.location) where.set(api, w.location);
        for (const [api, ps] of comps) if (!where.has(api)) { const p = ps.find(x => x.lat != null && (x.latLongDatum === "NAD83" || x.latLongDatum === "WGS84")); if (p) where.set(api, { lat: p.lat!, lng: p.lng! }); }
        for (const [api, at] of where) {
          if (Math.abs(at.lat - lat) > dLat || Math.abs(at.lng - lng) > dLng) continue;
          const d = milesBetween({ lat, lng }, at);
          if (d > radiusMiles) continue;
          const seen = new Set<string>();
          const add = (p: DepthPick, dataset: BulkPick["dataset"]) => {
            if (p.tvdFt === null || (canonical && p.canonical !== canonical)) return;
            const k = `${p.formation.toUpperCase()}|${p.tvdFt}`;
            if (seen.has(k)) return; seen.add(k);
            out.push({ ...p, api10: api, lat: at.lat, lng: at.lng, distanceMiles: Math.round(d * 1000) / 1000, dataset });
          };
          for (const p of comps.get(api) ?? []) for (const f of p.formations) add(depthPick({ formation: f.name, tvdFt: f.tvdFt, mdFt: f.mdFt, elevationFt: p.elevationFt, elevationDatum: p.elevationDatum, source: `TRRC ${p.form ?? "completion"} packet ${p.packetId} (daily file ${p.source.file}, sha256 ${p.source.sha256.slice(0, 12)}…)`, filedOn: p.approvedOn ?? p.submittedOn }), "completions");
          const w = wbs.get(api)?.[0];
          for (const f of w?.completions ?? []) for (const x of f.formations) add(depthPick({ formation: x.name, tvdFt: x.depthFt, elevationFt: f.elevationFt, elevationDatum: f.elevationDatum, source: `TRRC Full Wellbore (dbf900) filing of ${f.filedOn ?? f.date ?? "unknown date"}`, filedOn: f.filedOn }), "wellbore");
        }
      }
      return out.sort((a, b) => a.distanceMiles - b.distanceMiles || a.api10.localeCompare(b.api10) || (a.tvdFt ?? 0) - (b.tvdFt ?? 0));
    },
    coverage() {
      return { datasets: Object.values(manifest.datasets).filter((d): d is DatasetInfo => !!d).map(d => ({ name: `${d.name} (${d.coverage})`, asOf: d.asOf, rows: d.rows })) };
    },
    loaded: () => [...lru.keys()],
  };
  return store;
}
