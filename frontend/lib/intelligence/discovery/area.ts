/**
 * Screening facts per well, read from MineralFlow's TRRC bulk store (lib/geology/bulk/store.ts; built by
 * scripts/build-bulk-store.ts) one county at a time.
 *
 * bulkSources() answers per-well questions; a screen needs every well of an area, so this module reads the same
 * per-county files the store reads (wellbore/, completions/, locations/ <county>.ndjson.gz) and the field tables, and
 * keeps only compact facts. Nothing here queries TRRC's online systems, and nothing is downloaded.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import type { StoreManifest, StoredCompletion, WellLocation } from "../../geology/bulk/store";
import type { BulkWellbore } from "../../geology/bulk/full-wellbore";
import type { BulkField, BulkFieldProduction } from "../../geology/bulk/fields";
import { latestPerTracking, type BulkCompletion } from "../../geology/discovery/trrc-bulk-completions";
import { fieldFormation, formationKey, type FormationKey } from "./formation-key";

/** What a screen needs from the store: its directory and manifest (a BulkStore satisfies this). */
export interface StoreRef { dir: string; manifest: StoreManifest }

export interface WellTop extends FormationKey { depthFt: number | null; filed: string; source: string }
export interface WellPerf { fromFt: number; toFt: number; wellType: "oil" | "gas" | null; source: string; horizontal: boolean }
export interface WellFieldRecord { fieldNo: string; fieldName: string; formation: FormationKey | null; form: "W-2" | "G-1" | null; injection: boolean; horizontal: boolean; source: string;
  test: { oilBopd: number | null; gasMcfd: number | null; testedOn: string | null } | null }
export interface WellFacts {
  api10: string; county: string; district: string | null;
  lat: number | null; lng: number | null; locationSource: string | null;
  plugged: boolean; plugDate: string | null; tdFt: number | null;
  elevationFt: number | null; elevationDatum: string | null;
  /** One per formation (the shallowest filed top), shallow to deep; tops without a depth last. */
  tops: WellTop[];
  perforations: WellPerf[];
  /** Completion packets (2020 onward): field of record, the formation its name denotes, and the filed test. */
  fields: WellFieldRecord[];
  /** Full Wellbore completion filings plus completion packets. */
  completionFilings: number;
  horizontal: boolean;
}

const gz = (p: string) => (existsSync(p) ? gunzipSync(readFileSync(p)).toString("utf8") : null);
function ndjson<T>(p: string): T[] {
  const text = gz(p);
  if (!text) return [];
  const out: T[] = [];
  for (const line of text.split("\n")) if (line) out.push(JSON.parse(line) as T);
  return out;
}
const fwSource = (date: string | null) => `TRRC Full Wellbore (dbf900) filing of ${date ?? "unknown date"}`;
const pkSource = (c: BulkCompletion) => `TRRC ${c.form ?? "completion"} packet ${c.packetId} (${c.status.toLowerCase()} ${c.approvedOn ?? c.submittedOn ?? "date not filed"})`;

/** Facts for every well TRRC holds in one county (FIPS code, e.g. "151"). */
export function readCountyFacts(store: StoreRef, county: string): WellFacts[] {
  const wbs = ndjson<BulkWellbore>(path.join(store.dir, "wellbore", `${county}.ndjson.gz`));
  const comps = ndjson<StoredCompletion>(path.join(store.dir, "completions", `${county}.ndjson.gz`));
  const locs = ndjson<WellLocation>(path.join(store.dir, "locations", `${county}.ndjson.gz`));
  const byApi = new Map<string, { w?: BulkWellbore; c: BulkCompletion[]; l?: WellLocation }>();
  const at = (api: string) => { let e = byApi.get(api); if (!e) { e = { c: [] }; byApi.set(api, e); } return e; };
  for (const w of wbs) at(w.api10).w = w;
  for (const c of comps) at(c.api10).c.push(c);
  for (const l of locs) at(l.api10).l ??= l;
  const out: WellFacts[] = [];
  for (const [api10, { w, c, l }] of byApi) {
    if (!w && !c.length) continue; // a mapped point with no wellbore record or filing
    const packets = latestPerTracking(c);
    const tops = new Map<string, WellTop>();
    const addTop = (filed: string, depth: number | null, source: string, remark = "") => {
      const k = formationKey(remark ? `${filed} - ${remark}` : filed);
      if (!k) return;
      const o = tops.get(k.key);
      const d = depth && depth > 0 ? depth : null;
      if (!o) tops.set(k.key, { ...k, depthFt: d, filed, source });
      else {
        o.disposal ||= k.disposal;
        if (d !== null && (o.depthFt === null || d < o.depthFt)) Object.assign(o, { depthFt: d, filed, source });
      }
    };
    const perforations: WellPerf[] = [];
    for (const f of w?.completions ?? []) {
      for (const x of f.formations ?? []) addTop(x.name, x.depthFt, fwSource(f.filedOn ?? f.date));
      for (const p of f.perforations) perforations.push({ fromFt: Math.min(p.fromFt, p.toFt), toFt: Math.max(p.fromFt, p.toFt), wellType: f.wellType === "oil" || f.wellType === "gas" ? f.wellType : null, source: fwSource(f.filedOn ?? f.date), horizontal: false });
    }
    // Formation depths filed outside a completion segment (rare) still count as tops.
    if (w && !w.completions.length) for (const x of w.formations) addTop(x.name, x.depthFt, fwSource(x.date));
    const fields: WellFieldRecord[] = [];
    let horizontal = false;
    for (const p of packets) {
      const h = p.wellboreProfile === "horizontal" || (p.perforations ?? []).some(x => x.bottomHole === "horizontal");
      horizontal ||= h;
      for (const f of p.formations) if (f.encountered !== false) addTop(f.name, f.tvdFt ?? f.mdFt, pkSource(p), f.remark ?? "");
      for (const x of p.perforations ?? []) perforations.push({ fromFt: Math.min(x.fromFt, x.toFt), toFt: Math.max(x.fromFt, x.toFt), wellType: p.form === "W-2" ? "oil" : p.form === "G-1" ? "gas" : null, source: pkSource(p), horizontal: h });
      const t = p.potentialTest;
      fields.push({ fieldNo: p.fieldNo, fieldName: p.fieldName, formation: p.fieldName ? fieldFormation(p.fieldName) : null, form: p.form, injection: /injection/.test(p.purpose ?? "") && !/to producing/.test(p.purpose ?? ""), horizontal: h, source: pkSource(p),
        test: t ? { oilBopd: t.oilBopd, gasMcfd: t.gasMcfd ?? (t.testGasMcf ?? null), testedOn: t.testedOn } : null });
    }
    const located = l ? { lat: l.lat, lng: l.lng, src: `TRRC well layer ${l.source.file} (NAD83)` }
      : w?.location ? { lat: w.location.lat, lng: w.location.lng, src: "TRRC Full Wellbore location (WGS84)" }
        : (() => { const p = packets.find(x => x.lat != null && x.lng != null && (x.latLongDatum === "NAD83" || x.latLongDatum === "WGS84")); return p ? { lat: p.lat!, lng: p.lng!, src: `${pkSource(p)} (${p.latLongDatum})` } : null; })();
    const elev = [...(w?.completions ?? [])].reverse().find(f => f.elevationFt) ?? null;
    const pElev = [...packets].reverse().find(p => p.elevationFt) ?? null;
    const tdCandidates = packets.map(p => p.tvdFt ?? p.mdFt).filter((v): v is number => typeof v === "number" && v > 0);
    out.push({
      api10, county, district: w?.leases[0]?.district ?? packets[0]?.district ?? null,
      lat: located?.lat ?? null, lng: located?.lng ?? null, locationSource: located?.src ?? null,
      plugged: !!(w?.plugged || w?.plugging), plugDate: w?.plugDate ?? null,
      tdFt: w?.totalDepthFt ?? (tdCandidates.length ? Math.max(...tdCandidates) : null),
      elevationFt: elev?.elevationFt ?? pElev?.elevationFt ?? null, elevationDatum: elev?.elevationDatum ?? pElev?.elevationDatum ?? null,
      tops: [...tops.values()].sort((a, b) => (a.depthFt ?? Infinity) - (b.depthFt ?? Infinity)),
      perforations, fields, completionFilings: (w?.completions.length ?? 0) + packets.length, horizontal,
    });
  }
  return out;
}

export interface FieldTables { names: BulkField[]; production: BulkFieldProduction[]; index: Record<string, { name: string; district: string; counties: Record<string, number> }> }
/** TRRC field names (fldtpe), the Oil Annual Report field tables (olf334) and the field → county index. */
export function readFieldTables(store: StoreRef): FieldTables {
  return {
    names: JSON.parse(gz(path.join(store.dir, "fields/fields.json.gz")) ?? "[]"),
    production: JSON.parse(gz(path.join(store.dir, "fields/production.json.gz")) ?? "[]"),
    index: JSON.parse(gz(path.join(store.dir, "index/fields.json.gz")) ?? "{}"),
  };
}
