/**
 * profileSubject: what is known about every identifiable formation at a well, lease, field or location, and how
 * it is known. Deterministic; no model calls. Inputs are MineralFlow's TRRC bulk store, the committed surface
 * uncertainty table, the public core index and the registered published studies.
 *
 * Rules that every field follows:
 *  - A filed top, perforation or test of the subject is "measured". A value carried from other wells (a surface
 *    estimate, offsets' tests, nearby fields' production) is "offset_analog". A published regional figure is
 *    "published_regional". An interpretation the evidence permits but does not establish is a hypothesis, with
 *    the test that would decide it.
 *  - An unknown is null with its reason. Reservoir quality comes only from core, logs or published studies.
 *    Remaining potential is never inferred from proximity.
 *  - Penetration from a surface estimate is "uncertain" when the total depth lies within the surface's P90
 *    cross-validated error of the estimated top.
 *
 * Performance (results are identical with or without it): profiles of nearby subjects share most of their wells, so
 * each bulk store keeps (1) every well's derived data (filings, reconciled picks, bases, depth, status) for the
 * subjects and offsets it profiled, (2) every surrounding well's surface-control picks, and (3) every local surface
 * fit by its exact inputs (the point and its ordered neighbours). All three are bounded LRUs (profileCacheLimits) and
 * shared by discovery campaigns and the Brain's formation_profile. The neighbourhood is read through the store's
 * spatial index (wellsNear) when it has one. Long profiles yield to the event loop every few tens of milliseconds
 * so the worker's other jobs keep running.
 */
import type { BulkStore } from "../../geology/bulk/store";
import type { FieldProductionSummary } from "../../brain/contracts";
import { bulkStore, milesBetween } from "../../geology/bulk/store";
import type { BulkCompletion } from "../../geology/discovery/trrc-bulk-completions";
import type { BulkWellbore } from "../../geology/bulk/full-wellbore";
import { compareStratigraphic, isWithin, normaliseFormation, unitWithLithology } from "../../geology/formations";
import { decodeLine, loadRegional } from "../../geology/regional/layers";
import { parseFieldName, sanAndresRozContext, describeRoz, rozCitation } from "../../geology/san-andres-roz";
import { COUNTY_DISTRICTS } from "../../trrc/county-districts";
import type { CompletionStatus, FormationAtSubject, HydrocarbonIndication, Known, Maybe, PenetrationStatus, Provenance, Subject, SubjectFormationProfile } from "../contracts";
import { coreAnalysesOf, coresOf, CORE_DATASETS } from "./cores";
import { basePicksOf, bestLocation, observationsOf, reconcileWell, type WellPick, type WellPicks } from "./picks";
import { yieldToEventLoop } from "../cooperative";
import { ControlIndex, NEIGHBOURS, RADIUS_MILES, loadUncertaintyTable, localSurface, subBasinOf, surfaceEstimate, uncertaintyNote, type Control, type LocalFit, type UncertaintyTable } from "./surface";

export interface ProfileOptions {
  /** Radius for offsets (continuity, offset tests and fields), miles. Default 1.5. */
  offsetRadiusMiles?: number;
  /** Most subject wells profiled (lease, field, location); the rest are listed in gaps. Default 60. */
  maxWells?: number;
  /** Only these canonical formations (default: every formation filed by the subject or its offsets). */
  formations?: string[];
  /** Uncertainty table (default: the committed table); null to run without one. */
  table?: UncertaintyTable | null;
  /** Timestamp written to builtAt (default now); fixed in tests for determinism. */
  builtAt?: string;
}

const r1 = (v: number) => Math.round(v * 10) / 10;
const known = <T>(value: T, provenance: Provenance): Known<T> => ({ value, provenance });
const unknown = (reason: string): { value: null; reason: string } => ({ value: null, reason });
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor((s.length - 1) / 2)]; };
const countyName = (c: string) => COUNTY_DISTRICTS[c]?.county ?? c;

interface WellData {
  api10: string; picks: WellPicks; completions: BulkCompletion[]; wellbore: BulkWellbore | null; bases: ReturnType<typeof basePicksOf>;
  tdFt: number | null; elevationFt: number | null; status: string | null; horizontal: boolean; lat: number | null; lng: number | null; county: string;
}
interface Perf { fromFt: number; toFt: number; on: string | null; tvd: boolean; result: string | null; oil: number | null; gas: number | null; water: number | null; source: string; fieldName: string | null }

// ── shared caches (exact: each value is a pure function of the store's files and its key) ──

/**
 * Bounded map of two generations: entries are written to the young one, a hit in the old one moves there, and when
 * the young one reaches half the bound the old one is dropped whole. Recently used entries stay; between max/2 and
 * max are held. (A Map trimmed from the front one entry at a time slows down as deleted slots pile up ahead of the
 * oldest live entry: in dense areas that cost more than the fits it saved.)
 */
class Lru<K, V> {
  private young = new Map<K, V>();
  private old = new Map<K, V>();
  constructor(public max: number) {}
  get(k: K): V | undefined {
    const v = this.young.get(k);
    if (v !== undefined) return v;
    const o = this.old.get(k);
    if (o !== undefined) { this.old.delete(k); this.set(k, o); }
    return o;
  }
  set(k: K, v: V) {
    if (this.young.size >= Math.max(1, this.max >> 1)) { this.old = this.young; this.young = new Map(); }
    this.old.delete(k); this.young.set(k, v);
  }
  get size() { return this.young.size + this.old.size; }
  clear() { this.young.clear(); this.old.clear(); }
}
const envInt = (k: string, d: number) => { const v = Number(process.env[k]); return Number.isFinite(v) && v >= 0 ? Math.floor(v) : d; };
/**
 * Cache sizes per bulk store, read once from the environment:
 *  DISCOVERY_WELL_CACHE     wells' derived data (subjects and offsets), default 4,000 (about 20 KB each with the filings they hold)
 *  DISCOVERY_CONTROL_CACHE  wells' surface-control picks, default 200,000 (about 120 bytes per pick)
 *  DISCOVERY_SURFACE_CACHE  local surface fits, default 20,000 (about 800 bytes each with the inputs they are checked against)
 * Zero turns a cache off; a smaller cache only costs time.
 */
export const profileCacheLimits = () => ({ wells: envInt("DISCOVERY_WELL_CACHE", 4_000), controls: envInt("DISCOVERY_CONTROL_CACHE", 200_000), fits: envInt("DISCOVERY_SURFACE_CACHE", 20_000) });
interface ControlPick { formation: string; lat: number; lng: number; z: number; datum: Control["datum"] }
interface ProfileCache { wells: Lru<string, Promise<WellData>>; controls: Lru<string, ControlPick[]>; fits: Lru<number, RememberedFit>; hits: Record<"wells" | "controls" | "fits", [number, number]> }
// Held per store object and dropped with it; `live` only lets clearProfileCaches reach every store's caches.
const caches = new WeakMap<BulkStore, ProfileCache>();
const live = new Set<WeakRef<ProfileCache>>();
function cacheOf(store: BulkStore): ProfileCache {
  let c = caches.get(store);
  if (!c) { const l = profileCacheLimits(); c = { wells: new Lru(l.wells), controls: new Lru(l.controls), fits: new Lru(l.fits), hits: { wells: [0, 0], controls: [0, 0], fits: [0, 0] } }; caches.set(store, c); live.add(new WeakRef(c)); }
  return c;
}
/** Hits and misses of a store's profile caches, and their sizes (diagnostics and benchmarks). */
export function profileCacheStats(store: BulkStore) {
  const c = caches.get(store);
  return c ? { wells: { size: c.wells.size, hits: c.hits.wells[0], misses: c.hits.wells[1] }, controls: { size: c.controls.size, hits: c.hits.controls[0], misses: c.hits.controls[1] }, fits: { size: c.fits.size, hits: c.hits.fits[0], misses: c.hits.fits[1] } } : null;
}
/** Empty one store's profile caches, or every store's (memory pressure; the next profiles rebuild what they need). */
export function clearProfileCaches(store?: BulkStore) {
  const all = store ? [caches.get(store)] : [...live].map(r => { const c = r.deref(); if (!c) live.delete(r); return c; });
  for (const c of all) if (c) { c.wells.clear(); c.controls.clear(); c.fits.clear(); }
}

/** A well's derived data, computed once per store (and in flight once: concurrent profiles share the promise). */
function cachedWellData(store: BulkStore, api10: string): Promise<WellData> {
  const c = cacheOf(store);
  if (!c.wells.max) return wellData(store, api10);
  const hit = c.wells.get(api10);
  if (hit) { c.hits.wells[0]++; return hit; }
  c.hits.wells[1]++;
  const p = wellData(store, api10);
  c.wells.set(api10, p);
  p.then(w => { if (c.controls.max && !c.controls.get(api10)) c.controls.set(api10, controlsOf(w.picks.picks)); }, () => c.wells.set(api10, wellData(store, api10)));
  return p;
}
const controlsOf = (picks: WellPick[]): ControlPick[] => picks.filter(k => k.control).map(k => ({ formation: k.formation, lat: k.lat!, lng: k.lng!, z: k.subseaFt!, datum: k.datumClass }));
/** A surrounding well's surface-control picks (R4 of picks.ts), as profileSubject has always reconciled them. */
async function controlPicks(store: BulkStore, api10: string): Promise<ControlPick[]> {
  const c = cacheOf(store);
  const hit = c.controls.max ? c.controls.get(api10) : undefined;
  if (hit) { c.hits.controls[0]++; return hit; }
  c.hits.controls[1]++;
  const w = await store.completions(api10), wb = await store.wellboreRecord(api10), loc = await store.locationRecord(api10);
  const out = controlsOf(reconcileWell(api10, observationsOf(api10, w, wb), bestLocation(loc, wb, w, store.manifest.datumShift)).picks);
  if (c.controls.max) c.controls.set(api10, out);
  return out;
}
/** A fit and the exact inputs it was computed from: the point, then each neighbour's lat, lng and subsea, and API. */
interface RememberedFit { fit: LocalFit | null; x: Float64Array; apis: string[] }
const scratch = new Float64Array(2 + 3 * NEIGHBOURS), words = new Uint32Array(scratch.buffer);
/**
 * estimateAt (surface.ts) with the fit remembered by its exact inputs: the point and its neighbours in order, each
 * with its location, subsea value and API. The fit is a pure function of those, so a remembered fit is the same fit.
 * The inputs are hashed from their bits and compared in full on a hit, so a hash collision recomputes the fit.
 */
function memoEstimate(c: ProfileCache) {
  return (index: ControlIndex, lat: number, lng: number, skip?: (x: Control) => boolean): LocalFit | null => {
    const ns = index.near(lat, lng, NEIGHBOURS, RADIUS_MILES, skip);
    if (!c.fits.max || ns.length > NEIGHBOURS) return localSurface(ns);
    const len = 2 + 3 * ns.length;
    scratch[0] = lat; scratch[1] = lng;
    for (let i = 0; i < ns.length; i++) { const k = 2 + 3 * i; scratch[k] = ns[i].c.lat; scratch[k + 1] = ns[i].c.lng; scratch[k + 2] = ns[i].c.z; }
    // Two 32-bit lanes of a multiplicative hash over the inputs' bits, folded into one safe integer key.
    let h1 = 0x811c9dc5 ^ len, h2 = 0x9747b28c;
    for (let i = 0; i < 2 * len; i++) { const w = words[i]; h1 = Math.imul(h1 ^ w, 0x01000193); h2 = Math.imul(h2 ^ w, 0x5bd1e995); h2 ^= h2 >>> 15; }
    const key = (h1 >>> 0) * 0x200000 + ((h2 >>> 0) & 0x1fffff);
    const hit = c.fits.get(key);
    if (hit && hit.x.length === len && hit.apis.length === ns.length) {
      let same = true;
      const hw = new Uint32Array(hit.x.buffer, hit.x.byteOffset, 2 * len);
      for (let i = 0; same && i < 2 * len; i++) same = hw[i] === words[i];
      for (let i = 0; same && i < ns.length; i++) same = hit.apis[i] === ns[i].c.api10;
      if (same) { c.hits.fits[0]++; return hit.fit; }
    }
    c.hits.fits[1]++;
    const fit = localSurface(ns);
    c.fits.set(key, { fit, x: scratch.slice(0, len), apis: ns.map(n => n.c.api10) });
    return fit;
  };
}

async function wellData(store: BulkStore, api10: string): Promise<WellData> {
  const [completions, wellbore, layer] = await Promise.all([store.completions(api10), store.wellboreRecord(api10), store.locationRecord(api10)]);
  const picks = reconcileWell(api10, observationsOf(api10, completions, wellbore), bestLocation(layer, wellbore, completions, store.manifest.datumShift));
  const tds = [wellbore?.totalDepthFt ?? null, ...completions.map(c => c.tvdFt ?? null)].filter((v): v is number => typeof v === "number" && v > 0);
  const elev = picks.picks.find(p => p.elevationFt !== null)?.elevationFt ?? completions.find(c => c.elevationFt)?.elevationFt ?? wellbore?.elevations?.find(e => e.ft)?.ft ?? null;
  const latest = [...completions].sort((a, b) => (b.approvedOn ?? b.submittedOn ?? "").localeCompare(a.approvedOn ?? a.submittedOn ?? ""))[0];
  const status = wellbore?.plugged || wellbore?.plugDate ? "plugged" : (latest as { wellType?: string } | undefined)?.wellType ?? wellbore?.completions?.at(-1)?.wellType ?? null;
  return { api10, picks, completions, wellbore, bases: basePicksOf(completions, wellbore), tdFt: tds.length ? Math.max(...tds) : null, elevationFt: elev, status,
    horizontal: completions.some(c => c.wellboreProfile === "horizontal"), lat: picks.location?.lat ?? null, lng: picks.location?.lng ?? null, county: api10.slice(2, 5) };
}

function perforations(w: WellData): Perf[] {
  const out: Perf[] = [];
  const res = (oil: number | null, gas: number | null, water: number | null, on: string | null) => (oil ?? gas ?? water) === null ? null : `potential test${on ? ` ${on}` : ""}: ${oil ?? 0} BOPD, ${gas ?? 0} MCFD, ${water ?? 0} BWPD`;
  for (const c of w.completions) {
    const t = c.potentialTest, on = t?.testedOn ?? c.completedOn ?? null;
    for (const p of c.perforations ?? []) if (p.fromFt > 0 && p.toFt >= p.fromFt)
      out.push({ fromFt: p.fromFt, toFt: p.toFt, on: c.completedOn ?? null, tvd: c.wellboreProfile !== "horizontal" && p.bottomHole !== "horizontal" && !p.lateral, result: res(t?.oilBopd ?? null, t?.gasMcfd ?? null, t?.waterBwpd ?? null, on),
        oil: t?.oilBopd ?? null, gas: t?.gasMcfd ?? null, water: t?.waterBwpd ?? null, source: `${c.form ?? "W-2"} packet ${c.packetId}`, fieldName: c.fieldName ?? null });
  }
  for (const f of w.wellbore?.completions ?? []) {
    const t = f.potential;
    for (const p of f.perforations ?? []) if (p.fromFt > 0 && p.toFt >= p.fromFt && !out.some(o => o.fromFt === p.fromFt && o.toFt === p.toFt))
      out.push({ fromFt: p.fromFt, toFt: p.toFt, on: f.date ?? null, tvd: !w.horizontal, result: res(t?.oilBopd ?? null, t?.gasMcfd ?? null, t?.waterBwpd ?? null, f.date ?? null), oil: t?.oilBopd ?? null, gas: t?.gasMcfd ?? null, water: t?.waterBwpd ?? null,
        source: `Full Wellbore completion of ${f.date ?? "unknown date"}`, fieldName: null });
  }
  return out;
}

/** The formation's interval in a well: its filed top to the next filed top below that is not inside it (or its base pick, or TD). */
function intervalOf(w: WellData, f: string): { topFt: number; bottomFt: number | null; bottomBasis: string } | null {
  const top = w.picks.picks.find(p => p.formation === f);
  if (!top) return null;
  const base = w.bases.find(b => b.formation === f && b.depthFt > top.depthFt);
  if (base) return { topFt: top.depthFt, bottomFt: base.depthFt, bottomBasis: `filed base (${base.filedName})` };
  const next = w.picks.picks.filter(p => p.depthFt > top.depthFt && p.formation !== f && !isWithin(p.formation, f)).sort((a, b) => a.depthFt - b.depthFt)[0];
  if (next) return { topFt: top.depthFt, bottomFt: next.depthFt, bottomBasis: `next filed top below (${next.formation})` };
  return { topFt: top.depthFt, bottomFt: w.tdFt, bottomBasis: w.tdFt ? "total depth" : "unknown" };
}

/**
 * The formation a TRRC field name denotes, or null: its reservoir part when that names a unit ("PHANTOM (WOLFCAMP)"
 * → Wolfcamp; "AMACKER-TIPPETT (WOLFCAMP 9800)" → Wolfcamp), else its core name when that does ("SPRABERRY (TREND
 * AREA)" → Spraberry). A rock word after the unit's name, spelled out or abbreviated, names the unit ("KEELER-WIMBERLY
 * (CANYON SD.)" → Canyon). Other interpretive matches (parts, zones, benches) are not used.
 */
export function fieldFormation(fieldName: string | null | undefined): string | null {
  if (!fieldName) return null;
  const p = parseFieldName(fieldName);
  // A depth in the reservoir part ("WOLFCAMP 9800", "CANYON 7400") names a zone of the unit.
  const undepthed = p.reservoir?.replace(/[\d,.]+\s*(FT\.?)?/g, " ").replace(/\s+/g, " ").trim() || null;
  for (const part of [p.reservoir, undepthed, p.core]) {
    const n = part ? normaliseFormation(part) : null;
    if (n?.canonical && n.match !== "interpretive") return n.canonical;
    const withRock = part ? unitWithLithology(part) : null;
    if (withRock) return withRock;
  }
  return null;
}
const denotes = (fieldF: string | null, f: string) => !!fieldF && (fieldF === f || isWithin(fieldF, f));

function completionOf(w: WellData, f: string): { status: CompletionStatus; intervals: { fromFt: number; toFt: number; result: string | null }[]; basis: string; perfs: Perf[] } {
  const perfs = perforations(w), iv = intervalOf(w, f);
  const inField = perfs.filter(p => denotes(fieldFormation(p.fieldName), f));
  if (iv && iv.bottomFt !== null) {
    const hits = perfs.filter(p => p.tvd && p.fromFt < iv.bottomFt! && p.toFt > iv.topFt);
    const tvdPerfs = perfs.filter(p => p.tvd);
    if (hits.length) return { status: "completed", intervals: hits.map(p => ({ fromFt: p.fromFt, toFt: p.toFt, result: p.result })), basis: `perforations ${hits.map(p => `${p.fromFt}–${p.toFt} ft`).join(", ")} lie within the filed interval ${iv.topFt}–${iv.bottomFt} ft (${iv.bottomBasis})`, perfs: hits };
    if (inField.length) return { status: "completed", intervals: inField.map(p => ({ fromFt: p.fromFt, toFt: p.toFt, result: p.result })), basis: `completed in field ${inField[0].fieldName}, whose reservoir name denotes the ${f} (perforations are measured depths along a lateral)`, perfs: inField };
    if (tvdPerfs.length) return { status: "never_completed", intervals: [], basis: `no filed perforation (${tvdPerfs.length} on record) lies within the filed interval ${iv.topFt}–${iv.bottomFt} ft`, perfs: [] };
    return { status: "unknown", intervals: [], basis: perfs.length ? "only lateral (measured-depth) perforations are filed and no completion field denotes this formation" : "no perforations on file", perfs: [] };
  }
  if (inField.length) return { status: "completed", intervals: inField.map(p => ({ fromFt: p.fromFt, toFt: p.toFt, result: p.result })), basis: `completed in field ${inField[0].fieldName}, whose reservoir name denotes the ${f}`, perfs: inField };
  return { status: "unknown", intervals: [], basis: iv ? "the interval's base is unknown" : "no top of this formation is filed for the well", perfs: [] };
}

/** Everything profileSubject needs that does not depend on the formation. */
interface Context { store: BulkStore; table: UncertaintyTable | null; subjects: WellData[]; offsets: WellData[]; controls: Map<string, Control[]>; indexes: Map<string, ControlIndex>; subjectApis: Set<string>; basins: { name: string; rings: [number, number][][] }[]; gaps: string[];
  offsetRadiusMiles: number; fieldNames: Map<string, string>; production: Map<string, FieldProductionSummary | null>;
  /** estimateAt, remembering fits across profiles (memoEstimate). */
  estimate: (index: ControlIndex, lat: number, lng: number, skip?: (c: Control) => boolean) => LocalFit | null;
  /** subBasinOf by point, once per point in this profile (by latitude, then longitude). */
  basinAt: Map<number, Map<number, string | null>> }

const SRC = (store: BulkStore) => ({
  completions: { dataset: "TRRC W-2/G-1 completion packets (bulk daily files)", ref: store.manifest.datasets.completions?.coverage ?? "", asOf: store.manifest.datasets.completions?.asOf ?? null },
  wellbore: { dataset: "TRRC Full Wellbore (dbf900)", ref: store.manifest.datasets.wellbore?.files ?? "dbf900", asOf: store.manifest.datasets.wellbore?.asOf ?? null },
  production: { dataset: "TRRC oil annual report field tables (olf334)", ref: store.manifest.datasets.fieldProduction?.files ?? "olf334", asOf: store.manifest.datasets.fieldProduction?.asOf ?? null },
});
const pickSource = (store: BulkStore, p: WellPick) => ({ ...(p.dataset === "completions" ? SRC(store).completions : SRC(store).wellbore), ref: `${p.api10} ${p.ref}` });

async function resolveWells(store: BulkStore, subject: Subject, max: number, gaps: string[]): Promise<{ apis: string[]; centre: { lat: number; lng: number } | null }> {
  if (subject.kind === "well") return { apis: [subject.api10], centre: null };
  let apis: string[] = [];
  if (subject.kind === "lease") apis = await store.leaseWells(subject.district, subject.lease);
  if (subject.kind === "location") {
    const near = store.wellsNear ? await store.wellsNear(subject.lat, subject.lng, subject.radiusMiles) : await store.picksNear(subject.lat, subject.lng, subject.radiusMiles);
    apis = [...new Set(near.map(p => p.api10))];
  }
  if (subject.kind === "field") {
    let number = subject.fieldNumber ?? null;
    if (!number) {
      const hits = (await store.searchFields(subject.fieldName)).filter(f => f.name.toUpperCase() === subject.fieldName.toUpperCase().replace(/\s+/g, " ").trim());
      if (hits.length === 1) number = hits[0].number;
      else gaps.push(hits.length ? `Field name "${subject.fieldName}" matches ${hits.length} TRRC fields; give the field number.` : `No TRRC field is named "${subject.fieldName}".`);
    }
    if (number) {
      const idx = await store.fieldIndex(number);
      const counties = subject.county ? [subject.county] : Object.keys(idx?.counties ?? {});
      if (!counties.length) gaps.push(`Field ${number} has no 2020+ completion packets in the bulk store, so its wells could not be listed from it.`);
      apis = await fieldWells(store, number, counties, gaps);
    }
  }
  apis = [...new Set(apis)].sort();
  if (apis.length > max) {
    // Wells with measured rock (core analyses, then catalogued core) are kept first; the rest by API number.
    const rank = (a: string) => (coreAnalysesOf(a) ? 0 : coresOf(a).length ? 1 : 2);
    const ordered = [...apis].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
    const keptCored = ordered.slice(0, max).filter(a => rank(a) < 2).length;
    gaps.push(`The subject has ${apis.length} wells; ${max} are profiled: ${keptCored ? `the ${keptCored} with core data first, then ` : ""}the lowest API numbers (raise maxWells for more).`);
    apis = ordered.slice(0, max).sort();
  }
  return { apis, centre: subject.kind === "location" ? { lat: subject.lat, lng: subject.lng } : null };
}

/** Wells with a completion packet or Full Wellbore completion in the field, from the store's county files. */
async function fieldWells(store: BulkStore, number: string, counties: string[], gaps: string[] = []): Promise<string[]> {
  const { readFileSync, existsSync } = await import("node:fs");
  const { gunzipSync } = await import("node:zlib");
  const path = await import("node:path");
  const out = new Set<string>();
  // Oil leases the field's own filings name. TRRC assigns an oil lease within one field, so every well on such a lease
  // belongs to the field, including wells completed before the bulk filings carry field numbers (the Full Wellbore
  // completion segments do not).
  const oilLeases = new Map<string, { district: string; lease: string }>();
  for (const c of counties) {
    for (const kind of ["completions", "wellbore"]) {
      const p = path.join(store.dir, kind, `${c}.ndjson.gz`);
      if (!existsSync(p)) continue;
      for (const line of gunzipSync(readFileSync(p)).toString("utf8").split("\n")) {
        if (!line || !line.includes(number)) continue;
        const r = JSON.parse(line) as { api10: string; fieldNo?: string | null; form?: string | null; district?: string | null; leaseNo?: string | null; completions?: { fieldNo: string | null }[] };
        if (r.fieldNo === number || r.completions?.some(x => x.fieldNo === number)) out.add(r.api10);
        if (r.fieldNo === number && r.form === "W-2" && r.district && r.leaseNo) oilLeases.set(`${r.district}-${r.leaseNo}`, { district: r.district, lease: r.leaseNo });
      }
    }
  }
  const before = out.size;
  for (const l of oilLeases.values()) for (const api of await store.leaseWells(l.district, l.lease)) out.add(api);
  if (out.size > before) gaps.push(`${out.size - before} wells were added because they are on the field's oil leases (${[...oilLeases.keys()].slice(0, 5).join(", ")}${oilLeases.size > 5 ? ", …" : ""}); TRRC assigns an oil lease within one field.`);
  return [...out];
}

export async function profileSubject(store: BulkStore, subject: Subject, opts: ProfileOptions = {}): Promise<SubjectFormationProfile> {
  const gaps: string[] = [], offsetR = opts.offsetRadiusMiles ?? 1.5;
  const table = opts.table === undefined ? loadUncertaintyTable() : opts.table;
  if (!table) gaps.push("The surface-uncertainty table is not available, so no surface estimate or penetration-by-surface is given.");
  const { apis, centre } = await resolveWells(store, subject, opts.maxWells ?? 60, gaps);
  const cache = cacheOf(store);
  const subjects: WellData[] = [];
  for (const a of apis) { subjects.push(await cachedWellData(store, a)); await yieldToEventLoop(); }
  for (const w of subjects) if (w.lat === null) gaps.push(`${w.api10}: no surface location in the bulk store, so no surface, structure or offsets are computed for it.`);
  const located = subjects.filter(w => w.lat !== null);
  const pts = centre ? [centre, ...located.map(w => ({ lat: w.lat!, lng: w.lng! }))] : located.map(w => ({ lat: w.lat!, lng: w.lng! }));
  // Controls and offsets: every well with filed tops within the surface radius of the subject.
  const regional = loadRegional();
  const basins = regional ? regional.file.framework.subBasins.map(s => ({ name: s.name, rings: s.rings.map(decodeLine) })) : [];
  const subjectApis = new Set(apis), controls = new Map<string, Control[]>(), offsets: WellData[] = [];
  if (pts.length) {
    const c = { lat: pts.reduce((s, p) => s + p.lat, 0) / pts.length, lng: pts.reduce((s, p) => s + p.lng, 0) / pts.length };
    const extent = Math.max(0, ...pts.map(p => milesBetween(c, p)));
    // Every well with a filed top within the surface radius (the store's spatial index when it has one: the same wells
    // and points as picksNear, without building their picks).
    const R = Math.min(RADIUS_MILES + extent, 25);
    const near: { api10: string; lat: number; lng: number }[] = store.wellsNear ? await store.wellsNear(c.lat, c.lng, R) : await store.picksNear(c.lat, c.lng, R);
    // One well per API, county by county (the store keeps a few counties in memory).
    const first = new Map<string, (typeof near)[number]>();
    for (const p of near) if (!subjectApis.has(p.api10) && !first.has(p.api10)) first.set(p.api10, p);
    const reach = subject.kind === "location" ? subject.radiusMiles + offsetR : offsetR;
    for (const p of [...first.values()].sort((a, b) => a.api10.localeCompare(b.api10))) {
      if (pts.some(q => milesBetween(q, p) <= reach)) { const w = await cachedWellData(store, p.api10); offsets.push(w); for (const k of w.picks.picks) if (k.control) addControl(controls, k, w.county); }
      else for (const k of await controlPicks(store, p.api10)) addCompactControl(controls, p.api10, k);
      await yieldToEventLoop();
    }
  }
  // Fields completed in by the subject and its offsets: names and production, fetched once.
  const fieldNames = new Map<string, string>(), production = new Map<string, FieldProductionSummary | null>();
  for (const w of [...subjects, ...offsets]) {
    for (const c of w.completions) if (c.fieldNo && c.fieldName) fieldNames.set(c.fieldNo, c.fieldName);
    for (const c of w.wellbore?.completions ?? []) if (c.fieldNo && !fieldNames.has(c.fieldNo)) { const ix = await store.fieldIndex(c.fieldNo); if (ix) fieldNames.set(c.fieldNo, ix.name); }
  }
  for (const no of [...fieldNames.keys()].sort()) production.set(no, await store.fieldProduction({ number: no }));
  const ctx: Context = { store, table: table ?? null, subjects, offsets, controls, indexes: new Map(), subjectApis, basins, gaps, offsetRadiusMiles: subject.kind === "location" ? subject.radiusMiles + offsetR : offsetR, fieldNames, production, estimate: memoEstimate(cache), basinAt: new Map() };
  let names = new Set<string>([...subjects, ...offsets].flatMap(w => w.picks.picks.map(p => p.formation)));
  if (opts.formations?.length) names = new Set(opts.formations.map(f => normaliseFormation(f).canonical ?? f));
  const formations: FormationAtSubject[] = [];
  for (const f of [...names].sort(compareStratigraphic)) { formations.push(formationAt(ctx, subject, f, centre)); await yieldToEventLoop(); }
  const datasets = [
    ...Object.values(store.manifest.datasets).filter(d => !!d).map(d => ({ name: d!.name, asOf: d!.asOf })),
    ...(table ? [{ name: "MineralFlow surface-uncertainty table (block cross-validation of filed tops)", asOf: table.builtAt.slice(0, 10) }] : []),
    ...CORE_DATASETS.filter(d => d.integrated).map(d => ({ name: d.title, asOf: d.holding?.retrieved ?? null })),
  ];
  return {
    subject, wells: subjects.map(w => ({ api10: w.api10, status: w.status, tdFt: w.tdFt, lat: w.lat, lng: w.lng })), formations, gaps,
    builtAt: opts.builtAt ?? new Date().toISOString(), datasets,
  };
}

function addControl(m: Map<string, Control[]>, p: WellPick, county: string) {
  const l = m.get(p.formation) ?? []; l.push({ api10: p.api10, lat: p.lat!, lng: p.lng!, z: p.subseaFt!, datum: p.datumClass, county }); m.set(p.formation, l);
}
function addCompactControl(m: Map<string, Control[]>, api10: string, k: ControlPick) {
  const l = m.get(k.formation) ?? []; l.push({ api10, lat: k.lat, lng: k.lng, z: k.z, datum: k.datum, county: api10.slice(2, 5) }); m.set(k.formation, l);
}
function indexOf(ctx: Context, f: string): ControlIndex | null {
  if (!ctx.indexes.has(f)) { const c = ctx.controls.get(f); if (c?.length) ctx.indexes.set(f, new ControlIndex(c)); }
  return ctx.indexes.get(f) ?? null;
}
function surfaceAt(ctx: Context, f: string, lat: number, lng: number, county: string | null) {
  const ix = indexOf(ctx, f);
  if (!ix) return unknown(`No ${f} control top within ${RADIUS_MILES} mi.`);
  let byLng = ctx.basinAt.get(lat);
  if (!byLng) ctx.basinAt.set(lat, (byLng = new Map()));
  let basin = byLng.get(lng);
  if (basin === undefined) byLng.set(lng, (basin = subBasinOf(ctx.basins, lat, lng)));
  return surfaceEstimate(f, lat, lng, ix, { county, basin, table: ctx.table, skip: c => ctx.subjectApis.has(c.api10), datasets: [SRC(ctx.store).completions, SRC(ctx.store).wellbore], estimate: ctx.estimate });
}

interface PerWell {
  w: WellData; pick: WellPick | null; penetration: PenetrationStatus; basis: string; provenance: Provenance;
  topFt: { v: number; cls: "measured" | "offset_analog" } | null; subsea: { v: number; cls: "measured" | "offset_analog" } | null; baseFt: number | null;
  residual: { r: number; p90: number; note: string } | null; completion: ReturnType<typeof completionOf> | null; p90: number | null;
}

function perWell(ctx: Context, w: WellData, f: string): PerWell {
  const pick = w.picks.picks.find(p => p.formation === f) ?? null;
  const s = w.lat !== null && w.lng !== null ? surfaceAt(ctx, f, w.lat, w.lng, w.county) : unknown("no location");
  const est = s.value, p90 = est?.uncertainty.p90Ft ?? null;
  const out: PerWell = { w, pick, penetration: "uncertain", basis: "", provenance: { class: "hypothesis", sources: [] }, topFt: null, subsea: null, baseFt: null, residual: null, completion: null, p90 };
  if (pick) {
    out.penetration = "penetrated";
    out.basis = `${f} top filed at ${pick.depthFt} ft (${pick.filedName}; ${pick.ref}${pick.agreement.status === "conflict" ? `; filings disagree by up to ${pick.agreement.spreadFt} ft` : ""}${pick.match === "interpretive" ? "; interpretive name" : ""}${pick.flags.length ? `; noted on the filing: ${pick.flags.map(x => x.replace(/_/g, " ")).join(", ")}` : ""})`;
    out.provenance = { class: "measured", sources: [pickSource(ctx.store, pick)], note: pick.checks.length ? `Filing checks: ${pick.checks.join("; ")}.` : undefined };
    out.topFt = { v: pick.depthFt, cls: "measured" };
    if (pick.subseaFt !== null) out.subsea = { v: pick.subseaFt, cls: "measured" };
    if (est && pick.subseaFt !== null && p90 !== null) out.residual = { r: pick.subseaFt - est.subseaFt, p90, note: uncertaintyNote(f, est.uncertainty) };
    out.completion = completionOf(w, f);
    out.baseFt = w.bases.find(b => b.formation === f && b.depthFt > pick.depthFt)?.depthFt ?? null;
  } else if (est && p90 !== null) {
    out.subsea = { v: est.subseaFt, cls: "offset_analog" };
    if (w.elevationFt !== null) out.topFt = { v: w.elevationFt - est.subseaFt, cls: "offset_analog" };
    const prov: Provenance = { ...est.provenance, note: `${est.provenance.note} ${uncertaintyNote(f, est.uncertainty)}` };
    out.provenance = prov;
    if (w.tdFt === null || w.elevationFt === null) { out.penetration = "uncertain"; out.basis = `no ${f} top filed; ${w.tdFt === null ? "total depth" : "elevation"} unknown, so the surface estimate (${est.subseaFt} ft subsea ± ${p90} ft P90) cannot be compared with the well`; }
    else {
      const top = w.elevationFt - est.subseaFt, margin = w.tdFt - top;
      out.penetration = margin > p90 ? "penetrated" : margin < -p90 ? "not_reached" : "uncertain";
      out.basis = `no ${f} top filed; the surface estimate puts the top at about ${Math.round(top)} ft, ${Math.abs(Math.round(margin))} ft ${margin >= 0 ? "above" : "below"} total depth ${w.tdFt} ft, against a P90 error of ${p90} ft`;
    }
  } else {
    out.basis = `no ${f} top filed and no surface estimate (${"reason" in s ? s.reason : "no uncertainty"})`;
    out.provenance = { class: "hypothesis", sources: [], note: out.basis };
  }
  return out;
}

function formationAt(ctx: Context, subject: Subject, f: string, centre: { lat: number; lng: number } | null): FormationAtSubject {
  const S = SRC(ctx.store);
  const rows = ctx.subjects.map(w => perWell(ctx, w, f));
  const single = rows.length === 1 && subject.kind === "well" ? rows[0] : null;
  const n = rows.length;
  // Penetration.
  let penetration: FormationAtSubject["penetration"];
  if (single) penetration = { status: single.penetration, basis: single.basis, provenance: single.provenance };
  else {
    const by = (s: PenetrationStatus) => rows.filter(r => r.penetration === s);
    const filed = rows.filter(r => r.pick);
    const status: PenetrationStatus = by("penetrated").length ? "penetrated" : n && by("not_reached").length === n ? "not_reached" : "uncertain";
    penetration = { status, basis: n ? `${filed.length} of ${n} wells filed a ${f} top; by surface estimate ${by("penetrated").length - filed.length} more penetrated, ${by("not_reached").length} did not reach it and ${by("uncertain").length} are uncertain` : "no subject wells",
      provenance: { class: filed.length ? "measured" : by("penetrated").length ? "offset_analog" : "hypothesis", sources: filed.length ? [S.completions, S.wellbore] : [], note: "Per-well statuses aggregated over the subject's wells." } };
  }
  // Depths.
  const agg = (vals: { v: number; cls: "measured" | "offset_analog" }[], what: string): Maybe<number> => {
    const m = vals.filter(v => v.cls === "measured"), use = m.length ? m : vals;
    if (!use.length) return unknown(`No ${what} filed for the subject and no surface estimate.`);
    const cls = use[0].cls, xs = use.map(v => v.v);
    return known(Math.round(median(xs)), { class: cls, sources: cls === "measured" ? [S.completions, S.wellbore] : [S.completions, S.wellbore],
      note: xs.length > 1 ? `Median of ${xs.length} wells (${Math.round(Math.min(...xs))} to ${Math.round(Math.max(...xs))} ft).` : cls === "offset_analog" ? "From the robust local surface of offsets' filed tops; not a pick at the subject." : undefined });
  };
  const topTvdFt: Maybe<number> = single?.pick ? known(single.pick.depthFt, single.provenance) : subject.kind === "location" ? unknown("A location has no wellbore depth; see the subsea top.") : agg(rows.flatMap(r => (r.topFt ? [r.topFt] : [])), "top");
  let subseaTopFt: Maybe<number>;
  if (centre && subject.kind === "location") {
    const s = surfaceAt(ctx, f, centre.lat, centre.lng, null);
    subseaTopFt = s.value ? known(s.value.subseaFt, { ...s.value.provenance, note: `${s.value.provenance.note} ${uncertaintyNote(f, s.value.uncertainty)}` }) : unknown(s.reason);
  } else subseaTopFt = single?.subsea ? known(Math.round(single.subsea.v), single.subsea.cls === "measured" ? { ...single.provenance, note: `Filed elevation (${single.pick!.elevationFt} ft ${single.pick!.elevationDatum}) minus filed depth.${single.pick!.datumClass === "ground" ? " Ground-level elevation: too deep by the unrecorded rig-floor height." : ""}` } : single.provenance) : single ? unknown("No subsea top: no top filed with an elevation and no surface estimate.") : agg(rows.flatMap(r => (r.subsea ? [r.subsea] : [])), "subsea top");
  const bases = rows.filter(r => r.baseFt !== null && r.pick);
  const baseTvdFt: Maybe<number> = bases.length ? known(Math.round(median(bases.map(r => r.baseFt!))), { class: "measured", sources: [S.completions, S.wellbore], note: `Filed base pick${bases.length > 1 ? `s of ${bases.length} wells (median)` : ""}.` })
    : unknown("No base of the unit is filed; the next filed top below is not necessarily its base.");
  const th = bases.map(r => r.baseFt! - r.pick!.depthFt).filter(v => v > 0);
  const thicknessFt: Maybe<number> = th.length ? known(Math.round(median(th)), { class: "calculated", sources: [S.completions, S.wellbore], note: "Filed base minus filed top." }) : unknown("Thickness needs a filed top and base in the same well.");
  // Completion.
  const comps = rows.filter(r => r.completion).map(r => ({ r, c: r.completion! }));
  const done = comps.filter(x => x.c.status === "completed"), never = comps.filter(x => x.c.status === "never_completed");
  const cStatus: CompletionStatus = !comps.length || comps.every(x => x.c.status === "unknown") ? "unknown" : done.length && !never.length && done.length === comps.filter(x => x.c.status !== "unknown").length ? "completed" : done.length ? "partly_completed" : "never_completed";
  const completion: FormationAtSubject["completion"] = {
    status: cStatus,
    intervals: done.flatMap(x => x.c.intervals.map(i => ({ ...i, result: n > 1 ? `${x.r.w.api10}: ${i.result ?? "no test filed"}` : i.result }))).slice(0, 50),
    provenance: comps.length ? { class: "measured", sources: [S.completions, S.wellbore], note: comps.map(x => `${x.r.w.api10}: ${x.c.status} — ${x.c.basis}`).slice(0, 10).join("; ") } : null,
  };
  // Hydrocarbons: subject tests, offsets' tests, offset fields, published.
  const hydrocarbons: HydrocarbonIndication[] = [];
  for (const x of done) for (const p of x.c.perfs) if (p.oil || p.gas) hydrocarbons.push({ kind: "potential_test", where: { api10: x.r.w.api10 }, detail: `${p.result} (${p.fromFt}–${p.toFt} ft; ${p.source})`, provenance: { class: "measured", sources: [S.completions, S.wellbore] } });
  const offRows = ctx.offsets.map(w => ({ w, d: nearestSubjectMiles(ctx, w, centre) }));
  const offTests: HydrocarbonIndication[] = [];
  for (const { w, d } of offRows) {
    if (!w.picks.picks.some(p => p.formation === f)) continue;
    const c = completionOf(w, f);
    for (const p of c.perfs) if (p.oil || p.gas) offTests.push({ kind: "potential_test", where: { api10: w.api10, distanceMiles: d === null ? null : r1(d) }, detail: `${p.result} (${p.fromFt}–${p.toFt} ft; ${p.source})`, provenance: { class: "offset_analog", sources: [S.completions, S.wellbore], note: "Measured on an offset well, not the subject." } });
  }
  hydrocarbons.push(...offTests.sort((a, b) => (a.where.distanceMiles ?? 99) - (b.where.distanceMiles ?? 99)).slice(0, 10));
  // Offset fields producing from the formation.
  const fieldsSeen = new Map<string, { name: string; number: string; d: number | null }>();
  for (const { w, d } of [...offRows, ...ctx.subjects.map(w => ({ w, d: 0 as number | null }))]) {
    const nos = [...w.completions.map(c => c.fieldNo), ...(w.wellbore?.completions ?? []).map(c => c.fieldNo)].filter((x): x is string => !!x);
    for (const no of new Set(nos)) {
      const name = ctx.fieldNames.get(no) ?? null;
      if (!denotes(fieldFormation(name), f)) continue;
      const e = fieldsSeen.get(no);
      if (!e || (d !== null && (e.d === null || d < e.d))) fieldsSeen.set(no, { name: name!, number: no, d });
    }
  }
  const fieldRows = [...fieldsSeen.values()].sort((a, b) => (a.d ?? 99) - (b.d ?? 99) || a.number.localeCompare(b.number)).slice(0, 8);
  const fields = fieldRows.map(r => { const p = ctx.production.get(r.number) ?? null; return { name: r.name, number: r.number, cumulativeOilBbl: p?.cumulativeOilBbl ?? null, lastYearOilBbl: p?.annual.at(-1)?.oilBbl ?? null, distanceMiles: r.d === null ? null : r1(r.d) }; });
  const offsetProduction: FormationAtSubject["offsetProduction"] = fields.length
    ? known({ fields, summary: `${fields.length} field${fields.length > 1 ? "s" : ""} whose reservoir name denotes the ${f} ha${fields.length > 1 ? "ve" : "s"} completions in the subject or its offsets within ${ctx.offsetRadiusMiles} mi.` }, { class: "offset_analog", sources: [S.completions, S.production], note: "Field production is field-wide (TRRC annual report), not the subject's." })
    : unknown(`No field whose reservoir name denotes the ${f} among the completions of the subject and its offsets.`);
  for (const x of fields) hydrocarbons.push({ kind: "production", where: { field: x.name, distanceMiles: x.distanceMiles }, detail: `Field ${x.name}${x.number ? ` (${x.number})` : ""}${x.cumulativeOilBbl !== null ? `: cumulative oil ${x.cumulativeOilBbl.toLocaleString("en-US")} bbl` : ""}`, provenance: { class: "offset_analog", sources: [S.production] } });
  // Published: the DOE San Andres ROZ appraisal in Gaines County.
  if (f === "San Andres") for (const w of ctx.subjects.slice(0, 1)) {
    const fieldName = w.completions.find(c => c.fieldName)?.fieldName ?? null;
    const roz = sanAndresRozContext(countyName(w.county), fieldName);
    if (roz?.status === "assigned") { const dsc = describeRoz(roz, ctx.subjects.length > 1 ? "lease" : "well"); hydrocarbons.push({ kind: "published", where: { field: fieldName ?? undefined }, detail: `${dsc.summary} ${dsc.caveat}`, provenance: { class: "published_regional", sources: [{ dataset: "DOE NETL San Andres residual oil zone appraisal (Gaines County)", ref: rozCitation(roz), asOf: null }] } }); }
  }
  // Reservoir quality: core analyses of the subject, else published, else null.
  let reservoirQuality: FormationAtSubject["reservoirQuality"] = unknown(`No core analysis, log evaluation or published study of the ${f} at the subject is held. A log evaluation (evaluate_log_interval on an attached LAS) or a core analysis would measure it.`);
  // Every subject well with core analyses of the unit counts: one well is reported as before; several are pooled
  // (mean porosity and median permeability over all plugs) with each well's own figures in the summary.
  const cored = rows.map(r => ({ api10: r.w.api10, ca: coreAnalysesOf(r.w.api10) })).filter((x): x is { api10: string; ca: NonNullable<ReturnType<typeof coreAnalysesOf>> } => !!x.ca && (x.ca.formation === f || isWithin(x.ca.formation, f)));
  const perWellCore = (x: (typeof cored)[number]) => `${x.api10}: ${x.ca.samples.length} samples ${x.ca.topFt}–${x.ca.baseFt} ft, mean porosity ${x.ca.porosityMeanPct}%, median horizontal permeability ${x.ca.horizontalPermMedianMd ?? "n/a"} mD`;
  if (cored.length === 1) {
    const { api10, ca } = cored[0];
    reservoirQuality = known({ porosity: ca.porosityMeanPct / 100, permeabilityMd: ca.horizontalPermMedianMd, summary: `Core plugs of ${perWellCore({ api10, ca })}.` }, ca.provenance);
  } else if (cored.length > 1) {
    const plugs = cored.flatMap(x => x.ca.samples);
    const phi = Math.round((plugs.reduce((a, b) => a + b.porosityPct, 0) / plugs.length) * 10) / 10;
    const k = plugs.map(x => x.horizontalPermMd).filter((v): v is number => v !== null).sort((a, b) => a - b);
    const kMed = k.length ? k[Math.floor((k.length - 1) / 2)] : null;
    reservoirQuality = known({ porosity: phi / 100, permeabilityMd: kMed, summary: `Core plugs of ${cored.length} subject wells, ${plugs.length} samples pooled: mean porosity ${phi}%, median horizontal permeability ${kMed ?? "n/a"} mD. Per well — ${cored.map(perWellCore).join("; ")}.` },
      { ...cored[0].ca.provenance, note: `Core analyses of ${cored.length} wells (${cored.map(x => x.api10).join(", ")}), pooled without depth or facies weighting; the per-well figures show the spread.` });
  }
  const cores = rows.flatMap(r => coresOf(r.w.api10).filter(c => c.canonical === f || (c.canonical && isWithin(c.canonical, f))));
  // Structure (single well).
  let structure: FormationAtSubject["structure"];
  if (single?.residual) {
    const { r, p90, note } = single.residual;
    structure = known({ residualFt: Math.round(r), position: r > p90 ? "high" : r < -p90 ? "low" : "within_uncertainty", uncertaintyFt: p90 }, { class: "calculated", sources: [pickSource(ctx.store, single.pick!)], note: `Filed subsea minus the robust local surface of the offsets (subject left out), against the surface's P90 cross-validated error. ${note}` });
  } else if (single) structure = unknown(single.pick ? "No surface estimate or no measured uncertainty at the well." : "No top filed at the well, so no structural position.");
  else {
    const rs = rows.filter(r => r.residual);
    structure = unknown(rs.length ? `Per well: ${rs.filter(r => r.residual!.r > r.residual!.p90).length} high, ${rs.filter(r => r.residual!.r < -r.residual!.p90).length} low, ${rs.filter(r => Math.abs(r.residual!.r) <= r.residual!.p90).length} within uncertainty (of ${n}); a multi-well subject has no single position.` : "No subject well has a filed top and a surface estimate.");
  }
  // Continuity among offsets.
  let continuity: FormationAtSubject["continuity"];
  if (ctx.offsets.length) {
    const per = ctx.offsets.map(w => perWell(ctx, w, f));
    const withTop = per.filter(p => p.pick), pen = per.filter(p => p.penetration === "penetrated"), compl = per.filter(p => p.completion?.status === "completed");
    const ths = per.filter(p => p.pick && p.baseFt !== null).map(p => p.baseFt! - p.pick!.depthFt).filter(v => v > 0);
    const mean = ths.length ? ths.reduce((a, b) => a + b, 0) / ths.length : 0;
    const cv = ths.length >= 3 && mean > 0 ? r1(Math.sqrt(ths.reduce((a, b) => a + (b - mean) ** 2, 0) / ths.length) / mean) : null;
    continuity = known({ radiusMiles: ctx.offsetRadiusMiles, offsetsPenetrating: pen.length, offsetsWithTop: withTop.length, offsetsCompleted: compl.length, thicknessCv: cv,
      summary: `${withTop.length} of ${per.length} offsets with filed tops filed a ${f} top; ${pen.length} penetrated it (filed or by surface); ${compl.length} completed in it.${cv === null ? " Thickness variation needs three offsets with a filed top and base." : ` Thickness CV ${cv} from ${ths.length} offsets.`}` },
      { class: "offset_analog", sources: [S.completions, S.wellbore], note: "Offsets are wells with filed tops within the offset radius." });
  } else continuity = unknown("No offset well with filed tops within the offset radius.");
  // Depletion: field-level production history of offset fields producing from the formation.
  const dep = fields.filter(x => x.cumulativeOilBbl !== null);
  const depletion: FormationAtSubject["depletion"] = dep.length ? known({ summary: dep.map(x => `${x.name}: cumulative ${x.cumulativeOilBbl!.toLocaleString("en-US")} bbl${x.lastYearOilBbl !== null ? `, ${x.lastYearOilBbl.toLocaleString("en-US")} bbl in the last reported year` : ""}`).join("; "), cumulativeOilBbl: dep.reduce((a, b) => a + b.cumulativeOilBbl!, 0), declineNote: null }, { class: "offset_analog", sources: [S.production], note: "Field-wide production of fields producing from the formation; the subject's own share is not separated." })
    : unknown("No field production history for a field producing from this formation near the subject.");
  const remainingPotential = unknown("Remaining potential is given only by an engine with evidence-based inputs; the profile runs none, and proximity is not evidence.");
  // Hypotheses, each with the test that decides it.
  const hypotheses: FormationAtSubject["hypotheses"] = [];
  const produces = fields.length > 0 || offTests.length > 0;
  const iv = single?.pick ? intervalOf(single.w, f) : null;
  if ((penetration.status === "penetrated") && (cStatus === "never_completed" || cStatus === "partly_completed") && produces)
    hypotheses.push({ statement: `The ${f} may hold untested or bypassed pay in ${single ? "this well" : "the subject's uncompleted wells"}: it was penetrated but ${cStatus === "never_completed" ? "never" : "not everywhere"} completed, while offsets produce from it.`,
      tests: `Evaluate the ${f}${iv ? ` (${iv.topFt}–${iv.bottomFt ?? "?"} ft)` : ""} on the well's logs (find_scanned_logs, check_trrc_well_logs; evaluate_log_interval on a LAS): porosity and water saturation decide whether pay exists; a cased-hole saturation log or a test of the interval decides whether it flows.` });
  if (penetration.status === "uncertain" && rows.some(r => r.penetration === "uncertain" && r.topFt))
    hypotheses.push({ statement: `The well may have reached the ${f}.`, tests: `Compare the well's total depth and deepest logged depth with the ${f} top estimated at about ${Math.round(rows.find(r => r.topFt)!.topFt!.v)} ft (P90 error ${rows.find(r => r.p90 !== null)?.p90 ?? "?"} ft); a log through that depth, or the deviation survey and driller's TD in the well file, decides.` });
  if (structure.value && structure.value.position !== "within_uncertainty")
    hypotheses.push({ statement: `The well is structurally ${structure.value.position} on the ${f} by ${Math.abs(structure.value.residualFt)} ft relative to its offsets.`, tests: `Check the filed top against the log pick and the offsets' pick convention (reconcile_formation_picks); a log-confirmed ${structure.value.position} beyond ${structure.value.uncertaintyFt} ft is real, otherwise it is a pick or datum difference.` });
  for (const r of rows) if (r.pick?.agreement.status === "conflict")
    hypotheses.push({ statement: `Filings of ${r.w.api10} disagree on the ${f} top (${[r.pick.depthFt, ...r.pick.alternatives.map(a => a.depthFt)].join(", ")} ft).`, tests: "The log pick decides which filing is right; until then structure and thickness carry that spread." });
  for (const c of cores.slice(0, 3))
    hypotheses.push({ statement: `Core of the ${f} exists for ${c.api10} (${c.repository}, ${c.topFt}–${c.baseFt} ft${c.type ? `, ${c.type.toLowerCase()}` : ""}). ${((held: string[]) => held.length ? `The catalogue lists ${held.length > 1 ? `${held.slice(0, -1).join(", ")} and ${held.at(-1)}` : held[0]} at the repository; none of their values are held here.` : "The catalogue lists no analysis, thin sections or photographs for it.")([c.analysis && "a core analysis", c.thinSections && "thin sections", c.photos && "photographs"].filter((x): x is string => !!x))}`, tests: "A core analysis of that interval (porosity, permeability, saturations) would measure the rock; the catalogue record alone does not." });
  return { formation: f, penetration, topTvdFt, baseTvdFt, thicknessFt, subseaTopFt, completion, hydrocarbons, reservoirQuality, offsetProduction, structure, continuity, depletion, remainingPotential, hypotheses };
}

function nearestSubjectMiles(ctx: Context, w: WellData, centre: { lat: number; lng: number } | null): number | null {
  if (w.lat === null || w.lng === null) return null;
  const pts = [...(centre ? [centre] : []), ...ctx.subjects.filter(s => s.lat !== null).map(s => ({ lat: s.lat!, lng: s.lng! }))];
  return pts.length ? Math.min(...pts.map(p => milesBetween(p, { lat: w.lat!, lng: w.lng! }))) : null;
}

/**
 * profileSubject bound to a bulk store, in discovery stage 1's shape (ProfileSubject: subject → profile). The store
 * defaults to the server's (MINERALFLOW_BULK_DIR, the process-wide reader of live-adapters); null when none is
 * installed, so a caller reports "not wired" instead of failing every subject. Wiring, read at run time:
 *   `profile: formationProfiler()` in discoveryWiring().
 */
export function formationProfiler(store: BulkStore | undefined = bulkStore(), opts: ProfileOptions = {}): ((subject: Subject) => Promise<SubjectFormationProfile>) | null {
  return store ? subject => profileSubject(store, subject, opts) : null;
}
