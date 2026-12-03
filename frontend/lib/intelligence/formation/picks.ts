/**
 * Per-well formation picks from TRRC's bulk filings: one subsea top per canonical formation per well, with every
 * filing that named it, the rule that chose it, and the checks it failed. Nothing is dropped: a pick that
 * disagrees with another filing, with the well's own total depth, or with the surface its neighbours define is
 * kept and flagged.
 *
 * Inputs (all read-only, lib/geology/bulk/store.ts): the W-2/G-1 completion packets of the bulk daily files
 * (formation rows with TVD and MD, elevation and its datum code), the Full Wellbore (dbf900) filings
 * (formation depth as filed, elevation and datum), and the well's surface location.
 *
 * Subsea = filed elevation − filed depth (lib/geology/depth.ts). The depth reference is not filed; logging
 * convention is the rig floor (KB), so a ground-level (GL/GR) elevation puts the subsea value too deep by the
 * unrecorded rig height. The datum class is carried on every pick; nothing here guesses the rig height.
 *
 * Reconciliation rules (fixed, in this order; consistent with the Brain's reconcile_formation_picks, which takes
 * the shallowest non-base pick per well and compares conventions against a robust trend):
 *  R1 Within one filing, the pick of a canonical formation is its top: base picks, zero or negative depths and
 *     rows marked "not encountered" are not tops (the last are kept on the well as `notEncountered`). Names of
 *     the unit itself (exact or alias) outrank interpretive names (sub-units, field zones, "X (Y)" forms); among
 *     equals the shallowest wins.
 *  R2 Across filings, the reference filing is the one with a filed elevation, then a bulk completion packet
 *     (it states TVD) over a Full Wellbore filing (depth as filed), then approved over submitted, then the
 *     latest filed. Its pick is the well's pick.
 *  R3 The other filings' picks are compared with it by depth: all within AGREEMENT_TOLERANCE_FT (50 ft, the
 *     tolerance of the earlier bulk validation) is "consistent"; otherwise "conflict", and every distinct
 *     depth is kept as an alternative. A conflict is never resolved by looking at the neighbours (that would
 *     make the cross-validation of the surfaces circular); surface.ts reports each alternative's residual.
 *  R4 Only reference picks named as the unit itself (exact/alias, no sub-unit), with an elevation and a
 *     location, are surface control. The rest are kept, with the reason they are not control.
 */
import { gunzipSync } from "node:zlib";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { DepthReference } from "../../brain/contracts";
import type { BulkStore, WellLocation } from "../../geology/bulk/store";
import type { BulkCompletion } from "../../geology/discovery/trrc-bulk-completions";
import type { BulkWellbore } from "../../geology/bulk/full-wellbore";
import { datumOf, isGround, isRigFloor } from "../../geology/depth";
import { normaliseFormation, filingFlags, type FilingFlag, type MatchLevel } from "../../geology/formations";
import { nad27ToNad83, type DatumShiftFit } from "../../geology/regional/datum-shift";

export const AGREEMENT_TOLERANCE_FT = 50;
export type DatumClass = "ground" | "rig" | "unknown";
export const datumClassOf = (d: DepthReference): DatumClass => (isGround(d) ? "ground" : isRigFloor(d) ? "rig" : "unknown");

/** One formation row of one filing, normalised. */
export interface Observation {
  api10: string;
  formation: string;
  filedName: string;
  match: MatchLevel;
  subunit: string | null;
  flags: FilingFlag[];
  depthFt: number;
  mdFt: number | null;
  /** "tvd" when the filing states TVD (bulk completion packets); "as_filed" for Full Wellbore depths (reference and TVD/MD not stated). */
  depthKind: "tvd" | "as_filed";
  elevationFt: number | null;
  elevationDatum: DepthReference;
  dataset: "completions" | "wellbore";
  /** Filing identity: packet id or Full Wellbore filing date. */
  ref: string;
  filedOn: string | null;
  approved: boolean;
  encountered: boolean | null;
  /** Total depth of the well on that filing (TVD for packets, drilled depth for Full Wellbore). */
  tdFt: number | null;
  profile: string | null;
  spudOn: string | null;
}

export interface Alternative { depthFt: number; subseaFt: number | null; filedName: string; dataset: Observation["dataset"]; ref: string; filedOn: string | null }

export interface WellPick {
  api10: string;
  formation: string;
  filedName: string;
  match: MatchLevel;
  subunit: string | null;
  flags: FilingFlag[];
  depthFt: number;
  mdFt: number | null;
  depthKind: Observation["depthKind"];
  elevationFt: number | null;
  elevationDatum: DepthReference;
  datumClass: DatumClass;
  subseaFt: number | null;
  dataset: Observation["dataset"];
  ref: string;
  filedOn: string | null;
  lat: number | null;
  lng: number | null;
  locationSource: string | null;
  profile: string | null;
  /** Surface control (R4), or why not. */
  control: boolean;
  notControl: string | null;
  agreement: { status: "single" | "consistent" | "conflict"; filings: number; spreadFt: number; toleranceFt: number };
  alternatives: Alternative[];
  /** Filing checks that failed (reported, not excluded). */
  checks: string[];
}

export interface WellPicks {
  api10: string;
  location: { lat: number; lng: number; source: string } | null;
  tdFt: number | null;
  picks: WellPick[];
  /** Rows filed with a depth but marked "not encountered" (R1): kept, never a top. */
  notEncountered: { formation: string; filedName: string; depthFt: number; ref: string }[];
  filings: number;
}

const pos = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);
const elev = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) && v !== 0 ? v : null);

/** Every formation row of a well's filings, normalised (no row is skipped here; R1 applies later). */
export function observationsOf(api10: string, completions: BulkCompletion[], wellbore: BulkWellbore | null): Observation[] {
  const out: Observation[] = [];
  const add = (o: Omit<Observation, "formation" | "match" | "subunit" | "flags" | "filedName"> & { name: string; remark?: string | null }) => {
    const n = normaliseFormation(o.name);
    if (!n.canonical || !n.match || n.boundary === "base") return;
    const { name, remark, ...rest } = o;
    out.push({ ...rest, formation: n.canonical, filedName: name.trim(), match: n.match, subunit: n.subunit, flags: [...new Set([...n.flags, ...filingFlags(remark)])] });
  };
  for (const c of completions) {
    for (const f of c.formations ?? []) {
      const d = pos(f.tvdFt);
      if (d === null || !f.name?.trim()) continue;
      add({ api10, name: f.name, remark: f.remark, depthFt: d, mdFt: pos(f.mdFt), depthKind: "tvd", elevationFt: elev(c.elevationFt), elevationDatum: datumOf(c.elevationDatum),
        dataset: "completions", ref: `${c.form ?? "W-2"} packet ${c.packetId}`, filedOn: c.approvedOn ?? c.submittedOn ?? null, approved: c.status === "Approved", encountered: f.encountered,
        tdFt: pos(c.tvdFt), profile: c.wellboreProfile ?? null, spudOn: c.spudOn ?? null });
    }
  }
  if (wellbore) {
    const seen = new Set<string>();
    for (const f of wellbore.completions ?? []) {
      for (const x of f.formations ?? []) {
        const d = pos(x.depthFt);
        if (d === null || !x.name?.trim()) continue;
        seen.add(`${x.name.trim().toUpperCase()}|${d}`);
        add({ api10, name: x.name, depthFt: d, mdFt: null, depthKind: "as_filed", elevationFt: elev(f.elevationFt), elevationDatum: f.elevationDatum ?? "unknown",
          dataset: "wellbore", ref: `Full Wellbore filing of ${f.filedOn ?? f.date ?? "unknown date"}`, filedOn: f.filedOn ?? f.date ?? null, approved: true, encountered: null,
          tdFt: pos(wellbore.totalDepthFt), profile: null, spudOn: null });
      }
    }
    // Formation records not attached to a filing (no elevation known for them).
    for (const x of wellbore.formations ?? []) {
      const d = pos(x.depthFt);
      if (d === null || !x.name?.trim() || seen.has(`${x.name.trim().toUpperCase()}|${d}`)) continue;
      add({ api10, name: x.name, depthFt: d, mdFt: null, depthKind: "as_filed", elevationFt: null, elevationDatum: "unknown", dataset: "wellbore", ref: `Full Wellbore formation record of ${x.date ?? "unknown date"}`,
        filedOn: x.date ?? null, approved: true, encountered: null, tdFt: pos(wellbore.totalDepthFt), profile: null, spudOn: null });
    }
  }
  return out;
}

const rank = (m: MatchLevel) => (m === "interpretive" ? 1 : 0);
/** R2 order: elevation filed, completion packet over Full Wellbore, approved, latest. Negative when a comes first. */
export function filingOrder(a: Observation, b: Observation): number {
  return Number(b.elevationFt !== null) - Number(a.elevationFt !== null) || Number(b.dataset === "completions") - Number(a.dataset === "completions")
    || Number(b.approved) - Number(a.approved) || (b.filedOn ?? "").localeCompare(a.filedOn ?? "") || a.ref.localeCompare(b.ref);
}

/** R1–R4 on one well's observations. */
export function reconcileWell(api10: string, observations: Observation[], location: { lat: number; lng: number; source: string } | null): WellPicks {
  const notEncountered: WellPicks["notEncountered"] = [];
  const byFormation = new Map<string, Map<string, Observation>>();
  for (const o of observations) {
    if (o.encountered === false) { notEncountered.push({ formation: o.formation, filedName: o.filedName, depthFt: o.depthFt, ref: o.ref }); continue; }
    const filings = byFormation.get(o.formation) ?? new Map<string, Observation>();
    const key = `${o.dataset}|${o.ref}`, cur = filings.get(key);
    // R1: unit names over interpretive names, then the shallowest.
    if (!cur || rank(o.match) < rank(cur.match) || (rank(o.match) === rank(cur.match) && o.depthFt < cur.depthFt)) filings.set(key, o);
    byFormation.set(o.formation, filings);
  }
  const picks: WellPick[] = [];
  for (const [formation, filings] of byFormation) {
    const cands = [...filings.values()].sort(filingOrder);
    const ref = cands[0];
    const depths = cands.map(c => c.depthFt), spread = Math.max(...depths) - Math.min(...depths);
    const status = cands.length === 1 ? "single" : spread <= AGREEMENT_TOLERANCE_FT ? "consistent" : "conflict";
    const alternatives: Alternative[] = [];
    if (status === "conflict") for (const c of cands.slice(1)) {
      if (Math.abs(c.depthFt - ref.depthFt) <= AGREEMENT_TOLERANCE_FT || alternatives.some(a => Math.abs(a.depthFt - c.depthFt) <= AGREEMENT_TOLERANCE_FT)) continue;
      alternatives.push({ depthFt: c.depthFt, subseaFt: c.elevationFt === null ? null : c.elevationFt - c.depthFt, filedName: c.filedName, dataset: c.dataset, ref: c.ref, filedOn: c.filedOn });
    }
    const checks: string[] = [];
    if (ref.tdFt !== null && ref.depthFt > ref.tdFt) checks.push(`top ${ref.depthFt} ft is below the filed total depth ${ref.tdFt} ft`);
    if (ref.mdFt !== null && ref.mdFt < ref.depthFt - 1) checks.push(`MD ${ref.mdFt} ft is shallower than TVD ${ref.depthFt} ft`);
    const subseaFt = ref.elevationFt === null ? null : ref.elevationFt - ref.depthFt;
    const notControl = ref.match === "interpretive" ? `filed as "${ref.filedName}", an interpretive name (sub-unit, zone or local name), not the unit's own name`
      : ref.subunit ? `filed as a sub-unit (${ref.subunit})` : subseaFt === null ? "no elevation filed" : !location ? "well location unknown" : null;
    picks.push({ api10, formation, filedName: ref.filedName, match: ref.match, subunit: ref.subunit, flags: [...new Set(cands.flatMap(c => c.flags))], depthFt: ref.depthFt, mdFt: ref.mdFt, depthKind: ref.depthKind,
      elevationFt: ref.elevationFt, elevationDatum: ref.elevationDatum, datumClass: datumClassOf(ref.elevationDatum), subseaFt, dataset: ref.dataset, ref: ref.ref, filedOn: ref.filedOn,
      lat: location?.lat ?? null, lng: location?.lng ?? null, locationSource: location?.source ?? null, profile: cands.find(c => c.profile && c.profile !== "unknown")?.profile ?? null,
      control: notControl === null, notControl, agreement: { status, filings: cands.length, spreadFt: spread, toleranceFt: AGREEMENT_TOLERANCE_FT }, alternatives, checks });
  }
  picks.sort((a, b) => a.depthFt - b.depthFt || a.formation.localeCompare(b.formation));
  const tds = observations.map(o => o.tdFt).filter((v): v is number => v !== null);
  return { api10, location, tdFt: tds.length ? Math.max(...tds) : null, picks, notEncountered, filings: new Set(observations.map(o => `${o.dataset}|${o.ref}`)).size };
}

/**
 * Best surface location: TRRC's county well layer (NAD83), else the Full Wellbore new-location segment (WGS84),
 * else a filing's own NAD83/WGS84 coordinates, else a filing's NAD27 coordinates shifted to NAD83 with the store's
 * fitted datum shift (refused outside the fitted extent). The first three are the store's own order.
 */
export function bestLocation(layer: WellLocation | null, wellbore: BulkWellbore | null, completions: BulkCompletion[], shift: DatumShiftFit | null): { lat: number; lng: number; source: string } | null {
  if (layer) return { lat: layer.lat, lng: layer.lng, source: `TRRC well layer ${layer.source.file} (NAD83; ${layer.conversion})` };
  if (wellbore?.location) return { lat: wellbore.location.lat, lng: wellbore.location.lng, source: "TRRC Full Wellbore new-location segment (WGS84)" };
  const c = completions.find(x => x.lat != null && x.lng != null && (x.latLongDatum === "NAD83" || x.latLongDatum === "WGS84"));
  if (c) return { lat: c.lat!, lng: c.lng!, source: `TRRC ${c.form ?? "completion"} packet ${c.packetId} (${c.latLongDatum})` };
  const n27 = completions.find(x => x.lat != null && x.lng != null && x.latLongDatum === "NAD27");
  if (n27 && shift) {
    const p = nad27ToNad83(shift, n27.lng!, n27.lat!);
    if (p) return { lat: p[1], lng: p[0], source: `TRRC ${n27.form ?? "completion"} packet ${n27.packetId} (NAD27, shifted to NAD83 by the store's fitted datum shift, RMS ${shift.residualM.rms.toFixed(1)} m)` };
  }
  return null;
}

/** One well's picks from the bulk store. */
export async function wellPicks(store: BulkStore, api10: string): Promise<WellPicks> {
  const [completions, wellbore, layer] = await Promise.all([store.completions(api10), store.wellboreRecord(api10), store.locationRecord(api10)]);
  return reconcileWell(api10, observationsOf(api10, completions, wellbore), bestLocation(layer, wellbore, completions, store.manifest.datumShift));
}

/**
 * Every well of one county, read straight from the store's county files (for statewide scripts; the store's
 * per-well API is for investigations). Yields wells that filed at least one recognised top.
 */
export function* countyWellPicks(dir: string, county: string, shift: DatumShiftFit | null): Generator<WellPicks> {
  const read = <T extends { api10: string }>(kind: string) => {
    const m = new Map<string, T[]>(), p = path.join(dir, kind, `${county}.ndjson.gz`);
    if (existsSync(p)) for (const line of gunzipSync(readFileSync(p)).toString("utf8").split("\n")) { if (!line) continue; const r = JSON.parse(line) as T; const l = m.get(r.api10); if (l) l.push(r); else m.set(r.api10, [r]); }
    return m;
  };
  const comps = read<BulkCompletion>("completions"), wbs = read<BulkWellbore>("wellbore"), locs = read<WellLocation>("locations");
  for (const api10 of [...new Set([...comps.keys(), ...wbs.keys()])].sort()) {
    const c = comps.get(api10) ?? [], w = wbs.get(api10)?.[0] ?? null;
    const obs = observationsOf(api10, c, w);
    if (!obs.length) continue;
    yield reconcileWell(api10, obs, bestLocation(locs.get(api10)?.[0] ?? null, w, c, shift));
  }
}

/** Base picks ("BASE …") a well filed, per canonical unit: the shallowest per filing, the reference filing's value (R2 order). */
export function basePicksOf(completions: BulkCompletion[], wellbore: BulkWellbore | null): { formation: string; depthFt: number; ref: string; filedName: string }[] {
  const rows: { formation: string; depthFt: number; ref: string; filedName: string; elev: boolean; packet: boolean; date: string }[] = [];
  const add = (name: string, depth: number | null | undefined, ref: string, elev: boolean, packet: boolean, date: string | null) => {
    const d = pos(depth), n = normaliseFormation(name);
    if (d !== null && n.canonical && n.boundary === "base") rows.push({ formation: n.canonical, depthFt: d, ref, filedName: name.trim(), elev, packet, date: date ?? "" });
  };
  for (const c of completions) for (const f of c.formations ?? []) if (f.encountered !== false) add(f.name ?? "", f.tvdFt, `${c.form ?? "W-2"} packet ${c.packetId}`, elev(c.elevationFt) !== null, true, c.approvedOn ?? c.submittedOn);
  for (const f of wellbore?.completions ?? []) for (const x of f.formations ?? []) add(x.name ?? "", x.depthFt, `Full Wellbore filing of ${f.filedOn ?? f.date ?? "unknown date"}`, elev(f.elevationFt) !== null, false, f.filedOn ?? f.date);
  const best = new Map<string, (typeof rows)[number]>();
  for (const r of rows.sort((a, b) => Number(b.elev) - Number(a.elev) || Number(b.packet) - Number(a.packet) || b.date.localeCompare(a.date) || a.depthFt - b.depthFt)) if (!best.has(r.formation)) best.set(r.formation, r);
  return [...best.values()].map(({ formation, depthFt, ref, filedName }) => ({ formation, depthFt, ref, filedName }));
}
