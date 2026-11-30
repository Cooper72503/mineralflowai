/**
 * Brain tools for workstream "engineering" (master integration): reservoir
 * engineering on evidence already in the ledger. Owned by that workstream;
 * registered in tools.ts by the lead.
 *
 * Every tool wraps an existing MineralFlow engine (volumetrics, depletion,
 * recovery, EOR, decline, economics) and records one `EngineeringEvidence` item:
 * the engine's own result (inputs with sources, equation, method, flags — or the
 * stop with what is missing), the assumptions with their basis, the limits of use
 * and a classification. Inputs come only from
 *   - an evidence id and field path, read with its declared unit (comparison-only
 *     values and regional map readings are refused; regional analogs are flagged);
 *   - a requester assumption, accepted only when the requester's own question
 *     states the number (basis "requester");
 *   - a published default, where a tool names one, always flagged (basis
 *     "published_default").
 * No estimate is ever classified as reserves (proved, probable or possible).
 */
import type { Assumption, EngineeringEvidence, EngineeringGroup } from "./contracts";
import type { Calc, Input, SourceKind, Unit, UsedInput } from "../engineering/evidence";
import { NOT_RESERVES } from "../engineering/recovery";
import { bufferedArea, convexHull, distinctLocations, FT2_PER_ACRE, median, nearestNeighbourFt, polygonArea, polygonPerimeter, projectToFeet, unprojectFromFeet } from "../engineering/acreage";
import { hydrocarbonPoreVolume, oilInPlace, oilInPlacePerAcreFoot, type Envelope, type VolumetricInputs } from "../engineering/volumetrics";
import { ROZ_DATASET } from "../geology/san-andres-roz";
import { MEASUREMENTS } from "../geology/evidence/registry";
import { normUnit, statedNumbers, unitOf, valueAt, type EvidenceItem, type Level } from "./ledger";
import { err, json, obj, str, strs, type ToolContext, type ToolDef } from "./tool-kit";
import type { JsonSchema } from "./schema";

// ─── shared input handling ──────────────────────────────────────────────────

export type Ref = { evidence: string; path: string };
export type NamedRef = Ref & { name: string };
export type RequesterValue = { name: string; value: number; unit: string; quote: string };
type Got = { input: Input; evidence: EvidenceItem | null; assumption: Assumption; analog: string | null };

const SOURCE_KIND: Record<EvidenceItem["kind"], SourceKind> = { published: "published_study", record: "production_record", measurement: "well_log", calculated: "calculated", index: "user_entry" };
const WIDTH: Record<Level, number> = { well: 0, wells: 1, lease: 1, field: 2, regional: 3 };
/** Regional map readings: a formation's gross thickness or depth at one location — never a reservoir property. */
const MAP_TOOLS = new Set(["regional_geology", "regional_cross_section"]);

const ref = (d: string): JsonSchema => obj({ evidence: str(`${d}: evidence id, or empty if none`), path: str("Field path in that evidence holding the value (e.g. 'value', 'calc.value.central', 'wells[0].lat'), or empty") });
const refList = (names: readonly string[], d: string): JsonSchema => ({ type: "array", description: d, items: obj({ name: { type: "string", enum: [...names] }, evidence: str("Evidence id"), path: str("Field path in that evidence holding the value") }) });
const requesterList = (names: readonly string[]): JsonSchema => ({ type: "array", description: "Values the requester stated in the question itself (quote their words), used as requester assumptions; empty when none. A number not in the requester's question is refused.",
  items: obj({ name: { type: "string", enum: [...names] }, value: { type: "number" }, unit: str("Unit as stated, e.g. ft, acres, percent, fraction, USD/bbl"), quote: str("The requester's exact words stating it") }) });

/** Units declared for the DOE/NETL ROZ context (search_published_studies), whose evidence carries no unit map; from the RozPartition definitions in lib/geology/san-andres-roz.ts. */
const ROZ_UNITS: [RegExp, string][] = [
  [/^partition\.(total|excluded|assessed)Acres$/, "acres"], [/^partition\.oipMMbbl\.(higher|lower|total)$/, "MMbbl"], [/^partition\.(technicallyRecoverable|commerciallyViable)MMbbl$/, "MMbbl"],
  [/^partition\.technicallyRecoverablePctOip$/, "percent"], [/^partition\.roz[12]\.(higher|lower)\.(depthFt|grossFt|netPayFt)$/, "ft"], [/^partition\.roz[12]\.(higher|lower)\.(porosity|oilSaturation)$/, "fraction"],
  [/^partition\.roz[12]\.(higher|lower)\.fvf$/, "rb/stb"], [/^seminoleField\.(grossFt|netPayFt)$/, "ft"], [/^seminoleField\.oilSaturationPct$/, "percent"],
];
function declaredUnit(e: EvidenceItem, path: string): string | undefined {
  const u = unitOf(e, path);
  if (u) return u;
  if (e.tool === "search_published_studies" && (e.data as { dataset?: string } | null)?.dataset === ROZ_DATASET) return ROZ_UNITS.find(([re]) => re.test(path))?.[1];
  return undefined;
}
const canonUnit = (declared: string | undefined, want: readonly Unit[]): Unit | null => (declared ? want.find(u => normUnit(u) === normUnit(declared)) ?? null : null);

/** A documented range carried beside the value: `low`/`high` siblings of a `value` or `central` field. */
function siblingRange(e: EvidenceItem, path: string, unit: string): { low?: number; high?: number; from?: string } {
  const m = path.match(/^(.*?)(\.?)(central|value)$/);
  if (!m) return {};
  const base = m[1] + m[2], lowP = `${base}low`, highP = `${base}high`;
  const lo = valueAt(e.data, lowP), hi = valueAt(e.data, highP);
  if (typeof lo !== "number" || typeof hi !== "number" || !Number.isFinite(lo) || !Number.isFinite(hi)) return {};
  for (const p of [lowP, highP]) { const u = declaredUnit(e, p); if (u && normUnit(u) !== normUnit(unit)) return {}; }
  return { low: lo, high: hi, from: `${lowP} and ${highP}` };
}

const citation = (e: EvidenceItem) => `${e.source.label} [${e.id}]`;

/** An engine Input from an evidence field, or the reason it cannot be one. */
export function fromEvidence(ctx: ToolContext, label: string, r: Ref, want: readonly Unit[], opts: { maps?: "allow"; noRange?: boolean } = {}): Got | string {
  const e = ctx.ledger.evidence.get(r.evidence);
  if (!e) return `${label}: ${r.evidence} is not in the ledger`;
  const v = valueAt(e.data, r.path);
  if (typeof v !== "number" || !Number.isFinite(v)) return `${label}: ${r.evidence} has no number at "${r.path}"`;
  const declared = declaredUnit(e, r.path), unit = canonUnit(declared, want);
  if (!unit) return `${label}: ${r.evidence} "${r.path}" is in ${declared ?? "an undeclared unit"}; ${label} needs ${want.join(" or ")}`;
  if (e.comparisonOnly) return `${label}: ${r.evidence} is a comparison-only published value and cannot be a calculation input`;
  if (MAP_TOOLS.has(e.tool) && opts.maps !== "allow") return `${label}: ${r.evidence} is a regional map reading (a formation's gross thickness or depth at one location), not ${label} of this reservoir`;
  const range = opts.noRange ? {} : siblingRange(e, r.path, declared!);
  const source = { kind: SOURCE_KIND[e.kind], citation: citation(e), locator: `${e.source.locator ? `${e.source.locator}; ` : ""}${r.path}` };
  const input: Input = { value: v, unit, source, ...(range.low !== undefined ? { low: range.low, high: range.high } : {}), basis: `evidence ${e.id} at ${r.path}${range.from ? `; documented range from ${range.from}` : ""}` };
  const analog = e.scope.level === "regional" ? `${label} is a regional analog (${e.id}: ${e.scope.subject}), not a measurement of this reservoir` : null;
  return { input, evidence: e, analog, assumption: { name: label, value: v, unit, basis: "evidence", source: `${citation(e)}, ${r.path}${range.from ? ` (range ${range.low}–${range.high})` : ""}${analog ? " — regional analog" : ""}`, evidence: e.id } };
}

const squash = (s: string) => s.toLowerCase().replace(/[\s,]+/g, " ").trim();

/** A requester assumption: accepted only when the requester's question states it, in the requester's words. */
export function fromRequester(ctx: ToolContext, label: string, r: RequesterValue, want: readonly Unit[]): Got | string {
  const unit = canonUnit(r.unit, want);
  if (!unit) return `${label}: the requester's value is in ${r.unit}; ${label} needs ${want.join(" or ")}`;
  const q = squash(r.quote);
  if (q.length < 3 || !squash(ctx.question).includes(q)) return `${label}: "${r.quote}" is not in the requester's question; a requester assumption must be the requester's own words`;
  if (!statedNumbers(r.quote).some(n => Math.abs(n.value - r.value) <= Math.max(n.tolerance, Math.abs(r.value) * 1e-9))) return `${label}: the quoted words do not state ${r.value}`;
  const input: Input = { value: r.value, unit, source: { kind: "user_entry", citation: "Requester's question", locator: `"${r.quote}"` }, basis: "stated by the requester" };
  return { input, evidence: null, analog: null, assumption: { name: label, value: r.value, unit, basis: "requester", source: `Requester's question: "${r.quote}"` } };
}

type Spec = Record<string, { label: string; want: readonly Unit[]; maps?: "allow" }>;

/** Resolve a tool's named inputs from evidence refs and requester assumptions. */
export function collect(ctx: ToolContext, spec: Spec, refs: NamedRef[], requester: RequesterValue[] = []): { got: Record<string, Got>; problems: string[] } {
  const got: Record<string, Got> = {}, problems: string[] = [];
  const put = (name: string, g: Got | string) => {
    if (typeof g === "string") { problems.push(g); return; }
    if (got[name]) { problems.push(`${spec[name].label} is given twice`); return; }
    got[name] = g;
  };
  for (const r of refs) { const s = spec[r.name]; if (!s) { problems.push(`unknown input ${r.name}`); continue; } if (!r.evidence) continue; put(r.name, fromEvidence(ctx, s.label, r, s.want, { maps: s.maps })); }
  for (const r of requester) { const s = spec[r.name]; if (!s) { problems.push(`unknown requester assumption ${r.name}`); continue; } put(r.name, fromRequester(ctx, s.label, r, s.want)); }
  return { got, problems };
}

const usedOf = (name: string, symbol: string, g: Got, value = g.input.value, unit: Unit = g.input.unit): UsedInput => ({ name, symbol, value, unit, source: g.input.source, ...(g.input.basis ? { basis: g.input.basis } : {}) });

// ─── reserves language ──────────────────────────────────────────────────────

const RESERVES_ASK = /\breserves?\b|\b(?:1P|2P|3P|PDP|PUD|PDNP)\b/i;
/** Refusal for a request that frames an estimate as reserves. */
export const reservesRefusal = (where: string) => err(`${where} frames the estimate as reserves. MineralFlow never classifies an estimate as proved, probable or possible reserves: reserves need a defined development project, costs, prices and commerciality under SPE-PRMS, which these tools do not establish. Restate it as oil in place, technically recoverable oil, historical recovery, a forecast or an economic screening.`);
/** Reserves wording left in a text once the standard disclaimers and negated phrases are removed. */
export function reservesLanguage(text: string): string | null {
  const t = text.split(NOT_RESERVES).join(" ").replace(/\b(?:not|never|no|nor|without)\b[^.;:]*?\breserves?\b/gi, " ").replace(/reserves need a defined development project[^.]*\./gi, " ");
  const m = t.match(/[^.]*\breserves?\b[^.]*/i);
  return m ? m[0].trim() : null;
}

// ─── recording ──────────────────────────────────────────────────────────────

export type EngineeringData<T = unknown> = EngineeringEvidence<T> & { recipe?: Recipe; inputFlags: string[] };
/** What sensitivity_analysis needs to re-run a calculation. */
export type Recipe = { engine: string; inputs: Record<string, Input>; options?: Record<string, unknown> };

function widest(ctx: ToolContext, ids: string[]): Level {
  const levels = ids.map(id => ctx.ledger.evidence.get(id)?.scope.level).filter((l): l is Level => !!l);
  return levels.length ? levels.reduce((w, l) => (WIDTH[l] > WIDTH[w] ? l : w), levels[0]) : "field";
}

export function recordEngineering<T>(ctx: ToolContext, tool: string, ev: EngineeringEvidence<T>, o: { derivedFrom: string[]; units: Record<string, string>; summary: string; engine: string; recipe?: Recipe; inputFlags?: string[] }): EvidenceItem {
  const words = [ev.title, ev.subject, o.summary, ...ev.applicability, ...(ev.calc.status === "calculated" ? [ev.calc.quantity, ev.calc.method, ...ev.calc.flags] : [ev.calc.quantity, ev.calc.reason]), ...(ev.table?.columns ?? [])].join(". ");
  const bad = reservesLanguage(words);
  if (bad) throw Error(`engineering output used reserves language: "${bad}"`);
  const data: EngineeringData<T> = { ...ev, inputFlags: o.inputFlags ?? [], ...(o.recipe ? { recipe: o.recipe } : {}) };
  const derivedFrom = [...new Set(o.derivedFrom)];
  return ctx.ledger.addEvidence({ tool, kind: "calculated", units: ev.calc.status === "calculated" ? o.units : {}, summary: o.summary, source: { label: `MineralFlow reservoir engineering engine (${o.engine})` },
    scope: { level: widest(ctx, derivedFrom), subject: ev.subject }, data, derivedFrom });
}

/** The tool's answer: the evidence id and the result without long series. */
function answer(e: EvidenceItem, extra: Record<string, unknown> = {}) {
  const d = e.data as EngineeringData;
  const { series, recipe, ...rest } = d;
  return { content: json({ evidence: e.id, ...rest, ...(series ? { series: series.map(s => ({ name: s.name, unit: s.unit, points: s.points.length, first: s.points[0] ?? null, last: s.points.at(-1) ?? null })) } : {}), ...extra }), evidence: [e.id] };
}

const r0 = (v: number) => Math.round(v);
const r1 = (v: number) => Math.round(v * 10) / 10;
const fmt = (v: number | null | undefined, d = 0) => (v === null || v === undefined ? "—" : v.toLocaleString("en-US", { maximumFractionDigits: d }));

// ─── reservoir_acreage ──────────────────────────────────────────────────────

interface WellPoint { api10: string; lat: number; lng: number; status: string; evidence: string }
export interface AcreageValue {
  low: number | null; central: number; high: number | null; fixedAtCentral: string[];
  method: "published_area" | "well_hull";
  hull: { wellsUsed: number; locations: number; withoutLocation: number; hullAcres: number; perimeterFt: number; radiusFt: number; radiusBasis: string; bufferedAcres: { r0: number; r1: number; r2: number }; medianSpacingFt: number | null; countTimesSpacingAcres: number | null; vertices: [number, number][] } | null;
  published: { acres: number; low: number | null; high: number | null } | null;
}

const DRY_OR_UNDRILLED = new Set(["dry", "location_only"]);

const reservoirAcreage: ToolDef = {
  spec: { name: "reservoir_acreage", description: "Reservoir area (acres) for a field, unit or lease, with its method and an uncertainty range. Either a published or filed area from evidence (search_published_studies, a filing), or the convex hull of located wells from well evidence (list_field_wells pages, find_nearby_wells, find_wells_around_field) grown by a per-well drainage radius: the radius comes from evidence (a radius in ft, or a per-well spacing in acres), from the requester, or — when neither is given — half the median spacing between the wells, computed from their locations. Low = area enclosed by the wells, central = grown by the radius, high = grown by twice the radius. When both a published area and wells are given, the published area is the result and the hull is a check. Dry holes and permitted locations are excluded unless listed in include_statuses.",
    parameters: obj({
      subject: str("The reservoir, unit or lease the area describes"),
      published_area: ref("A published or filed area of this reservoir, unit or lease (acres or mi2)"),
      wells_evidence: strs("Evidence ids holding located wells (wells[] with api10, lat, lng and status), or empty"),
      api10s: strs("Restrict to these wells (10-digit APIs), or empty for every well in that evidence"),
      include_statuses: strs("TRRC map statuses to include (oil, gas, oil_gas, injection, shut_in, plugged_oil …), or empty for every drilled well except dry holes and permitted locations"),
      drainage_radius: ref("Per-well drainage radius (ft) or per-well spacing (acres) from evidence"),
      requester_assumptions: requesterList(["drainage_radius"]),
    }) },
  async run(i: { subject: string; published_area: Ref; wells_evidence: string[]; api10s: string[]; include_statuses: string[]; drainage_radius: Ref; requester_assumptions: RequesterValue[] }, ctx) {
    if (RESERVES_ASK.test(i.subject)) return reservesRefusal("The subject");
    const problems: string[] = [], inputFlags: string[] = [], assumptions: Assumption[] = [], used: UsedInput[] = [], derived: string[] = [];
    let published: Got | null = null;
    if (i.published_area.evidence) {
      const g = fromEvidence(ctx, "reservoir area", i.published_area, ["acres", "mi2"]);
      if (typeof g === "string") problems.push(g); else published = g;
    }
    // Located wells, unioned by API across the evidence given.
    const wells = new Map<string, WellPoint>(), coverage: string[] = [];
    let withoutLocation = 0;
    const statuses = new Set(i.include_statuses.map(s => s.toLowerCase()));
    const only = new Set(i.api10s);
    for (const id of i.wells_evidence) {
      const e = ctx.ledger.evidence.get(id);
      if (!e) { problems.push(`${id} is not in the ledger`); continue; }
      const list = (e.data as { wells?: unknown })?.wells;
      if (!Array.isArray(list)) { problems.push(`${id} holds no wells[] list`); continue; }
      if (normUnit(unitOf(e, "wells[0].lat") ?? "") !== "deg" || normUnit(unitOf(e, "wells[0].lng") ?? "") !== "deg") { problems.push(`${id} does not declare wells[].lat and wells[].lng in degrees`); continue; }
      derived.push(id);
      const total = (e.data as { totalWells?: number }).totalWells;
      if (typeof total === "number" && total > list.length) coverage.push(`${id} lists ${list.length} of the ${total} wells it counts (a page); add the other pages to cover them`);
      for (const w of list as { api10?: string; lat?: number | null; lng?: number | null; status?: string; category?: string }[]) {
        if (!w.api10 || (only.size && !only.has(w.api10))) continue;
        const status = (w.status ?? w.category ?? "unknown").toLowerCase();
        if (statuses.size ? !statuses.has(status) : DRY_OR_UNDRILLED.has(status)) continue;
        if (typeof w.lat !== "number" || typeof w.lng !== "number") { withoutLocation++; continue; }
        if (!wells.has(w.api10)) wells.set(w.api10, { api10: w.api10, lat: w.lat, lng: w.lng, status, evidence: id });
      }
    }
    if (only.size) { const missing = [...only].filter(a => !wells.has(a)); if (missing.length) inputFlags.push(`${missing.length} requested wells are not located in the evidence given: ${missing.slice(0, 10).join(", ")}${missing.length > 10 ? " …" : ""}`); }
    // Coverage across pages: the union may complete a paged field list.
    const pageTotals = i.wells_evidence.map(id => (ctx.ledger.evidence.get(id)?.data as { totalWells?: number } | undefined)?.totalWells).filter((t): t is number => typeof t === "number");
    const fieldTotal = pageTotals.length ? Math.max(...pageTotals) : null;
    const seen = new Set(i.wells_evidence.flatMap(id => ((ctx.ledger.evidence.get(id)?.data as { wells?: { api10?: string }[] } | undefined)?.wells ?? []).map(w => w.api10)));
    if (fieldTotal !== null && seen.size < fieldTotal) inputFlags.push(`The well evidence lists ${seen.size} of ${fieldTotal} wells; the hull covers only the wells listed. ${coverage.join("; ")}`);

    let radiusGot: Got | null = null;
    const rr = i.requester_assumptions.find(r => r.name === "drainage_radius");
    if (i.drainage_radius.evidence && rr) problems.push("give the drainage radius from evidence or from the requester, not both");
    else if (i.drainage_radius.evidence) { const g = fromEvidence(ctx, "drainage radius or per-well spacing", i.drainage_radius, ["ft", "acres"], { noRange: true }); if (typeof g === "string") problems.push(g); else radiusGot = g; }
    else if (rr) { const g = fromRequester(ctx, "drainage radius or per-well spacing", rr, ["ft", "acres"]); if (typeof g === "string") problems.push(g); else radiusGot = g; }
    if (problems.length) return err(`Inputs refused: ${problems.join("; ")}`);

    const subject = i.subject.trim() || "reservoir";
    const EQ = "A(r) = A_hull + P_hull·r + π·r²   (convex hull of the well locations grown by drainage radius r)";
    const pts = [...wells.values()];
    let hull: AcreageValue["hull"] = null;
    let stop: string[] = [];
    if (pts.length) {
      const { xy, origin } = projectToFeet(pts);
      const locs = distinctLocations(xy);
      const h = convexHull(locs), area = polygonArea(h), perim = polygonPerimeter(h);
      const nn = locs.length > 1 ? nearestNeighbourFt(locs) : [];
      const spacing = nn.length ? median(nn) : null;
      let radius: number | null = null, radiusBasis = "";
      if (radiusGot) {
        radius = radiusGot.input.unit === "acres" ? Math.sqrt(radiusGot.input.value * FT2_PER_ACRE) / 2 : radiusGot.input.value;
        radiusBasis = radiusGot.input.unit === "acres" ? `half the side of a ${fmt(radiusGot.input.value, 1)}-acre square drainage unit (${radiusGot.assumption.basis})` : `stated radius (${radiusGot.assumption.basis})`;
        assumptions.push({ ...radiusGot.assumption, name: "drainage radius or per-well spacing" });
        used.push(usedOf("drainage radius", "r", radiusGot, radius, "ft"));
        if (radiusGot.evidence) derived.push(radiusGot.evidence.id);
        if (radiusGot.analog) inputFlags.push(radiusGot.analog);
      } else if (spacing !== null && spacing > 0) {
        radius = spacing / 2;
        radiusBasis = `half the median nearest-well spacing (${fmt(spacing)} ft) of the ${locs.length} located wells`;
        assumptions.push({ name: "drainage radius", value: r0(radius), unit: "ft", basis: "evidence", source: `Computed from the well locations in ${[...new Set(pts.map(p => p.evidence))].join(", ")}: half the median nearest-well spacing` });
        used.push({ name: "drainage radius (half the median well spacing)", symbol: "r", value: radius, unit: "ft", source: { kind: "calculated", citation: `Well locations [${[...new Set(pts.map(p => p.evidence))].join(", ")}]`, locator: "wells[].lat, wells[].lng" }, basis: "median nearest-neighbour distance / 2" });
      } else stop = ["a drainage radius (ft) or per-well spacing (acres) from evidence or the requester: one located well gives no spacing to derive it from"];
      if (radius !== null && !(radius > 0 && radius < 30_000)) { stop = [`drainage radius ${fmt(radius)} ft is outside 0–30,000 ft`]; radius = null; }
      if (radius !== null) {
        const acres = (r: number) => bufferedArea(area, perim, r) / FT2_PER_ACRE;
        hull = { wellsUsed: pts.length, locations: locs.length, withoutLocation, hullAcres: r1(area / FT2_PER_ACRE), perimeterFt: r0(perim), radiusFt: r0(radius), radiusBasis, bufferedAcres: { r0: r1(acres(0)), r1: r1(acres(radius)), r2: r1(acres(2 * radius)) },
          medianSpacingFt: spacing === null ? null : r0(spacing), countTimesSpacingAcres: spacing === null ? null : r1((locs.length * spacing * spacing) / FT2_PER_ACRE),
          vertices: h.map(p => { const g = unprojectFromFeet(p, origin); return [+g.lat.toFixed(6), +g.lng.toFixed(6)] as [number, number]; }) };
        used.push({ name: "located wells", symbol: "n", value: locs.length, unit: "dimensionless", source: { kind: "calculated", citation: `Well evidence [${[...new Set(pts.map(p => p.evidence))].join(", ")}]`, locator: "wells[].lat, wells[].lng" }, basis: `${pts.length} wells at ${locs.length} distinct locations` });
      }
    }
    let pub: AcreageValue["published"] = null;
    if (published) {
      const k = published.input.unit === "mi2" ? 640 : 1;
      pub = { acres: published.input.value * k, low: published.input.low !== undefined ? published.input.low * k : null, high: published.input.high !== undefined ? published.input.high * k : null };
      assumptions.push(published.assumption);
      used.push(usedOf("published area", "A", published, pub.acres, "acres"));
      derived.push(published.evidence!.id);
      if (published.analog) inputFlags.push(published.analog);
      if (k !== 1) inputFlags.push("Published area converted from square miles at 640 acres per square mile.");
    }

    const applicability = [
      "An area is a geometric input to in-place volumes; it is not evidence that the whole area holds pay.",
      ...(hull ? [
        `Convex hull of ${hull.locations} well locations: a closed outline that cannot follow a concave reservoir edge, and cannot see undrilled or non-productive gaps inside it.`,
        "Surface locations: a deviated or horizontal wellbore drains away from its surface location.",
        "Wells TRRC assigns to a field may produce from more than one interval; the area applies to an interval only where these wells are completed in it.",
        "Low, central and high are interpretations of how far drainage extends beyond the outer wells (none, r, 2r) — a stated range, not a probability.",
        "Planar projection about the wells' centroid; its distortion over a few miles is far below the uncertainty of the radius.",
      ] : []),
      ...(pub ? ["A published area is the source's outline (field, unit or closure); check which interval and date it describes."] : []),
    ];
    const missing = [...(!pub && !pts.length ? ["a published area for this reservoir (evidence id and path), or located wells (wells_evidence)"] : []), ...(!pub ? stop : [])];
    let calc: Calc<AcreageValue>;
    if (missing.length || (!pub && !hull)) calc = { status: "stopped", quantity: "reservoir area", equation: EQ, missing, invalid: [], reason: `missing ${missing.join("; ")}. The calculation was not performed.` };
    else {
      const flags = [...inputFlags];
      let value: AcreageValue;
      if (pub) {
        value = { low: pub.low, central: pub.acres, high: pub.high, fixedAtCentral: pub.low === null ? ["published area"] : [], method: "published_area", hull, published: pub };
        if (pub.low === null) flags.push("The published area carries no range, so no low/high is stated.");
        if (hull && Math.abs(hull.bufferedAcres.r1 - pub.acres) / pub.acres > 0.25) flags.push(`The wells' hull grown by r (${fmt(hull.bufferedAcres.r1)} acres) differs from the published area (${fmt(pub.acres)} acres) by more than 25%: the wells may not cover the published outline, or the outline describes a different interval or date.`);
      } else {
        const h = hull!;
        const degenerate = h.hullAcres === 0;
        value = { low: degenerate ? null : h.bufferedAcres.r0, central: h.bufferedAcres.r1, high: degenerate ? null : h.bufferedAcres.r2, fixedAtCentral: [], method: "well_hull", hull: h, published: null };
        if (degenerate) flags.push(`The ${h.locations} located well${h.locations > 1 ? "s lie on a line" : " is a point"}: the area is the drainage buffer alone, so no low/high is stated (grown by 2r it would be ${fmt(h.bufferedAcres.r2)} acres).`);
        if (h.countTimesSpacingAcres !== null && Math.abs(h.countTimesSpacingAcres - h.bufferedAcres.r1) / h.bufferedAcres.r1 > 0.25) flags.push(`Wells × spacing² (${fmt(h.countTimesSpacingAcres)} acres) differs from the hull grown by r (${fmt(h.bufferedAcres.r1)} acres) by more than 25%: the wells are irregularly spaced or clustered, or the hull encloses undrilled ground.`);
        if (h.withoutLocation) flags.push(`${h.withoutLocation} selected wells have no map location and are not in the hull.`);
        if (h.locations < 3) flags.push("Fewer than three well locations: the outline is set almost entirely by the drainage radius.");
      }
      calc = { status: "calculated", quantity: "reservoir area", value, unit: "acres", equation: pub ? "A (published)" : EQ, method: pub ? `Published area${hull ? ", checked against the well hull" : ""}` : `Convex hull of ${hull!.locations} well locations grown by ${hull!.radiusBasis}`, inputs: used, flags };
    }
    const table = hull || pub ? { columns: ["Basis", "Area (acres)"], rows: [
      ...(hull ? [["Enclosed by the wells (no drainage buffer)", hull.bufferedAcres.r0], [`Grown by r = ${fmt(hull.radiusFt)} ft`, hull.bufferedAcres.r1], [`Grown by 2r = ${fmt(2 * hull.radiusFt)} ft`, hull.bufferedAcres.r2], ...(hull.countTimesSpacingAcres !== null ? [["Wells × median spacing² (check)", hull.countTimesSpacingAcres]] : [])] : []),
      ...(pub ? [["Published area", pub.acres]] : []),
    ] as (string | number | null)[][] } : undefined;
    const ev: EngineeringEvidence<AcreageValue> = { group: "acreage" as EngineeringGroup, title: `Reservoir area — ${subject}`, subject, calc, assumptions, applicability, classification: "in_place", ...(table ? { table } : {}) };
    const units = { "calc.value.central": "acres", "calc.value.low": "acres", "calc.value.high": "acres", "calc.value.hull.hullAcres": "acres", "calc.value.hull.perimeterFt": "ft", "calc.value.hull.radiusFt": "ft", "calc.value.hull.medianSpacingFt": "ft",
      "calc.value.hull.bufferedAcres.r0": "acres", "calc.value.hull.bufferedAcres.r1": "acres", "calc.value.hull.bufferedAcres.r2": "acres", "calc.value.hull.countTimesSpacingAcres": "acres", "calc.value.hull.locations": "count", "calc.value.hull.wellsUsed": "count",
      "calc.value.published.acres": "acres", "calc.value.published.low": "acres", "calc.value.published.high": "acres" };
    const summary = calc.status === "calculated" ? `Reservoir area of ${subject}: ${fmt(calc.value.central)} acres (${calc.value.low !== null ? `${fmt(calc.value.low)}–${fmt(calc.value.high)} acres, ` : ""}${calc.value.method === "published_area" ? "published" : `hull of ${calc.value.hull!.locations} wells`})` : `Reservoir area of ${subject} not calculated: ${calc.reason}`;
    const e = recordEngineering(ctx, "reservoir_acreage", ev, { derivedFrom: derived, units, summary, engine: "acreage", inputFlags });
    return answer(e);
  },
};

// ─── volumetric_oil_in_place ────────────────────────────────────────────────

/** The registry entry behind a search_published_studies measurement, for facts its evidence data does not carry (saturation basis, as-of date, coverage). */
const registryOf = (e: EvidenceItem | null) => (e?.tool === "search_published_studies" ? MEASUREMENTS.find(m => m.id === (e.data as { measurement?: string } | null)?.measurement) ?? null : null);

const VOL_SPEC: Spec = {
  area: { label: "reservoir area", want: ["acres", "mi2"] }, net_pay: { label: "net pay", want: ["ft"] }, porosity: { label: "porosity", want: ["fraction", "percent"] },
  water_saturation: { label: "water saturation", want: ["fraction", "percent"] }, oil_saturation: { label: "oil saturation", want: ["fraction", "percent"] }, fvf: { label: "oil formation volume factor", want: ["rb/stb"] },
};
const VOL_KEY = { area: "area", net_pay: "netPay", porosity: "porosity", water_saturation: "waterSaturation", oil_saturation: "oilSaturation", fvf: "fvf" } as const;
const toAcres = (x: Input): Input => (x.unit === "mi2" ? { ...x, unit: "acres", value: x.value * 640, ...(x.low !== undefined ? { low: x.low * 640, high: x.high! * 640 } : {}), basis: `${x.basis ?? ""}; converted from mi2 at 640 acres/mi2` } : x);
const MM = (env: Envelope) => ({ low: env.low === null ? null : env.low / 1e6, central: env.central / 1e6, high: env.high === null ? null : env.high / 1e6 });

export type VolumetricValue = Envelope & { mmstb: { low: number | null; central: number; high: number | null } | null; hcpvRb: Envelope | null; perAcreFt: Envelope | null };

/** Re-run a volumetric recipe (shared with sensitivity_analysis). */
function volumetricRun(engine: string, inputs: Record<string, Input>, saturationBasis: "initial" | "present"): Calc<Envelope> {
  const vi: VolumetricInputs = { ...(inputs as Partial<Record<keyof VolumetricInputs, Input>>), saturationBasis } as VolumetricInputs;
  return engine === "oil_in_place" ? oilInPlace(vi) : engine === "hydrocarbon_pore_volume" ? hydrocarbonPoreVolume(vi) : oilInPlacePerAcreFoot(vi);
}

const volumetricOilInPlace: ToolDef = {
  spec: { name: "volumetric_oil_in_place", description: "Volumetric hydrocarbon pore volume (rb), oil in place (stb) and oil in place per acre-foot, with a low/central/high envelope from the inputs' documented ranges, using MineralFlow's volumetric engine. Each input is an evidence id and field path (area and net pay may be reservoir_acreage / reservoir_thickness results at 'calc.value.central'; their low/high are read automatically). Without area and net pay it states oil in place per acre-foot only. The result is original oil in place only when the saturation is the initial one; with a present-day saturation (a log run after production, a residual oil zone) it is oil in place at that saturation. Stops and lists what is missing; never assumes a value.",
    parameters: obj({
      subject: str("The reservoir, unit or interval the volume describes"),
      inputs: refList(Object.keys(VOL_SPEC), "One entry per input you have evidence for (area, net_pay, porosity, water_saturation or oil_saturation, fvf)"),
      saturation_basis: { type: "string", enum: ["initial", "present"], description: "Whether the saturation is the original (pre-production) one or a present-day measurement" },
      requester_assumptions: requesterList(Object.keys(VOL_SPEC)),
    }) },
  async run(i: { subject: string; inputs: NamedRef[]; saturation_basis: "initial" | "present"; requester_assumptions: RequesterValue[] }, ctx) {
    if (RESERVES_ASK.test(i.subject)) return reservesRefusal("The subject");
    const { got, problems } = collect(ctx, VOL_SPEC, i.inputs, i.requester_assumptions);
    // A published saturation the source dates as present-day cannot be called initial.
    for (const k of ["water_saturation", "oil_saturation"] as const) {
      const m = registryOf(got[k]?.evidence ?? null);
      if (m?.saturationBasis && m.saturationBasis !== i.saturation_basis) problems.push(`${VOL_SPEC[k].label}: ${got[k]!.evidence!.id} is ${m.saturationBasis === "present" ? "a present-day" : "an initial"} saturation in its source (${m.limitations.find(l => /present|initial|residual/i.test(l)) ?? m.method}), so it cannot be used as ${i.saturation_basis === "initial" ? "the initial" : "a present-day"} saturation`);
    }
    if (problems.length) return err(`Inputs refused: ${problems.join("; ")}`);
    const subject = i.subject.trim() || "reservoir";
    const inputs: Record<string, Input> = {};
    for (const [k, g] of Object.entries(got)) inputs[VOL_KEY[k as keyof typeof VOL_KEY]] = k === "area" ? toAcres(g.input) : g.input;
    const inputFlags = Object.values(got).map(g => g.analog).filter((x): x is string => !!x);
    for (const k of ["water_saturation", "oil_saturation"] as const) if (got[k]?.evidence?.tool === "evaluate_log_interval" && i.saturation_basis === "initial") inputFlags.push(`${VOL_SPEC[k].label} is a log evaluation taken as the initial saturation: valid only if the log was run before this reservoir was produced or flooded.`);
    const hasGeometry = !!(got.area || got.net_pay);
    const engine = hasGeometry ? "oil_in_place" : "oil_in_place_per_acre_foot";
    const main = volumetricRun(engine, inputs, i.saturation_basis);
    const hcpv = hasGeometry ? volumetricRun("hydrocarbon_pore_volume", inputs, i.saturation_basis) : null;
    const perAf = hasGeometry ? volumetricRun("oil_in_place_per_acre_foot", inputs, i.saturation_basis) : main;
    const calc: Calc<VolumetricValue> = main.status === "calculated"
      ? { ...main, value: { ...main.value, mmstb: hasGeometry ? MM(main.value) : null, hcpvRb: hcpv?.status === "calculated" ? hcpv.value : null, perAcreFt: perAf.status === "calculated" ? perAf.value : null }, flags: [...new Set([...inputFlags, ...main.flags])] }
      : main;
    const ranged = Object.values(inputs).filter(x => x.low !== undefined).length;
    const applicability = [
      "Uniform average properties over the whole area: area, net pay, porosity, saturation and formation volume factor are independent averages. Spatially varying or correlated properties need a mapped (grid) calculation.",
      i.saturation_basis === "initial" ? "Original oil in place: the saturation is taken as the initial, pre-production one." : "Oil in place at a present-day saturation, not original oil in place.",
      "Oil in place is not recoverable oil.",
      ranged ? "Low and high combine every ranged input at its least and most favourable documented end: a deterministic bound, not a probabilistic range." : "No input carries a documented range.",
      ...(inputFlags.some(f => /regional analog/.test(f)) ? ["Regional analog inputs describe the region, not this reservoir."] : []),
    ];
    const v = calc.status === "calculated" ? calc.value : null;
    const row = (label: string, env: Envelope | null, unit: string, k = 1) => (env ? [label, env.low === null ? null : env.low / k, env.central / k, env.high === null ? null : env.high / k, unit] : null);
    const table = v ? { columns: ["Quantity", "Low", "Central", "High", "Unit"], rows: [
      hasGeometry ? row(calc.status === "calculated" ? calc.quantity : "", v, "MMstb", 1e6) : null,
      row("Hydrocarbon pore volume", v.hcpvRb, "MMrb", 1e6),
      row(perAf.quantity, v.perAcreFt, "stb/acre-ft"),
    ].filter((x): x is (string | number | null)[] => !!x) } : undefined;
    const units: Record<string, string> = hasGeometry
      ? { "calc.value.central": "stb", "calc.value.low": "stb", "calc.value.high": "stb", "calc.value.mmstb.central": "MMstb", "calc.value.mmstb.low": "MMstb", "calc.value.mmstb.high": "MMstb", "calc.value.hcpvRb.central": "rb", "calc.value.hcpvRb.low": "rb", "calc.value.hcpvRb.high": "rb", "calc.value.perAcreFt.central": "stb/acre-ft", "calc.value.perAcreFt.low": "stb/acre-ft", "calc.value.perAcreFt.high": "stb/acre-ft" }
      : { "calc.value.central": "stb/acre-ft", "calc.value.low": "stb/acre-ft", "calc.value.high": "stb/acre-ft", "calc.value.perAcreFt.central": "stb/acre-ft", "calc.value.perAcreFt.low": "stb/acre-ft", "calc.value.perAcreFt.high": "stb/acre-ft" };
    const ev: EngineeringEvidence<VolumetricValue> = { group: "volumetrics", title: `${main.quantity.replace(/^\w/, c => c.toUpperCase())} — ${subject}`, subject, calc, assumptions: Object.values(got).map(g => g.assumption), applicability, classification: "in_place", ...(table ? { table } : {}) };
    const summary = calc.status === "calculated"
      ? hasGeometry ? `${calc.quantity.replace(/^\w/, c => c.toUpperCase())}, ${subject}: ${fmt(calc.value.central / 1e6, 2)} MMstb${calc.value.low !== null ? ` (${fmt(calc.value.low / 1e6, 2)}–${fmt(calc.value.high! / 1e6, 2)})` : ""}` : `${calc.quantity.replace(/^\w/, c => c.toUpperCase())}, ${subject}: ${fmt(calc.value.central)} stb/acre-ft`
      : `${main.quantity.replace(/^\w/, c => c.toUpperCase())} for ${subject} not calculated: ${calc.reason}`;
    const e = recordEngineering(ctx, "volumetric_oil_in_place", ev, { derivedFrom: Object.values(got).flatMap(g => (g.evidence ? [g.evidence.id] : [])), units, summary, engine: "volumetrics", inputFlags, recipe: { engine, inputs, options: { saturationBasis: i.saturation_basis } } });
    return answer(e);
  },
};

export const ENGINEERING_TOOLS: readonly ToolDef[] = [reservoirAcreage, volumetricOilInPlace];
