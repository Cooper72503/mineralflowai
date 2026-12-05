/**
 * Campaign stage 0: candidates, deterministic and free, from MineralFlow's TRRC bulk store.
 *
 * One generator per opportunity type. Each candidate records `screeningBasis`: the rule it met and the inputs, with
 * their sources. Nothing here queries TRRC's public query apps (webapps*.rrc.texas.gov), nothing is downloaded, and no
 * model is called. An uncompleted formation is a question, not a resource: stage 0 only finds candidates; stage 1
 * classifies them rock first.
 *
 *  - bypassed pay, untested formation, plugged redevelopment: the well penetrated the formation (a filed top; or total
 *    depth below a mapped surface by more than its P90 error, when surfaces are wired), never completed in it, and the
 *    formation produces within the radius (offset completions or filed tests in it, fields named for it).
 *    The type follows the wellbore: plugged → plugged redevelopment; open and completed in another formation →
 *    bypassed pay; otherwise untested formation.
 *  - reservoir extension: such a penetration outside the outline (convex hull) of a cluster of wells completed in the
 *    formation, within the radius of the cluster.
 *  - infill: locations inside such a cluster farther from every completion in the formation than twice the cluster's
 *    median well spacing (at least half a mile). Locations, not wells.
 *  - secondary or tertiary recovery: oil fields with large cumulative production and a mature output, from the Oil
 *    Annual Report field tables; published CO2-miscible criteria are listed as the next test, never as a pass.
 *  - residual oil zone: fields a published ROZ study names (lib/geology/san-andres-roz.ts: Gaines County only).
 *  - marginal optimization: oil fields whose report-year output per producing well is low. Lease and well production
 *    are not in the bulk store, so the screen says which wells it cannot name rather than asking TRRC.
 *
 * Age, wellbore status and proximity find candidates; they never rank them (ranking is stage 1's rock-first order).
 */
import type { CampaignArea, CampaignSpec, OpportunityType, Subject } from "../contracts";
import { OPPORTUNITY_TYPES } from "../contracts";
import { co2Screening } from "../../engineering/eor";
import { normDistrict, normFieldName, type BulkFieldProduction } from "../../geology/bulk/fields";
import { rozCitation, sanAndresRozContext } from "../../geology/san-andres-roz";
import { isWithin } from "../../geology/formations";
import { readCountyFacts, readFieldTables, type FieldTables, type StoreRef, type WellFacts, type WellTop } from "./area";
import { fieldFormation, keyMatches, within, type FormationKey } from "./formation-key";
import { areaBox, boxesTouch, clusters, convexHull, expandBox, Grid, inConvex, inPolygon, milesBetween, PlaneIndex, projector, round, type Pt } from "./geo";
import { LIMITS } from "./parse";
import { yieldToEventLoop } from "../cooperative";
import { countiesInDistrict, countyByFips, countyByName, isFieldLevel, OPPORTUNITY_LABEL } from "./vocab";

/** Development activities, named as lib/engineering/development-cost.ts names them. */
export type Activity = "recompletion" | "workover" | "reentry_plugged" | "new_vertical" | "new_horizontal";

/** Screening thresholds, stated with every candidate they admit. */
export const SCREEN = {
  largeCumulativeBbl: 1_000_000,
  /** Report-year oil at most this share of cumulative: the field has produced the bulk of its recorded oil. */
  matureShare: 0.02,
  marginalBopdPerWell: 10,
  clusterLinkMiles: 1,
  extensionMinWells: 3,
  extensionMinStepMiles: 0.25,
  infillMinWells: 4,
  infillMinGapMiles: 0.5,
  infillGridMiles: 0.1,
  infillMaxPerCluster: 5,
  fieldFootprintMiles: 1,
  profilingCeiling: { perCandidate: 8, min: 200, max: 800 },
  /** Wells held in memory for one screen (RRC district 7B with its neighbours is about 250,000 wells, 0.9 GB). */
  maxWellsRead: 300_000,
} as const;

export type HydrocarbonEvidence = "test" | "completion" | "field_record" | "field_table" | "published";
export interface Stage0Candidate {
  id: string; subject: Subject; opportunityType: OpportunityType;
  formation: string | null; formationAsFiled: boolean;
  screeningBasis: string[];
  /** Qualifications of the screen itself (an as-filed formation name, a mapped rather than filed top). */
  cautions: string[];
  /** Facts stage 0 found that weigh against the opportunity; a candidate with any is never a supported opportunity. */
  against: string[];
  activity: Activity | null;
  /** The strongest hydrocarbon evidence stage 0 saw; used only to choose which hits are profiled when there are too many, never to rank. */
  hydrocarbonEvidence: HydrocarbonEvidence | null;
  wellbore?: { plugged: boolean; tdFt: number | null; topFt: number | null; elevationFt: number | null; horizontal: boolean };
  location?: Pt;
}
export interface Stage0Result {
  version: "discovery-stage0-v1";
  area: string;
  counties: { screened: string[]; offsetsOnly: string[] };
  radiusMiles: number;
  /** Raw hits per type, before one candidate per subject and formation is kept. */
  hits: Record<OpportunityType, number>;
  candidates: Stage0Candidate[];
  /** Hits not profiled because of the profiling ceiling. */
  beyondCeiling: number;
  examined: Record<string, number>;
  limitations: string[];
  datasets: { name: string; asOf: string | null }[];
  runtimeMs: number;
}
export interface SurfaceAt { subseaFt: number; p90Ft: number; n: number; method: string }
export interface Stage0Options {
  store: StoreRef;
  /** A formation-top surface (WS-G), when wired: subsea top and its P90 cross-validation error at a point. */
  surface?: ((formation: string, lat: number, lng: number) => SurfaceAt | null) | null;
  /** Profiling ceiling (default: 8 × the candidate limit, between 200 and 800). */
  ceiling?: number;
  now?: () => number;
}

interface Producer extends Pt { api10: string; key: string; how: "perforations" | "field of record"; oil: boolean; gas: boolean; test: string | null; horizontal: boolean; fieldNo: string | null; fieldName: string | null; source: string }
type Box = [number, number, number, number];
const fmtApi = (a: string) => a.replace(/^42(\d{3})(\d{5})$/, "42-$1-$2");
const ft = (n: number) => `${Math.round(n).toLocaleString("en-US")} ft`;
const bbl = (n: number) => `${Math.round(n).toLocaleString("en-US")} bbl`;
const mi = (d: number) => `${round(d)} mi`;
const countyName = (fips: string) => countyByFips(fips)?.name ?? `county ${fips}`;

/** Where a formation lies in a well: its filed top to the next deeper top of another unit, or total depth. */
function intervalOf(w: WellFacts, t: WellTop): [number, number, string] {
  const below = w.tops.find(x => x.depthFt !== null && x.depthFt > t.depthFt! && !within(x, t));
  return [t.depthFt!, below?.depthFt ?? w.tdFt ?? Infinity, below ? `the next deeper filed top (${below.label}, ${ft(below.depthFt!)})` : w.tdFt ? `total depth (${ft(w.tdFt)})` : "an unrecorded total depth"];
}

type Completion = { status: "completed" | "never_completed" | "unknown"; detail: string };
function completionIn(w: WellFacts, t: WellTop): Completion {
  const byField = w.fields.find(f => f.formation && (within(f.formation, t) || within(t, f.formation)));
  if (byField) return { status: "completed", detail: `completed in it (field of record ${byField.fieldName}, ${byField.source})` };
  if (t.depthFt === null) return { status: "unknown", detail: "the top was filed without a depth" };
  const vertical = w.perforations.filter(p => !p.horizontal);
  if (!w.horizontal) {
    const [top, base, baseText] = intervalOf(w, t);
    const hit = vertical.find(p => p.fromFt < base && p.toFt > top);
    if (hit) return { status: "completed", detail: `perforated ${ft(hit.fromFt)}–${ft(hit.toFt)} (${hit.source})` };
    if (vertical.length) {
      const intervals = [...new Map(vertical.map(p => [`${p.fromFt}-${p.toFt}`, p])).values()];
      const list = intervals.slice(0, 4).map(p => `${p.fromFt.toLocaleString("en-US")}–${p.toFt.toLocaleString("en-US")} ft`).join(", ");
      return { status: "never_completed", detail: `${intervals.length} perforated interval${intervals.length > 1 ? "s" : ""} on file (${list}${intervals.length > 4 ? ", …" : ""}), none between its top (${ft(top)}) and ${baseText}` };
    }
  }
  const keyed = w.fields.filter(f => f.formation);
  if (keyed.length) return { status: "never_completed", detail: `its completion filings name other formations only (${[...new Set(keyed.map(f => f.fieldName))].join("; ")})` };
  if (w.completionFilings === 0 && !w.perforations.length) return { status: "never_completed", detail: "no completion is filed for this wellbore" };
  return { status: "unknown", detail: w.horizontal ? "horizontal wellbore: filed depths are measured along the lateral, so perforations cannot be placed against vertical tops" : "completion filings without recorded perforations: where it was completed is not on file" };
}

/** Run every requested generator over the spec's area. */
export async function runStage0(spec: CampaignSpec, o: Stage0Options): Promise<Stage0Result> {
  const now = o.now ?? Date.now, t0 = now();
  const R = spec.radiusMiles ?? LIMITS.radiusMiles.default;
  const types = new Set(spec.opportunityTypes);
  const wellTypes = spec.opportunityTypes.filter(t => !isFieldLevel(t));
  const limitations: string[] = [], examined: Record<string, number> = {};
  const count = (k: string, n = 1) => { examined[k] = (examined[k] ?? 0) + n; };
  const hits = Object.fromEntries(OPPORTUNITY_TYPES.map(t => [t, 0])) as Record<OpportunityType, number>;
  const out: Stage0Candidate[] = [];
  const manifest = o.store.manifest;
  const extentOf = (c: string) => manifest.counties[c]?.extent ?? null;
  const unionBox = (cs: string[]): Box | null => { const es = cs.map(extentOf).filter((e): e is Box => !!e); return es.length ? [Math.min(...es.map(e => e[0])), Math.min(...es.map(e => e[1])), Math.max(...es.map(e => e[2])), Math.max(...es.map(e => e[3]))] : null; };
  let tables: FieldTables | null = null;
  const fieldTables = () => (tables ??= readFieldTables(o.store));

  // ── area ──
  const a: CampaignArea = spec.area;
  let subjectCounties: string[] = [], box: Box | null = null, label = "";
  let inArea: (w: WellFacts) => boolean = () => false;
  let fieldNumbers: Set<string> | null = null;
  if (a.kind === "county") {
    subjectCounties = a.counties.map(c => countyByName(c)?.fips).filter((x): x is string => !!x);
    const set = new Set(subjectCounties); inArea = w => set.has(w.county);
    box = unionBox(subjectCounties); label = `${subjectCounties.map(countyName).join(", ")} ${subjectCounties.length > 1 ? "counties" : "County"}`;
  } else if (a.kind === "district") {
    const ds = new Set(a.districts.map(normDistrict));
    subjectCounties = a.districts.flatMap(d => countiesInDistrict(d).map(c => c.fips));
    inArea = w => ds.has(normDistrict(w.district ?? countyByFips(w.county)?.district ?? ""));
    box = unionBox(subjectCounties); label = `RRC district${ds.size > 1 ? "s" : ""} ${[...ds].join(", ")}`;
    limitations.push("District membership is the well's filed lease district, else its county's district (TRRC's county–district list).");
  } else if (a.kind === "field") {
    const t = fieldTables();
    const resolved = new Map<string, string>();
    for (const f of a.fields) {
      const byNo = f.number ? t.names.filter(n => n.number === f.number) : [];
      const byName = byNo.length ? byNo : t.names.filter(n => n.name === normFieldName(f.name));
      if (!byName.length) limitations.push(`No TRRC field is named ${f.name}${f.number ? ` (${f.number})` : ""}; it was not screened.`);
      for (const n of byName) resolved.set(n.number, n.name);
    }
    fieldNumbers = new Set(resolved.keys());
    const cs = new Set<string>();
    for (const no of fieldNumbers) { for (const c of Object.keys(t.index[no]?.counties ?? {})) cs.add(c); const n = t.names.find(x => x.number === no); if (n && n.county !== "000") cs.add(n.county); }
    subjectCounties = [...cs]; box = unionBox(subjectCounties);
    label = [...resolved.values()].join("; ") + (resolved.size > 1 ? " fields" : " field");
  } else if (a.kind === "circle" || a.kind === "polygon") {
    box = areaBox(a);
    subjectCounties = Object.keys(manifest.counties).filter(c => { const e = extentOf(c); return !!e && boxesTouch(e, box!); });
    inArea = w => w.lat !== null && w.lng !== null && (a.kind === "circle" ? milesBetween(a, { lat: w.lat, lng: w.lng }) <= a.radiusMiles : inPolygon({ lat: w.lat, lng: w.lng }, a.ring));
    label = a.kind === "circle" ? `${a.radiusMiles} mile circle around ${a.lat.toFixed(4)}, ${a.lng.toFixed(4)}` : `drawn polygon of ${a.ring.length} points`;
  } else {
    label = "statewide";
  }

  // ── wells (only when a well-level type, or a drawn area's field list, needs them) ──
  const needWells = wellTypes.length > 0 || ((a.kind === "circle" || a.kind === "polygon") && spec.opportunityTypes.some(isFieldLevel));
  const facts: WellFacts[] = [];
  let offsetCounties: string[] = [];
  if (needWells && a.kind !== "statewide") {
    const near = box ? expandBox(box, R + (a.kind === "field" ? SCREEN.fieldFootprintMiles : 0)) : null;
    offsetCounties = near ? Object.keys(manifest.counties).filter(c => !subjectCounties.includes(c) && extentOf(c) && boxesTouch(extentOf(c)!, near)) : [];
    for (const c of [...subjectCounties, ...offsetCounties]) {
      await yieldToEventLoop();
      facts.push(...readCountyFacts(o.store, c));
      if (facts.length > SCREEN.maxWellsRead) throw Error(`The area and its ${R}-mile offset margin hold more than ${SCREEN.maxWellsRead.toLocaleString("en-US")} wells, more than one screen reads at a time. Narrow the area (fewer counties, a field, or a drawn area) or name a formation.`);
    }
    count("wells read", facts.length);
  }
  if (a.kind === "field" && fieldNumbers) {
    const foot = new Grid<Pt>(SCREEN.fieldFootprintMiles);
    for (const w of facts) if (w.lat !== null && w.lng !== null && w.fields.some(f => fieldNumbers!.has(f.fieldNo))) foot.add({ lat: w.lat, lng: w.lng });
    inArea = w => w.lat !== null && w.lng !== null && foot.near({ lat: w.lat, lng: w.lng }, SCREEN.fieldFootprintMiles).length > 0;
    limitations.push(`A field's area is within ${SCREEN.fieldFootprintMiles} mile of its wells that filed completion packets (2020 onward); older wells of the field are found only by that proximity.`);
  }
  const located = facts.filter(w => w.lat !== null && w.lng !== null) as (WellFacts & Pt)[];
  const subjects = located.filter(inArea);
  count("wells in area", subjects.length);
  // A drawn area holds only located wells; a county, district or field area can name wells it cannot place.
  if (a.kind === "county" || a.kind === "district") {
    const unplaced = facts.filter(w => (w.lat === null || w.lng === null) && inArea(w)).length;
    count("wells in area without a location (not screened)", unplaced);
    if (unplaced) limitations.push(`${unplaced} well${unplaced > 1 ? "s" : ""} in the area have no location in the store and were not screened.`);
  }

  // ── producers: wells completed in each formation, with the hydrocarbon they produced ──
  const wantOil = spec.hydrocarbon !== "gas", wantGas = spec.hydrocarbon !== "oil";
  const production = new Map<string, BulkFieldProduction>();
  if (wellTypes.length || spec.opportunityTypes.some(isFieldLevel)) for (const p of fieldTables().production) if (p.fieldNo) production.set(p.fieldNo, p);
  const producers = new Map<string, Grid<Producer>>(), byKey = new Map<string, Producer[]>();
  const addProducer = (p: Producer) => {
    if (spec.conventional && p.horizontal) return;
    if (!((wantOil && p.oil) || (wantGas && p.gas))) return;
    let g = producers.get(p.key); if (!g) { g = new Grid<Producer>(1); producers.set(p.key, g); byKey.set(p.key, []); }
    g.add(p); byKey.get(p.key)!.push(p);
  };
  for (const w of located) {
    await yieldToEventLoop();
    for (const t of w.tops) {
      if (t.depthFt === null || w.horizontal) continue;
      const [top, base] = intervalOf(w, t);
      const perfs = w.perforations.filter(p => !p.horizontal && p.fromFt < base && p.toFt > top);
      if (perfs.length) addProducer({ lat: w.lat, lng: w.lng, api10: w.api10, key: t.key, how: "perforations", oil: perfs.some(p => p.wellType === "oil"), gas: perfs.some(p => p.wellType === "gas"), test: null, horizontal: false, fieldNo: null, fieldName: null, source: perfs[0].source });
    }
    for (const f of w.fields) {
      if (!f.formation || f.injection) continue;
      const oil = f.form === "W-2" || (f.test?.oilBopd ?? 0) > 0, gas = f.form === "G-1" || (f.test?.gasMcfd ?? 0) > 0;
      const recovered = f.test && (((f.test.oilBopd ?? 0) > 0 && wantOil) || ((f.test.gasMcfd ?? 0) > 0 && wantGas))
        ? `${f.test.oilBopd ? `${f.test.oilBopd} bbl/d oil` : ""}${f.test.oilBopd && f.test.gasMcfd ? ", " : ""}${f.test.gasMcfd ? `${f.test.gasMcfd} Mcf gas` : ""} on ${f.test.testedOn ?? "an unrecorded date"}` : null;
      addProducer({ lat: w.lat, lng: w.lng, api10: w.api10, key: f.formation.key, how: "field of record", oil, gas, test: recovered, horizontal: f.horizontal, fieldNo: f.fieldNo || null, fieldName: f.fieldName, source: f.source });
    }
  }

  /** The producer grids of a formation key's related units, in the producers' order (fixed once they are read). */
  const related = new Map<string, Map<string | null, Grid<Producer>[]>>();
  const relatedGrids = (key: FormationKey) => {
    let byCanonical = related.get(key.key);
    if (!byCanonical) related.set(key.key, (byCanonical = new Map()));
    let gs = byCanonical.get(key.canonical);
    if (!gs) {
      gs = [];
      for (const [k, g] of producers) { const ref = { key: k, canonical: isCanonical(k) ? k : null }; if (within(ref, key) || within(key, ref)) gs.push(g); }
      byCanonical.set(key.canonical, gs);
    }
    return gs;
  };
  /** Hydrocarbon evidence in a formation within R of a point, excluding one well. */
  const evidenceNear = (key: FormationKey, at: Pt, exclude: string | null) => {
    const found: { p: Producer; d: number }[] = [];
    // Completions in the formation or in a unit inside it (a member, a bench), or in the unit it lies inside.
    for (const g of relatedGrids(key)) for (const x of g.near(at, R)) if (x.p.api10 !== exclude) found.push(x);
    found.sort((a, b) => a.d - b.d);
    const wells = new Map<string, { p: Producer; d: number }>();
    for (const x of found) if (!wells.has(x.p.api10) || (x.p.test && !wells.get(x.p.api10)!.p.test)) wells.set(x.p.api10, x);
    const list = [...wells.values()].sort((a, b) => a.d - b.d);
    const tested = list.filter(x => x.p.test);
    const fields = new Map<string, BulkFieldProduction>();
    for (const x of found) if (x.p.fieldNo && production.has(x.p.fieldNo)) fields.set(x.p.fieldNo, production.get(x.p.fieldNo)!);
    return { list, tested, fields: [...fields.values()] };
  };
  const evidenceLines = (key: FormationKey, ev: ReturnType<typeof evidenceNear>): string[] => {
    const lines: string[] = [];
    const n = ev.list[0];
    lines.push(`${key.label} is completed in ${ev.list.length} offset well${ev.list.length > 1 ? "s" : ""} within ${R} mi (nearest ${fmtApi(n.p.api10)} at ${mi(n.d)}, by ${n.p.how}: ${n.p.source}).`);
    if (ev.tested.length) { const t = ev.tested[0]; lines.push(`${ev.tested.length} offset test${ev.tested.length > 1 ? "s" : ""} in it recovered hydrocarbons (nearest ${fmtApi(t.p.api10)} at ${mi(t.d)}: ${t.p.test}; ${t.p.source}).`); }
    for (const f of ev.fields.slice(0, 3)) lines.push(`Field ${f.fieldName} (${f.fieldNo}), named for it: cumulative oil ${f.cumulativeOilBbl !== null ? bbl(f.cumulativeOilBbl) : "not reported"}, report year ${f.asOf} oil ${f.annual.at(-1)?.oilBbl != null ? bbl(f.annual.at(-1)!.oilBbl!) : "not reported"} (${f.source.dataset}, ${f.source.file}).`);
    return lines;
  };
  const strength = (ev: ReturnType<typeof evidenceNear>): HydrocarbonEvidence => ev.tested.length ? "test" : ev.list.some(x => x.p.how === "perforations") ? "completion" : "field_record";

  // ── well-level generators ──
  const statusFilter = (() => {
    const held = spec.wellStatuses.filter(s => s === "plugged" || s === "dry"), notHeld = spec.wellStatuses.filter(s => s !== "plugged" && s !== "dry");
    if (notHeld.length) limitations.push(`Well status in the bulk store is plugged or not plugged; ${notHeld.map(s => s.replace("_", "-")).join(", ")} ${notHeld.length > 1 ? "are" : "is"} not held, so the status filter was not applied.`);
    if (!held.length || notHeld.length) return (_: WellFacts) => true;
    return (w: WellFacts) => (held.includes("plugged") && w.plugged) || (held.includes("dry") && w.plugged && w.completionFilings === 0 && !w.perforations.length);
  })();
  if (spec.wellStatuses.includes("dry")) limitations.push("A dry hole is read as a plugged wellbore with no completion filed (an inference from the Full Wellbore file).");

  type Hull = { hull: [number, number][]; proj: ReturnType<typeof projector>; members: Producer[] };
  const hullCache = new Map<string, Map<string, Hull>>();
  /** Clusters of wells completed in a formation, each with its outline; keyed by member API. */
  const hullsOf = (key: string): Map<string, Hull> => {
    let m = hullCache.get(key);
    if (m) return m;
    m = new Map();
    const unique = [...new Map((byKey.get(key) ?? []).map(p => [p.api10, p])).values()];
    for (const c of clusters(unique, SCREEN.clusterLinkMiles)) {
      if (c.length < SCREEN.extensionMinWells) continue;
      const proj = projector(c[0]);
      const h: Hull = { hull: convexHull(c.map(p => proj.to(p))), proj, members: c };
      for (const p of c) m.set(p.api10, h);
    }
    hullCache.set(key, m);
    return m;
  };

  let nearest: Grid<WellFacts & Pt> | null = null;
  const seen = new Map<string, Stage0Candidate>();
  const push = (c: Stage0Candidate, also?: string) => {
    hits[c.opportunityType]++;
    const k = `${c.subject.kind === "well" ? c.subject.api10 : c.subject.kind === "field" ? `field:${c.subject.fieldNumber ?? c.subject.fieldName}` : c.id}|${c.formation ?? ""}`;
    const o = seen.get(k);
    if (o) { if (also && !o.screeningBasis.includes(also)) o.screeningBasis.push(also); return; }
    if (also) c.screeningBasis.push(also);
    seen.set(k, c); out.push(c);
  };

  if (wellTypes.some(t => t !== "infill")) {
    const surfaceUsed = !!o.surface && spec.formations.length > 0;
    if (!surfaceUsed) limitations.push("Penetration is read from filed formation tops (TRRC Full Wellbore and W-2/G-1 packets); total depth against a mapped formation surface was not used" + (o.surface ? " (no formation was named)." : " (formation surfaces are not wired on this deployment)."));
    for (const w of subjects) {
      await yieldToEventLoop();
      if (!statusFilter(w)) { count("wells outside the status filter"); continue; }
      if (spec.conventional && w.horizontal) { count("horizontal wellbores (conventional screen)"); continue; }
      const tops: WellTop[] = w.tops.filter(t => keyMatches(t, spec.formations));
      // Total depth below a mapped surface by more than its P90 error, for named formations without a filed top.
      if (surfaceUsed && w.tdFt && w.elevationFt) for (const f of spec.formations) {
        if (w.tops.some(t => keyMatches(t, [f]))) continue;
        const s = o.surface!(f, w.lat, w.lng);
        if (!s) continue;
        const depth = w.elevationFt - s.subseaFt;
        if (w.tdFt - depth > s.p90Ft) tops.push({ key: f, label: f, canonical: f, asFiled: false, disposal: false, depthFt: Math.round(depth), filed: f, source: `total depth ${ft(w.tdFt)} is ${ft(w.tdFt - depth)} below the mapped ${f} top (${ft(depth)} from elevation ${ft(w.elevationFt)} ${w.elevationDatum ?? ""} and surface subsea ${ft(s.subseaFt)}; P90 error ${ft(s.p90Ft)}, ${s.n} wells, ${s.method})` });
      }
      const completedElsewhere = w.perforations.length > 0 || w.fields.some(f => f.formation);
      for (const t of tops) {
        count("formation penetrations examined");
        if (t.depthFt === null) { count("penetrations without a filed depth"); continue; }
        const c = completionIn(w, t);
        if (c.status !== "never_completed") { count(c.status === "completed" ? "penetrations completed" : "penetrations with completion intervals not on file"); continue; }
        const ev = evidenceNear(t, w, w.api10);
        if (!ev.list.length) { count("never completed, no production in the formation within the radius"); continue; }
        // The type follows the wellbore; the extension rule applies outside a producing cluster's outline.
        const hulls = hullsOf(t.key), nearHull = hulls.get(ev.list[0].p.api10);
        const outside = !!nearHull && !inConvex(nearHull.hull, nearHull.proj.to(w)) && ev.list[0].d >= SCREEN.extensionMinStepMiles;
        const plugged = w.plugged;
        const kind: OpportunityType | null =
          types.has("reservoir_extension") && outside ? "reservoir_extension"
            : types.has("plugged_redevelopment") && plugged ? "plugged_redevelopment"
              : types.has("bypassed_pay") && !plugged && completedElsewhere ? "bypassed_pay"
                : types.has("untested_formation") ? "untested_formation" : null;
        if (!kind) { count("penetrations whose wellbore state matches no requested type"); continue; }
        const basis = [
          `${fmtApi(w.api10)}, ${countyName(w.county)} County: ${plugged ? `wellbore plugged (TRRC Full Wellbore plugging record${w.plugDate ? ` dated ${w.plugDate}` : ""})` : "wellbore not plugged in TRRC's Full Wellbore file"}; total depth ${w.tdFt ? ft(w.tdFt) : "not recorded"}.`,
          `Penetrated ${t.label}${t.asFiled ? " (formation name as filed; not in the canonical dictionary)" : ""}: ${t.source.startsWith("total depth") ? t.source : `filed top ${ft(t.depthFt)} (${t.source})`}.`,
          `Never completed in it: ${c.detail}.`,
          ...evidenceLines(t, ev),
          kind === "reservoir_extension" ? `Extension rule: outside the outline of ${nearHull!.members.length} wells completed in ${t.label} (clusters linked within ${SCREEN.clusterLinkMiles} mi), ${mi(ev.list[0].d)} from the nearest.`
            : `${OPPORTUNITY_LABEL[kind]} rule: ${kind === "plugged_redevelopment" ? "plugged wellbore" : kind === "bypassed_pay" ? "open wellbore completed in another formation" : "the well never tested this formation"}; formation penetrated, never completed, and completed in offsets within ${R} mi.`,
        ];
        const cautions: string[] = [], against: string[] = [];
        if (t.asFiled) cautions.push("The formation is identified by its filed name only; correlation to offsets rests on the same name being filed.");
        if (t.source.startsWith("total depth")) cautions.push("Penetration rests on a mapped surface, not a filed top.");
        if (t.disposal) { count("candidates whose filing remarks the formation a disposal or injection zone"); against.push(`A filing for this well lists ${t.label} with a disposal or injection remark: the formation takes injected water near this well, which weighs on whether it holds producible hydrocarbons here.`); }
        const also = outside && kind !== "reservoir_extension" ? `Also outside the outline of the wells completed in ${t.label} (extension rule).` : undefined;
        push({ id: `${kind}|${w.api10}|${t.key}`, subject: { kind: "well", api10: w.api10 }, opportunityType: kind, formation: t.asFiled ? t.label : t.key, formationAsFiled: t.asFiled, screeningBasis: basis, cautions, against,
          activity: plugged ? "reentry_plugged" : "recompletion", hydrocarbonEvidence: strength(ev), wellbore: { plugged, tdFt: w.tdFt, topFt: t.depthFt, elevationFt: w.elevationFt, horizontal: w.horizontal } }, also);
      }
    }
  }

  if (types.has("infill") && a.kind !== "statewide") {
    const penetrations = new Map<string, Grid<Pt & { api10: string }>>();
    for (const w of located) for (const t of w.tops) if (t.depthFt !== null && completionIn(w, t).status === "never_completed") {
      await yieldToEventLoop();
      let g = penetrations.get(t.key); if (!g) { g = new Grid(1); penetrations.set(t.key, g); } g.add({ lat: w.lat, lng: w.lng, api10: w.api10 });
    }
    const subjectSet = new Set(subjects.map(w => w.api10));
    const asFiled = (k: string) => !isCanonical(k);
    for (const [key, list] of byKey) {
      if (!keyMatches({ key, canonical: isCanonical(key) ? key : null }, spec.formations)) continue;
      const unique = [...new Map(list.map(p => [p.api10, p])).values()];
      for (const c of clusters(unique, SCREEN.clusterLinkMiles)) {
        await yieldToEventLoop();
        if (c.length < SCREEN.infillMinWells || !c.some(p => subjectSet.has(p.api10))) continue;
        count("producing clusters examined for infill");
        const proj = projector(c[0]), xy = c.map(p => proj.to(p)), hull = convexHull(xy);
        // Nearest-neighbour distances from a grid of the wells, not every pair (exactly the same distances).
        const near = new PlaneIndex(xy);
        const nn: number[] = [];
        for (let i = 0; i < xy.length; i++) { if (i % 256 === 0) await yieldToEventLoop(); nn.push(near.nearest(xy[i][0], xy[i][1], i)); }
        nn.sort((x, y) => x - y);
        const median = nn[Math.floor(nn.length / 2)];
        const gap = Math.max(SCREEN.infillMinGapMiles, 2 * median);
        const xs = hull.map(p => p[0]), ys = hull.map(p => p[1]);
        const pts: { at: Pt; d: number; xy: [number, number] }[] = [];
        for (let x = Math.min(...xs); x <= Math.max(...xs); x += SCREEN.infillGridMiles) for (let y = Math.min(...ys); y <= Math.max(...ys); y += SCREEN.infillGridMiles) {
          if (!inConvex(hull, [x, y])) continue;
          await yieldToEventLoop();
          const d = near.nearest(x, y);
          if (d < gap) continue;
          const at = proj.from([x, y]);
          if (!inAreaPoint(at)) continue;
          pts.push({ at, d, xy: [x, y] });
        }
        pts.sort((p, q) => q.d - p.d);
        const chosen: typeof pts = [];
        for (const p of pts) { if (chosen.length >= SCREEN.infillMaxPerCluster) break; if (chosen.every(q => Math.hypot(p.xy[0] - q.xy[0], p.xy[1] - q.xy[1]) >= gap)) chosen.push(p); }
        const horizontalShare = c.filter(p => p.horizontal).length / c.length;
        const labelOf = asFiled(key) ? key.slice(1) : key;
        for (const p of chosen) {
          const near3 = c.map(q => ({ q, d: milesBetween(p.at, q) })).sort((x, y) => x.d - y.d).slice(0, 3);
          const pen = penetrations.get(key)?.near(p.at, p.d).filter(x => !c.some(q => q.api10 === x.p.api10)) ?? [];
          const lat = round(p.at.lat, 5), lng = round(p.at.lng, 5);
          const against = pen.length ? [`${pen.length} well${pen.length > 1 ? "s" : ""} penetrated ${labelOf} inside this gap without completing in it (nearest ${fmtApi(pen[0].p.api10)} at ${mi(pen[0].d)}): the formation may have been judged non-productive there.`] : [];
          const cautions = asFiled(key) ? ["The formation is identified by its filed name only."] : [];
          push({ id: `infill|${lat},${lng}|${key}`, subject: { kind: "location", lat, lng, radiusMiles: Math.min(5, Math.max(0.25, round(p.d))) }, opportunityType: "infill", formation: labelOf, formationAsFiled: asFiled(key), cautions, against,
            screeningBasis: [
              `Location ${lat}, ${lng}: inside the outline of ${c.length} wells completed in ${labelOf} (clusters linked within ${SCREEN.clusterLinkMiles} mi; median spacing ${mi(median)}).`,
              `Gap: ${mi(p.d)} to the nearest completion in ${labelOf}, at least twice the median spacing and at least ${SCREEN.infillMinGapMiles} mi (nearest ${near3.map(x => `${fmtApi(x.q.api10)} ${mi(x.d)}`).join(", ")}).`,
              `Infill rule: a location, not a well; ${pen.length ? `${pen.length} uncompleted penetration(s) of ${labelOf} lie inside the gap` : `no well inside the gap penetrated ${labelOf}`}.`,
            ],
            activity: horizontalShare > 0.5 && !spec.conventional ? "new_horizontal" : "new_vertical", hydrocarbonEvidence: c.some(q => q.test) ? "test" : c.some(q => q.how === "perforations") ? "completion" : "field_record", location: { lat, lng } });
        }
      }
    }
  }
  function inAreaPoint(p: Pt): boolean {
    if (a.kind === "circle") return milesBetween(a, p) <= a.radiusMiles;
    if (a.kind === "polygon") return inPolygon(p, a.ring);
    // County, district and field areas: the nearest well's membership (the area has no outline in the store).
    const w = nearestWell(p);
    return !!w && inArea(w);
  }
  function nearestWell(p: Pt): WellFacts | null {
    nearest ??= (() => { const g = new Grid<WellFacts & Pt>(1); for (const w of located) g.add(w); return g; })();
    return nearest.near(p, 2)[0]?.p ?? null;
  }

  // ── field-level generators ──
  if (spec.opportunityTypes.some(isFieldLevel)) {
    const t = fieldTables();
    const nameOf = new Map(t.names.map(n => [n.number, n]));
    const inside = (a.kind === "circle" || a.kind === "polygon") ? new Set(subjects.flatMap(w => w.fields.map(f => f.fieldNo))) : null;
    const countyNames = a.kind === "county" ? new Set(a.counties.map(c => countyByName(c)?.upper ?? c.toUpperCase())) : null;
    const countyFips = a.kind === "county" ? new Set(a.counties.map(c => countyByName(c)?.fips).filter(Boolean)) : null;
    const districts = a.kind === "district" ? new Set(a.districts.map(normDistrict)) : null;
    const scoped = new Map<string, BulkFieldProduction>();
    for (const r of t.production) {
      const no = r.fieldNo, n = no ? nameOf.get(no) : undefined;
      const ok = a.kind === "statewide" ? true
        : countyNames ? (!!r.county && countyNames.has(r.county.toUpperCase())) || (!r.county && !!n && countyFips!.has(n.county))
          : districts ? districts.has(normDistrict(r.district ?? ""))
            : a.kind === "field" ? !!fieldNumbers && fieldNumbers.has(no)
              : !!inside && !!no && inside.has(no);
      if (ok) scoped.set(no || `${r.district}|${r.fieldName}`, r);
    }
    count("oil fields in area", scoped.size);
    if (spec.hydrocarbon === "gas") limitations.push("Field-level screens read TRRC's Oil Annual Report field tables; the gas tables are not held, so gas fields were not screened.");
    else {
      if (a.kind === "circle" || a.kind === "polygon") limitations.push("Fields in a drawn area are those with completion packets (2020 onward) from wells inside it.");
      limitations.push(`Production is held per oil field for report year ${[...scoped.values()][0]?.asOf ?? "2025"} (Oil Annual Report); lease and well production are not in the bulk store, so a decline is not measured and individual wells' rates are not known.`);
      const fieldCounty = (r: BulkFieldProduction) => r.county ?? (nameOf.get(r.fieldNo) ? countyByFips(nameOf.get(r.fieldNo)!.county)?.upper ?? null : null);
      const fieldOk = (r: BulkFieldProduction) => {
        const f = fieldFormation(r.fieldName);
        if (!spec.formations.length) return { ok: true, f };
        return { ok: !!f && keyMatches(f, spec.formations), f };
      };
      const head = (r: BulkFieldProduction) => `${r.fieldName} (${r.fieldNo || "no field number"}), district ${r.district}${fieldCounty(r) ? `, ${countyByName(fieldCounty(r)!)?.name ?? fieldCounty(r)} County` : ""}`;
      const src = (r: BulkFieldProduction) => `${r.source.dataset}, ${r.source.file}`;
      const subjectOf = (r: BulkFieldProduction): Subject => ({ kind: "field", fieldNumber: r.fieldNo || null, fieldName: r.fieldName, county: fieldCounty(r) });

      if (types.has("secondary_tertiary_recovery")) for (const r of scoped.values()) {
        const { ok, f } = fieldOk(r);
        if (!ok) continue;
        const cum = r.cumulativeOilBbl, last = r.annual.at(-1)?.oilBbl ?? null;
        if (cum === null || cum < SCREEN.largeCumulativeBbl || last === null) continue;
        const years = r.annual.filter(x => x.oilBbl !== null);
        const declining = years.length >= 2 ? years.at(-1)!.oilBbl! < years[0].oilBbl! : last / cum <= SCREEN.matureShare;
        if (!declining) continue;
        const screen = co2Screening({
          ...(r.gravityApi ? { apiGravity: { value: r.gravityApi, unit: "degAPI" as const, source: { kind: "production_record" as const, citation: src(r), locator: r.fieldName } } } : {}),
          ...(r.depthFt ? { depthFt: { value: r.depthFt, unit: "ft" as const, source: { kind: "production_record" as const, citation: src(r), locator: r.fieldName } } } : {}),
        });
        const crit = screen.status === "calculated" ? screen.value.criteria.map(c => `${c.criterion.toLowerCase()} ${c.status === "undetermined" ? "undetermined (not held)" : `${c.status} (${c.detail.replace(/\.$/, "")})`}`).join("; ") : "not run";
        // A failed CO2-miscible criterion narrows the process, not the opportunity: waterflood and immiscible processes have their own screens.
        const cautions = screen.status === "calculated" && screen.value.overall === "fails" ? ["A published CO2-miscible criterion fails on the field's filed values; a waterflood or immiscible process would need its own screen."] : [];
        if (!f) cautions.push("The field name does not state the producing formation.");
        const against: string[] = [];
        push({ id: `secondary_tertiary_recovery|${r.fieldNo || r.fieldName}`, subject: subjectOf(r), opportunityType: "secondary_tertiary_recovery", formation: f ? (f.asFiled ? f.label : f.key) : null, formationAsFiled: !!f?.asFiled, cautions, against,
          screeningBasis: [
            `${head(r)}: cumulative oil ${bbl(cum)} through report year ${r.asOf} (${src(r)}); at least ${bbl(SCREEN.largeCumulativeBbl)} is the screen's "large cumulative".`,
            years.length >= 2 ? `Output declined from ${bbl(years[0].oilBbl!)} (${years[0].year}) to ${bbl(years.at(-1)!.oilBbl!)} (${years.at(-1)!.year}).`
              : `Report-year oil ${bbl(last)} from ${r.producingWells ?? "an unreported number of"} producing of ${r.totalWells ?? "?"} wells: ${round((100 * last) / cum, 2)}% of cumulative, at most ${SCREEN.matureShare * 100}% (a maturity indicator; a decline needs more than the one report year held).`,
            `Next test, not a pass: published CO2-miscible criteria (Taber, Martin and Seright 1997) on the field's filed values — ${crit}. Waterflood status and reservoir properties are not in the bulk store.`,
          ],
          activity: null, hydrocarbonEvidence: "field_table" });
      }

      if (types.has("marginal_optimization")) for (const r of scoped.values()) {
        const { ok, f } = fieldOk(r);
        if (!ok) continue;
        const last = r.annual.at(-1)?.oilBbl ?? null, wells = r.producingWells;
        if (last === null || !wells || wells <= 0 || last <= 0) continue;
        const perWell = last / wells / 365;
        if (perWell >= SCREEN.marginalBopdPerWell) continue;
        push({ id: `marginal_optimization|${r.fieldNo || r.fieldName}`, subject: subjectOf(r), opportunityType: "marginal_optimization", formation: f ? (f.asFiled ? f.label : f.key) : null, formationAsFiled: !!f?.asFiled,
          cautions: ["The field average does not identify which wells are marginal: lease and well production are not in the bulk store (TRRC's production data dump is not held)."], against: [],
          screeningBasis: [
            `${head(r)}: report-year ${r.asOf} oil ${bbl(last)} from ${wells} producing wells (${src(r)}).`,
            `Field average ${round(perWell, 1)} bbl/d per producing well (calculated: oil ÷ producing wells ÷ 365), below the screen's ${SCREEN.marginalBopdPerWell} bbl/d threshold (a screening threshold, not a regulatory definition).`,
          ],
          activity: "workover", hydrocarbonEvidence: "field_table" });
      }
    }

    if (types.has("residual_oil_zone")) {
      limitations.push("Published residual-oil-zone coverage held: DOE/NETL-2020/2627 for the San Andres of Gaines County only; the screen says nothing about residual oil zones elsewhere.");
      const gainesInArea = a.kind === "statewide" || (a.kind === "county" && a.counties.some(c => countyByName(c)?.fips === "165")) || (a.kind === "district" && a.districts.map(normDistrict).includes("8A"))
        || ((a.kind === "circle" || a.kind === "polygon") && !!extentOf("165") && boxesTouch(extentOf("165")!, areaBox(a))) || (a.kind === "field" && subjectCounties.includes("165"));
      const roz = (f: string) => isWithin("San Andres", f) || isWithin(f, "San Andres");
      if (gainesInArea && (!spec.formations.length || spec.formations.some(roz)) && spec.hydrocarbon !== "gas") {
        for (const n of t.names.filter(x => x.county === "165" && (a.kind !== "field" || fieldNumbers?.has(x.number)) && (!inside || inside.has(x.number)))) {
          const ctx = sanAndresRozContext("GAINES", n.name);
          if (!ctx || ctx.status !== "assigned" || !ctx.partition) { count("Gaines fields the ROZ study does not place"); continue; }
          const p = ctx.partition;
          push({ id: `residual_oil_zone|${n.number}`, subject: { kind: "field", fieldNumber: n.number, fieldName: n.name, county: "GAINES" }, opportunityType: "residual_oil_zone", formation: "San Andres", formationAsFiled: false,
            cautions: ["Partition averages describe the surrounding fairway, which the study draws outside existing fields; they are not measurements in this field.", "Residual oil is recovered by CO2 flooding, not by primary production."], against: [],
            screeningBasis: [
              `${n.name} (${n.number}), Gaines County: the appraisal names ${ctx.matchedAs} among the fields of Partition #${p.id} (${p.setting}).`,
              `Published partition figures: ROZ 1 higher quality ${p.roz1.higher.netPayFt} ft net pay, ${Math.round(p.roz1.higher.porosity * 1000) / 10}% porosity, ${Math.round(p.roz1.higher.oilSaturation * 100)}% oil saturation; ${p.oipMMbbl.total.toLocaleString("en-US")} million bbl in place over ${p.assessedAcres.toLocaleString("en-US")} assessed acres (${p.propertiesExhibit}).`,
              `Field position relative to the San Andres: ${ctx.reservoir.position.replace("_", " ")}${ctx.reservoir.formation ? ` (${ctx.reservoir.formation})` : ""}.`,
              `Source: ${rozCitation(ctx)}`,
            ],
            activity: null, hydrocarbonEvidence: "published" });
        }
      }
    }
  }

  // ── which hits are profiled: all, up to the ceiling. Beyond it, the types take turns; within a type, a filed test
  // recovering hydrocarbons in the formation first, then completion records, then field records, then a fixed
  // pseudo-random order (a hash of the identifier), so neither a well's age (API number) nor its location decides. ──
  const ceiling = o.ceiling ?? Math.min(SCREEN.profilingCeiling.max, Math.max(SCREEN.profilingCeiling.min, SCREEN.profilingCeiling.perCandidate * spec.limits.candidates));
  const order: (HydrocarbonEvidence | null)[] = ["test", "completion", "field_record", "field_table", "published", null];
  let kept = out;
  if (out.length > ceiling) {
    const queues = OPPORTUNITY_TYPES.map(t => out.filter(c => c.opportunityType === t).sort((x, y) => order.indexOf(x.hydrocarbonEvidence) - order.indexOf(y.hydrocarbonEvidence) || neutralOrder(x.id) - neutralOrder(y.id) || x.id.localeCompare(y.id)));
    kept = [];
    for (let i = 0; kept.length < ceiling; i++) for (const q of queues) if (q[i] && kept.length < ceiling) kept.push(q[i]);
    limitations.push(`${out.length - ceiling} of ${out.length} hits were not profiled (ceiling ${ceiling}): the opportunity types took turns, and within a type those with a filed test recovering hydrocarbons in the formation came first, then completion records, then field records, then a fixed pseudo-random order. Narrow the area or name a formation to profile them all.`);
  }

  const used = new Set<string>(["fieldNames", "fieldProduction"]);
  if (facts.length) ["wellbore", "completions", "locations"].forEach(k => used.add(k));
  const datasets = Object.entries(manifest.datasets).filter(([k]) => used.has(k)).map(([, d]) => ({ name: d!.name, asOf: d!.asOf ?? null }));
  return { version: "discovery-stage0-v1", area: label, counties: { screened: subjectCounties, offsetsOnly: offsetCounties }, radiusMiles: R, hits, candidates: kept, beyondCeiling: Math.max(0, out.length - ceiling), examined, limitations, datasets, runtimeMs: now() - t0 };
}

/** Canonical keys are unit names; as-filed keys start with "~". */
const isCanonical = (k: string) => !k.startsWith("~");

/** A fixed pseudo-random order (FNV-1a of the identifier): deterministic, and unrelated to age, status or location. */
export function neutralOrder(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}
