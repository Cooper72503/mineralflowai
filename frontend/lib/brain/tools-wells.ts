/**
 * Statewide well retrieval: fields by name, a field's wells, any well by API,
 * the wells around a well or a field (dry holes and other fields included), and
 * candidate wells for opportunity discovery. TRRC Wellbore Query and field search
 * give the associations; TRRC GIS gives locations and map status.
 */
import { bufferBox, mapLimit, milesBetween, type GisWell, type WellboreRow } from "../geology/discovery/trrc-wells";
import { err, fmtApi, int, json, num, obj, str, type FieldWellSet, type ToolContext, type ToolDef, type WellSources } from "./tool-kit";

const sources = (ctx: ToolContext): WellSources => {
  if (!ctx.adapters.wells) throw Error("Statewide TRRC well sources are not configured for this investigation.");
  return ctx.adapters.wells;
};
const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
const LOCATION_UNITS = { "extent.latMin": "deg", "extent.latMax": "deg", "extent.lngMin": "deg", "extent.lngMax": "deg", "wells[].lat": "deg", "wells[].lng": "deg", "wells[].apiDepthFt": "ft", totalWells: "count", located: "count", offset: "count" };
const countBy = <T,>(xs: T[], k: (x: T) => string) => xs.reduce<Record<string, number>>((m, x) => (m[k(x)] = (m[k(x)] ?? 0) + 1, m), {});

function remember(ctx: ToolContext, w: { api10: string; lat: number; lng: number; category: string; field?: string; county?: string; leases?: { lease: string; district: string }[] }) {
  const old = ctx.wells.get(w.api10);
  ctx.wells.set(w.api10, { api10: w.api10, lat: w.lat, lng: w.lng, status: w.category, category: w.category, county: w.county || old?.county || "", field: w.field || old?.field || "", leases: w.leases?.length ? w.leases : old?.leases ?? [] });
}

/** Group Wellbore Query rows by wellbore and attach GIS locations. */
function wellSet(rows: WellboreRow[], located: Map<string, GisWell>): FieldWellSet["wells"] {
  const by = new Map<string, FieldWellSet["wells"][number]>();
  for (const r of rows) {
    const g = located.get(r.api10);
    const w = by.get(r.api10) ?? { api10: r.api10, lat: g?.lat ?? null, lng: g?.lng ?? null, category: g?.category ?? "unmapped", symbol: g?.symbol ?? null, leases: [], operators: [], apiDepthFt: null, onSchedule: null };
    if (r.leaseNumber && !w.leases.some(l => l.lease === r.leaseNumber && l.district === r.district)) w.leases.push({ district: r.district, lease: r.leaseNumber });
    if (r.operator && !w.operators.includes(r.operator)) w.operators.push(r.operator);
    w.apiDepthFt = Math.max(w.apiDepthFt ?? 0, r.apiDepthFt ?? 0) || w.apiDepthFt;
    w.onSchedule = (w.onSchedule ?? false) || r.onSchedule === true;
    by.set(r.api10, w);
  }
  return [...by.values()];
}

/** A field's wells: statewide from TRRC (field search → Wellbore Query → GIS), the county index as fallback. */
export async function resolveFieldWells(ctx: ToolContext, county: string, field: string): Promise<FieldWellSet> {
  ctx.cache.fieldWells ??= new Map();
  const key = `${norm(county)}|${norm(field)}`;
  const hit = ctx.cache.fieldWells.get(key);
  if (hit) return hit;
  let set: FieldWellSet | null = null, failure = "";
  if (ctx.adapters.wells) {
    try {
      const s = ctx.adapters.wells;
      let fieldNumber = /^\d{8}$/.test(field.trim()) ? field.trim() : null, name = field;
      if (!fieldNumber) {
        // TRRC's bulk field-name file when mirrored (no online query); the live field query otherwise.
        const hits = ctx.adapters.bulk ? await ctx.adapters.bulk.searchFields(field) : await s.searchFields(field, "contains");
        const exact = hits.find(f => norm(f.name) === norm(field)) ?? (hits.length === 1 ? hits[0] : null);
        if (!exact) throw Error(hits.length ? `"${field}" matches ${hits.length} TRRC fields (${hits.slice(0, 8).map(f => f.name).join("; ")}); use the exact name.` : `TRRC has no field named like "${field}".`);
        fieldNumber = exact.number; name = exact.name;
      }
      const code = county ? await s.countyCode(county) : null;
      if (county && !code) throw Error(`"${county}" is not a Texas county name TRRC recognizes.`);
      const { rows, reported } = await s.fieldWells(fieldNumber, code);
      const located = await s.locate([...new Set(rows.map(r => r.api10))]);
      set = { field: name, fieldNumber, county: county ? county.toUpperCase() : null, source: `TRRC Wellbore Query (field ${fieldNumber}${code ? `, county ${code}` : ""}) and TRRC GIS well locations`, wells: wellSet(rows, located), reported };
    } catch (e) { failure = e instanceof Error ? e.message : String(e); }
  }
  if (!set) {
    let index: Awaited<ReturnType<ToolContext["adapters"]["wellIndex"]>> = [];
    try { index = county ? await ctx.adapters.wellIndex(county.toUpperCase()) : []; } catch { /* the index covers only the screened counties */ }
    const rows = index.filter(r => norm(r.field) === norm(field));
    if (!rows.length) throw Error(failure || `No wells are assigned to "${field}" in ${county}.`);
    const by = new Map<string, FieldWellSet["wells"][number]>();
    for (const r of rows) {
      const w = by.get(r.api10) ?? { api10: r.api10, lat: r.lat, lng: r.lng, category: r.status, symbol: null, leases: [], operators: [], apiDepthFt: null, onSchedule: null };
      if (r.lease && r.district && !w.leases.some(l => l.lease === r.lease && l.district === r.district)) w.leases.push({ lease: r.lease, district: r.district! });
      by.set(r.api10, w);
    }
    set = { field: rows[0].field, fieldNumber: null, county: county.toUpperCase(), source: `Mineral Finder county index (TRRC monthly wellbore snapshot)${failure ? `; statewide sources failed: ${failure}` : ""}`, wells: [...by.values()], reported: by.size };
  }
  for (const w of set.wells) if (w.lat !== null && w.lng !== null) remember(ctx, { api10: w.api10, lat: w.lat, lng: w.lng, category: w.category, field: set.field, county: set.county ?? "", leases: w.leases });
  ctx.cache.fieldWells.set(key, set);
  return set;
}

export const findFields: ToolDef = {
  spec: { name: "find_fields", description: "Search TRRC oil and gas field names statewide (TRRC field query). Returns each matching field's exact name and 8-digit field number. A field's name often carries its producing formation in parentheses.", parameters: obj({ name_contains: str("Text the field name contains, e.g. 'TEX-MEX' or 'SEMINOLE'"), county: str("County to note in the record, or empty") }) },
  async run(i: { name_contains: string; county: string }, ctx) {
    if (!ctx.adapters.wells && !ctx.adapters.bulk) {
      // Without statewide sources: the county index the Mineral Finder screens.
      const rows = i.county ? await ctx.adapters.wellIndex(i.county.toUpperCase()).catch(() => []) : [];
      if (!rows.length) return err(`No field source is configured for ${i.county || "this request"}.`);
      const by = new Map<string, Set<string>>();
      for (const r of rows) if (r.field.toUpperCase().includes(i.name_contains.toUpperCase())) { if (!by.has(r.field)) by.set(r.field, new Set()); by.get(r.field)!.add(r.api10); }
      const fields = [...by].map(([field, s]) => ({ field, wells: s.size })).sort((a, b) => b.wells - a.wells).slice(0, 40);
      const e = ctx.ledger.addEvidence({ tool: "find_fields", kind: "index", units: { "fields[].wells": "count" }, summary: `${fields.length} fields in ${i.county.toUpperCase()} matching "${i.name_contains}"`, source: { label: "TRRC well index (Mineral Finder county index)" }, scope: { level: "regional", subject: i.county.toUpperCase() }, data: { fields } });
      return { content: json({ evidence: e.id, fields }), evidence: [e.id] };
    }
    if (i.name_contains.trim().length < 2) return err("Give at least two characters of the field name.");
    const bulk = ctx.adapters.bulk;
    const fields = (bulk ? await bulk.searchFields(i.name_contains) : await sources(ctx).searchFields(i.name_contains, "contains")).slice(0, 60);
    const names = bulk?.coverage().datasets.find(d => /Field Names/.test(d.name));
    const source = bulk ? { label: `TRRC Oil and Gas Field Names and Numbers (fldtpe), as of ${names?.asOf ?? "unknown"}` } : { label: "TRRC field query (statewide oil and gas field names and numbers)", url: "https://webapps2.rrc.texas.gov/EWA/wellboreQueryAction.do" };
    const e = ctx.ledger.addEvidence({ tool: "find_fields", kind: "index", units: { count: "count" }, summary: `${fields.length} TRRC fields named like "${i.name_contains}"`, source, scope: { level: "regional", subject: `TRRC fields matching "${i.name_contains}"${i.county ? ` (requested for ${i.county.toUpperCase()})` : ""}` }, data: { count: fields.length, fields } });
    return { content: json({ evidence: e.id, fields, note: "Field names are statewide; a field may span several counties. list_field_wells takes the county to restrict to." }), evidence: [e.id] };
  },
};

export const listFieldWells: ToolDef = {
  spec: { name: "list_field_wells", description: "List the wells TRRC associates with a field (exact name or 8-digit number from find_fields) in a county: API, TRRC map status (oil, gas, dry hole, plugged, injection …), leases, operator, API depth and location. Paged; the summary counts cover every well.", parameters: obj({ county: str("County name"), field: str("Exact field name or 8-digit field number"), offset: int("Rows to skip"), limit: int("Rows to return, at most 100") }) },
  async run(i: { county: string; field: string; offset: number; limit: number }, ctx) {
    let set: FieldWellSet;
    try { set = await resolveFieldWells(ctx, i.county, i.field); } catch (e) { return err(e instanceof Error ? e.message : String(e)); }
    const located = set.wells.filter(w => w.lat !== null);
    const lat = located.map(w => w.lat!), lng = located.map(w => w.lng!);
    const extent = located.length ? { latMin: Math.min(...lat), latMax: Math.max(...lat), lngMin: Math.min(...lng), lngMax: Math.max(...lng) } : null;
    const page = set.wells.slice(Math.max(0, i.offset), Math.max(0, i.offset) + Math.min(100, Math.max(1, i.limit)))
      .map(w => ({ api10: w.api10, status: w.category, leases: w.leases.map(l => `${l.district}-${l.lease}`), operator: w.operators[0] ?? null, apiDepthFt: w.apiDepthFt, lat: w.lat === null ? null : +w.lat.toFixed(5), lng: w.lng === null ? null : +w.lng.toFixed(5) }));
    const statuses = countBy(set.wells, w => w.category);
    const e = ctx.ledger.addEvidence({ tool: "list_field_wells", kind: "index", units: LOCATION_UNITS, summary: `${set.wells.length} wellbores assigned to ${set.field}${set.county ? ` in ${set.county}` : ""}`, source: { label: set.source }, scope: { level: "field", subject: set.field }, data: { field: set.field, fieldNumber: set.fieldNumber, county: set.county, totalWells: set.wells.length, located: located.length, statuses, extent, offset: i.offset, wells: page } });
    return { content: json({ evidence: e.id, field: set.field, fieldNumber: set.fieldNumber, totalWells: set.wells.length, located: located.length, statuses, extent, offset: i.offset, wells: page }), evidence: [e.id] };
  },
};

export const lookupWell: ToolDef = {
  spec: { name: "lookup_well", description: "Look up any Texas well by API (statewide): its TRRC map status and location (TRRC GIS) and every lease, field, operator and API depth TRRC's Wellbore Query associates with it. Call this first for a well investigation; it also makes the well's location available to the other tools.", parameters: obj({ api10: str("10-digit API without dashes, e.g. 4216500002") }) },
  async run(i: { api10: string }, ctx) {
    if (!/^42\d{8}$/.test(i.api10)) return err("api10 must be 10 digits starting with 42.");
    const s = sources(ctx);
    const [rows, located] = await Promise.all([s.wellbore(i.api10), s.locate([i.api10])]);
    const g = located.get(i.api10) ?? null;
    if (!rows.length && !g) return err(`TRRC holds no wellbore record or map location for ${fmtApi(i.api10)}.`);
    const associations = rows.map(r => ({ district: r.district, lease: r.leaseNumber, wellNumber: r.wellNumber, field: r.field, operator: r.operator, county: r.county, onSchedule: r.onSchedule, apiDepthFt: r.apiDepthFt }));
    if (g) remember(ctx, { api10: i.api10, lat: g.lat, lng: g.lng, category: g.category, field: rows[0]?.field, county: rows[0]?.county ?? "", leases: rows.filter(r => r.leaseNumber).map(r => ({ lease: r.leaseNumber!, district: r.district })) });
    const data = { api10: i.api10, mapSymbol: g?.symbol ?? null, status: g?.category ?? "unmapped", location: g ? { lat: g.lat, lng: g.lng, source: g.locationSource } : null, associations };
    const e = ctx.ledger.addEvidence({ tool: "lookup_well", kind: "index", units: { "location.lat": "deg", "location.lng": "deg", "associations[].apiDepthFt": "ft" }, summary: `${fmtApi(i.api10)}: ${g?.symbol ?? "no map location"}; ${[...new Set(rows.map(r => r.field))].join(", ") || "no wellbore record"}`, source: { label: "TRRC Wellbore Query and TRRC GIS Well Locations", url: "https://webapps2.rrc.texas.gov/EWA/wellboreQueryAction.do" }, scope: { level: "well", subject: i.api10 }, data });
    return { content: json({ evidence: e.id, ...data, note: "API depth is the depth TRRC records for the wellbore. Associations list every lease and field the wellbore has been carried on, not only the current one." }), evidence: [e.id] };
  },
};

export const findNearbyWells: ToolDef = {
  spec: { name: "find_nearby_wells", description: "Every mapped well within a radius of a well or of a coordinate (statewide TRRC GIS): API, TRRC map status (oil, gas, dry hole, plugged, injection, permitted location …), distance and bearing. Optionally looks up the field and operator of the nearest drilled wells. Use for offsets, dry holes and neighbouring fields, and to find the wells at a location.", parameters: obj({ api10: str("Centre well, 10-digit API, or empty to use latitude and longitude"), latitude: num("Centre latitude (NAD83) when api10 is empty, else 0"), longitude: num("Centre longitude when api10 is empty, else 0"), radius_miles: num("Radius in miles, at most 5"), limit: int("Wells to return, nearest first, at most 200"), with_fields: int("How many of the nearest drilled wells to look up field and operator for, 0 to 30") }) },
  async run(i: { api10: string; latitude: number; longitude: number; radius_miles: number; limit: number; with_fields: number }, ctx) {
    const s = sources(ctx);
    let c: { lat: number; lng: number } | undefined;
    if (i.api10) {
      c = ctx.wells.get(i.api10);
      if (!c) { const g = (await s.locate([i.api10])).get(i.api10); if (!g) return err(`${fmtApi(i.api10)} has no TRRC map location.`); remember(ctx, { api10: i.api10, lat: g.lat, lng: g.lng, category: g.category }); c = ctx.wells.get(i.api10)!; }
    } else if (Math.abs(i.latitude) > 25 && Math.abs(i.latitude) < 37 && i.longitude < -93 && i.longitude > -107) c = { lat: i.latitude, lng: i.longitude };
    else return err("Give a centre well (api10) or a Texas latitude and longitude.");
    const centre = i.api10 ? fmtApi(i.api10) : `${c.lat.toFixed(5)}, ${c.lng.toFixed(5)}`;
    const radius = Math.min(5, Math.max(0.1, i.radius_miles));
    const all = (await s.near(c.lat, c.lng, radius)).filter(w => w.api10 !== i.api10);
    for (const w of all) remember(ctx, { api10: w.api10, lat: w.lat, lng: w.lng, category: w.category });
    const lookups = Math.min(30, Math.max(0, i.with_fields));
    const fields = new Map<string, { fields: string[]; operator: string | null; apiDepthFt: number | null }>();
    const targets = all.filter(w => w.category !== "location_only").slice(0, lookups);
    const found = await mapLimit(targets, 2, w => s.wellbore(w.api10).catch(() => [] as WellboreRow[]));
    targets.forEach((w, k) => {
      const rows = found[k];
      fields.set(w.api10, { fields: [...new Set(rows.map(r => r.field))], operator: rows[0]?.operator ?? null, apiDepthFt: Math.max(0, ...rows.map(r => r.apiDepthFt ?? 0)) || null });
      const known = ctx.wells.get(w.api10); if (known && rows[0]) ctx.wells.set(w.api10, { ...known, field: rows[0].field, county: rows[0].county ?? known.county, leases: rows.filter(r => r.leaseNumber).map(r => ({ lease: r.leaseNumber!, district: r.district })) });
    });
    const wells = all.slice(0, Math.min(200, Math.max(1, i.limit))).map(w => ({ api10: w.api10, status: w.category, symbol: w.symbol, distanceMiles: w.distanceMiles, bearingDeg: w.bearingDeg, lat: +w.lat.toFixed(5), lng: +w.lng.toFixed(5), ...(fields.get(w.api10) ?? {}) }));
    const counts = countBy(all, w => w.category);
    const e = ctx.ledger.addEvidence({ tool: "find_nearby_wells", kind: "index", units: { radiusMiles: "mi", total: "count", "wells[].distanceMiles": "mi", "wells[].bearingDeg": "deg", "wells[].lat": "deg", "wells[].lng": "deg", "wells[].apiDepthFt": "ft" }, summary: `${all.length} mapped wells within ${radius} mi of ${centre}: ${Object.entries(counts).map(([k, v]) => `${v} ${k.replace(/_/g, " ")}`).join(", ")}`, source: { label: "TRRC GIS Well Locations (layers 1 and 9)" + (lookups ? " and TRRC Wellbore Query" : "") }, scope: { level: "wells", subject: `wells within ${radius} mi of ${centre}` }, data: { centre: i.api10 || null, centreLat: c.lat, centreLng: c.lng, radiusMiles: radius, total: all.length, counts, wells } });
    return { content: json({ evidence: e.id, total: all.length, counts, wells }), evidence: [e.id] };
  },
};

export const findWellsAroundField: ToolDef = {
  spec: { name: "find_wells_around_field", description: "Wells beyond a field's assigned wells within a buffer of its edge (statewide TRRC GIS): dry holes, plugged wells, permitted locations and producers in other fields, each with its distance to the nearest well of the field. Use to find where production stops and what the field's edges look like. Optionally looks up the fields of the nearest drilled outside wells.", parameters: obj({ county: str("County name"), field: str("Exact field name or number"), buffer_miles: num("How far beyond the field's wells to look, at most 3 miles"), with_fields: int("How many of the nearest drilled outside wells to look up field and operator for, 0 to 30") }) },
  async run(i: { county: string; field: string; buffer_miles: number; with_fields: number }, ctx) {
    let set: FieldWellSet;
    try { set = await resolveFieldWells(ctx, i.county, i.field); } catch (e) { return err(e instanceof Error ? e.message : String(e)); }
    const inField = set.wells.filter(w => w.lat !== null) as (FieldWellSet["wells"][number] & { lat: number; lng: number })[];
    if (!inField.length) return err(`None of ${set.field}'s wells has a map location.`);
    const s = sources(ctx), buffer = Math.min(3, Math.max(0.1, i.buffer_miles));
    const ids = new Set(set.wells.map(w => w.api10));
    const box = await s.inBox(bufferBox(inField, buffer));
    const outside = box.filter(w => !ids.has(w.api10)).map(w => ({ ...w, distanceToFieldMiles: Math.round(Math.min(...inField.map(f => milesBetween(f, w))) * 1000) / 1000 }))
      .filter(w => w.distanceToFieldMiles <= buffer).sort((a, b) => a.distanceToFieldMiles - b.distanceToFieldMiles);
    for (const w of outside) remember(ctx, { api10: w.api10, lat: w.lat, lng: w.lng, category: w.category });
    const fields = new Map<string, { fields: string[]; operator: string | null; apiDepthFt: number | null }>();
    const targets = outside.filter(w => w.category !== "location_only").slice(0, Math.min(30, Math.max(0, i.with_fields)));
    const found = await mapLimit(targets, 2, w => s.wellbore(w.api10).catch(() => [] as WellboreRow[]));
    targets.forEach((w, k) => fields.set(w.api10, { fields: [...new Set(found[k].map(r => r.field))], operator: found[k][0]?.operator ?? null, apiDepthFt: Math.max(0, ...found[k].map(r => r.apiDepthFt ?? 0)) || null }));
    const counts = countBy(outside, w => w.category);
    const order = ["dry", "plugged_oil", "plugged_gas", "plugged_oil_gas", "plugged", "oil", "gas", "oil_gas", "shut_in", "injection", "water_supply", "location_only", "other"];
    const listed = [...outside].sort((a, b) => order.indexOf(a.category) - order.indexOf(b.category) || a.distanceToFieldMiles - b.distanceToFieldMiles).slice(0, 150)
      .map(w => ({ api10: w.api10, status: w.category, symbol: w.symbol, distanceToFieldMiles: w.distanceToFieldMiles, lat: +w.lat.toFixed(5), lng: +w.lng.toFixed(5), ...(fields.get(w.api10) ?? {}) }));
    const e = ctx.ledger.addEvidence({ tool: "find_wells_around_field", kind: "index", units: { bufferMiles: "mi", fieldWells: "count", outsideWells: "count", "wells[].distanceToFieldMiles": "mi", "wells[].lat": "deg", "wells[].lng": "deg", "wells[].apiDepthFt": "ft" },
      summary: `${outside.length} wells within ${buffer} mi of ${set.field} but not assigned to it: ${Object.entries(counts).map(([k, v]) => `${v} ${k.replace(/_/g, " ")}`).join(", ")}`, source: { label: `TRRC GIS Well Locations around ${set.field} (field wells from ${set.source})` }, scope: { level: "wells", subject: `wells around ${set.field}` },
      data: { field: set.field, bufferMiles: buffer, fieldWells: inField.length, outsideWells: outside.length, counts, wells: listed } });
    return { content: json({ evidence: e.id, field: set.field, fieldWells: inField.length, outsideWells: outside.length, counts, wells: listed, note: "Map status is TRRC's symbol, not a production record. A dry hole or plugged well can belong to a deeper or shallower objective than this field's." }), evidence: [e.id] };
  },
};

export const findCandidateWells: ToolDef = {
  spec: { name: "find_candidate_wells", description: "Opportunity screening inside a field (statewide): inactive, plugged, shut-in or dry wells of the field ranked by how many of the field's producing oil or gas wells lie within a radius. A lead list for investigation, not evidence of remaining oil.", parameters: obj({ county: str("County name"), field: str("Exact field name or number"), radius_miles: num("Offset radius in miles, at most 3"), limit: int("Candidates to return, at most 50") }) },
  async run(i: { county: string; field: string; radius_miles: number; limit: number }, ctx) {
    let set: FieldWellSet;
    try { set = await resolveFieldWells(ctx, i.county, i.field); } catch (e) { return err(e instanceof Error ? e.message : String(e)); }
    const r = Math.min(3, Math.max(0.1, i.radius_miles));
    const located = set.wells.filter(w => w.lat !== null) as (FieldWellSet["wells"][number] & { lat: number; lng: number })[];
    const producing = located.filter(w => ["oil", "gas", "oil_gas"].includes(w.category));
    const inactive = located.filter(w => /plugged|shut_in|dry/.test(w.category));
    const ranked = inactive.map(w => { const near = producing.map(p => milesBetween(w, p)).filter(d => d <= r); return { api10: w.api10, status: w.category, producingOffsets: near.length, nearestProducerMiles: near.length ? Math.round(Math.min(...near) * 1000) / 1000 : null, apiDepthFt: w.apiDepthFt, lat: +w.lat.toFixed(5), lng: +w.lng.toFixed(5) }; })
      .filter(c => c.producingOffsets > 0).sort((a, b) => b.producingOffsets - a.producingOffsets || (a.nearestProducerMiles ?? 9) - (b.nearestProducerMiles ?? 9)).slice(0, Math.min(50, Math.max(1, i.limit)));
    const e = ctx.ledger.addEvidence({ tool: "find_candidate_wells", kind: "index", units: { radiusMiles: "mi", inactiveWells: "count", producingWells: "count", "candidates[].producingOffsets": "count", "candidates[].nearestProducerMiles": "mi", "candidates[].apiDepthFt": "ft", "candidates[].lat": "deg", "candidates[].lng": "deg" },
      summary: `${ranked.length} inactive wells in ${set.field} with producing offsets within ${r} mi`, source: { label: `${set.source}; ranking by MineralFlow` }, scope: { level: "field", subject: set.field }, data: { field: set.field, radiusMiles: r, inactiveWells: inactive.length, producingWells: producing.length, candidates: ranked } });
    return { content: json({ evidence: e.id, field: set.field, inactiveWells: inactive.length, producingWells: producing.length, candidates: ranked, note: "Map status only: a plugged well near producers may have been plugged for mechanical reasons, depletion or water. Investigate each candidate's records before drawing conclusions." }), evidence: [e.id] };
  },
};

export const WELL_TOOLS: ToolDef[] = [findFields, listFieldWells, lookupWell, findNearbyWells, findWellsAroundField, findCandidateWells];
