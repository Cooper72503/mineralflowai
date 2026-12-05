/**
 * Reader of MineralFlow's TRRC bulk store (built by scripts/build-bulk-store.ts).
 *
 * Per-county gzip NDJSON files are loaded on first use and kept in a small LRU
 * (three counties by default, MINERALFLOW_BULK_COUNTIES; about 90 MB of heap for
 * the largest Permian county), so the worker's memory stays bounded however many wells an
 * investigation touches. Field names and field production are small and loaded
 * once; the lease index is sharded by the lease number's last two digits.
 *
 * Radius queries (picksNear, wellsNear) use a per-county index of the wells' surface points, built once from the
 * county's files and bucketed on a 0.02° grid, so a query reads only the wells near it instead of every well of
 * every county it touches (and does not reload a county the LRU let go just to place its wells). The index holds
 * about 60 bytes per well (MINERALFLOW_BULK_INDEX_COUNTIES counties, default 64). Answers are the same as a scan.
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

/** A well's surface point as picksNear places it, with its distance from the query point (miles, 3 decimals). */
export interface WellPoint { api10: string; lat: number; lng: number; distanceMiles: number }

export interface BulkStore extends BulkSources {
  manifest: StoreManifest;
  dir: string;
  /**
   * The wells picksNear would return picks for (at least one filed top with a depth), without building the picks:
   * one entry per well and county file, nearest first, then by API. Optional so test stores need not implement it.
   */
  wellsNear?(lat: number, lng: number, radiusMiles: number): Promise<WellPoint[]>;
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

  /**
   * One part of one county, keyed by API; most recently used last. The least recently used parts are let go before a
   * new one is read, and its lines are parsed straight from the inflated file (no copy of the whole text as a string),
   * so reading a county does not briefly hold one part more than MINERALFLOW_BULK_COUNTIES allows.
   */
  function part<T extends { api10: string }>(kind: "completions" | "wellbore" | "locations", county: string): Map<string, T[]> {
    const k = `${kind}:${county}`;
    const hit = lru.get(k);
    if (hit) { lru.delete(k); lru.set(k, hit); return hit as Map<string, T[]>; }
    while (lru.size && lru.size >= max) lru.delete(lru.keys().next().value!);
    const m = new Map<string, T[]>();
    const p = path.join(dir, kind, `${county}.ndjson.gz`);
    if (existsSync(p)) {
      const buf = gunzipSync(readFileSync(p));
      for (let s = 0; s < buf.length;) {
        let e = buf.indexOf(10, s); if (e < 0) e = buf.length;
        if (e > s) { const r = JSON.parse(buf.toString("utf8", s, e)) as T; const l = m.get(r.api10); if (l) l.push(r); else m.set(r.api10, [r]); }
        s = e + 1;
      }
    }
    lru.set(k, m as Map<string, unknown[]>);
    while (lru.size > max) lru.delete(lru.keys().next().value!);
    return m;
  }
  const cty = (api10: string) => api10.slice(2, 5);

  /**
   * The located wells of one county's files, placed as picksNear always placed them (well layer, else Full Wellbore
   * location, else a NAD83/WGS84 packet coordinate), with whether the well filed a top with a depth. Points with a
   * finite latitude and longitude are bucketed on the grid; any other (a malformed coordinate) is kept aside and
   * tested on every query, exactly as a scan would.
   */
  interface CountyIndex { apis: string[]; at: { lat: number; lng: number }[]; picks: Uint8Array; cells: Map<number, number[]>; odd: number[] }
  const indexes = new Map<string, CountyIndex>();
  const maxIndexes = Math.max(1, Number(process.env.MINERALFLOW_BULK_INDEX_COUNTIES ?? 64) || 64);
  const CELL = 0.02;
  const cellKey = (i: number, j: number) => (i + 5000) * 100_000 + (j + 50_000);
  const positive = (v: number | null | undefined) => typeof v === "number" && Number.isFinite(v) && v > 0;
  function countyIndex(c: string): CountyIndex {
    const hit = indexes.get(c);
    if (hit) { indexes.delete(c); indexes.set(c, hit); return hit; }
    const locs = part<WellLocation>("locations", c), comps = part<StoredCompletion>("completions", c), wbs = part<BulkWellbore>("wellbore", c);
    const where = new Map<string, { lat: number; lng: number }>();
    for (const [api, [l]] of locs) where.set(api, l);
    for (const [api, [w]] of wbs) if (!where.has(api) && w.location) where.set(api, w.location);
    for (const [api, ps] of comps) if (!where.has(api)) { const p = ps.find(x => x.lat != null && (x.latLongDatum === "NAD83" || x.latLongDatum === "WGS84")); if (p) where.set(api, { lat: p.lat!, lng: p.lng! }); }
    const ix: CountyIndex = { apis: [], at: [], picks: new Uint8Array(where.size), cells: new Map(), odd: [] };
    for (const [api, at] of where) {
      const i = ix.apis.length;
      ix.apis.push(api); ix.at.push(at);
      // picksNear keeps a well when one of its filed tops has a depth (depthPick's positive TVD).
      ix.picks[i] = (comps.get(api) ?? []).some(p => p.formations.some(f => positive(f.tvdFt))) || (wbs.get(api)?.[0]?.completions ?? []).some(f => f.formations.some(x => positive(x.depthFt))) ? 1 : 0;
      if (typeof at.lat === "number" && typeof at.lng === "number" && Number.isFinite(at.lat) && Number.isFinite(at.lng)) {
        const k = cellKey(Math.floor(at.lat / CELL), Math.floor(at.lng / CELL));
        const l = ix.cells.get(k); if (l) l.push(i); else ix.cells.set(k, [i]);
      } else ix.odd.push(i);
    }
    indexes.set(c, ix);
    while (indexes.size > maxIndexes) indexes.delete(indexes.keys().next().value!);
    return ix;
  }
  /** Counties whose extent, widened by the radius, holds the point (picksNear's rule). */
  const countiesNear = (lat: number, lng: number, dLat: number, dLng: number) =>
    Object.entries(manifest.counties).filter(([, c]) => c.extent && c.extent[0] - dLng <= lng && lng <= c.extent[2] + dLng && c.extent[1] - dLat <= lat && lat <= c.extent[3] + dLat).map(([k]) => k);
  /** Wells of one county index inside the box (lat ± dLat, lng ± dLng) and the radius: [index, distance]. One cell of margin on every side. */
  function within(ix: CountyIndex, lat: number, lng: number, dLat: number, dLng: number, radiusMiles: number): [number, number][] {
    const out: [number, number][] = [];
    const test = (i: number) => {
      const at = ix.at[i];
      if (Math.abs(at.lat - lat) > dLat || Math.abs(at.lng - lng) > dLng) return;
      const d = milesBetween({ lat, lng }, at);
      if (d > radiusMiles) return;
      out.push([i, d]);
    };
    const i0 = Math.floor((lat - dLat) / CELL) - 1, i1 = Math.floor((lat + dLat) / CELL) + 1, j0 = Math.floor((lng - dLng) / CELL) - 1, j1 = Math.floor((lng + dLng) / CELL) + 1;
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > ix.cells.size) { for (const l of ix.cells.values()) for (const i of l) test(i); }
    else for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) for (const k of ix.cells.get(cellKey(i, j)) ?? []) test(k);
    for (const i of ix.odd) test(i);
    return out;
  }
  const wbSource = (): HistoricalWellbore["source"] => ({ dataset: "TRRC Full Wellbore (dbf900)", file: manifest.datasets.wellbore?.files ?? "dbf900.txt.gz", sha256: manifest.datasets.wellbore?.sha256 ?? "", asOf: manifest.datasets.wellbore?.asOf ?? "" });

  let fieldNames: BulkField[] | null = null, production: BulkFieldProduction[] | null = null, productionBy: { number: Map<string, BulkFieldProduction[]>; name: Map<string, BulkFieldProduction[]> } | null = null, fieldIdx: Record<string, { name: string; district: string; counties: Record<string, number> }> | null = null;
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
      // Rows by field number and by name, in file order (a campaign asks for hundreds of fields; the table has thousands of rows).
      if (!productionBy) {
        productionBy = { number: new Map(), name: new Map() };
        for (const p of production) for (const [m, k] of [[productionBy.number, p.fieldNo], [productionBy.name, p.fieldName]] as const) { const l = m.get(k); if (l) l.push(p); else m.set(k, [p]); }
      }
      const rows = [...(f.number ? productionBy.number.get(f.number) ?? [] : f.name ? productionBy.name.get(normFieldName(f.name)) ?? [] : [])];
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
      const out: BulkPick[] = [];
      for (const c of countiesNear(lat, lng, dLat, dLng)) {
        const ix = countyIndex(c), hits = within(ix, lat, lng, dLat, dLng, radiusMiles);
        if (!hits.length) continue;
        const comps = part<StoredCompletion>("completions", c), wbs = part<BulkWellbore>("wellbore", c);
        for (const [i, d] of hits) {
          const api = ix.apis[i], at = ix.at[i];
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
    async wellsNear(lat, lng, radiusMiles) {
      const dLat = radiusMiles / 69, dLng = radiusMiles / (69 * Math.cos((lat * Math.PI) / 180));
      const out: WellPoint[] = [];
      for (const c of countiesNear(lat, lng, dLat, dLng)) {
        const ix = countyIndex(c);
        for (const [i, d] of within(ix, lat, lng, dLat, dLng, radiusMiles)) if (ix.picks[i]) out.push({ api10: ix.apis[i], lat: ix.at[i].lat, lng: ix.at[i].lng, distanceMiles: Math.round(d * 1000) / 1000 });
      }
      return out.sort((a, b) => a.distanceMiles - b.distanceMiles || a.api10.localeCompare(b.api10));
    },
    coverage() {
      return { datasets: Object.values(manifest.datasets).filter((d): d is DatasetInfo => !!d).map(d => ({ name: `${d.name} (${d.coverage})`, asOf: d.asOf, rows: d.rows })) };
    },
    loaded: () => [...lru.keys()],
  };
  return store;
}
