/**
 * Formation intelligence for the investigator (workstream geology; reservoir-intelligence layer). Registered in
 * tools.ts only when MINERALFLOW_INTELLIGENCE_TOOLS is "true"; no gate requires it.
 *
 * formation_profile runs lib/intelligence/formation/profile.ts on the TRRC bulk store: deterministic, no model
 * call, no query to TRRC's online systems. Its evidence keeps the profile's own evidence classes on every field
 * (measured / calculated / published_regional / offset_analog / hypothesis), so a reader can tell a filed top from
 * a surface estimate.
 */
import type { BulkStore } from "../geology/bulk/store";
import type { Subject } from "../intelligence/contracts";
import { profileSubject } from "../intelligence/formation/profile";
import { err, fmtApi, json, num, obj, str, strs, type ToolContext, type ToolDef } from "./tool-kit";

const NO_BULK = "The TRRC bulk store is not installed on this server (MINERALFLOW_BULK_DIR); formation_profile needs it.";

/** Units of the evidence data (paths into SubjectFormationProfile). */
export const FORMATION_PROFILE_UNITS: Record<string, string> = {
  "subject.lat": "deg", "subject.lng": "deg", "subject.radiusMiles": "mi", "wells[].tdFt": "ft", "wells[].lat": "deg", "wells[].lng": "deg",
  "formations[].topTvdFt.value": "ft", "formations[].baseTvdFt.value": "ft", "formations[].thicknessFt.value": "ft", "formations[].subseaTopFt.value": "ft",
  "formations[].completion.intervals[].fromFt": "ft", "formations[].completion.intervals[].toFt": "ft",
  "formations[].hydrocarbons[].where.distanceMiles": "mi",
  "formations[].reservoirQuality.value.porosity": "fraction", "formations[].reservoirQuality.value.waterSaturation": "fraction", "formations[].reservoirQuality.value.netPayFt": "ft", "formations[].reservoirQuality.value.permeabilityMd": "mD",
  "formations[].offsetProduction.value.fields[].cumulativeOilBbl": "bbl", "formations[].offsetProduction.value.fields[].lastYearOilBbl": "bbl", "formations[].offsetProduction.value.fields[].distanceMiles": "mi",
  "formations[].structure.value.residualFt": "ft", "formations[].structure.value.uncertaintyFt": "ft",
  "formations[].continuity.value.radiusMiles": "mi", "formations[].continuity.value.offsetsPenetrating": "count", "formations[].continuity.value.offsetsWithTop": "count", "formations[].continuity.value.offsetsCompleted": "count", "formations[].continuity.value.thicknessCv": "dimensionless",
  "formations[].depletion.value.cumulativeOilBbl": "bbl",
};

/** The subject named by the tool's arguments, or the reason it cannot be built. */
export function subjectOf(i: { kind: string; api10: string; district: string; lease: string; lease_type: string; field_name: string; field_number: string; county: string; lat: number; lng: number; radius_miles: number }): Subject | string {
  switch (i.kind) {
    case "well": return /^42\d{8}$/.test(i.api10) ? { kind: "well", api10: i.api10 } : "api10 must be 10 digits starting with 42.";
    case "lease": return i.district && i.lease ? { kind: "lease", district: i.district, lease: i.lease, leaseType: i.lease_type === "gas" ? "gas" : "oil" } : "A lease needs district and lease.";
    case "field": return i.field_name || i.field_number ? { kind: "field", fieldName: i.field_name, fieldNumber: i.field_number || null, county: i.county || null } : "A field needs field_name or field_number.";
    case "location": return Number.isFinite(i.lat) && Number.isFinite(i.lng) && i.lat && i.lng ? { kind: "location", lat: i.lat, lng: i.lng, radiusMiles: Math.min(3, Math.max(0.1, i.radius_miles || 0.5)) } : "A location needs lat and lng.";
    default: return `kind must be well, lease, field or location (got "${i.kind}").`;
  }
}

export const formationProfile: ToolDef = {
  spec: {
    name: "formation_profile",
    description: "Formation-by-formation profile of a well, lease, field or location from TRRC bulk filings: for every formation the subject or its offsets filed — penetration (filed top, or the formation's surface estimate against total depth and the surface's cross-validated P90 error; 'uncertain' within it), top, base, thickness and subsea top, completion status with perforated intervals and tests, hydrocarbon indications at the subject and offsets, reservoir quality (only from core analyses or published studies held; otherwise null with the reason), production of fields producing from it nearby, structural position against the surface's uncertainty, continuity among offsets, field-level depletion, and hypotheses each with the test that would decide it. Every field states its evidence class. Remaining potential is always null here. Deterministic; reads only the bulk store and committed tables.",
    parameters: obj({
      kind: str("well, lease, field or location"), api10: str("For a well: 10-digit API starting with 42; empty otherwise"),
      district: str("For a lease: RRC district (e.g. 8A); empty otherwise"), lease: str("For a lease: lease number (oil) or gas well id; empty otherwise"), lease_type: str("For a lease: oil or gas; empty otherwise"),
      field_name: str("For a field: TRRC field name; empty otherwise"), field_number: str("For a field: TRRC field number if known; empty otherwise"), county: str("For a field: TRRC county code (3 digits) to limit it to; empty otherwise"),
      lat: num("For a location: latitude (NAD83); 0 otherwise"), lng: num("For a location: longitude; 0 otherwise"), radius_miles: num("For a location: radius in miles (0.1–3); 0 otherwise"),
      formations: strs("Formations to profile (canonical names or filed names); empty for all"),
    }),
  },
  async run(i: Parameters<typeof subjectOf>[0] & { formations: string[] }, ctx: ToolContext) {
    const bulk = ctx.adapters.bulk as Partial<BulkStore> | undefined;
    if (!bulk) return err(NO_BULK);
    if (!bulk.manifest || !bulk.locationRecord || !bulk.wellboreRecord || !bulk.leaseWells || !bulk.fieldIndex) return err("This bulk store does not expose the per-well records formation_profile needs.");
    const subject = subjectOf(i);
    if (typeof subject === "string") return err(subject);
    const p = await profileSubject(bulk as BulkStore, subject, { formations: (i.formations ?? []).filter(Boolean) });
    if (!p.wells.length) return err(`No wells found for the subject${p.gaps.length ? `: ${p.gaps.join(" ")}` : "."}`);
    for (const w of p.wells) if (w.lat !== null && w.lng !== null && !ctx.wells.has(w.api10)) ctx.wells.set(w.api10, { api10: w.api10, lat: w.lat, lng: w.lng, status: w.status ?? "unmapped", category: "unmapped", county: "", field: "", leases: [] });
    const label = subject.kind === "well" ? fmtApi(subject.api10) : subject.kind === "lease" ? `lease ${subject.district.toUpperCase()}-${subject.lease}` : subject.kind === "field" ? `field ${subject.fieldName || subject.fieldNumber}` : `${subject.lat.toFixed(5)}, ${subject.lng.toFixed(5)} (${subject.radiusMiles} mi)`;
    const penetrated = p.formations.filter(f => f.penetration.status === "penetrated").length;
    const e = ctx.ledger.addEvidence({
      tool: "formation_profile", kind: "calculated", units: FORMATION_PROFILE_UNITS,
      summary: `${label}: ${p.formations.length} formations profiled over ${p.wells.length} well${p.wells.length === 1 ? "" : "s"}; ${penetrated} penetrated, ${p.formations.filter(f => f.completion.status === "never_completed").length} penetrated-or-filed but never completed, ${p.formations.reduce((s, f) => s + f.hypotheses.length, 0)} hypotheses with deciding tests`,
      source: { label: `MineralFlow formation profile from TRRC bulk filings (${p.datasets.map(d => `${d.name} as of ${d.asOf ?? "n/a"}`).join("; ")})` },
      scope: { level: subject.kind === "location" ? "wells" : subject.kind, subject: label }, data: p,
    });
    const brief = p.formations.map(f => ({ formation: f.formation, penetration: f.penetration.status, topTvdFt: f.topTvdFt.value, topClass: f.topTvdFt.value === null ? null : f.topTvdFt.provenance.class, subseaTopFt: f.subseaTopFt.value,
      completion: f.completion.status, structure: f.structure.value?.position ?? null, offsetsWithTop: f.continuity.value?.offsetsWithTop ?? null, reservoirQuality: f.reservoirQuality.value?.summary ?? null, hypotheses: f.hypotheses }));
    return { content: json({ evidence: e.id, wells: p.wells, formations: brief, gaps: p.gaps, note: "The full profile (provenance of every field, bases, intervals, offsets' tests and fields) is in the evidence item. 'offset_analog' values are estimates from other wells, not picks at the subject." }), evidence: [e.id] };
  },
};

export const FORMATION_TOOLS: readonly ToolDef[] = [formationProfile];
