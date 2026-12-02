/**
 * Brain tools for workstream "bulk" (master integration). Owned by that workstream;
 * registered in tools.ts by the lead. Each tool records what it returns as cited evidence.
 *
 * They read TRRC's bulk files as mirrored on the worker (ctx.adapters.bulk): Full
 * Wellbore (every era), the daily completion packets (approvals since 2020-08-31),
 * the oil annual report field tables, field names, the statewide well layers and
 * a lease index. No query goes to TRRC's online systems.
 */
import type { BulkSources, DepthPick } from "./contracts";
import { compareStratigraphic, normaliseFormation } from "../geology/formations";
import { datumMismatch, depthPick } from "../geology/depth";
import type { BulkStore } from "../geology/bulk/store";
import { err, fmtApi, json, num, obj, round, str, type ToolContext, type ToolDef } from "./tool-kit";

const bulkOf = (ctx: ToolContext): BulkSources | null => ctx.adapters.bulk ?? null;
const store = (b: BulkSources): Partial<BulkStore> => b as Partial<BulkStore>;
const NO_BULK = "The TRRC bulk store is not installed on this server (MINERALFLOW_BULK_DIR); use the live tools (lookup_well, get_completion_records) instead.";
const coverageOf = (b: BulkSources, name: RegExp) => b.coverage().datasets.find(d => name.test(d.name));

async function locate(ctx: ToolContext, api10: string): Promise<{ lat: number; lng: number; source: string } | null> {
  const k = ctx.wells.get(api10);
  if (k) return { lat: k.lat, lng: k.lng, source: "location already in this investigation" };
  const b = bulkOf(ctx);
  const l = b && store(b).location ? await store(b).location!(api10) : null;
  if (l) return l;
  const g = ctx.adapters.wells ? (await ctx.adapters.wells.locate([api10]).catch(() => new Map())).get(api10) : null;
  return g ? { lat: g.lat, lng: g.lng, source: "TRRC GIS well locations" } : null;
}

const remember = (ctx: ToolContext, api10: string, lat: number, lng: number, category = "unmapped") => {
  if (!ctx.wells.has(api10)) ctx.wells.set(api10, { api10, lat, lng, status: category, category, county: "", field: "", leases: [] });
};

export const getHistoricalWellbore: ToolDef = {
  spec: { name: "get_historical_wellbore", description: "A well's full TRRC wellbore history from the Full Wellbore file (all eras, including wells completed long before electronic filing): total depth, original completion date, every completion/recompletion filing with its elevation and datum, plug-back depth and perforated intervals, the formation depths filed with each, leases the well was carried on, surface location, and the plugging record (W-3 date and plugs). Formation names are normalised to canonical units. Depths are as filed; TRRC does not state their reference (KB by convention).", parameters: obj({ api10: str("10-digit API without dashes, e.g. 4216500002") }) },
  async run(i: { api10: string }, ctx) {
    if (!/^42\d{8}$/.test(i.api10)) return err("api10 must be 10 digits starting with 42.");
    const b = bulkOf(ctx); if (!b) return err(NO_BULK);
    const w = store(b).wellboreRecord ? await store(b).wellboreRecord!(i.api10) : await b.wellbore(i.api10);
    if (!w) {
      const e = ctx.ledger.addEvidence({ tool: "get_historical_wellbore", kind: "index", units: { wellbores: "count" }, summary: `No Full Wellbore record for ${fmtApi(i.api10)}`, source: { label: `TRRC Full Wellbore (dbf900), as of ${coverageOf(b, /Full Wellbore/)?.asOf ?? "unknown"}` }, scope: { level: "well", subject: i.api10 }, data: { api10: i.api10, wellbores: 0 } });
      return { content: json({ evidence: e.id, found: false, note: "TRRC's Full Wellbore file has no record for this API (a permit never drilled, or an API not in TRRC's wellbore database)." }), evidence: [e.id] };
    }
    const ext = w as Partial<import("../geology/bulk/full-wellbore").BulkWellbore> & typeof w;
    const filings = (ext.completions ?? w.completions).map(c => {
      const x = c as typeof c & { elevationFt?: number | null; elevationDatum?: string | null; formations?: { name: string; depthFt: number }[]; filedOn?: string | null; plugBackFt?: number | null; district?: string | null; wellNo?: string | null };
      const picks = (x.formations ?? []).map(f => depthPick({ formation: f.name, tvdFt: f.depthFt, elevationFt: x.elevationFt ?? null, elevationDatum: x.elevationDatum ?? null, source: "TRRC Full Wellbore (dbf900)", filedOn: x.filedOn ?? null }));
      return { completedOn: c.date, filedOn: x.filedOn ?? null, district: x.district ?? null, lease: c.leaseNo, wellNo: x.wellNo ?? null, wellType: c.wellType, elevation: x.elevationFt ? { ft: x.elevationFt, datum: x.elevationDatum } : null, plugBackFt: x.plugBackFt ?? null, perforations: c.perforations,
        formations: picks.map(p => ({ formation: p.formation, canonical: p.canonical, match: p.match, depthFt: p.tvdFt, subseaFt: p.subseaFt })) };
    });
    if (ext.location) remember(ctx, w.api10, ext.location.lat, ext.location.lng);
    const data = { api10: w.api10, county: w.county, totalDepthFt: w.totalDepthFt, originalCompletionDate: w.originalCompletionDate, plugged: ext.plugged ?? null, plugDate: w.plugDate,
      leases: ext.leases ?? [], location: ext.location ?? null, filings, plugging: w.plugging, plugs: ext.plugs ?? [] };
    const units = { totalDepthFt: "ft", "filings[].elevation.ft": "ft", "filings[].plugBackFt": "ft", "filings[].perforations[].fromFt": "ft", "filings[].perforations[].toFt": "ft", "filings[].formations[].depthFt": "ft", "filings[].formations[].subseaFt": "ft",
      "location.lat": "deg", "location.lng": "deg", "plugging.depthsFt[]": "ft", "plugs[].topFt": "ft", "plugs[].bottomFt": "ft", "plugs[].sacks": "sacks" };
    const e = ctx.ledger.addEvidence({ tool: "get_historical_wellbore", kind: "record", units, summary: `Full Wellbore record of ${fmtApi(w.api10)}: TD ${w.totalDepthFt ?? "not recorded"} ft, ${filings.length} filing(s), ${w.formations.length} formation depth(s)${w.plugging ? ", plugged" : ""}`,
      source: { label: `TRRC Full Wellbore (dbf900), as of ${w.source.asOf}`, sha256: w.source.sha256 || undefined, locator: `API ${fmtApi(w.api10)}` }, scope: { level: "well", subject: w.api10 }, data });
    return { content: json({ evidence: e.id, ...data, note: "Depths as filed on the operator's W-2/G-1 (reference not stated in the file; KB by convention). Subsea = filed elevation − depth; where the elevation is ground level and depths are from KB, subsea is too deep by the KB height. Formation depths in this file are those the operator listed with the completion — not necessarily every top penetrated." }), evidence: [e.id] };
  },
};

export const getFieldProductionHistory: ToolDef = {
  spec: { name: "get_field_production_history", description: "A TRRC oil field's production summary from TRRC's Oil Annual Report Field Tables: discovery date, depth, oil gravity, wells (total, producing), the report year's oil and casinghead gas, and cumulative oil since discovery. By 8-digit field number (preferred) or exact field name. Field-level totals, never allocated to wells or leases.", parameters: obj({ field: str("8-digit TRRC field number, or the exact field name (e.g. from find_fields)") }) },
  async run(i: { field: string }, ctx) {
    const b = bulkOf(ctx); if (!b) return err(NO_BULK);
    const q = i.field.trim();
    const f = await b.fieldProduction(/^\d{8}$/.test(q) ? { number: q } : { name: q });
    if (!f) {
      const e = ctx.ledger.addEvidence({ tool: "get_field_production_history", kind: "index", units: { rows: "count" }, summary: `No oil annual-report row for field ${q}`, source: { label: `TRRC Oil Annual Report Field Tables (${coverageOf(b, /Annual Report/)?.asOf ?? "?"})` }, scope: { level: "field", subject: q }, data: { field: q, rows: 0 } });
      return { content: json({ evidence: e.id, found: false, note: "No row in the oil field tables: the field may be a gas field (gas tables are not mirrored), inactive in the report year, or named differently (use find_fields)." }), evidence: [e.id] };
    }
    const x = f as typeof f & { gravityApi?: number | null; totalWells?: number | null; producingWells?: number | null; county?: string | null; remarks?: string[] };
    const data = { fieldNo: f.fieldNo || null, fieldName: f.fieldName, district: f.district, county: x.county ?? null, discoveryDate: f.discoveryDate, depthFt: f.depthFt, gravityApi: x.gravityApi ?? null, totalWells: x.totalWells ?? null, producingWells: x.producingWells ?? null,
      cumulativeOilBbl: f.cumulativeOilBbl, cumulativeGasMcf: f.cumulativeGasMcf, asOf: f.asOf, cumulativeThrough: f.asOf, annual: f.annual, remarks: x.remarks ?? [], source: f.source };
    const e = ctx.ledger.addEvidence({ tool: "get_field_production_history", kind: "record", units: { depthFt: "ft", gravityApi: "degAPI", totalWells: "count", producingWells: "count", cumulativeOilBbl: "bbl", "annual[].oilBbl": "bbl", "annual[].gasMcf": "mcf", "annual[].wells": "count" },
      summary: `${f.fieldName}: cumulative oil ${f.cumulativeOilBbl ?? "n/a"} bbl through ${f.asOf}; ${x.producingWells ?? "?"} producing of ${x.totalWells ?? "?"} wells`, source: { label: `${f.source.dataset}, report year ${f.asOf}`, sha256: f.source.sha256, locator: `${f.source.file}: district ${f.district}, ${f.fieldName}` }, scope: { level: "field", subject: f.fieldName }, data });
    return { content: json({ evidence: e.id, ...data, note: "Annual gas is casinghead gas of the report year. Cumulative oil is TRRC's field total since discovery, not a lease or well figure. Historical production of the whole field, not a reserve." }), evidence: [e.id] };
  },
};

export const findFormationPicksNear: ToolDef = {
  spec: { name: "find_formation_picks_near", description: "Formation tops filed by operators in the wells around a well or a point (TRRC bulk completion packets since 2020 and the Full Wellbore file for all eras), normalised to canonical units (e.g. 'SAN ANDERS', 'TOP SAN ANDRES - H2S' → San Andres), each with depth, filed elevation and datum, subsea elevation and distance. With a formation, only that unit's picks (exact, alias and interpretive matches are labelled). Use for correlation, structure and expected depths in a well without its own tops.", parameters: obj({ api10: str("Centre well (10-digit API), or empty to use lat/lng"), lat: num("Centre latitude (NAD83) when api10 is empty, else 0"), lng: num("Centre longitude when api10 is empty, else 0"), radius_miles: num("Radius in miles, at most 5"), formation: str("Formation to keep (any spelling; normalised), or empty for all") }) },
  async run(i: { api10: string; lat: number; lng: number; radius_miles: number; formation: string }, ctx) {
    const b = bulkOf(ctx); if (!b) return err(NO_BULK);
    let c: { lat: number; lng: number; source: string } | null = null;
    if (i.api10) { if (!/^42\d{8}$/.test(i.api10)) return err("api10 must be 10 digits starting with 42."); c = await locate(ctx, i.api10); if (!c) return err(`${fmtApi(i.api10)} has no location in the bulk store or TRRC GIS.`); }
    else if (i.lat && i.lng) c = { lat: i.lat, lng: i.lng, source: "requested point" };
    else return err("Give api10, or lat and lng.");
    const radius = Math.min(5, Math.max(0.1, i.radius_miles || 1));
    const unit = i.formation.trim() ? normaliseFormation(i.formation) : null;
    if (unit && !unit.canonical) return err(`"${i.formation}" is not a unit in MineralFlow's formation dictionary; call again with empty formation to see the names filed nearby.`);
    const all = (await b.picksNear(c.lat, c.lng, radius, unit?.canonical ?? undefined)) as (DepthPick & { api10: string; lat: number; lng: number; distanceMiles?: number; dataset?: string })[];
    for (const p of all) remember(ctx, p.api10, p.lat, p.lng);
    const byUnit = new Map<string, typeof all>();
    for (const p of all) { const k = p.canonical ?? `(unmatched) ${p.formation.toUpperCase()}`; const l = byUnit.get(k) ?? []; l.push(p); byUnit.set(k, l); }
    const stat = (xs: number[]) => xs.length ? { min: Math.min(...xs), max: Math.max(...xs), mean: round(xs.reduce((s, v) => s + v, 0) / xs.length, 0) } : null;
    const summary = [...byUnit].sort((a, b) => compareStratigraphic(a[0], b[0])).map(([u, ps]) => ({ unit: u, picks: ps.length, wells: new Set(ps.map(p => p.api10)).size,
      depthFt: stat(ps.map(p => p.tvdFt!).filter(v => v !== null)), subseaFt: stat(ps.map(p => p.subseaFt).filter((v): v is number => v !== null)), matches: [...new Set(ps.map(p => p.match ?? "none"))] }));
    const picks = all.slice(0, 250).map(p => ({ api10: p.api10, distanceMiles: p.distanceMiles ?? null, formation: p.formation, canonical: p.canonical, match: p.match, tvdFt: p.tvdFt, mdFt: p.mdFt, elevationFt: p.elevationFt, elevationDatum: p.elevationDatum, subseaFt: p.subseaFt, datumNote: datumMismatch(p), filedOn: p.filedOn, dataset: p.dataset ?? null, source: p.source }));
    const units = { radiusMiles: "mi", "centre.lat": "deg", "centre.lng": "deg", total: "count", "summary[].picks": "count", "summary[].wells": "count", "summary[].depthFt.min": "ft", "summary[].depthFt.max": "ft", "summary[].depthFt.mean": "ft", "summary[].subseaFt.min": "ft", "summary[].subseaFt.max": "ft", "summary[].subseaFt.mean": "ft",
      "picks[].distanceMiles": "mi", "picks[].tvdFt": "ft", "picks[].mdFt": "ft", "picks[].elevationFt": "ft", "picks[].subseaFt": "ft" };
    const e = ctx.ledger.addEvidence({ tool: "find_formation_picks_near", kind: "index", units, summary: `${all.length} filed formation picks in ${new Set(all.map(p => p.api10)).size} wells within ${radius} mi${unit ? ` (${unit.canonical})` : ""}`,
      source: { label: `TRRC bulk completion packets and Full Wellbore, as mirrored (${b.coverage().datasets.filter(d => /Completion|Wellbore/.test(d.name)).map(d => `${d.name.split(" (")[0]} as of ${d.asOf}`).join("; ")})` }, scope: { level: "wells", subject: `wells within ${radius} mi of ${i.api10 ? fmtApi(i.api10) : `${c.lat.toFixed(5)}, ${c.lng.toFixed(5)}`}` },
      data: { centre: { api10: i.api10 || null, lat: c.lat, lng: c.lng, source: c.source }, radiusMiles: radius, formation: unit?.canonical ?? null, total: all.length, summary, picks } });
    return { content: json({ evidence: e.id, total: all.length, summary, picks: picks.slice(0, 120), note: "Tops are as operators filed them (KB reference by convention). 'interpretive' matches (zones, sub-units, combined names) are not the unit's top. Subsea mixes datums where the elevation is ground level (see datumNote). Picks from different eras of the same well can repeat." }), evidence: [e.id] };
  },
};

export const findLeaseWells: ToolDef = {
  spec: { name: "find_lease_wells", description: "Every well TRRC carries on a lease (district + lease number), from the bulk lease index (completion packets since 2020 and every Full Wellbore completion segment), each with total depth, original completion date, plugged or not, its latest filing and location.", parameters: obj({ district: str("RRC district, e.g. 8A"), lease: str("RRC oil lease number (or gas well id)") }) },
  async run(i: { district: string; lease: string }, ctx) {
    const b = bulkOf(ctx); if (!b) return err(NO_BULK);
    const s = store(b);
    if (!s.leaseWells) return err("This bulk store has no lease index.");
    const apis = await s.leaseWells(i.district, i.lease);
    const wells = [];
    for (const api of apis.slice(0, 200)) {
      const w = s.wellboreRecord ? await s.wellboreRecord(api) : await b.wellbore(api);
      const loc = s.location ? await s.location(api) : null;
      if (loc) remember(ctx, api, loc.lat, loc.lng);
      // The file lists filings in segment order, not by date: take the latest by filing (or completion) date.
      type Filing = NonNullable<typeof w>["completions"][number] & { filedOn?: string | null };
      const when = (c: Filing) => c.filedOn ?? c.date ?? "";
      const last = ((w?.completions ?? []) as Filing[]).reduce<Filing | undefined>((a, c) => (!a || when(c) > when(a) ? c : a), undefined);
      const packets = await b.completions(api);
      wells.push({ api10: api, totalDepthFt: w?.totalDepthFt ?? null, originalCompletionDate: w?.originalCompletionDate ?? null, plugged: (w as { plugged?: boolean } | null)?.plugged ?? null, plugDate: w?.plugDate ?? null,
        latestFiling: last ? { completedOn: last.date, filedOn: last.filedOn ?? null } : null, packetsSince2020: packets.length, lat: loc?.lat ?? null, lng: loc?.lng ?? null, locationSource: loc?.source ?? null });
    }
    const e = ctx.ledger.addEvidence({ tool: "find_lease_wells", kind: "index", units: { total: "count", "wells[].totalDepthFt": "ft", "wells[].lat": "deg", "wells[].lng": "deg", "wells[].packetsSince2020": "count" },
      summary: `${apis.length} wells on lease ${i.district.toUpperCase()}-${i.lease}: ${wells.filter(w => w.plugged).length} plugged`, source: { label: "TRRC bulk lease index (completion packets and Full Wellbore completion segments)", locator: `lease ${i.district.toUpperCase()}-${i.lease}` }, scope: { level: "lease", subject: `${i.district.toUpperCase()}-${i.lease}` }, data: { district: i.district.toUpperCase(), lease: i.lease, total: apis.length, wells } });
    return { content: json({ evidence: e.id, total: apis.length, wells, note: apis.length ? "A well appears once for every lease it has been carried on; a well consolidated into a unit lease appears on both." : "No well on this lease in the bulk index: check the district and lease number (oil leases are 5 digits, gas well ids 6)." }), evidence: [e.id] };
  },
};

export const BULK_TOOLS: readonly ToolDef[] = [getHistoricalWellbore, getFieldProductionHistory, findFormationPicksNear, findLeaseWells];
