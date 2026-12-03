/**
 * Vocabularies of the discovery-campaign request parser. Everything here is a fixed list:
 * the parser never asks a model what a request means.
 *
 *  - Texas counties: the 254 counties with their FIPS codes (the county segment of a Texas API number and the bulk
 *    store's county keys) and RRC district, from lib/trrc/county-districts.ts.
 *  - RRC districts: lib/brain/requests.ts (RRC_DISTRICTS, normalizeDistrict).
 *  - Formations: lib/geology/formations.ts (normaliseFormation), read-only.
 *  - Opportunity, status and hydrocarbon terms: below.
 */
import type { OpportunityType } from "../contracts";
import { COUNTY_DISTRICTS } from "../../trrc/county-districts";

export interface County { fips: string; name: string; upper: string; district: string }
export const COUNTIES: County[] = Object.entries(COUNTY_DISTRICTS).map(([fips, c]) => ({ fips, name: c.county, upper: c.county.toUpperCase(), district: c.district }));
const BY_UPPER = new Map(COUNTIES.map(c => [c.upper, c]));
/** "Fisher", "FISHER", "Fisher County", "De Witt" → the county; null when not a Texas county. */
export function countyByName(name: string): County | null {
  const u = name.toUpperCase().replace(/\s+COUNTY$/, "").replace(/\s+/g, " ").trim();
  return BY_UPPER.get(u) ?? BY_UPPER.get(u.replace(/^DE WITT$/, "DEWITT")) ?? null;
}
export const countyByFips = (fips: string) => COUNTIES.find(c => c.fips === fips) ?? null;
export const countiesInDistrict = (district: string) => COUNTIES.filter(c => c.district === district);

/** Opportunity types screened per well (or location) and therefore needing an area, and those screened per field. */
export const WELL_LEVEL: OpportunityType[] = ["bypassed_pay", "untested_formation", "plugged_redevelopment", "reservoir_extension", "infill"];
export const FIELD_LEVEL: OpportunityType[] = ["residual_oil_zone", "secondary_tertiary_recovery", "marginal_optimization"];
export const isFieldLevel = (t: OpportunityType) => FIELD_LEVEL.includes(t);

export const OPPORTUNITY_LABEL: Record<OpportunityType, string> = {
  bypassed_pay: "Bypassed pay",
  untested_formation: "Untested formation",
  residual_oil_zone: "Residual oil zone",
  secondary_tertiary_recovery: "Secondary or tertiary recovery",
  plugged_redevelopment: "Plugged-well redevelopment",
  marginal_optimization: "Marginal-production optimization",
  reservoir_extension: "Reservoir extension",
  infill: "Infill location",
};

/**
 * Phrases that name an opportunity type, longest first when matched. A phrase may name several types
 * ("redevelopment" covers the three ways an existing wellbore is reused).
 */
export const OPPORTUNITY_TERMS: [string, OpportunityType[]][] = [
  ["pay behind pipe", ["bypassed_pay"]], ["behind pipe", ["bypassed_pay"]], ["bypassed pay", ["bypassed_pay"]], ["by-passed pay", ["bypassed_pay"]], ["bypassed", ["bypassed_pay"]], ["passed over", ["bypassed_pay"]],
  ["recompletion", ["bypassed_pay"]], ["recompletions", ["bypassed_pay"]], ["recomplete", ["bypassed_pay"]],
  ["untested formations", ["untested_formation"]], ["untested formation", ["untested_formation"]], ["untested", ["untested_formation"]], ["never tested", ["untested_formation"]],
  ["undeveloped formations", ["untested_formation"]], ["undeveloped formation", ["untested_formation"]], ["never completed", ["untested_formation"]], ["not completed", ["untested_formation"]], ["uncompleted", ["untested_formation"]],
  ["penetrated", ["untested_formation"]], ["penetrate", ["untested_formation"]], ["penetrating", ["untested_formation"]],
  ["residual oil zones", ["residual_oil_zone"]], ["residual oil zone", ["residual_oil_zone"]], ["residual oil", ["residual_oil_zone"]], ["roz", ["residual_oil_zone"]],
  ["enhanced oil recovery", ["secondary_tertiary_recovery"]], ["additional oil recovery", ["secondary_tertiary_recovery"]], ["additional recovery", ["secondary_tertiary_recovery"]], ["improved oil recovery", ["secondary_tertiary_recovery"]], ["improved recovery", ["secondary_tertiary_recovery"]],
  ["secondary recovery", ["secondary_tertiary_recovery"]], ["tertiary recovery", ["secondary_tertiary_recovery"]], ["secondary or tertiary recovery", ["secondary_tertiary_recovery"]], ["secondary and tertiary recovery", ["secondary_tertiary_recovery"]],
  ["waterflood", ["secondary_tertiary_recovery"]], ["waterfloods", ["secondary_tertiary_recovery"]], ["water flood", ["secondary_tertiary_recovery"]], ["co2 flood", ["secondary_tertiary_recovery"]], ["co2", ["secondary_tertiary_recovery"]], ["eor", ["secondary_tertiary_recovery"]],
  ["plugged well redevelopment", ["plugged_redevelopment"]], ["re-entry", ["plugged_redevelopment"]], ["reentry", ["plugged_redevelopment"]], ["re-enter", ["plugged_redevelopment"]], ["reenter", ["plugged_redevelopment"]], ["re-entries", ["plugged_redevelopment"]],
  ["redevelopment", ["bypassed_pay", "untested_formation", "plugged_redevelopment"]], ["redevelop", ["bypassed_pay", "untested_formation", "plugged_redevelopment"]], ["workover", ["bypassed_pay", "untested_formation", "plugged_redevelopment"]], ["workovers", ["bypassed_pay", "untested_formation", "plugged_redevelopment"]],
  ["marginal production", ["marginal_optimization"]], ["marginal wells", ["marginal_optimization"]], ["marginal", ["marginal_optimization"]], ["stripper", ["marginal_optimization"]], ["low-rate", ["marginal_optimization"]], ["low rate", ["marginal_optimization"]], ["optimization", ["marginal_optimization"]], ["optimize", ["marginal_optimization"]],
  ["reservoir extension", ["reservoir_extension"]], ["field extension", ["reservoir_extension"]], ["extensions", ["reservoir_extension"]], ["extension", ["reservoir_extension"]], ["step-out", ["reservoir_extension"]], ["step out", ["reservoir_extension"]], ["stepout", ["reservoir_extension"]],
  ["infill drilling", ["infill"]], ["infill locations", ["infill"]], ["infill", ["infill"]], ["undrilled locations", ["infill"]], ["drilling locations", ["infill"]],
];
/** Words that ask for opportunities in general: every type applicable to the area. */
export const GENERIC_TERMS = ["overlooked", "opportunities", "opportunity", "prospects", "prospect", "upside", "missed", "hidden"];

export type WellStatus = "plugged" | "shut_in" | "inactive" | "producing" | "dry" | "permitted";
export const STATUS_TERMS: [string, WellStatus][] = [
  ["plugged and abandoned", "plugged"], ["p&a", "plugged"], ["p & a", "plugged"], ["plugged", "plugged"], ["abandoned", "plugged"],
  ["shut-in", "shut_in"], ["shut in", "shut_in"], ["shutin", "shut_in"], ["inactive", "inactive"], ["idle", "inactive"], ["producing", "producing"], ["active", "producing"],
  ["dry holes", "dry"], ["dry hole", "dry"], ["dry", "dry"], ["permitted", "permitted"], ["permits", "permitted"],
];

/** Words used only to phrase a request; dropped without comment. */
export const STOPWORDS = new Set([
  "a", "an", "the", "in", "of", "on", "at", "to", "for", "with", "within", "inside", "across", "that", "which", "who", "were", "was", "are", "is", "be", "been", "have", "has", "had",
  "and", "or", "any", "all", "every", "find", "identify", "show", "list", "search", "locate", "screen", "me", "us", "our", "my", "please", "i", "we", "want", "would", "like", "can", "could", "you",
  "wells", "well", "wellbores", "wellbore", "formations", "formation", "reservoirs", "reservoir", "zones", "zone", "candidates", "candidate", "leads", "lead",
  "area", "areas", "this", "these", "those", "geographic", "geographical", "drawn", "map", "selected", "region", "where", "there", "from", "into", "by", "as", "it", "its", "their",
  "evidence", "supporting", "supports", "support", "showing", "potential", "possible", "possibly", "but", "never", "not", "do", "did", "does", "some", "more", "most", "other", "new", "only",
  "texas", "tx", "field", "fields", "level", "screening",
]);
