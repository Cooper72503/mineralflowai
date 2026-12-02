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
import type { Assumption, EngineeringEvidence, EngineeringGroup, FieldProductionSummary } from "./contracts";
import { stopped, toStb, type Calc, type Input, type SourceKind, type Unit, type UsedInput } from "../engineering/evidence";
import { futureRecoverable, historicalRecovery, NOT_RESERVES, PROCESS_LABEL, ultimateRecoverable, type RecoveryProcess } from "../engineering/recovery";
import { materialBalanceOoip, remainingOilInPlace, type Aquifer, type CumulativeProduction, type MbInitial, type MbPoint } from "../engineering/depletion";
import { co2Miscibility, co2Screening, co2Utilization, displacementEfficiency, incrementalRecovery, mobilityRatio, volumetricSweep } from "../engineering/eor";
import { cornerEnvelope } from "../engineering/uncertainty";
import { thicknessStats, type ThicknessStats } from "../engineering/thickness";
import { bufferedArea, convexHull, distinctLocations, FT2_PER_ACRE, median, nearestNeighbourFt, polygonArea, polygonPerimeter, projectToFeet, unprojectFromFeet } from "../engineering/acreage";
import { hydrocarbonPoreVolume, oilInPlace, oilInPlacePerAcreFoot, type Envelope, type VolumetricInputs } from "../engineering/volumetrics";
import { ROZ_DATASET } from "../geology/san-andres-roz";
import { fitArpsDecline, fitArpsDeclineWindowed, forecastToTerminalRate, type DeclineCurveFit } from "../trrc/decline-curve";
import { defaultAssumptions, evaluatePrototype, type AssumptionKey, type EconomicsAsset, type EconomicsAssumptions } from "../trrc/economics-provider";
import { getPriceDeck } from "../trrc/eia-pricing";
import { classifyBasin } from "../trrc/basin-benchmarks";
import { MEASUREMENTS } from "../geology/evidence/registry";
import { normUnit, statedNumbers, unitOf, valueAt, type EvidenceItem, type Level } from "./ledger";
import { err, json, notAnInput, obj, str, strs, type ToolContext, type ToolDef } from "./tool-kit";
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
  // Well-list tools count wells by map status (statuses.oil, counts.injection …) without declaring the unit.
  if (["list_field_wells", "find_nearby_wells", "find_wells_around_field"].includes(e.tool) && /^(statuses|counts)\.\w+$/.test(path)) return "count";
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
  { const no = notAnInput(e, label); if (no) return no; }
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

const RESERVES_ASK = /\breserves\b|\b(?:proved|proven|probable|possible)\s+(?:developed\s+|undeveloped\s+)?reserve\b|\b(?:1P|2P|3P|PDP|PUD|PDNP)\b/i;
/** Refusal for a request that frames an estimate as reserves. */
export const reservesRefusal = (where: string) => err(`${where} frames the estimate as reserves. MineralFlow never classifies an estimate as proved, probable or possible reserves: reserves need a defined development project, costs, prices and commerciality under SPE-PRMS, which these tools do not establish. Restate it as oil in place, technically recoverable oil, historical recovery, a forecast or an economic screening.`);
/** Reserves wording left in a text once the standard disclaimers and negated phrases are removed. */
export function reservesLanguage(text: string): string | null {
  const t = text.split(NOT_RESERVES).join(" ").replace(/\b(?:not|never|no|nor|without)\b[^.;:]*?\breserves\b/gi, " ").replace(/reserves need a defined development project[^.]*\./gi, " ");
  const m = t.match(/[^.]*(?:\breserves\b|\b(?:proved|proven|probable|possible)\s+(?:developed\s+|undeveloped\s+)?reserve\b)[^.]*/i);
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

// ─── production and oil in place for depletion and recovery ────────────────

const OIL_UNITS: readonly Unit[] = ["stb", "bbl", "Mstb", "MMstb", "MMbbl"];
/** TRRC's online Production Data Query starts with January 1993 production. */
export const ONLINE_LEASE_HISTORY_START = "1993-01";
const nextMonthStart = (ym: string) => { const [y, m] = ym.split("-").map(Number); return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`; };
/** An as-of date from "YYYY" (end of that year), "YYYY-MM" (end of that month) or "YYYY-MM-DD". */
function asOfDate(s: string | null | undefined): string | null {
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  if (/^\d{4}-\d{2}$/.test(s)) return nextMonthStart(s);
  if (/^\d{4}$/.test(s)) return `${Number(s) + 1}-01-01`;
  return null;
}
/** A date-like value ("YYYY", "YYYY-MM", "YYYY-MM-DD" or a year number) as YYYY-MM. */
function monthOf(v: unknown): string | null {
  if (typeof v === "number" && Number.isInteger(v) && v > 1850 && v < 2100) return `${v}-01`;
  if (typeof v !== "string") return null;
  const m = v.match(/^(\d{4})(?:-(\d{2}))?/);
  return m ? `${m[1]}-${m[2] ?? "01"}` : null;
}

interface ProductionRead {
  npBbl: number; asOf: string; coverage: "since_first_production" | "partial"; coverageNote: string;
  level: "reservoir" | "field" | "unit" | "lease" | "well"; sources: EvidenceItem[]; subjects: string[]; flags: string[];
  /** Cumulative oil at the end of each year with data (bbl). */
  cumulativeByYear: [string, number][];
  firstMonth: string | null;
}

type Monthly = { month: string; oilBbl: number | null };
const isFieldSummary = (d: unknown): d is FieldProductionSummary => !!d && typeof d === "object" && "fieldNo" in d && Array.isArray((d as { annual?: unknown }).annual);

/** Cumulative production from production evidence, with how much of the reservoir's history it covers. */
async function productionFrom(ctx: ToolContext, ids: string[], bulkField: string, firstProduction: Ref): Promise<ProductionRead | string> {
  const sources: EvidenceItem[] = [], flags: string[] = [];
  if (bulkField.trim()) {
    const bulk = ctx.adapters.bulk;
    if (!bulk) return "The TRRC bulk field tables are not available on this server; use get_lease_production, or a published cumulative from search_published_studies.";
    const key = bulkField.trim(), s = await bulk.fieldProduction(/^\d{8}$/.test(key) ? { number: key } : { name: key }).catch(e => `failed: ${e instanceof Error ? e.message : String(e)}`);
    if (typeof s === "string") return `The bulk field tables could not be read (${s}).`;
    if (!s) return `The bulk TRRC field tables hold no field "${key}".`;
    sources.push(ctx.ledger.addEvidence({ tool: "bulk_field_production", kind: "record", units: { cumulativeOilBbl: "bbl", cumulativeGasMcf: "mcf", depthFt: "ft", "annual[].oilBbl": "bbl", "annual[].gasMcf": "mcf", "annual[].wells": "count" },
      summary: `TRRC field ${s.fieldNo} ${s.fieldName}: cumulative oil ${s.cumulativeOilBbl === null ? "not stated" : `${fmt(s.cumulativeOilBbl)} bbl`} as of ${s.asOf ?? "—"}`, source: { label: `${s.source.dataset} (${s.source.file})`, sha256: s.source.sha256 }, scope: { level: "field", subject: s.fieldName }, data: s }));
  }
  for (const id of ids) { const e = ctx.ledger.evidence.get(id); if (!e) return `${id} is not in the ledger`; sources.push(e); }
  if (!sources.length) return "no production evidence was given";
  const series: { e: EvidenceItem; rows: Monthly[] }[] = [];
  type Cum = { e: EvidenceItem; bbl: number; asOf: string; coverage: "since_first_production" | "partial"; note: string; annual: [string, number][] };
  let cum = null as Cum | null;
  for (const e of sources) {
    const d = e.data as Record<string, unknown>;
    if (e.tool === "get_lease_production" && Array.isArray(d.monthly)) { series.push({ e, rows: (d.monthly as Monthly[]).filter(r => typeof r.month === "string") }); continue; }
    let c: Cum | null = null;
    if (isFieldSummary(d)) {
      const annual = d.annual.filter(a => typeof a.oilBbl === "number").sort((a, b) => a.year - b.year);
      if (d.cumulativeOilBbl !== null && asOfDate(d.asOf)) {
        let run = d.cumulativeOilBbl - annual.reduce((s, a) => s + (a.oilBbl ?? 0), 0);
        c = { e, bbl: d.cumulativeOilBbl, asOf: asOfDate(d.asOf)!, coverage: "since_first_production", note: `cumulative from the TRRC field table for field ${d.fieldNo} (since discovery${d.discoveryDate ? `, ${d.discoveryDate}` : ""})`, annual: annual.map(a => [String(a.year), (run += a.oilBbl ?? 0)] as [string, number]) };
      } else if (annual.length) {
        const disc = monthOf(d.discoveryDate);
        const complete = !!disc && Number(disc.slice(0, 4)) >= annual[0].year;
        let run = 0;
        c = { e, bbl: annual.reduce((s, a) => s + (a.oilBbl ?? 0), 0), asOf: `${annual.at(-1)!.year + 1}-01-01`, coverage: complete ? "since_first_production" : "partial", note: `sum of the field's annual oil ${annual[0].year}–${annual.at(-1)!.year}${complete ? ", from its discovery year" : disc ? `; discovery ${d.discoveryDate} precedes the first year listed` : "; the discovery date is not stated"}`, annual: annual.map(a => [String(a.year), (run += a.oilBbl ?? 0)] as [string, number]) };
      } else return `${e.id} states neither a cumulative nor annual oil volumes`;
    } else if (e.tool === "search_published_studies" && (d as { quantity?: string }).quantity === "cumulative_oil") {
      const m = registryOf(e), v = fromEvidence(ctx, "cumulative oil", { evidence: e.id, path: "value" }, OIL_UNITS, { noRange: true });
      if (typeof v === "string") return v;
      if (!m?.asOf || !m.coverage) return `${e.id} does not state the date and coverage of its cumulative`;
      const bbl = (v.input.unit === "MMbbl" || v.input.unit === "MMstb" ? 1e6 : v.input.unit === "Mstb" ? 1e3 : 1) * v.input.value;
      c = { e, bbl, asOf: m.asOf, coverage: m.coverage, note: `published cumulative as of ${m.asOf} (${m.coverage === "since_first_production" ? "since first production" : "a partial window"})`, annual: [[m.asOf.slice(0, 4), bbl]] };
    } else return `${e.id} (${e.tool}) is not a production record this tool reads: give get_lease_production series, a TRRC field-table summary, or a published cumulative`;
    if (cum) return `give at most one cumulative figure (${cum.e.id} and ${e.id} are both cumulatives)`;
    cum = c;
  }
  // Monthly series summed by month (several leases of one reservoir).
  const byMonth = new Map<string, number>();
  for (const s of series) for (const r of s.rows) if (typeof r.oilBbl === "number") byMonth.set(r.month, (byMonth.get(r.month) ?? 0) + r.oilBbl);
  const months = [...byMonth.keys()].sort();
  const firstMonth = series.length ? series.map(s => s.rows[0]?.month).filter(Boolean).sort()[0] ?? null : null;
  const startMonth = cum ? cum.asOf.slice(0, 7) : null;
  const added = months.filter(m => !startMonth || m >= startMonth);
  const np = (cum?.bbl ?? 0) + added.reduce((s, m) => s + byMonth.get(m)!, 0);
  const lastMonth = months.at(-1) ?? null;
  const asOf = [cum?.asOf, lastMonth ? nextMonthStart(lastMonth) : null].filter((x): x is string => !!x).sort().at(-1)!;
  let coverage: ProductionRead["coverage"], coverageNote: string;
  if (cum) {
    const gap = !!firstMonth && !!startMonth && firstMonth > startMonth;
    coverage = cum.coverage === "since_first_production" && !gap ? "since_first_production" : "partial";
    coverageNote = `${cum.note}${series.length ? `; monthly volumes added from ${startMonth}${gap ? `, but the series starts only in ${firstMonth}, leaving a gap` : ""}` : ""}`;
    if (series.length && series.some(s => s.e.scope.subject !== cum!.e.scope.subject)) flags.push(`The cumulative (${cum.e.scope.subject}) and the monthly series (${[...new Set(series.map(s => s.e.scope.subject))].join(", ")}) describe different subjects; the splice is valid only if those leases carry all of that production after ${cum.asOf}.`);
  } else {
    const fp = firstProduction.evidence ? (() => { const e = ctx.ledger.evidence.get(firstProduction.evidence); return e ? { e, month: monthOf(valueAt(e.data, firstProduction.path)) } : null; })() : null;
    if (firstProduction.evidence && !fp?.month) return `first_production: ${firstProduction.evidence} has no date at "${firstProduction.path}"`;
    if (fp) sources.push(fp.e);
    const fromStart = !!fp?.month && !!firstMonth && fp.month >= firstMonth;
    coverage = fromStart ? "since_first_production" : "partial";
    coverageNote = fromStart ? `monthly lease production from ${firstMonth}; first production ${fp!.month} (${fp!.e.id}) falls within the series`
      : firstMonth && firstMonth <= ONLINE_LEASE_HISTORY_START ? `monthly lease production from ${firstMonth}: TRRC's online lease history begins in January 1993, so production before then is not included`
      : `monthly lease production from ${firstMonth}; no evidence shows the reservoir first produced then (a unit lease carries its predecessor leases' earlier production under other lease numbers)`;
  }
  const yearly = new Map<string, number>();
  let run = cum?.bbl ?? 0;
  for (const [y, v] of cum?.annual ?? []) yearly.set(y, v);
  for (const m of added) { run += byMonth.get(m)!; yearly.set(m.slice(0, 4), run); }
  const levels = sources.map(e => e.scope.level);
  const level = levels.includes("lease") && !levels.includes("field") ? "lease" : "field";
  return { npBbl: np, asOf, coverage, coverageNote, level, sources, subjects: [...new Set(sources.map(e => e.scope.subject))], flags, cumulativeByYear: [...yearly.entries()].sort(), firstMonth: cum ? cum.annual[0]?.[0] ?? null : firstMonth };
}

const ORIGINAL_QUANTITIES = /^(material-balance )?original oil in place$/;
/** The oil in place a depletion or recovery calculation divides by, and whether it is the original volume. */
function ooipFrom(ctx: ToolContext, r: Ref, stated: boolean): { got: Got; original: boolean; flags: string[] } | string {
  if (!r.evidence) return "original oil in place: no evidence given";
  const g = fromEvidence(ctx, "original oil in place", r, OIL_UNITS);
  if (typeof g === "string") return g;
  const e = g.evidence!, flags: string[] = [];
  let known: boolean | null = null;
  const q = (e.data as { calc?: { status?: string; quantity?: string } } | null)?.calc;
  if (q?.status === "calculated" && q.quantity) known = ORIGINAL_QUANTITIES.test(q.quantity);
  const m = registryOf(e);
  if (m) known = m.quantity === "original_oil_in_place" && m.saturationBasis !== "present";
  if (known === false && stated) return `${e.id} is ${q?.quantity ?? "oil in place at a present-day saturation"}, not original oil in place`;
  if (known === null) flags.push(`That the oil in place (${e.id}) is the original volume is stated by the investigation, not by its source.`);
  if (g.analog) flags.push(g.analog);
  return { got: g, original: known ?? stated, flags };
}

const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
/** Subjects of an evidence item and of everything it was derived from. */
function chainSubjects(ctx: ToolContext, id: string, out = new Set<string>()): Set<string> {
  const e = ctx.ledger.evidence.get(id);
  if (!e || out.has(`#${id}`)) return out;
  out.add(`#${id}`); out.add(norm(e.scope.subject));
  for (const d of e.derivedFrom ?? []) chainSubjects(ctx, d, out);
  return out;
}

const DEPLETION_PARAMS = {
  subject: str("The reservoir, unit or lease the result describes"),
  ooip: ref("Original oil in place of this reservoir: a volumetric_oil_in_place or material_balance result at 'calc.value.central' (its low/high are read automatically), or a published value"),
  ooip_is_original: { type: "boolean", description: "Whether that oil in place is the original (pre-production) volume; checked against the source where it says" } as JsonSchema,
  production_evidence: strs("Production evidence ids: get_lease_production series (summed by month when several leases make up the reservoir) and at most one cumulative figure (a published cumulative, or a TRRC field-table summary) to which later monthly volumes are added"),
  bulk_field: str("TRRC field number or exact field name to read the field's production from the bulk TRRC field tables, or empty"),
  first_production: ref("When the production series may start at first production: the date the reservoir first produced (a discovery or first completion date)"),
  same_reservoir_basis: str("Why the production and the oil in place describe the same reservoir (the wells, leases and area they share); required when the evidence does not show it"),
};
type DepletionArgs = { subject: string; ooip: Ref; ooip_is_original: boolean; production_evidence: string[]; bulk_field: string; first_production: Ref; same_reservoir_basis: string };

interface DepletionBase { subject: string; ooip: { got: Got; original: boolean } | null; prod: ProductionRead | null; production: CumulativeProduction | null; flags: string[]; assumptions: Assumption[]; derived: string[]; applicability: string[] }

/** Shared reading for historical_recovery, remaining_oil_in_place and recovery_scenarios; a string is a refusal. */
async function depletionBase(ctx: ToolContext, i: DepletionArgs, needProduction = true): Promise<DepletionBase | string> {
  if (RESERVES_ASK.test(i.subject)) return "reserves";
  const subject = i.subject.trim() || "reservoir", problems: string[] = [], flags: string[] = [];
  const o = i.ooip.evidence ? ooipFrom(ctx, i.ooip, i.ooip_is_original) : null;
  if (typeof o === "string") problems.push(o);
  const p = i.production_evidence.length || i.bulk_field.trim() ? await productionFrom(ctx, i.production_evidence, i.bulk_field, i.first_production) : null;
  if (typeof p === "string") problems.push(p);
  if (problems.length) return `Inputs refused: ${problems.join("; ")}`;
  const ooip = o && typeof o !== "string" ? o : null, prod = p && typeof p !== "string" ? p : null;
  if (ooip) flags.push(...ooip.flags);
  if (prod) flags.push(...prod.flags);
  // Do the production and the oil in place describe the same reservoir?
  if (ooip && prod) {
    const chain = chainSubjects(ctx, ooip.got.evidence!.id);
    const shared = prod.subjects.some(s => chain.has(norm(s)));
    if (!shared && !i.same_reservoir_basis.trim()) return `Inputs refused: the production (${prod.subjects.join(", ")}) and the oil in place (derived from ${[...chain].filter(s => !s.startsWith("#")).slice(0, 6).join(", ")}) do not share a subject in the evidence. State in same_reservoir_basis why they describe the same reservoir (the wells, leases and area they share), or use production and oil in place for the same reservoir.`;
    if (!shared) flags.push(`The production (${prod.subjects.join(", ")}) and the oil in place are tied to the same reservoir by the investigation's statement, not by shared evidence: ${i.same_reservoir_basis.trim()}`);
  }
  if (!needProduction && !prod) { /* recovery scenarios may run on oil in place alone */ }
  const production: CumulativeProduction | null = prod ? { oil: { value: prod.npBbl, unit: "bbl", source: { kind: "production_record", citation: prod.sources.map(e => `${e.source.label} [${e.id}]`).join("; "), locator: prod.coverageNote }, basis: prod.coverageNote }, asOf: prod.asOf, coverage: prod.coverage, attribution: { level: prod.level, name: subject } } : null;
  const assumptions: Assumption[] = [...(ooip ? [ooip.got.assumption] : []), ...(prod ? [{ name: "cumulative oil production", value: r0(prod.npBbl), unit: "bbl", basis: "evidence" as const, source: `${prod.sources.map(e => `${e.source.label} [${e.id}]`).join("; ")} — ${prod.coverageNote}` }] : [])];
  const applicability = [
    ...(prod ? [`Production as of ${prod.asOf}: ${prod.coverageNote}.`, ...(prod.level === "lease" ? ["Lease production is reported by lease, never by well or by reservoir interval; it is the reservoir's only where the lease's wells produce from it alone."] : ["Field production covers every lease and reservoir TRRC assigns to the field."])] : []),
    ...(ooip ? [`Oil in place from ${ooip.got.evidence!.id}${ooip.got.analog ? " (a regional analog)" : ""}.`] : []),
  ];
  return { subject, ooip, prod, production, flags, assumptions, derived: [...(ooip ? [ooip.got.evidence!.id] : []), ...(prod ? prod.sources.map(e => e.id) : [])], applicability };
}

const depletionRefusal = (s: string) => (s === "reserves" ? reservesRefusal("The subject") : err(s));

// ─── historical_recovery ────────────────────────────────────────────────────

const historicalRecoveryTool: ToolDef = {
  spec: { name: "historical_recovery", description: "Recovery to date: cumulative oil produced (Np) over original oil in place (N), with the OOIP envelope carried, using MineralFlow's recovery engine. Production comes from get_lease_production series (summed across a unit's leases), a TRRC field-table summary, a published cumulative, or the bulk TRRC field tables; the tool states how much of the history it covers — TRRC's online lease history starts in January 1993, so a lease that produced earlier is understated unless an earlier cumulative is added. Historical, not a forecast.", parameters: obj(DEPLETION_PARAMS) },
  async run(i: DepletionArgs, ctx) {
    const b = await depletionBase(ctx, i);
    if (typeof b === "string") return depletionRefusal(b);
    const engine = historicalRecovery({ ooip: b.ooip?.got.input, ooipIsOriginal: b.ooip?.original, production: b.production ?? undefined, reservoirScope: b.subject });
    const calc: Calc<Envelope & { asOf: string; npBbl: number; ooipStb: number; coverage: string; percent: number }> = engine.status === "calculated"
      ? { ...engine, value: { ...engine.value, npBbl: b.prod!.npBbl, ooipStb: engine.inputs[0].value, coverage: b.prod!.coverage, percent: r1(engine.value.central * 100) }, flags: [...new Set([...b.flags, ...engine.flags, ...(b.prod!.coverage === "partial" ? [`Coverage: ${b.prod!.coverageNote}.`] : [])])] }
      : engine;
    const N = engine.status === "calculated" ? engine.inputs[0].value : null;
    const series = b.prod && b.prod.cumulativeByYear.length ? [{ name: "Cumulative oil", unit: "bbl", points: b.prod.cumulativeByYear }, ...(N ? [{ name: "Recovery factor to date (central oil in place)", unit: "fraction", points: b.prod.cumulativeByYear.map(([y, v]) => [y, v / N] as [string, number]) }] : [])] : undefined;
    const applicability = [...b.applicability, "Recovery to date only: it says nothing about what remains recoverable.", ...(b.prod?.coverage === "partial" ? ["Production covers only part of the history, so recovery to date is understated."] : [])];
    const ev: EngineeringEvidence<unknown> = { group: "depletion", title: `Historical recovery — ${b.subject}`, subject: b.subject, calc, assumptions: b.assumptions, applicability, classification: "historical",
      ...(calc.status === "calculated" ? { table: { columns: ["Quantity", "Low", "Central", "High", "Unit"], rows: [["Original oil in place", ...mmOf(b.ooip!.got.input), "MMstb"], ["Cumulative oil", null, b.prod!.npBbl / 1e6, null, "MMbbl"], ["Recovery factor to date", calc.value.low, calc.value.central, calc.value.high, "fraction"]] } } : {}), ...(series ? { series } : {}) };
    const units = { "calc.value.central": "fraction", "calc.value.low": "fraction", "calc.value.high": "fraction", "calc.value.percent": "percent", "calc.value.npBbl": "bbl", "calc.value.ooipStb": "stb" };
    const summary = calc.status === "calculated" ? `Historical recovery of ${b.subject}: ${calc.value.percent}% of original oil in place as of ${calc.value.asOf}${calc.value.coverage === "partial" ? " (production history incomplete; understated)" : ""}` : `Historical recovery of ${b.subject} not calculated: ${calc.reason}`;
    const e = recordEngineering(ctx, "historical_recovery", ev, { derivedFrom: b.derived, units, summary, engine: "recovery", inputFlags: b.flags, recipe: b.ooip && b.production ? { engine: "historical_recovery", inputs: { ooip: b.ooip.got.input, np: b.production.oil }, options: { ooipIsOriginal: b.ooip.original, asOf: b.production.asOf, coverage: b.production.coverage, subject: b.subject } } : undefined });
    return answer(e);
  },
};
/** An oil-volume input as [low, central, high] million stock-tank barrels. */
const mmOf = (x: Input): [number | null, number, number | null] => [x.low !== undefined ? toStb(x.low, x.unit)! / 1e6 : null, toStb(x.value, x.unit)! / 1e6, x.high !== undefined ? toStb(x.high, x.unit)! / 1e6 : null];

// ─── remaining_oil_in_place ─────────────────────────────────────────────────

const remainingOilTool: ToolDef = {
  spec: { name: "remaining_oil_in_place", description: "Remaining oil in place (N − Np) as of the production's date, using MineralFlow's depletion engine: a reservoir-wide inventory that says nothing about where the oil is or whether it can flow. Same inputs as historical_recovery. It stops when the production record does not run from first production (TRRC online lease history starts in January 1993) and names the earlier production it needs.", parameters: obj(DEPLETION_PARAMS) },
  async run(i: DepletionArgs, ctx) {
    const b = await depletionBase(ctx, i);
    if (typeof b === "string") return depletionRefusal(b);
    const engine = remainingOilInPlace({ ooip: b.ooip?.got.input, ooipIsOriginal: b.ooip?.original, production: b.production ?? undefined, reservoirScope: b.subject });
    const calc: Calc<Envelope & { asOf: string; npBbl: number; mmstb: { low: number | null; central: number; high: number | null } }> = engine.status === "calculated"
      ? { ...engine, value: { ...engine.value, npBbl: b.prod!.npBbl, mmstb: MM(engine.value) }, flags: [...new Set([...b.flags, ...engine.flags])] }
      : { ...engine, missing: [...engine.missing, ...(b.prod?.coverage === "partial" ? [`cumulative oil produced before ${b.prod.firstMonth ?? "the start of this record"} (a published or TRRC field-table cumulative to that date), or evidence that the reservoir first produced within the record — ${b.prod.coverageNote}`] : [])] };
    const applicability = [...b.applicability, "Inventory only: not where the remaining oil is, its saturation distribution, or whether it can flow to a well.", "Remaining oil in place is not recoverable oil."];
    const ev: EngineeringEvidence<unknown> = { group: "depletion", title: `Remaining oil in place — ${b.subject}`, subject: b.subject, calc, assumptions: b.assumptions, applicability, classification: "in_place",
      ...(calc.status === "calculated" ? { table: { columns: ["Quantity", "Low", "Central", "High", "Unit"], rows: [["Remaining oil in place", calc.value.mmstb.low, calc.value.mmstb.central, calc.value.mmstb.high, "MMstb"], ["Cumulative oil", null, b.prod!.npBbl / 1e6, null, "MMbbl"]] } } : {}) };
    const units = { "calc.value.central": "stb", "calc.value.low": "stb", "calc.value.high": "stb", "calc.value.mmstb.central": "MMstb", "calc.value.mmstb.low": "MMstb", "calc.value.mmstb.high": "MMstb", "calc.value.npBbl": "bbl" };
    const summary = calc.status === "calculated" ? `Remaining oil in place, ${b.subject}: ${fmt(calc.value.mmstb.central, 2)} MMstb as of ${calc.value.asOf}` : `Remaining oil in place of ${b.subject} not calculated: ${calc.reason}`;
    const e = recordEngineering(ctx, "remaining_oil_in_place", ev, { derivedFrom: b.derived, units, summary, engine: "depletion", inputFlags: b.flags, recipe: b.ooip && b.production ? { engine: "remaining_oil_in_place", inputs: { ooip: b.ooip.got.input, np: b.production.oil }, options: { ooipIsOriginal: b.ooip.original, asOf: b.production.asOf, coverage: b.production.coverage, subject: b.subject } } : undefined });
    return answer(e, calc.status === "stopped" ? { needed: calc.missing } : {});
  },
};

// ─── recovery_scenarios ─────────────────────────────────────────────────────

const PROCESSES: RecoveryProcess[] = ["primary", "waterflood", "co2_eor"];
type ScenarioRow = { process: RecoveryProcess; label: string; status: "calculated" | "stopped"; rf: { low: number | null; central: number; high: number | null } | null; eur: Envelope | null; future: Envelope | null; reason: string | null; rfSource: string | null };

/** Re-run a recovery scenario (shared with sensitivity_analysis): the future volume when production is complete, else the ultimate. */
function scenarioRun(process: RecoveryProcess, inputs: Record<string, Input>, o: { ooipIsOriginal: boolean; asOf?: string; coverage?: "since_first_production" | "partial"; subject: string }) {
  const production: CumulativeProduction | undefined = inputs.np && o.asOf && o.coverage ? { oil: inputs.np, asOf: o.asOf, coverage: o.coverage, attribution: { level: "reservoir", name: o.subject } } : undefined;
  if (production?.coverage === "since_first_production") return { future: futureRecoverable({ ooip: inputs.ooip, ooipIsOriginal: o.ooipIsOriginal, production, ultimateRecoveryFactor: inputs[`rf_${process}`], process, reservoirScope: o.subject }), eur: null };
  return { future: null, eur: ultimateRecoverable({ ooip: inputs.ooip, ooipIsOriginal: o.ooipIsOriginal, ultimateRecoveryFactor: inputs[`rf_${process}`], process }) };
}

const RF_SPEC: Spec = Object.fromEntries(PROCESSES.map(p => [`rf_${p}`, { label: `ultimate recovery factor (${PROCESS_LABEL[p]})`, want: ["fraction", "percent"] as Unit[] }]));

const recoveryScenarios: ToolDef = {
  spec: { name: "recovery_scenarios", description: "Technically recoverable oil by recovery process — primary depletion, waterflood, CO2 EOR — from original oil in place and an ultimate recovery factor for each process taken from evidence (a published study or field performance via search_published_studies, e.g. the DOE ROZ partition's 'partition.technicallyRecoverablePctOip'; or an eor_assessment result), never assumed. With production that runs from first production it states the future recoverable volume (EUR − Np) per process; otherwise only the ultimate volume (N × RF). Each process's factor is the cumulative ultimate recovery under that process, as its source defines it. Technically recoverable resources, not reserves.",
    parameters: obj({ ...DEPLETION_PARAMS, factors: refList(PROCESSES.map(p => `rf_${p}`), "One ultimate recovery factor per process you have evidence for: rf_primary, rf_waterflood, rf_co2_eor"), requester_assumptions: requesterList(PROCESSES.map(p => `rf_${p}`)) }) },
  async run(i: DepletionArgs & { factors: NamedRef[]; requester_assumptions: RequesterValue[] }, ctx) {
    const b = await depletionBase(ctx, i, false);
    if (typeof b === "string") return depletionRefusal(b);
    const { got, problems } = collect(ctx, RF_SPEC, i.factors, i.requester_assumptions);
    if (problems.length) return err(`Inputs refused: ${problems.join("; ")}`);
    const inputFlags = [...b.flags, ...Object.values(got).map(g => g.analog).filter((x): x is string => !!x)];
    for (const [k, g] of Object.entries(got)) if (g.evidence?.tool === "search_published_studies" && /technicallyRecoverablePctOip/.test(g.input.basis ?? "")) inputFlags.push(`${RF_SPEC[k].label}: the DOE/NETL ROZ figure is CO2-EOR technically recoverable oil as a share of residual-oil-zone oil in place in the fairway outside existing fields — an analog for any other target.`);
    const complete = b.production?.coverage === "since_first_production";
    const inputs: Record<string, Input> = { ...(b.ooip ? { ooip: b.ooip.got.input } : {}), ...(b.production ? { np: b.production.oil } : {}), ...Object.fromEntries(Object.entries(got).map(([k, g]) => [k, g.input])) };
    const opts = { ooipIsOriginal: b.ooip?.original ?? false, asOf: b.production?.asOf, coverage: b.production?.coverage, subject: b.subject };
    const rows: ScenarioRow[] = [], usedInputs: UsedInput[] = [];
    for (const p of PROCESSES) {
      if (!got[`rf_${p}`]) continue;
      const r = scenarioRun(p, inputs, opts), c = r.future ?? r.eur!;
      const rf = got[`rf_${p}`].input, k = rf.unit === "percent" ? 0.01 : 1;
      const row: ScenarioRow = { process: p, label: PROCESS_LABEL[p], status: c.status, rf: { low: rf.low !== undefined ? rf.low * k : null, central: rf.value * k, high: rf.high !== undefined ? rf.high * k : null }, eur: null, future: null, reason: c.status === "stopped" ? c.reason : null, rfSource: got[`rf_${p}`].assumption.source };
      if (r.future?.status === "calculated") { row.eur = r.future.value.eur; row.future = r.future.value.future; }
      else if (r.eur?.status === "calculated") row.eur = r.eur.value;
      if (c.status === "calculated") for (const x of c.inputs) if (!usedInputs.some(u => u.symbol === x.symbol && u.name === x.name && u.value === x.value)) usedInputs.push(x.symbol === "RF" ? { ...x, name: `ultimate recovery factor (${PROCESS_LABEL[p]})`, symbol: `RF_${p}` } : x);
      rows.push(row);
    }
    const ok = rows.filter(r => r.status === "calculated");
    const EQ = complete ? "EUR = N × RF_ultimate;  future = EUR − Np" : "EUR = N × RF_ultimate";
    const missing = [...(!b.ooip ? ["original oil in place for this reservoir"] : []), ...(!rows.length ? ["an ultimate recovery factor for at least one process (primary, waterflood, CO2 EOR) from evidence — a published study, field performance, or an eor_assessment result; it is never assumed"] : [])];
    const ordered = ok.map(r => r.rf!.central);
    const flags = [...new Set([...inputFlags,
      ...(ordered.some((v, k) => k > 0 && v < ordered[k - 1]) ? ["The ultimate recovery factors do not increase from primary to waterflood to CO2 EOR: check whether a source states an incremental rather than a cumulative factor."] : []),
      ...(!complete ? [b.production ? `Future recoverable oil is not stated: the production record does not run from first production (${b.prod!.coverageNote}).` : "Future recoverable oil is not stated: no production evidence was given."] : []),
      ...rows.filter(r => r.status === "stopped").map(r => `${r.label}: ${r.reason}`),
      NOT_RESERVES])];
    const calc: Calc<{ scenarios: ScenarioRow[]; complete: boolean; asOf: string | null; npBbl: number | null }> = missing.length || !ok.length
      ? { status: "stopped", quantity: "technically recoverable oil by process", equation: EQ, missing, invalid: rows.filter(r => r.status === "stopped").map(r => `${r.label}: ${r.reason}`), reason: [missing.length ? `missing ${missing.join("; ")}` : "", ...rows.map(r => `${r.label}: ${r.reason}`)].filter(Boolean).join("; ") + ". The calculation was not performed." }
      : { status: "calculated", quantity: "technically recoverable oil by process", value: { scenarios: rows, complete, asOf: b.production?.asOf ?? null, npBbl: b.prod?.npBbl ?? null }, unit: "stb", equation: EQ, method: `Evidenced ultimate recovery factor per process (${ok.map(r => r.label).join(", ")})`, inputs: usedInputs, flags };
    const mm = (x: number | null | undefined) => (x === null || x === undefined ? null : x / 1e6);
    const table = ok.length ? { columns: ["Process", "Ultimate RF low", "Ultimate RF central", "Ultimate RF high", "Ultimate recoverable central (MMstb)", "Ultimate low", "Ultimate high", "Future recoverable central (MMstb)", "Future low", "Future high"],
      rows: ok.map(r => [r.label, r.rf!.low, r.rf!.central, r.rf!.high, mm(r.eur!.central), mm(r.eur!.low), mm(r.eur!.high), mm(r.future?.central), mm(r.future?.low), mm(r.future?.high)]) } : undefined;
    const applicability = [...b.applicability, "Technically recoverable for the stated process: no development plan, cost, price or commerciality is applied.", "Each recovery factor comes from its cited source and applies to this reservoir only as far as that source's reservoir, process and pattern resemble it.", NOT_RESERVES];
    const ev: EngineeringEvidence<unknown> = { group: "recovery", title: `Recovery scenarios — ${b.subject}`, subject: b.subject, calc, assumptions: [...b.assumptions, ...Object.values(got).map(g => g.assumption)], applicability, classification: "technically_recoverable", ...(table ? { table } : {}) };
    const units: Record<string, string> = { "calc.value.npBbl": "bbl", "calc.value.scenarios[].rf.central": "fraction", "calc.value.scenarios[].rf.low": "fraction", "calc.value.scenarios[].rf.high": "fraction" };
    for (const q of ["eur", "future"]) for (const f of ["central", "low", "high"]) units[`calc.value.scenarios[].${q}.${f}`] = "stb";
    const summary = calc.status === "calculated" ? `Technically recoverable oil by process, ${b.subject}: ${ok.map(r => `${r.label} ${fmt(mm(r.future?.central ?? r.eur!.central), 1)} MMstb ${r.future ? "future" : "ultimate"}`).join("; ")}` : `Recovery scenarios for ${b.subject} not calculated: ${calc.reason}`;
    const e = recordEngineering(ctx, "recovery_scenarios", ev, { derivedFrom: [...b.derived, ...Object.values(got).flatMap(g => (g.evidence ? [g.evidence.id] : []))], units, summary, engine: "recovery", inputFlags, recipe: { engine: "recovery_scenarios", inputs, options: { ...opts, processes: ok.map(r => r.process) } } });
    return answer(e);
  },
};

// ─── production_forecast ────────────────────────────────────────────────────

/** Monthly oil summed across production series, oldest first; months no series reported are null. */
function monthlyOil(ctx: ToolContext, ids: string[]): { rows: Monthly[]; sources: EvidenceItem[]; gas: Map<string, number> } | string {
  const by = new Map<string, number | null>(), gas = new Map<string, number>(), sources: EvidenceItem[] = [];
  for (const id of ids) {
    const e = ctx.ledger.evidence.get(id);
    if (!e) return `${id} is not in the ledger`;
    const rows = (e.data as { monthly?: (Monthly & { casingheadGasMcf?: number | null; gasMcf?: number | null })[] } | null)?.monthly;
    if (e.tool !== "get_lease_production" || !Array.isArray(rows) || !rows.length) return `${id} holds no monthly production (use get_lease_production)`;
    sources.push(e);
    for (const r of rows) {
      by.set(r.month, typeof r.oilBbl === "number" ? (by.get(r.month) ?? 0) + r.oilBbl : by.get(r.month) ?? null);
      const g = (r.casingheadGasMcf ?? 0) + (r.gasMcf ?? 0);
      if (g) gas.set(r.month, (gas.get(r.month) ?? 0) + g);
    }
  }
  return { rows: [...by.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, oilBbl]) => ({ month, oilBbl })), sources, gas };
}
const addMonths = (ym: string, k: number) => { const [y, m] = ym.split("-").map(Number), t = y * 12 + m - 1 + k; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`; };
/** Remaining volume from the last fitted month to the limit (trapezoids on monthly steps, as the decline engine integrates). */
function remainingTo(fit: DeclineCurveFit, limit: number) {
  const pts = forecastToTerminalRate(fit, limit), t = fit.monthsOfHistory - 1;
  let prior = fit.b === 0 ? fit.qi * Math.exp(-fit.di * t) : fit.qi * Math.pow(1 + fit.b * fit.di * t, -1 / fit.b);
  const q0 = prior;
  let sum = 0;
  for (const p of pts) { sum += (prior + p.rate) / 2; prior = p.rate; }
  return { remaining: sum, months: pts.length, rates: pts.map(p => p.rate), lastRate: q0 };
}
const ENGINE_LIMIT_BBL_PER_MONTH = 150;
const BBL_MONTH = ["bbl/month"] as unknown as Unit[];

const productionForecast: ToolDef = {
  spec: { name: "production_forecast", description: "Forecast of oil production from monthly production evidence (get_lease_production; several leases of one unit are summed by month): an Arps decline fitted by MineralFlow's decline engine (step changes from added wells are detected and the fit restricted to the window after them, or from from_month), run monthly to an economic-limit rate, with the remaining volume and EUR. The limit comes from evidence or the requester; otherwise the engine's 150 bbl/month convention is used and flagged. Low/high are the spread of fits over the last 24, 36 and 60 months — an interpretation range, not a probability. Flags short histories, poor fits and rising rates. A technical forecast, not reserves.",
    parameters: obj({ subject: str("The lease, unit or well the production describes"), production_evidence: strs("get_lease_production evidence ids (summed by month)"), from_month: str("YYYY-MM to start the fit window, or empty to let the engine choose"), economic_limit: ref("Economic-limit oil rate (bbl/month) from evidence"), requester_assumptions: requesterList(["economic_limit"]) }) },
  async run(i: { subject: string; production_evidence: string[]; from_month: string; economic_limit: Ref; requester_assumptions: RequesterValue[] }, ctx) {
    if (RESERVES_ASK.test(i.subject)) return reservesRefusal("The subject");
    const subject = i.subject.trim() || "lease";
    const m = monthlyOil(ctx, i.production_evidence);
    if (typeof m === "string") return err(`Inputs refused: ${m}`);
    if (i.from_month && !/^\d{4}-\d{2}$/.test(i.from_month)) return err("from_month must be YYYY-MM or empty.");
    const { got, problems } = collect(ctx, { economic_limit: { label: "economic-limit oil rate", want: BBL_MONTH } }, [{ name: "economic_limit", ...i.economic_limit }], i.requester_assumptions);
    if (problems.length) return err(`Inputs refused: ${problems.join("; ")}`);
    const limitGot = got.economic_limit;
    const limit = limitGot ? limitGot.input.value : ENGINE_LIMIT_BBL_PER_MONTH;
    const assumptions: Assumption[] = [limitGot ? limitGot.assumption : { name: "economic-limit oil rate", value: ENGINE_LIMIT_BBL_PER_MONTH, unit: "bbl/month", basis: "published_default", source: "MineralFlow decline engine convention (about 5 bbl/day, a common stripper-well limit) — not this lease's economic limit; economic_screening finds the limit from costs and prices" },
      { name: "terminal decline", value: 8, unit: "%/year", basis: "published_default", source: "MineralFlow decline engine convention: once the hyperbolic decline falls to 8%/year the forecast continues exponentially at 8%/year" }];
    const window = m.rows.filter(r => !i.from_month || r.month >= i.from_month);
    const reported = window.filter((r): r is { month: string; oilBbl: number } => typeof r.oilBbl === "number");
    const rates = reported.map(r => r.oilBbl);
    const EQ = "q(t) = qi / (1 + b·Di·t)^(1/b)   (b = 0: q = qi·e^(−Di·t)); 8%/yr exponential once the decline falls to it; to the economic-limit rate";
    const cumulative = m.rows.reduce((s, r) => s + (r.oilBbl ?? 0), 0);
    const flags: string[] = [];
    const w = i.from_month ? { fit: fitArpsDecline(rates), startIndex: 0, reason: null as string | null } : fitArpsDeclineWindowed(rates);
    let calc: Calc<unknown>, series: EngineeringEvidence["series"] | undefined, table: EngineeringEvidence["table"] | undefined;
    if (reported.length < 6 || !w.fit) {
      const missing = reported.length < 6 ? [`at least 6 reported months of oil production in the fit window (${reported.length} reported)`] : [];
      const invalid = reported.length >= 6 ? [rates.at(-1) === 0 ? "the last reported month is zero, so no current rate can be established" : "no Arps decline fits this series (rates rising, or too irregular)"] : [];
      calc = stopped("decline forecast of oil production", EQ, missing, invalid);
    } else {
      const fit = w.fit, used = reported.slice(w.startIndex);
      if (w.reason) flags.push(w.reason);
      const main = remainingTo(fit, limit);
      const alternatives = [24, 36, 60].filter(n => rates.length >= n && rates.length - w.startIndex !== n).map(n => { const f = fitArpsDecline(rates.slice(-n)); return f ? { window: `last ${n} months`, b: f.b, rSquared: r1(f.rSquared * 100) / 100, remaining: r0(remainingTo(f, limit).remaining) } : null; }).filter((x): x is NonNullable<typeof x> => !!x);
      const all = [main.remaining, ...alternatives.map(a => a.remaining)];
      const remaining: Envelope = alternatives.length ? { low: Math.min(...all), central: main.remaining, high: Math.max(...all), fixedAtCentral: [] } : { low: null, central: main.remaining, high: null, fixedAtCentral: ["fit window"] };
      const eur: Envelope = { low: remaining.low === null ? null : remaining.low + cumulative, central: remaining.central + cumulative, high: remaining.high === null ? null : remaining.high + cumulative, fixedAtCentral: remaining.fixedAtCentral };
      const lastMonth = used.at(-1)!.month;
      if (used.length < 24) flags.push(`Short history: ${used.length} reported months in the fit window; a decline from under two years of data is weakly constrained.`);
      if (fit.rSquared < 0.7) flags.push(`Poor fit (R² ${fit.rSquared.toFixed(2)}): the series does not follow a single Arps decline.`);
      if (fit.b > 1) flags.push(`Hyperbolic exponent b = ${fit.b.toFixed(2)} > 1: typical of transient flow or changing operations; the forecast relies on the switch to 8%/year exponential decline.`);
      const last12 = rates.slice(-12), prior12 = rates.slice(-24, -12);
      if (prior12.length === 12 && last12.reduce((s, x) => s + x, 0) > 1.1 * prior12.reduce((s, x) => s + x, 0)) flags.push("Production rose over the last 12 months (injection response, workovers or new wells): a decline fitted through it understates or misstates what follows.");
      if (window.length > reported.length) flags.push(`${window.length - reported.length} unreported months in the window were skipped; the fit treats the reported months as consecutive.`);
      if (main.months >= 480) flags.push("The forecast reached the engine's 40-year cap before the economic limit.");
      if (m.rows[0].month <= ONLINE_LEASE_HISTORY_START) flags.push("EUR adds the forecast to production since January 1993 only; earlier production (before TRRC's online lease history) is not included.");
      if (alternatives.length) flags.push("Low and high are the spread of fits over different recent windows: a fit-window sensitivity, not a probabilistic range.");
      flags.push("A technical decline forecast of lease production, not reserves.");
      const value = { qi: r1(fit.qi), di: fit.di, b: fit.b, diAnnualPct: r1(fit.diAnnualPct), currentAnnualDeclinePct: r1(fit.currentAnnualDeclinePct), rSquared: Math.round(fit.rSquared * 1000) / 1000, monthsFitted: used.length, window: { from: used[0].month, to: lastMonth },
        lastRateBblPerMonth: r0(main.lastRate), economicLimitBblPerMonth: limit, monthsToLimit: main.months, remaining, eur, cumulativeBbl: cumulative, alternatives };
      calc = { status: "calculated", quantity: "decline forecast of oil production", value, unit: "bbl", equation: EQ, method: "Arps decline fitted by least squares over b = 0–2 (MineralFlow decline engine), forecast monthly to the economic limit",
        inputs: [{ name: `reported monthly oil ${used[0].month} to ${lastMonth}`, symbol: "q", value: used.reduce((s, r) => s + r.oilBbl, 0), unit: "bbl", source: { kind: "production_record", citation: m.sources.map(citation).join("; "), locator: "monthly[].oilBbl" }, basis: `${used.length} reported months` },
          { name: "economic-limit oil rate", symbol: "q_lim", value: limit, unit: "bbl" as Unit, source: limitGot ? limitGot.input.source : { kind: "calculated", citation: "MineralFlow decline engine convention" }, basis: "bbl/month" }], flags };
      series = [{ name: "Reported oil", unit: "bbl/month", points: used.map(r => [r.month, r.oilBbl] as [string, number]) }, { name: "Forecast oil (central)", unit: "bbl/month", points: main.rates.map((q, k) => [addMonths(lastMonth, k + 1), r1(q)] as [string, number]) }];
      table = { columns: ["Fit", "b", "R²", "Remaining to limit (bbl)"], rows: [[`${used[0].month} to ${lastMonth}${w.reason ? " (after step change)" : ""}`, fit.b, Math.round(fit.rSquared * 100) / 100, r0(main.remaining)], ...alternatives.map(a => [a.window, a.b, a.rSquared, a.remaining])] };
    }
    const applicability = ["Lease production is reported by lease, never by well or reservoir interval.", "A decline extrapolates current operations: a change in injection, infill drilling, workovers or a CO2 flood changes the forecast.", "Remaining volume to the economic-limit rate stated; the limit is a rate, not an economic test (use economic_screening).", NOT_RESERVES];
    const ev: EngineeringEvidence<unknown> = { group: "forecast", title: `Production forecast — ${subject}`, subject, calc, assumptions, applicability, classification: "forecast", ...(table ? { table } : {}), ...(series ? { series } : {}) };
    const units: Record<string, string> = { "calc.value.qi": "bbl/month", "calc.value.di": "1/month", "calc.value.b": "dimensionless", "calc.value.diAnnualPct": "%/year", "calc.value.currentAnnualDeclinePct": "%/year", "calc.value.rSquared": "dimensionless", "calc.value.monthsFitted": "count", "calc.value.lastRateBblPerMonth": "bbl/month", "calc.value.economicLimitBblPerMonth": "bbl/month", "calc.value.monthsToLimit": "months", "calc.value.cumulativeBbl": "bbl", "calc.value.alternatives[].remaining": "bbl" };
    for (const q of ["remaining", "eur"]) for (const f of ["central", "low", "high"]) units[`calc.value.${q}.${f}`] = "bbl";
    const summary = calc.status === "calculated" ? `Decline forecast for ${subject}: ${fmt((calc.value as { remaining: Envelope }).remaining.central)} bbl remaining to ${limit} bbl/month (b ${w.fit!.b.toFixed(2)}, current decline ${w.fit!.currentAnnualDeclinePct.toFixed(1)}%/yr, R² ${w.fit!.rSquared.toFixed(2)})` : `Production forecast for ${subject} not calculated: ${calc.reason}`;
    const e = recordEngineering(ctx, "production_forecast", ev, { derivedFrom: [...m.sources.map(s => s.id), ...(limitGot?.evidence ? [limitGot.evidence.id] : [])], units, summary, engine: "decline", inputFlags: flags });
    return answer(e);
  },
};

// ─── eor_assessment ─────────────────────────────────────────────────────────

const FRAC: Unit[] = ["fraction", "percent"];
const EOR_SPEC: Spec = {
  api_gravity: { label: "oil gravity", want: ["degAPI"] }, viscosity: { label: "reservoir oil viscosity", want: ["cp"] }, oil_saturation: { label: "current oil saturation of the target", want: FRAC }, depth: { label: "target depth", want: ["ft"] },
  reservoir_pressure: { label: "reservoir pressure", want: ["psia"] }, mmp: { label: "CO2 minimum miscibility pressure", want: ["psia"] }, fracture_pressure: { label: "fracture pressure", want: ["psia"] },
  soi: { label: "oil saturation at the start of the displacement", want: FRAC }, sor: { label: "residual oil saturation to the displacing fluid", want: FRAC }, boi: { label: "oil FVF at the start of the displacement", want: ["rb/stb"] }, bo: { label: "oil FVF at the end of the displacement", want: ["rb/stb"] },
  areal_sweep: { label: "areal sweep efficiency", want: FRAC }, vertical_sweep: { label: "vertical sweep efficiency", want: FRAC }, volumetric_sweep: { label: "volumetric sweep efficiency", want: FRAC },
  krw: { label: "water relative permeability at residual oil", want: ["dimensionless"] }, kro: { label: "oil relative permeability at initial water", want: ["dimensionless"] }, water_viscosity: { label: "water viscosity at reservoir conditions", want: ["cp"] },
  target_oil: { label: "stock-tank oil in place in the target", want: OIL_UNITS }, purchased_co2: { label: "purchased CO2", want: ["Bcf", "MMt"] }, oil_recovered: { label: "incremental oil recovered", want: OIL_UNITS },
};

/** Re-run the incremental-recovery chain (shared with sensitivity_analysis). */
function incrementalRun(x: Record<string, Input>, process: RecoveryProcess, targetName: string) {
  const displacement = displacementEfficiency({ soi: x.soi, sor: x.sor, boi: x.boi, bo: x.bo, process });
  const sweep = volumetricSweep({ areal: x.areal_sweep, vertical: x.vertical_sweep, volumetric: x.volumetric_sweep });
  return { displacement, sweep, incremental: incrementalRecovery({ targetOil: x.target_oil, displacement, sweep, process, targetName }) };
}

const eorAssessment: ToolDef = {
  spec: { name: "eor_assessment", description: "Waterflood or CO2-EOR assessment from documented inputs with MineralFlow's EOR engine: CO2 miscible-flood screening against published criteria (Taber, Martin and Seright 1997; undocumented criteria stay undetermined), miscibility against a documented MMP, end-point mobility ratio, displacement efficiency from Soi and Sor, volumetric sweep (areal × vertical, or documented), recovery efficiency E_D × E_V, incremental technically recoverable oil for a named target with its own oil in place (e.g. a volumetric_oil_in_place result), and CO2 utilization from stated volumes. Each part runs only with its evidence and otherwise lists what it needs.",
    parameters: obj({ subject: str("The reservoir or unit assessed"), process: { type: "string", enum: ["waterflood", "co2_eor"], description: "Displacement process" }, target_name: str("The target interval, e.g. 'residual oil zone below the main pay'"),
      inputs: refList(Object.keys(EOR_SPEC), "One entry per documented input"), requester_assumptions: requesterList(Object.keys(EOR_SPEC)) }) },
  async run(i: { subject: string; process: "waterflood" | "co2_eor"; target_name: string; inputs: NamedRef[]; requester_assumptions: RequesterValue[] }, ctx) {
    if (RESERVES_ASK.test(i.subject) || RESERVES_ASK.test(i.target_name)) return reservesRefusal("The subject or target");
    const { got, problems } = collect(ctx, EOR_SPEC, i.inputs, i.requester_assumptions);
    if (problems.length) return err(`Inputs refused: ${problems.join("; ")}`);
    const subject = i.subject.trim() || "reservoir", target = i.target_name.trim() || subject, x = Object.fromEntries(Object.entries(got).map(([k, g]) => [k, g.input]));
    const has = (...k: string[]) => k.some(n => got[n]);
    const parts: Record<string, Calc<unknown> | null> = {
      screening: i.process === "co2_eor" ? co2Screening({ apiGravity: x.api_gravity, reservoirViscosity: x.viscosity, oilSaturation: x.oil_saturation, depthFt: x.depth }) : null,
      miscibility: i.process === "co2_eor" && has("reservoir_pressure", "mmp") ? co2Miscibility({ reservoirPressure: x.reservoir_pressure, mmp: x.mmp, fracturePressure: x.fracture_pressure }) : null,
      mobility: has("krw", "kro", "water_viscosity") ? mobilityRatio({ krw: x.krw, muW: x.water_viscosity, kro: x.kro, muO: x.viscosity }) : null,
    };
    const chain = has("soi", "sor", "areal_sweep", "vertical_sweep", "volumetric_sweep", "target_oil") ? incrementalRun(x, i.process, target) : null;
    parts.displacement = chain?.displacement ?? null; parts.sweep = chain?.sweep ?? null; parts.incremental = got.target_oil ? chain?.incremental ?? null : null;
    const d = chain?.displacement, s = chain?.sweep;
    const recoveryEfficiency = d?.status === "calculated" && s?.status === "calculated" ? cornerEnvelope([{ name: "ED", c: d.value.central, lo: d.value.low ?? d.value.central, hi: d.value.high ?? d.value.central }, { name: "EV", c: s.value.central, lo: s.value.low ?? s.value.central, hi: s.value.high ?? s.value.central }], v => v.ED * v.EV) : null;
    parts.utilization = has("purchased_co2", "oil_recovered") ? co2Utilization({ purchasedCo2: x.purchased_co2, oilRecovered: x.oil_recovered }) : null;
    const done = Object.entries(parts).filter(([, c]) => c?.status === "calculated").map(([k]) => k);
    const notRun = Object.entries(parts).filter(([, c]) => !c).map(([k]) => k);
    const stoppedParts = Object.entries(parts).filter(([, c]) => c?.status === "stopped") as [string, Extract<Calc<unknown>, { status: "stopped" }>][];
    const NEEDS: Record<string, string> = { screening: "oil gravity, reservoir oil viscosity, current oil saturation and depth", miscibility: "reservoir pressure and a measured CO2 MMP", mobility: "krw, kro, water and oil viscosity", displacement: "Soi and Sor from core floods or a documented study", sweep: "areal and vertical (or volumetric) sweep from a documented study", incremental: "the target's own oil in place plus displacement and sweep", utilization: "purchased CO2 and incremental oil volumes" };
    const inputFlags = Object.values(got).map(g => g.analog).filter((f): f is string => !!f);
    const EQ = "E_R = E_D × E_V;  ΔN = N_target × E_D × E_V";
    const value = { process: i.process, target, parts, recoveryEfficiency, completed: done, notAssessed: notRun.filter(k => !(i.process === "waterflood" && (k === "screening" || k === "miscibility"))) };
    const calc: Calc<typeof value> = !done.length
      ? stopped(`${PROCESS_LABEL[i.process]} assessment`, EQ, [...stoppedParts.flatMap(([k, c]) => c.missing.map(m => `${k}: ${m}`)), ...(!stoppedParts.length ? [`documented inputs for at least one part: ${Object.entries(NEEDS).filter(([k]) => i.process === "co2_eor" || !["screening", "miscibility", "utilization"].includes(k)).map(([k, v]) => `${k} (${v})`).join("; ")}`] : [])], stoppedParts.flatMap(([k, c]) => c.invalid.map(m => `${k}: ${m}`)))
      : { status: "calculated", quantity: `${PROCESS_LABEL[i.process]} assessment, ${target}`, value, unit: "mixed", equation: EQ, method: `Parts completed: ${done.join(", ")}`,
        inputs: Object.values(parts).flatMap(c => (c?.status === "calculated" ? c.inputs : [])).filter((u, k, a) => a.findIndex(v => v.symbol === u.symbol && v.value === u.value) === k),
        flags: [...new Set([...inputFlags, ...Object.values(parts).flatMap(c => (c?.status === "calculated" ? c.flags : [])), ...stoppedParts.map(([k, c]) => `${k} not performed: ${c.reason}`), ...(value.notAssessed.length ? [`Not assessed (no documented inputs): ${value.notAssessed.map(k => `${k} — needs ${NEEDS[k]}`).join("; ")}.`] : [])])] };
    const inc = parts.incremental?.status === "calculated" ? (parts.incremental.value as Envelope) : null;
    const rows: (string | number | null)[][] = [];
    if (parts.screening?.status === "calculated") for (const c of (parts.screening.value as { criteria: { criterion: string; status: string; detail: string }[] }).criteria) rows.push([`Screen: ${c.criterion}`, c.status, c.detail]);
    if (parts.miscibility?.status === "calculated") { const m = parts.miscibility.value as { miscible: boolean; marginPsi: number }; rows.push(["Miscibility", m.miscible ? "miscible" : "immiscible", `pressure − MMP = ${r0(m.marginPsi)} psi`]); }
    if (parts.mobility?.status === "calculated") rows.push(["Mobility ratio", r1((parts.mobility.value as number) * 100) / 100, (parts.mobility as { flags: string[] }).flags[0]]);
    const envRow = (label: string, env: Envelope | null, unit: string, k = 1) => { if (env) rows.push([label, `${env.low === null ? "—" : fmt(env.low / k, 3)} / ${fmt(env.central / k, 3)} / ${env.high === null ? "—" : fmt(env.high / k, 3)}`, `${unit} (low / central / high)`]); };
    if (d?.status === "calculated") envRow("Displacement efficiency", d.value, "fraction");
    if (s?.status === "calculated") envRow("Volumetric sweep", s.value, "fraction");
    envRow("Recovery efficiency E_D × E_V", recoveryEfficiency, "fraction");
    envRow("Incremental technically recoverable oil", inc, "MMstb", 1e6);
    if (parts.utilization?.status === "calculated") rows.push(["CO2 utilization", Math.round((parts.utilization.value as number) * 100) / 100, (parts.utilization as { unit: string }).unit]);
    const applicability = ["Screening identifies candidates; it does not establish recoverable oil.", "Displacement and sweep apply to this target only as far as their sources' rock, fluids and pattern resemble it.", "Incremental oil is technically recoverable for the stated process with no development plan, cost or price applied.", NOT_RESERVES];
    const ev: EngineeringEvidence<unknown> = { group: "eor", title: `${PROCESS_LABEL[i.process].replace(/^\w/, c => c.toUpperCase())} assessment — ${target}`, subject, calc, assumptions: Object.values(got).map(g => g.assumption), applicability, classification: inc ? "technically_recoverable" : "screening", ...(rows.length ? { table: { columns: ["Part", "Result", "Detail"], rows } } : {}) };
    const units: Record<string, string> = { "calc.value.parts.mobility.value": "dimensionless", "calc.value.parts.miscibility.value.marginPsi": "psi" };
    for (const f of ["central", "low", "high"]) { units[`calc.value.parts.displacement.value.${f}`] = "fraction"; units[`calc.value.parts.sweep.value.${f}`] = "fraction"; units[`calc.value.recoveryEfficiency.${f}`] = "fraction"; units[`calc.value.parts.incremental.value.${f}`] = "stb"; }
    if (parts.utilization?.status === "calculated") units["calc.value.parts.utilization.value"] = (parts.utilization as { unit: string }).unit;
    const summary = calc.status === "calculated" ? `${PROCESS_LABEL[i.process]} assessment of ${target}: ${done.join(", ")}${inc ? `; incremental ${fmt(inc.central / 1e6, 2)} MMstb technically recoverable` : ""}${parts.screening?.status === "calculated" ? `; screen ${(parts.screening.value as { overall: string }).overall}` : ""}` : `${PROCESS_LABEL[i.process]} assessment of ${target} not performed: ${calc.reason}`;
    const e = recordEngineering(ctx, "eor_assessment", ev, { derivedFrom: Object.values(got).flatMap(g => (g.evidence ? [g.evidence.id] : [])), units, summary, engine: "eor", inputFlags,
      recipe: got.target_oil ? { engine: "incremental_recovery", inputs: x, options: { process: i.process, targetName: target } } : undefined });
    return answer(e);
  },
};

// ─── economic_screening ─────────────────────────────────────────────────────

const ECON_UNITS: Partial<Record<AssumptionKey, string>> = { oilPriceUsdBbl: "USD/bbl", gasPriceUsdMcf: "USD/mcf", gasDifferentialUsdMcf: "USD/mcf", nglYieldBblPerMmcf: "bbl/mmcf", nglPriceUsdBbl: "USD/bbl", discountRatePct: "percent", oilSeverancePct: "percent", gasSeverancePct: "percent", adValoremPct: "percent",
  loeUsdPerBoe: "USD/boe", fixedOpexUsdPerWellMonth: "USD/well-month", workoverUsdPerBoe: "USD/boe", netRevenueInterest: "fraction", workingInterest: "fraction", operatorNri: "fraction", downsidePricePct: "percent", upsidePricePct: "percent", askingPriceUsd: "USD" };
const ECON_KEYS = Object.keys(ECON_UNITS) as AssumptionKey[];
const ECON_SPEC: Spec = { ...Object.fromEntries(ECON_KEYS.map(k => [k, { label: k, want: [ECON_UNITS[k]!] as unknown as Unit[] }])), producing_wells: { label: "producing wells", want: ["count"] as unknown as Unit[] } };
/** Where a default comes from, honestly: statute, convention, or MineralFlow's own screening standard. */
const DEFAULT_SOURCE: Partial<Record<AssumptionKey, string>> = {
  oilSeverancePct: "Texas statute: oil production tax 4.6% of market value (Tax Code §202.052)", gasSeverancePct: "Texas statute: gas production tax 7.5% of market value (Tax Code §201.052)",
  discountRatePct: "10% discount rate, the PV-10 convention used in SEC and industry reporting", adValoremPct: "MineralFlow screening estimate of ad valorem tax as a share of revenue, not the county's rate",
  fixedOpexUsdPerWellMonth: "MineralFlow screening standard fixed cost per producing well-month", workoverUsdPerBoe: "MineralFlow screening standard workover reserve",
  operatorNri: "MineralFlow screening standard lease net revenue interest (0.75), not this lease's burden", downsidePricePct: "MineralFlow screening standard price downside", upsidePricePct: "MineralFlow screening standard price upside",
  gasDifferentialUsdMcf: "none assumed (no basis differential entered)", nglYieldBblPerMmcf: "none assumed (no plant yield entered)", nglPriceUsdBbl: "none assumed",
};

type EconRecipe = { asset: EconomicsAsset; assumptions: EconomicsAssumptions };
function economicsRun(asset: EconomicsAsset, a: EconomicsAssumptions) { return evaluatePrototype(asset, a); }

const economicScreening: ToolDef = {
  spec: { name: "economic_screening", description: "Economic screening of a lease or unit's forecast production with MineralFlow's economics provider (Arps decline to the operator's economic limit, monthly cash flow, PV at the stated discount rate) for downside / base / upside prices. Interest: gross 8/8ths working interest at the lease NRI, a working interest, or a royalty (the last two need their decimals from evidence or the requester). Prices come from the requester, from evidence, or a live EIA price deck recorded as evidence; the placeholder deck is never used. Every other assumption is listed with its basis: evidence, requester, or a flagged published default (Texas statutory taxes, PV-10 convention, basin operating-cost reference ranges, MineralFlow screening standards). A screening, not an appraisal or fair-market value, and not reserves.",
    parameters: obj({ subject: str("The lease or unit evaluated"), production_evidence: strs("get_lease_production evidence ids (summed by month)"), producing_wells: ref("Number of producing wells (e.g. list_field_wells 'statuses.oil'), from evidence"),
      interest_type: { type: "string", enum: ["gross_8_8ths", "working", "royalty"], description: "The interest evaluated" }, county: str("County, for the basin operating-cost reference range"), field_name: str("TRRC field name, for the same"),
      assumptions: refList([...ECON_KEYS], "Assumptions with evidence (e.g. a lease's NRI, an operator's LOE), by EconomicsAssumptions name"), requester_assumptions: requesterList([...ECON_KEYS, "producing_wells"]) }) },
  async run(i: { subject: string; production_evidence: string[]; producing_wells: Ref; interest_type: "gross_8_8ths" | "working" | "royalty"; county: string; field_name: string; assumptions: NamedRef[]; requester_assumptions: RequesterValue[] }, ctx) {
    if (RESERVES_ASK.test(i.subject)) return reservesRefusal("The subject");
    const subject = i.subject.trim() || "lease";
    const m = monthlyOil(ctx, i.production_evidence);
    if (typeof m === "string") return err(`Inputs refused: ${m}`);
    const { got, problems } = collect(ctx, ECON_SPEC, [...i.assumptions, { name: "producing_wells", ...i.producing_wells }], i.requester_assumptions);
    if (problems.length) return err(`Inputs refused: ${problems.join("; ")}`);
    const missing: string[] = [], derived = [...m.sources.map(s => s.id)], flags: string[] = [];
    // Prices: requester or evidence, else a live EIA deck; never the placeholder deck.
    let priceBasis = "", deckEvidence: EvidenceItem | null = null;
    if (!got.oilPriceUsdBbl || !got.gasPriceUsdMcf) {
      const deck = await getPriceDeck();
      if (deck.source === "static_fallback") missing.push(`${[!got.oilPriceUsdBbl && "an oil price", !got.gasPriceUsdMcf && "a gas price"].filter(Boolean).join(" and ")} (USD) from the requester or evidence: no live EIA price is available and the placeholder deck is never used`);
      else {
        deckEvidence = ctx.ledger.addEvidence({ tool: "eia_price_deck", kind: "record", units: { wtiSpotUsdBbl: "USD/bbl", henryHubUsdMcf: "USD/mcf" }, summary: `EIA WTI ${deck.wtiSpotUsdBbl} USD/bbl, Henry Hub ${deck.henryHubUsdMcf} USD/mcf (${deck.asOf})`, source: { label: `U.S. EIA spot prices (WTI Cushing RWTC, Henry Hub RNGWHHD), period ${deck.asOf}${deck.fromSnapshot ? ", recorded pull" : ""}`, locator: deck.retrievedAt ? `retrieved ${deck.retrievedAt}` : undefined }, scope: { level: "regional", subject: "U.S. benchmark prices" }, data: deck });
        derived.push(deckEvidence.id);
        priceBasis = `EIA spot, ${deck.asOf} [${deckEvidence.id}]`;
        if (!got.oilPriceUsdBbl) got.oilPriceUsdBbl = fromEvidence(ctx, "oil price", { evidence: deckEvidence.id, path: "wtiSpotUsdBbl" }, ["USD/bbl"] as unknown as Unit[], { noRange: true }) as Got;
        if (!got.gasPriceUsdMcf) got.gasPriceUsdMcf = fromEvidence(ctx, "gas price", { evidence: deckEvidence.id, path: "henryHubUsdMcf" }, ["USD/mcf"] as unknown as Unit[], { noRange: true }) as Got;
        flags.push("Prices are benchmark spot prices (WTI Cushing, Henry Hub), not this lease's realized prices; no differential is applied unless entered.");
      }
    }
    if (!got.producing_wells) missing.push("the number of producing wells (from evidence, e.g. list_field_wells statuses, or the requester), which sets the fixed operating cost and the economic limit");
    if (i.interest_type !== "gross_8_8ths" && !got.netRevenueInterest) missing.push(`the ${i.interest_type} interest's net revenue interest (decimal) from evidence or the requester`);
    if (i.interest_type === "working" && !got.workingInterest) missing.push("the working interest (decimal) from evidence or the requester");
    const reported = m.rows.filter((r): r is { month: string; oilBbl: number } => typeof r.oilBbl === "number");
    const EQ = "PV = Σ net cash flow_t / (1 + i)^(t/12), net = revenue − production taxes − operating costs, to the operator's economic limit";
    const assumptionsOut: Assumption[] = [];
    let calc: Calc<unknown>, table: EngineeringEvidence["table"] | undefined, series: EngineeringEvidence["series"] | undefined, recipe: Recipe | undefined;
    if (missing.length) calc = stopped("economic screening", EQ, missing, []);
    else {
      const base = defaultAssumptions({ oilPriceUsdBbl: got.oilPriceUsdBbl!.input.value, gasPriceUsdMcf: got.gasPriceUsdMcf!.input.value, priceBasis, fieldName: i.field_name || null, county: i.county || null, operatorNri: null, operatorNriBasis: null });
      const a: EconomicsAssumptions = { ...base.assumptions };
      const basin = classifyBasin(i.field_name || null, i.county || null);
      for (const k of ECON_KEYS) if (got[k]) (a as unknown as Record<string, number>)[k] = got[k].input.value;
      if (i.interest_type === "gross_8_8ths") { a.interestType = "working"; a.workingInterest = 1; a.netRevenueInterest = a.operatorNri; }
      else { a.interestType = i.interest_type; if (i.interest_type === "royalty") a.workingInterest = 1; }
      for (const k of ECON_KEYS) {
        if (got[k]) { assumptionsOut.push({ ...got[k].assumption, name: k }); continue; }
        if (k === "askingPriceUsd" || (i.interest_type === "gross_8_8ths" && (k === "netRevenueInterest" || k === "workingInterest")) || (i.interest_type === "royalty" && k === "workingInterest")) continue;
        const src = k === "loeUsdPerBoe" ? (basin ? `${base.basis.loeUsdPerBoe} — MineralFlow internal reference range for the basin, not a published cost survey or this lease's costs` : "MineralFlow generic screening operating cost ($12/BOE): the county and field match no basin reference range") : DEFAULT_SOURCE[k] ?? base.basis[k];
        assumptionsOut.push({ name: k, value: (a as unknown as Record<string, number>)[k], unit: ECON_UNITS[k]!, basis: "published_default", source: src });
      }
      if (i.interest_type === "gross_8_8ths") assumptionsOut.push({ name: "interest", value: "gross 8/8ths working interest at the lease NRI", unit: "", basis: got.operatorNri ? got.operatorNri.assumption.basis : "published_default", source: got.operatorNri ? got.operatorNri.assumption.source : DEFAULT_SOURCE.operatorNri! });
      const wells = got.producing_wells!.input.value;
      const gasByMonth = reported.map(r => m.gas.get(r.month) ?? 0);
      const asset: EconomicsAsset = { key: subject, name: subject, monthlyOilBbl: reported.map(r => r.oilBbl), monthlyGasMcf: gasByMonth, lastReportedMonth: reported.at(-1)?.month ?? null, producingWells: wells, fieldName: i.field_name || null, county: i.county || null };
      const res = economicsRun(asset, a);
      const defaults = assumptionsOut.filter(x => x.basis === "published_default").map(x => x.name);
      if (res.status !== "calculated" || !res.scenarios) calc = stopped("economic screening", EQ, [], [res.reason ?? "the economics provider could not evaluate the asset"]);
      else {
        const sc = res.scenarios, pick = (s: typeof sc.base) => ({ oilPriceUsdBbl: r1(s.oilPriceUsdBbl * 100) / 100, presentValueUsd: r0(s.presentValue), undiscountedNetUsd: r0(s.undiscountedNet), lifeMonths: s.lifeMonths, netOilBbl: r0(s.netOilBbl), atHorizonCap: s.atHorizonCap });
        const value = { interest: i.interest_type, discountRatePct: a.discountRatePct, scenarios: { downside: pick(sc.downside), base: pick(sc.base), upside: pick(sc.upside) }, remainingGrossOilBbl: r0(res.forecast.remainingGrossOilBbl), decline: res.forecast.fit ? { b: res.forecast.fit.b, currentAnnualDeclinePct: r1(res.forecast.fit.currentAnnualDeclinePct), rSquared: Math.round(res.forecast.fit.rSquared * 100) / 100 } : null };
        flags.push(...res.disclosures, `Published defaults in use (replace with evidence where it exists): ${defaults.join(", ")}.`, ...Object.values(got).map(g => g.analog).filter((f): f is string => !!f), "An economic screening of forecast lease production: not an appraisal, a fair-market value or reserves.");
        if (reported.length < 24) flags.push(`Short production history (${reported.length} reported months): the forecast behind the cash flow is weakly constrained.`);
        calc = { status: "calculated", quantity: `economic screening (${i.interest_type === "gross_8_8ths" ? "gross 8/8ths working interest" : `${i.interest_type} interest`})`, value, unit: "USD", equation: EQ, method: `${res.provider.name}, version ${res.provider.version}`,
          inputs: [{ name: `reported monthly oil ${reported[0]?.month} to ${reported.at(-1)?.month}`, symbol: "q", value: reported.reduce((s, r) => s + r.oilBbl, 0), unit: "bbl", source: { kind: "production_record", citation: m.sources.map(citation).join("; "), locator: "monthly[]" }, basis: `${reported.length} reported months` },
            ...Object.entries(got).map(([k, g]) => usedOf(k, k, g))], flags: [...new Set(flags)] };
        table = { columns: ["Scenario", "Oil price (USD/bbl)", `PV at ${a.discountRatePct}% (USD)`, "Undiscounted net (USD)", "Life (months)", "Net oil (bbl)"], rows: (["downside", "base", "upside"] as const).map(s => [s, value.scenarios[s].oilPriceUsdBbl, value.scenarios[s].presentValueUsd, value.scenarios[s].undiscountedNetUsd, value.scenarios[s].lifeMonths, value.scenarios[s].netOilBbl]) };
        series = (["downside", "base", "upside"] as const).map(s => ({ name: `Net cash flow, ${s}`, unit: "USD/year", points: sc[s].annual.map(y => [`year ${y.year}`, r0(y.net)] as [string, number]) }));
        const lo = basin ? basin.loeUsdPerBoeRange : null;
        const inputs: Record<string, Input> = { oilPriceUsdBbl: { value: a.oilPriceUsdBbl, low: a.oilPriceUsdBbl * (1 + a.downsidePricePct / 100), high: a.oilPriceUsdBbl * (1 + a.upsidePricePct / 100), unit: "USD/bbl" as Unit, source: got.oilPriceUsdBbl!.input.source, basis: "downside/upside price percentages" },
          loeUsdPerBoe: { value: a.loeUsdPerBoe, ...(lo && !got.loeUsdPerBoe ? { low: lo[0], high: lo[1] } : {}), unit: "USD/boe" as Unit, source: got.loeUsdPerBoe?.input.source ?? { kind: "user_entry", citation: "published default" }, basis: lo && !got.loeUsdPerBoe ? "basin reference range" : "no documented range" } };
        recipe = { engine: "economics", inputs, options: { asset, assumptions: a } satisfies EconRecipe };
      }
    }
    const applicability = ["Lease-level production forecast by Arps decline to the operator's economic limit; no capital program, injection change, infill or CO2 project is modelled.", "Assumptions marked published_default are generic: replace them with the lease's own costs, burdens and realized prices.", "Screening, not an appraisal or fair-market value.", NOT_RESERVES];
    const ev: EngineeringEvidence<unknown> = { group: "economics", title: `Economic screening — ${subject}`, subject, calc, assumptions: assumptionsOut, applicability, classification: "economic_screening", ...(table ? { table } : {}), ...(series ? { series } : {}) };
    const units: Record<string, string> = { "calc.value.discountRatePct": "percent", "calc.value.remainingGrossOilBbl": "bbl", "calc.value.decline.currentAnnualDeclinePct": "%/year" };
    for (const s of ["downside", "base", "upside"]) Object.assign(units, { [`calc.value.scenarios.${s}.oilPriceUsdBbl`]: "USD/bbl", [`calc.value.scenarios.${s}.presentValueUsd`]: "USD", [`calc.value.scenarios.${s}.undiscountedNetUsd`]: "USD", [`calc.value.scenarios.${s}.lifeMonths`]: "months", [`calc.value.scenarios.${s}.netOilBbl`]: "bbl" });
    const v = calc.status === "calculated" ? (calc.value as { scenarios: Record<string, { presentValueUsd: number }> ; discountRatePct: number }) : null;
    const summary = v ? `Economic screening of ${subject}: PV at ${v.discountRatePct}% ${fmt(v.scenarios.downside.presentValueUsd)} / ${fmt(v.scenarios.base.presentValueUsd)} / ${fmt(v.scenarios.upside.presentValueUsd)} USD (downside / base / upside)` : `Economic screening of ${subject} not performed: ${calc.status === "stopped" ? calc.reason : ""}`;
    const e = recordEngineering(ctx, "economic_screening", ev, { derivedFrom: [...derived, ...Object.values(got).flatMap(g => (g.evidence ? [g.evidence.id] : []))], units, summary, engine: "economics", inputFlags: flags, recipe });
    return answer(e);
  },
};

// ─── sensitivity_analysis ───────────────────────────────────────────────────

const OUTPUT_OF: Record<string, { name: string; unit: string }> = {
  oil_in_place: { name: "oil in place", unit: "stb" }, oil_in_place_per_acre_foot: { name: "oil in place per acre-foot", unit: "stb/acre-ft" }, hydrocarbon_pore_volume: { name: "hydrocarbon pore volume", unit: "rb" },
  historical_recovery: { name: "historical recovery factor", unit: "fraction" }, remaining_oil_in_place: { name: "remaining oil in place", unit: "stb" }, recovery_scenarios: { name: "technically recoverable oil", unit: "stb" },
  incremental_recovery: { name: "incremental technically recoverable oil", unit: "stb" }, economics: { name: "base-case present value", unit: "USD" },
};
const bare = (x: Input, v: number): Input => ({ ...x, value: v, low: undefined, high: undefined });

/** The central output of a recipe with the given inputs; null when the engine stops. */
function evaluateRecipe(r: Recipe, inputs: Record<string, Input>, target: string): number | null {
  const o = (r.options ?? {}) as Record<string, unknown>;
  const val = (c: Calc<unknown>, pick: (v: never) => number) => (c.status === "calculated" ? pick(c.value as never) : null);
  switch (r.engine) {
    case "oil_in_place": case "oil_in_place_per_acre_foot": case "hydrocarbon_pore_volume": return val(volumetricRun(r.engine, inputs, o.saturationBasis as "initial" | "present"), (v: Envelope) => v.central);
    case "historical_recovery": case "remaining_oil_in_place": {
      const production: CumulativeProduction = { oil: inputs.np, asOf: o.asOf as string, coverage: o.coverage as "partial", attribution: { level: "reservoir", name: o.subject as string } };
      const args = { ooip: inputs.ooip, ooipIsOriginal: o.ooipIsOriginal as boolean, production, reservoirScope: o.subject as string };
      return val(r.engine === "historical_recovery" ? historicalRecovery(args) : remainingOilInPlace(args), (v: Envelope) => v.central);
    }
    case "recovery_scenarios": {
      const s = scenarioRun(target as RecoveryProcess, inputs, o as Parameters<typeof scenarioRun>[2]);
      return s.future ? val(s.future, (v: { future: Envelope }) => v.future.central) : val(s.eur!, (v: Envelope) => v.central);
    }
    case "incremental_recovery": return val(incrementalRun(inputs, o.process as RecoveryProcess, o.targetName as string).incremental, (v: Envelope) => v.central);
    case "economics": {
      const e = o as unknown as EconRecipe, a = { ...e.assumptions } as unknown as Record<string, number>;
      for (const [k, x] of Object.entries(inputs)) a[k] = x.value;
      const res = economicsRun(e.asset, a as unknown as EconomicsAssumptions);
      return res.status === "calculated" && res.scenarios ? res.scenarios.base.presentValue : null;
    }
  }
  return null;
}

const sensitivityAnalysis: ToolDef = {
  spec: { name: "sensitivity_analysis", description: "One-at-a-time sensitivity (tornado) of a prior engineering result — volumetric_oil_in_place, historical_recovery, remaining_oil_in_place, recovery_scenarios, eor_assessment (incremental recovery) or economic_screening — over each input that carries a documented low/high, holding the others at their central values, plus the corner envelope with every ranged input at its extremes. Inputs without a documented range are not varied unless a range is supplied from evidence (two fields of one evidence item) or stated by the requester. Deterministic sensitivities, not probabilities.",
    parameters: obj({ calculation: str("Evidence id of the engineering result to analyse"), target: str("For recovery_scenarios: the process (primary, waterflood, co2_eor); otherwise empty"),
      extra_ranges: { type: "array", description: "Ranges from evidence for inputs that have none; empty when none", items: obj({ input: str("Input name as the result's recipe lists it"), evidence: str("Evidence id"), low_path: str("Field path of the low value"), high_path: str("Field path of the high value") }) },
      requester_ranges: { type: "array", description: "Ranges the requester stated in the question; empty when none", items: obj({ input: str("Input name"), low: { type: "number" }, high: { type: "number" }, unit: str("Unit as stated"), quote: str("The requester's exact words stating both ends") }) } }) },
  async run(i: { calculation: string; target: string; extra_ranges: { input: string; evidence: string; low_path: string; high_path: string }[]; requester_ranges: { input: string; low: number; high: number; unit: string; quote: string }[] }, ctx) {
    const src = ctx.ledger.evidence.get(i.calculation);
    if (!src) return err(`${i.calculation} is not in the ledger.`);
    const d = src.data as EngineeringData;
    if (!d?.group || !d.calc) return err(`${i.calculation} is not an engineering result (it comes from ${src.tool}).`);
    const recipe = d.recipe;
    if (!recipe || !OUTPUT_OF[recipe.engine]) return err(`${i.calculation} (${src.tool}) carries no re-runnable calculation${d.calc.status === "stopped" ? ": it stopped" : ""}. Sensitivity applies to volumetric_oil_in_place, historical_recovery, remaining_oil_in_place, recovery_scenarios, eor_assessment with a target's oil in place, and economic_screening.`);
    const processes = (recipe.options?.processes as RecoveryProcess[] | undefined) ?? [];
    const target = recipe.engine === "recovery_scenarios" ? (i.target || processes.at(-1) || "") : "";
    if (recipe.engine === "recovery_scenarios" && !processes.includes(target as RecoveryProcess)) return err(`target must be one of the processes ${i.calculation} calculated: ${processes.join(", ")}.`);
    const inputs: Record<string, Input> = { ...recipe.inputs }, problems: string[] = [], assumptions: Assumption[] = [], derived = [src.id];
    for (const x of i.extra_ranges) {
      const base = inputs[x.input], e = ctx.ledger.evidence.get(x.evidence);
      if (!base) { problems.push(`${x.input} is not an input of ${i.calculation} (inputs: ${Object.keys(inputs).join(", ")})`); continue; }
      if (!e) { problems.push(`${x.evidence} is not in the ledger`); continue; }
      const lo = valueAt(e.data, x.low_path), hi = valueAt(e.data, x.high_path);
      const units = [declaredUnit(e, x.low_path), declaredUnit(e, x.high_path)];
      if (typeof lo !== "number" || typeof hi !== "number") { problems.push(`${x.input}: ${x.evidence} has no numbers at "${x.low_path}" and "${x.high_path}"`); continue; }
      if (units.some(u => !u || normUnit(u) !== normUnit(base.unit))) { problems.push(`${x.input}: the range in ${x.evidence} is in ${units.join("/")}, the input is in ${base.unit}`); continue; }
      if (e.comparisonOnly) { problems.push(`${x.input}: ${x.evidence} is comparison-only`); continue; }
      { const no = notAnInput(e, x.input); if (no) { problems.push(no); continue; } }
      inputs[x.input] = { ...base, low: Math.min(lo, hi), high: Math.max(lo, hi) };
      assumptions.push({ name: `${x.input} range`, value: `${Math.min(lo, hi)}–${Math.max(lo, hi)}`, unit: base.unit, basis: "evidence", source: `${citation(e)}, ${x.low_path} and ${x.high_path}`, evidence: e.id });
      derived.push(e.id);
    }
    for (const x of i.requester_ranges) {
      const base = inputs[x.input];
      if (!base) { problems.push(`${x.input} is not an input of ${i.calculation}`); continue; }
      if (normUnit(x.unit) !== normUnit(base.unit)) { problems.push(`${x.input}: the requester's range is in ${x.unit}, the input is in ${base.unit}`); continue; }
      const q = squash(x.quote), nums = statedNumbers(x.quote);
      if (q.length < 3 || !squash(ctx.question).includes(q)) { problems.push(`${x.input}: "${x.quote}" is not in the requester's question`); continue; }
      if (![x.low, x.high].every(v => nums.some(n => Math.abs(n.value - v) <= Math.max(n.tolerance, Math.abs(v) * 1e-9)))) { problems.push(`${x.input}: the quoted words do not state both ${x.low} and ${x.high}`); continue; }
      inputs[x.input] = { ...base, low: Math.min(x.low, x.high), high: Math.max(x.low, x.high) };
      assumptions.push({ name: `${x.input} range`, value: `${Math.min(x.low, x.high)}–${Math.max(x.low, x.high)}`, unit: base.unit, basis: "requester", source: `Requester's question: "${x.quote}"` });
    }
    if (problems.length) return err(`Ranges refused: ${problems.join("; ")}`);
    for (const [k, x] of Object.entries(inputs)) if (x.low !== undefined && !(x.low <= x.value && x.value <= x.high!)) return err(`${k}: range ${x.low}–${x.high} does not contain the central value ${x.value}.`);
    const out = OUTPUT_OF[recipe.engine], central = evaluateRecipe(recipe, inputs, target);
    const ranged = Object.entries(inputs).filter(([, x]) => x.low !== undefined && (x.low !== x.value || x.high !== x.value));
    const notVaried = Object.keys(inputs).filter(k => !ranged.some(([r]) => r === k));
    const EQ = "one at a time: y(x_k = low_k or high_k, others central); envelope: every ranged input at its extremes";
    let calc: Calc<unknown>, table: EngineeringEvidence["table"] | undefined;
    if (central === null) calc = stopped(`sensitivity of ${out.name}`, EQ, [], [`${i.calculation} does not re-run at its central inputs`]);
    else if (!ranged.length) calc = stopped(`sensitivity of ${out.name}`, EQ, [`a documented low/high for at least one input of ${i.calculation} (${Object.keys(inputs).join(", ")}): from its evidence, extra_ranges, or the requester`], []);
    else {
      const tornado = ranged.map(([k, x]) => {
        const lo = evaluateRecipe(recipe, { ...inputs, [k]: bare(x, x.low!) }, target), hi = evaluateRecipe(recipe, { ...inputs, [k]: bare(x, x.high!) }, target);
        return { input: k, unit: x.unit as string, low: x.low!, central: x.value, high: x.high!, outputAtLow: lo, outputAtHigh: hi, swing: lo === null || hi === null ? null : Math.abs(hi - lo) };
      }).sort((a, b) => (b.swing ?? -1) - (a.swing ?? -1));
      const vars = Object.entries(inputs).map(([k, x]) => ({ name: k, c: x.value, lo: x.low ?? x.value, hi: x.high ?? x.value }));
      const env = cornerEnvelope(vars, p => evaluateRecipe(recipe, Object.fromEntries(Object.entries(inputs).map(([k, x]) => [k, bare(x, p[k])])), target) ?? NaN);
      const value = { output: { name: out.name, unit: out.unit, central }, target: target || null, tornado, envelope: env, notVaried };
      calc = { status: "calculated", quantity: `sensitivity of ${out.name}${target ? ` (${PROCESS_LABEL[target as RecoveryProcess]})` : ""}`, value, unit: out.unit, equation: EQ, method: `One-at-a-time over ${ranged.length} ranged inputs; corner envelope over ${Math.min(ranged.length, 10)}`,
        inputs: ranged.map(([k, x]) => ({ name: k, symbol: k, value: x.value, unit: x.unit, source: x.source, basis: `range ${x.low}–${x.high}` })),
        flags: [...(notVaried.length ? [`Held at central value (no documented range): ${notVaried.join(", ")}.`] : []), ...(tornado.some(t => t.swing === null) ? ["Some input ends stop the calculation (e.g. a recovery factor below recovery to date); their swing is not stated."] : []), ...(ranged.length > 10 ? ["More than ten ranged inputs: the corner envelope is not stated."] : []), "Deterministic sensitivities: they show which inputs matter, not how likely any outcome is."] };
      table = { columns: ["Input", "Low", "Central", "High", `Output at low (${out.unit})`, `Output at high (${out.unit})`, "Swing"], rows: tornado.map(t => [t.input, t.low, t.central, t.high, t.outputAtLow, t.outputAtHigh, t.swing]) };
    }
    const subject = d.subject;
    const ev: EngineeringEvidence<unknown> = { group: "sensitivity", title: `Sensitivity of ${out.name} — ${subject}`, subject, calc, assumptions, applicability: ["Each input varies across its documented range alone; correlated inputs (e.g. porosity and saturation) move together in reality.", "The corner envelope bounds a calculation that is monotonic in each input; it is not a probabilistic range.", `Applies to the calculation in ${src.id} and its inputs only.`], classification: d.classification, ...(table ? { table } : {}) };
    const units = { "calc.value.output.central": out.unit, "calc.value.envelope.central": out.unit, "calc.value.envelope.low": out.unit, "calc.value.envelope.high": out.unit, "calc.value.tornado[].outputAtLow": out.unit, "calc.value.tornado[].outputAtHigh": out.unit, "calc.value.tornado[].swing": out.unit };
    const tv = calc.status === "calculated" ? (calc.value as { tornado: { input: string }[] }).tornado : [];
    const summary = calc.status === "calculated" ? `Sensitivity of ${out.name} (${src.id}): largest swing from ${tv[0].input}${tv[1] ? `, then ${tv[1].input}` : ""}` : `Sensitivity of ${out.name} (${src.id}) not performed: ${calc.status === "stopped" ? calc.reason : ""}`;
    const e = recordEngineering(ctx, "sensitivity_analysis", ev, { derivedFrom: derived, units, summary, engine: "uncertainty" });
    return answer(e);
  },
};

// ─── material_balance ───────────────────────────────────────────────────────

const PSI_INV = ["1/psi"] as Unit[];
const MB_INITIAL: Spec = { pressure: { label: "initial reservoir pressure", want: ["psia"] }, Boi: { label: "initial oil FVF", want: ["rb/stb"] }, Swi: { label: "initial water saturation", want: FRAC }, cw: { label: "water compressibility", want: PSI_INV }, cf: { label: "formation compressibility", want: PSI_INV },
  m: { label: "gas-cap ratio m", want: ["dimensionless"] }, bubblePoint: { label: "bubble-point pressure", want: ["psia"] }, Rsi: { label: "initial solution GOR", want: ["scf/stb"] }, Bgi: { label: "initial gas FVF", want: ["rb/scf"] } };
const MB_POINT: Spec = { pressure: { label: "pressure", want: ["psia"] }, Np: { label: "cumulative oil", want: OIL_UNITS }, Bo: { label: "oil FVF", want: ["rb/stb"] }, Rp: { label: "cumulative produced GOR", want: ["scf/stb"] }, Rs: { label: "solution GOR", want: ["scf/stb"] }, Bg: { label: "gas FVF", want: ["rb/scf"] },
  Wp: { label: "cumulative water produced", want: OIL_UNITS }, Wi: { label: "cumulative water injected", want: OIL_UNITS }, Gi: { label: "cumulative gas injected", want: ["scf"] }, Bw: { label: "water FVF", want: ["rb/stb"] }, We: { label: "cumulative water influx", want: ["rb"] } };

const materialBalance: ToolDef = {
  spec: { name: "material_balance", description: "Original oil in place by material balance (Havlena–Odeh: F − We = N·(Eo + m·Eg + Efw)) with MineralFlow's depletion engine, from dated reservoir pressures, PVT properties (Boi, Bo, Rs, Bg …), rock and water compressibility, cumulative oil, water and gas, and a documented statement on water influx (documented absence, or per-point influx). Every value is an evidence id and field path. Without pressure and PVT evidence it stops and lists exactly what is needed. A waterflooded or CO2-flooded reservoir needs injection volumes at every point.",
    parameters: obj({ subject: str("The reservoir the balance describes"), initial: refList(Object.keys(MB_INITIAL), "Initial conditions with evidence"),
      points: { type: "array", description: "Dated pressure and production points", items: obj({ date: str("YYYY-MM-DD"), inputs: refList(Object.keys(MB_POINT), "Values at this date with evidence") }) },
      aquifer: obj({ kind: { type: "string", enum: ["documented_absent", "per_point", "unknown"], description: "documented_absent: evidence that there is no active aquifer; per_point: each point carries We; unknown: not documented" }, evidence: str("Evidence documenting the absence of an aquifer, or empty"), path: str("Where in that evidence, or empty") }) }) },
  async run(i: { subject: string; initial: NamedRef[]; points: { date: string; inputs: NamedRef[] }[]; aquifer: { kind: "documented_absent" | "per_point" | "unknown"; evidence: string; path: string } }, ctx) {
    if (RESERVES_ASK.test(i.subject)) return reservesRefusal("The subject");
    const subject = i.subject.trim() || "reservoir";
    const init = collect(ctx, MB_INITIAL, i.initial), problems = [...init.problems], derived: string[] = [], assumptions: Assumption[] = [], inputFlags: string[] = [];
    const take = (g: Record<string, Got>) => { for (const x of Object.values(g)) { assumptions.push(x.assumption); if (x.evidence) derived.push(x.evidence.id); if (x.analog) inputFlags.push(x.analog); } return Object.fromEntries(Object.entries(g).map(([k, x]) => [k, x.input])); };
    const initial = take(init.got) as MbInitial;
    const points: MbPoint[] = i.points.map(p => { const c = collect(ctx, MB_POINT, p.inputs); problems.push(...c.problems.map(x => `${p.date}: ${x}`)); return { date: p.date, ...take(c.got) }; });
    let aquifer: Aquifer | undefined;
    if (i.aquifer.kind === "per_point") aquifer = { kind: "per_point" };
    else if (i.aquifer.kind === "documented_absent") {
      const e = ctx.ledger.evidence.get(i.aquifer.evidence);
      if (!e) problems.push("documented_absent needs the evidence that documents it");
      else { aquifer = { kind: "documented_absent", evidence: { value: 0, unit: "dimensionless", source: { kind: SOURCE_KIND[e.kind], citation: citation(e), locator: i.aquifer.path || undefined } } }; derived.push(e.id); assumptions.push({ name: "no active aquifer", value: "documented", unit: "", basis: "evidence", source: `${citation(e)}${i.aquifer.path ? `, ${i.aquifer.path}` : ""}`, evidence: e.id }); }
    }
    if (problems.length) return err(`Inputs refused: ${problems.join("; ")}`);
    const calc = materialBalanceOoip(initial, points, aquifer);
    const out: Calc<unknown> = calc.status === "calculated" ? { ...calc, value: { ...calc.value, mmstb: MM(calc.value) }, flags: [...inputFlags, ...calc.flags] } : calc;
    const applicability = ["Tank model: one average pressure for the whole reservoir; compartments or poor pressure communication break it.", "Valid only with injection and influx accounted at every point; a waterflood or CO2 flood needs its injected volumes.", "Oil in place is not recoverable oil."];
    const ev: EngineeringEvidence<unknown> = { group: "material_balance", title: `Material balance — ${subject}`, subject, calc: out, assumptions, applicability, classification: "in_place",
      ...(calc.status === "calculated" ? { table: { columns: ["Date", "F (rb)", "Et (rb/stb)", "N (stb)"], rows: calc.value.perPoint.map(p => [p.date, r0(p.F), p.Et, r0(p.N)]) } } : {}) };
    const units = { "calc.value.central": "stb", "calc.value.low": "stb", "calc.value.high": "stb", "calc.value.mmstb.central": "MMstb", "calc.value.mmstb.low": "MMstb", "calc.value.mmstb.high": "MMstb", "calc.value.perPoint[].F": "rb", "calc.value.perPoint[].Et": "rb/stb", "calc.value.perPoint[].N": "stb", "calc.value.averageOilSaturation": "fraction" };
    const summary = calc.status === "calculated" ? `Material-balance original oil in place, ${subject}: ${fmt(calc.value.central / 1e6, 2)} MMstb from ${calc.value.perPoint.length} dated points` : `Material balance for ${subject} not performed: ${calc.reason}`;
    const e = recordEngineering(ctx, "material_balance", ev, { derivedFrom: derived, units, summary, engine: "depletion", inputFlags });
    return answer(e, calc.status === "stopped" ? { needed: calc.missing } : {});
  },
};

// ─── reservoir_thickness ────────────────────────────────────────────────────

type WellThickness = { well: string; gross: number | null; net: number | null; evidence: string[]; aggregate: boolean };

const reservoirThickness: ToolDef = {
  spec: { name: "reservoir_thickness", description: "Gross and net pay of a reservoir interval aggregated across wells: one value per well from log evaluations (evaluate_log_interval 'interval.grossFt', 'netPay.netFt'), filed or published values, or isopachs. Non-overlapping log intervals of one well are summed. Returns the unweighted mean with the 90% confidence interval of that mean (for volumetrics, at 'calc.value.net.central' or 'calc.value.gross.central'), the well-to-well spread and net-to-gross. A regional map reading may give gross thickness (flagged), never net pay.",
    parameters: obj({ subject: str("The reservoir or unit"), formation: str("The interval, as the evidence names it"),
      values: { type: "array", description: "One entry per well value", items: obj({ kind: { type: "string", enum: ["gross", "net"] }, evidence: str("Evidence id"), path: str("Field path of the thickness (ft)") }) } }) },
  async run(i: { subject: string; formation: string; values: { kind: "gross" | "net"; evidence: string; path: string }[] }, ctx) {
    if (RESERVES_ASK.test(i.subject)) return reservesRefusal("The subject");
    const subject = i.subject.trim() || "reservoir", problems: string[] = [], flags: string[] = [], assumptions: Assumption[] = [], derived: string[] = [];
    const wells = new Map<string, WellThickness>(), intervals = new Map<string, [number, number][]>();
    for (const v of i.values) {
      const g = fromEvidence(ctx, `${v.kind === "net" ? "net pay" : "gross thickness"}`, v, ["ft"], { maps: v.kind === "gross" ? "allow" : undefined, noRange: true });
      if (typeof g === "string") { problems.push(g); continue; }
      const e = g.evidence!, aggregate = e.scope.level !== "well";
      const key = aggregate ? `${e.scope.subject} [${e.id}]` : e.scope.subject;
      const w = wells.get(key) ?? { well: key, gross: null, net: null, evidence: [], aggregate };
      const iv = valueAt(e.data, "interval") as { topFt?: number; baseFt?: number } | undefined;
      const span: [number, number] | null = typeof iv?.topFt === "number" && typeof iv?.baseFt === "number" ? [iv.topFt, iv.baseFt] : null;
      if (w[v.kind] !== null) {
        const prior = intervals.get(`${key}|${v.kind}`) ?? [];
        if (!span || !prior.length || prior.some(([t, b]) => span[0] < b && span[1] > t)) { problems.push(`${key}: two ${v.kind} values; give one per well, or log intervals that do not overlap (they are summed)`); continue; }
        w[v.kind]! += g.input.value;
      } else w[v.kind] = g.input.value;
      if (span) intervals.set(`${key}|${v.kind}`, [...(intervals.get(`${key}|${v.kind}`) ?? []), span]);
      w.evidence.push(e.id); wells.set(key, w); derived.push(e.id);
      assumptions.push({ ...g.assumption, name: `${v.kind} thickness, ${key}` });
      if (MAP_TOOLS.has(e.tool)) flags.push(`${key}: gross thickness from a regional map reading at one location, not a well measurement.`);
      else if (g.analog) flags.push(g.analog);
    }
    if (problems.length) return err(`Inputs refused: ${problems.join("; ")}`);
    const all = [...wells.values()];
    const gross = all.filter(w => w.gross !== null).map(w => w.gross!), net = all.filter(w => w.net !== null).map(w => w.net!);
    const both = all.filter(w => w.gross !== null && w.net !== null && w.gross > 0);
    if (all.some(w => w.aggregate) && all.some(w => !w.aggregate)) flags.push("Well values are mixed with field or published averages; each average counts as one observation.");
    const EQ = "h̄ = Σh_i / n;  90% interval of the mean: h̄ ± t(0.95, n−1)·s/√n";
    let calc: Calc<unknown>;
    if (!all.length) calc = stopped(`thickness of ${i.formation || subject}`, EQ, ["at least one gross or net thickness (ft) from a log evaluation, a filing or a published value"], []);
    else {
      const value = { formation: i.formation, gross: gross.length ? thicknessStats(gross) : null, net: net.length ? thicknessStats(net) : null, netToGross: both.length ? thicknessStats(both.map(w => w.net! / w.gross!)) : null, wells: all };
      for (const [k, s] of [["gross", value.gross], ["net", value.net]] as const) if (s && s.n < 3) flags.push(`${s.n} ${k} value${s.n > 1 ? "s" : ""}: the reservoir average is weakly constrained${s.n === 1 ? " and no interval is stated" : ""}.`);
      flags.push("Unweighted mean of wells: no isopach map; wells clustered in part of the reservoir bias it.");
      calc = { status: "calculated", quantity: `gross and net thickness of ${i.formation || subject}`, value, unit: "ft", equation: EQ, method: `Aggregation of ${all.length} well or published values`,
        inputs: all.flatMap(w => (["gross", "net"] as const).filter(k => w[k] !== null).map(k => ({ name: `${k} thickness, ${w.well}`, symbol: k === "net" ? "h_net" : "h_gross", value: w[k]!, unit: "ft" as Unit, source: { kind: "calculated" as SourceKind, citation: w.evidence.map(id => `[${id}]`).join(" "), locator: k } }))), flags: [...new Set(flags)] };
    }
    const v = calc.status === "calculated" ? (calc.value as { gross: ThicknessStats | null; net: ThicknessStats | null; netToGross: ThicknessStats | null; wells: WellThickness[] }) : null;
    const statRow = (label: string, s: ThicknessStats | null, unit: string) => (s ? [label, s.n, s.central, s.low, s.high, s.min, s.max, s.pct10, s.pct90, unit] : null);
    const table = v ? { columns: ["Quantity", "Values", "Mean", "Mean, 90% low", "Mean, 90% high", "Min", "Max", "10th percentile", "90th percentile", "Unit"], rows: [statRow("Gross thickness", v.gross, "ft"), statRow("Net pay", v.net, "ft"), statRow("Net-to-gross", v.netToGross, "fraction")].filter((x): x is (string | number | null)[] => !!x) } : undefined;
    const ev: EngineeringEvidence<unknown> = { group: "thickness", title: `Thickness — ${i.formation || subject}`, subject, calc, assumptions, applicability: ["Net pay depends on the cutoffs each evaluation used; values from different cutoffs are not strictly comparable.", "Gross thickness from formation tops depends on consistent picks across wells.", "The interval of the mean is for a reservoir average; individual wells vary across the stated spread."], classification: "in_place", ...(table ? { table } : {}) };
    const units: Record<string, string> = { "calc.value.wells[].gross": "ft", "calc.value.wells[].net": "ft" };
    for (const [k, u] of [["gross", "ft"], ["net", "ft"], ["netToGross", "fraction"]]) for (const f of ["central", "low", "high", "sd", "median", "min", "max", "pct10", "pct90"]) units[`calc.value.${k}.${f}`] = u;
    const summary = v ? `Thickness of ${i.formation || subject}: ${v.gross ? `gross mean ${fmt(v.gross.central, 1)} ft (${v.gross.n})` : "no gross values"}; ${v.net ? `net pay mean ${fmt(v.net.central, 1)} ft (${v.net.n})` : "no net values"}` : `Thickness of ${i.formation || subject} not calculated: ${calc.status === "stopped" ? calc.reason : ""}`;
    const e = recordEngineering(ctx, "reservoir_thickness", ev, { derivedFrom: derived, units, summary, engine: "thickness", inputFlags: flags });
    return answer(e);
  },
};

export const ENGINEERING_TOOLS: readonly ToolDef[] = [reservoirAcreage, reservoirThickness, volumetricOilInPlace, historicalRecoveryTool, remainingOilTool, materialBalance, recoveryScenarios, eorAssessment, productionForecast, economicScreening, sensitivityAnalysis];
