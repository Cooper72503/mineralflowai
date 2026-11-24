/**
 * The investigator's tools. Each wraps an existing MineralFlow capability —
 * TRRC connectors, the USGS log release, the evidence registry, the decline
 * engine and the volumetric engine — and records what it returns as cited
 * evidence in the ledger. Calculation tools take their inputs from evidence
 * already in the ledger (by id), never from numbers the model supplies on its
 * own. Reasoning tools write hypotheses, assessments, gaps, contradictions and
 * the conclusion to the ledger.
 */
import { validateArgs, type JsonSchema, type ToolSpec } from "./schema";
import { fitArpsDecline, estimateEur } from "../trrc/decline-curve";
import { oilInPlace, type VolumetricInputs } from "../engineering/volumetrics";
import type { Input, SourceKind, Unit } from "../engineering/evidence";
import { NOT_RESERVES } from "../engineering/recovery";
import { DOCUMENTS, MEASUREMENTS } from "../geology/evidence/registry";
import { sanAndresRozContext, rozCitation } from "../geology/san-andres-roz";
import type { Adapters, FieldWell, MonthlyProduction } from "../geology/discovery/research-field";
import { usgsLogsForField, USGS_LOG_RELEASE, type UsgsLogRow } from "../geology/discovery/usgs-logs";
import { normUnit, statedNumbers, traceClaims, unitOf, valueAt, type Claim, type EvidenceItem, type Finding, type Grade, type Ledger } from "./ledger";

export interface BrainAdapters extends Adapters {
  /** Every indexed well in a county, one row per well–lease association. */
  wellIndex(county: string): Promise<FieldWell[]>;
}

export interface ToolContext {
  ledger: Ledger;
  adapters: BrainAdapters;
  question: string;
  /** Wells seen in well-index results, by API — the only source of coordinates. */
  wells: Map<string, { api10: string; county: string; lat: number; lng: number; status: string; field: string; leases: { lease: string; district: string }[] }>;
  cache: { index?: Map<string, FieldWell[]>; usgs?: UsgsLogRow[] | null };
}

export interface ToolOutcome { content: string; evidence: string[]; isError?: boolean; concluded?: boolean }
interface ToolDef { spec: ToolSpec; run(input: never, ctx: ToolContext): Promise<ToolOutcome> }

const obj = (properties: Record<string, JsonSchema>): JsonSchema => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
const str = (description: string): JsonSchema => ({ type: "string", description });
const strs = (description: string): JsonSchema => ({ type: "array", items: { type: "string" }, description });
const int = (description: string): JsonSchema => ({ type: "integer", description });
const grade = (description: string): JsonSchema => ({ type: "string", enum: ["high", "medium", "low"], description });
const W2_UNITS = { "elevation.ft": "ft", totalDepthTvdFt: "ft", plugBackTvdFt: "ft", "perforations[].fromFt": "ft", "perforations[].toFt": "ft", "formationTops[].tvdFt": "ft", "formationTops[].mdFt": "ft",
  leaseAcres: "acres", "potentialTest.oilBopd": "bbl/day", "potentialTest.gasMcfd": "mcf/day", "potentialTest.waterBwpd": "bbl/day", "potentialTest.gravityApi": "degAPI", "potentialTest.gor": "scf/bbl", "potentialTest.hours": "hours" };
const PRODUCTION_UNITS = { months: "count", reportedMonths: "count", cumulativeOilBbl: "bbl", cumulativeCasingheadGasMcf: "mcf", peakOilBbl: "bbl/month", last12MonthAvgOilBbl: "bbl/month",
  "annual[].oilBbl": "bbl", "monthly[].oilBbl": "bbl/month", "monthly[].gasMcf": "mcf/month", "monthly[].casingheadGasMcf": "mcf/month" };
const STRUCTURE_UNITS = { wellsUsed: "count", "wells[].elevationFt": "ft", "wells[].topTvdFt": "ft", "wells[].subseaFt": "ft", "wells[].lat": "deg", "wells[].lng": "deg", highestSubseaFt: "ft", lowestSubseaFt: "ft",
  reliefFt: "ft", spanFromFirstWellMiles: "mi", "plane.dipFtPerMile": "ft/mile", "plane.downDipAzimuthDeg": "deg", "plane.rmsMisfitFt": "ft" };
const DECLINE_UNITS = { "fit.qi": "bbl/month", "fit.di": "1/month", "fit.b": "dimensionless", "fit.diAnnualPct": "%/year", "fit.currentAnnualDeclinePct": "%/year", "fit.rSquared": "dimensionless", "fit.monthsOfHistory": "months",
  "forecast.cumulativeToDate": "bbl", "forecast.forecastRemaining": "bbl", "forecast.eur": "bbl", "forecast.remainingReserves": "bbl", "forecast.monthsToTerminal": "months", "forecast.terminalRateBblPerMonth": "bbl/month",
  "forecast.economicLifeYears": "years", "window.reportedMonths": "count", "window.unreportedMonthsSkipped": "count" };
const fmtApi = (a: string) => a.replace(/^42(\d{3})(\d{5})$/, "42-$1-$2");
const json = (v: unknown) => JSON.stringify(v);
const err = (content: string): ToolOutcome => ({ content, evidence: [], isError: true });

async function countyIndex(ctx: ToolContext, county: string): Promise<FieldWell[]> {
  const key = county.toUpperCase();
  ctx.cache.index ??= new Map();
  if (!ctx.cache.index.has(key)) ctx.cache.index.set(key, await ctx.adapters.wellIndex(key));
  return ctx.cache.index.get(key)!;
}

function evidenceOf(ctx: ToolContext, id: string): EvidenceItem {
  const e = ctx.ledger.evidence.get(id);
  if (!e) throw Error(`${id} is not in the ledger.`);
  return e;
}

// ─── Retrieval ────────────────────────────────────────────────────────────

const findFields: ToolDef = {
  spec: { name: "find_fields", description: "Search the TRRC well index (Mineral Finder county index) for field names in a county. Returns matching fields with their indexed well counts. Coverage: counties the index holds (currently Gaines).",    parameters: obj({ county: str("Texas county name, e.g. GAINES"), name_contains: str("Case-insensitive text the field name contains; empty for all fields") }) },
  async run(i: { county: string; name_contains: string }, ctx) {
    const rows = await countyIndex(ctx, i.county);
    if (!rows.length) return err(`The well index holds no wells for ${i.county}.`);
    const by = new Map<string, Set<string>>();
    for (const r of rows) if (r.field.toUpperCase().includes(i.name_contains.toUpperCase())) { if (!by.has(r.field)) by.set(r.field, new Set()); by.get(r.field)!.add(r.api10); }
    const fields = [...by].map(([field, s]) => ({ field, wells: s.size })).sort((a, b) => b.wells - a.wells).slice(0, 40);
    const e = ctx.ledger.addEvidence({ tool: "find_fields", kind: "index", units: { "fields[].wells": "count" }, summary: `${fields.length} fields in ${i.county.toUpperCase()} matching "${i.name_contains}"`, source: { label: "TRRC well index (Mineral Finder county index)" }, scope: { level: "regional", subject: i.county.toUpperCase() }, data: { fields } });
    return { content: json({ evidence: e.id, fields }), evidence: [e.id] };
  },
};

const listFieldWells: ToolDef = {
  spec: { name: "list_field_wells", description: "List the wells TRRC assigns to a field (exact field name from find_fields): API, status, leases and location. Paged.",    parameters: obj({ county: str("County"), field: str("Exact field name"), offset: int("Rows to skip"), limit: int("Rows to return, at most 100") }) },
  async run(i: { county: string; field: string; offset: number; limit: number }, ctx) {
    const rows = (await countyIndex(ctx, i.county)).filter(r => r.field.toUpperCase() === i.field.toUpperCase());
    if (!rows.length) return err(`No wells are assigned to "${i.field}" in ${i.county}. Use find_fields for exact names.`);
    const byApi = new Map<string, { api10: string; county: string; lat: number; lng: number; status: string; field: string; leases: { lease: string; district: string }[] }>();
    for (const r of rows) {
      const w = byApi.get(r.api10) ?? { api10: r.api10, county: i.county.toUpperCase(), lat: r.lat, lng: r.lng, status: r.status, field: r.field, leases: [] };
      if (r.lease && r.district && !w.leases.some(l => l.lease === r.lease && l.district === r.district)) w.leases.push({ lease: r.lease, district: r.district });
      byApi.set(r.api10, w);
    }
    const all = [...byApi.values()];
    for (const w of all) ctx.wells.set(w.api10, w);
    const page = all.slice(Math.max(0, i.offset), Math.max(0, i.offset) + Math.min(100, Math.max(1, i.limit)));
    const statuses = all.reduce<Record<string, number>>((m, w) => (m[w.status] = (m[w.status] ?? 0) + 1, m), {});
    const lat = all.map(w => w.lat), lng = all.map(w => w.lng);
    const extent = { latMin: Math.min(...lat), latMax: Math.max(...lat), lngMin: Math.min(...lng), lngMax: Math.max(...lng) };
    const wells = page.map(w => ({ api10: w.api10, status: w.status, leases: w.leases.map(l => `${l.district}-${l.lease}`), lat: +w.lat.toFixed(5), lng: +w.lng.toFixed(5) }));
    const e = ctx.ledger.addEvidence({ tool: "list_field_wells", kind: "index", units: { totalWells: "count", offset: "count", "wells[].lat": "deg", "wells[].lng": "deg", "extent.latMin": "deg", "extent.latMax": "deg", "extent.lngMin": "deg", "extent.lngMax": "deg" }, summary: `${all.length} wellbores assigned to ${i.field}`, source: { label: "TRRC well index (Mineral Finder county index)" }, scope: { level: "field", subject: i.field }, data: { totalWells: all.length, statuses, extent, offset: i.offset, wells } });
    return { content: json({ evidence: e.id, totalWells: all.length, statuses, extent, offset: i.offset, wells }), evidence: [e.id] };
  },
};

const getCompletionRecords: ToolDef = {
  spec: { name: "get_completion_records", description: "Retrieve and read a well's electronic TRRC completion filings (Form W-2/G-1, 2000s onward): depths, perforated intervals, formation tops, elevation, logs run, initial potential test, packet attachments. Paper-era wells have none on file.",    parameters: obj({ api10: str("10-digit API without dashes, e.g. 4216537711") }) },
  async run(i: { api10: string }, ctx) {
    if (!/^42\d{8}$/.test(i.api10)) return err("api10 must be 10 digits starting with 42.");
    const c = await ctx.adapters.completions(i.api10);
    if (c.status === "failed") return err(`TRRC completions query failed: ${c.detail}`);
    if (c.status === "none_on_file") {
      const e = ctx.ledger.addEvidence({ tool: "get_completion_records", kind: "index", units: { filings: "count" }, summary: `No electronic completion filing on file for ${fmtApi(i.api10)}`, source: { label: "TRRC Completions (CMPL) wellbore query" }, scope: { level: "well", subject: i.api10 }, data: { api10: i.api10, filings: 0, detail: c.detail } });
      return { content: json({ evidence: e.id, filings: [], detail: c.detail }), evidence: [e.id] };
    }
    const out = c.filings.map(f => {
      const r = f.record;
      const data = { api10: i.api10, packetId: f.packetId, formType: f.packetType, error: f.error, filedOn: r?.filedOn ?? null, wellType: r?.wellType ?? null, completedOn: r?.completedOn ?? null, spudOn: r?.spudOn ?? null,
        field: r?.field ?? null, lease: r?.lease ?? null, rrcLease: r?.rrcLease ?? null, location: r?.location ?? null, elevation: r?.elevation ?? null, totalDepthTvdFt: r?.totalDepthTvdFt ?? null, plugBackTvdFt: r?.plugBackTvdFt ?? null,
        perforations: r?.perforations ?? [], formationTops: r?.formationTops ?? [], logsRun: r?.logsRun ?? [], potentialTest: r?.potentialTest ?? null, leaseAcres: r?.leaseAcres ?? null,
        attachments: (f.attachments ?? []).map(a => a.form), blankFields: r?.blank ?? [] };
      const e = ctx.ledger.addEvidence({ tool: "get_completion_records", kind: "record", units: W2_UNITS, summary: `TRRC ${f.packetType ?? "completion"} packet ${f.packetId} for ${fmtApi(i.api10)}`, source: { label: `TRRC ${f.packetType ?? "completion"} filing, packet ${f.packetId}`, url: f.url, sha256: f.sha256 || undefined }, scope: { level: "well", subject: i.api10 }, data });
      return { evidence: e.id, ...data };
    });
    return { content: json({ filings: out, note: "Depths are as filed by the operator; the W-2 does not state whether depths are measured from KB or ground level." }), evidence: out.map(o => o.evidence) };
  },
};

const getLeaseProduction: ToolDef = {
  spec: { name: "get_lease_production", description: "Monthly lease production from the TRRC Production Data Query (online history begins 1993; lease-level, never allocated to wells). Returns a summary; the monthly series stays in the ledger for decline analysis.",    parameters: obj({ district: str("RRC district, e.g. 8A"), lease: str("RRC oil lease number") }) },
  async run(i: { district: string; lease: string }, ctx) {
    const p = await ctx.adapters.leaseProduction(i.lease, i.district);
    if (!p || !p.rows.length) {
      const e = ctx.ledger.addEvidence({ tool: "get_lease_production", kind: "index", units: { months: "count" }, summary: `No online production rows for lease ${i.district}-${i.lease}`, source: { label: "TRRC Production Data Query" }, scope: { level: "lease", subject: `${i.district}-${i.lease}` }, data: { months: 0 } });
      return { content: json({ evidence: e.id, months: 0, note: "No rows online: the lease may predate 1993 or have been consolidated into a unit lease." }), evidence: [e.id] };
    }
    const rows: MonthlyProduction[] = p.rows;
    const reported = rows.filter(r => r.oilBbl !== null);
    const annual = Object.entries(reported.reduce<Record<string, number>>((m, r) => (m[r.month.slice(0, 4)] = (m[r.month.slice(0, 4)] ?? 0) + (r.oilBbl ?? 0), m), {})).map(([year, oilBbl]) => ({ year, oilBbl }));
    const peak = reported.reduce((a, r) => (r.oilBbl ?? 0) > (a?.oilBbl ?? -1) ? r : a, reported[0]);
    const last12 = reported.slice(-12);
    const summary = { lease: `${i.district}-${i.lease}`, firstMonth: rows[0].month, lastMonth: rows.at(-1)!.month, months: rows.length, reportedMonths: reported.length,
      cumulativeOilBbl: reported.reduce((s, r) => s + (r.oilBbl ?? 0), 0), cumulativeCasingheadGasMcf: rows.reduce((s, r) => s + (r.casingheadGasMcf ?? 0), 0),
      peakMonth: peak?.month ?? null, peakOilBbl: peak?.oilBbl ?? null, last12MonthAvgOilBbl: last12.length ? Math.round(last12.reduce((s, r) => s + (r.oilBbl ?? 0), 0) / last12.length) : null, annual };
    const e = ctx.ledger.addEvidence({ tool: "get_lease_production", kind: "record", units: PRODUCTION_UNITS, summary: `Lease ${i.district}-${i.lease}: ${summary.reportedMonths} months reported ${summary.firstMonth} to ${summary.lastMonth}`, source: { label: p.detail, locator: `lease ${i.district}-${i.lease}` }, scope: { level: "lease", subject: `${i.district}-${i.lease}` }, data: { ...summary, monthly: rows } });
    return { content: json({ evidence: e.id, ...summary, coverage: "Online history begins in 1993; earlier production is not included." }), evidence: [e.id] };
  },
};

const findScannedLogs: ToolDef = {
  spec: { name: "find_scanned_logs", description: "Locate wells' TRRC survey sections and find historical scanned logs (USGS public release, 1918–2020) in those sections, with log type and depth range. Scans are raster images: MineralFlow cannot yet read curve values from them.",    parameters: obj({ api10s: strs("Wells (10-digit API) previously listed with list_field_wells") }) },
  async run(i: { api10s: string[] }, ctx) {
    const wells = i.api10s.map(a => ctx.wells.get(a)).filter((w): w is NonNullable<typeof w> => !!w);
    if (!wells.length) return err("None of these wells has been listed yet; call list_field_wells first so their locations are known.");
    const cells = [], failed: string[] = [];
    for (const w of wells) { const c = await ctx.adapters.surveyCell(w.lat, w.lng).catch(() => null); if (c) cells.push({ api10: w.api10, ...c }); else failed.push(w.api10); }
    if (ctx.cache.usgs === undefined) ctx.cache.usgs = (await ctx.adapters.usgsIndex().catch(() => null))?.rows ?? null;
    if (!ctx.cache.usgs) return err("The USGS log index could not be read.");
    const logs = usgsLogsForField(ctx.cache.usgs, wells[0].county, cells).map(l => ({ scanId: l.scanId, wellName: l.wellName, owner: l.owner, recorded: l.recorded, category: l.category, type: l.type, topFt: l.topFt, bottomFt: l.bottomFt, kbFt: l.kbFt, section: l.section, block: l.block, survey: l.survey }));
    const e = ctx.ledger.addEvidence({ tool: "find_scanned_logs", kind: "index", units: { "logs[].topFt": "ft", "logs[].bottomFt": "ft", "logs[].kbFt": "ft" }, summary: `${logs.length} USGS scanned logs in the survey sections of ${cells.length} wells`, source: { label: `${USGS_LOG_RELEASE.title} (doi:${USGS_LOG_RELEASE.doi})` }, scope: { level: "wells", subject: [...new Set(cells.map(c => `Sec ${c.section} Blk ${c.block} ${c.survey}`))].join("; ") }, data: { sections: cells, lookupsFailed: failed, logs } });
    return { content: json({ evidence: e.id, sections: cells, lookupsFailed: failed, logs, note: "Logs are matched by survey section, not by well; a log may belong to a different well in the same section." }), evidence: [e.id] };
  },
};

const checkTrrcWellLogs: ToolDef = {
  spec: { name: "check_trrc_well_logs", description: "Check which wells have log images on file with TRRC (public Well Logs index). TRRC serves these images only through a records portal that refuses scripted retrieval, so MineralFlow can report their existence but not read them.",    parameters: obj({ api10s: strs("Wells, 10-digit API") }) },
  async run(i: { api10s: string[] }, ctx) {
    const counts = await ctx.adapters.trrcLogIndex(i.api10s.map(a => a.slice(2)));
    const wells = i.api10s.map(a => ({ api10: a, logRecords: counts.get(a.slice(2)) ?? 0 }));
    const e = ctx.ledger.addEvidence({ tool: "check_trrc_well_logs", kind: "index", units: { "wells[].logRecords": "count" }, summary: `${wells.filter(w => w.logRecords).length} of ${wells.length} wells have TRRC log images`, source: { label: "TRRC GIS Well Logs layer (RRC_Public_Viewer_Srvs/MapServer/8)" }, scope: { level: "wells", subject: `${wells.length} wells` }, data: { wells } });
    return { content: json({ evidence: e.id, wells }), evidence: [e.id] };
  },
};

const searchPublishedStudies: ToolDef = {
  spec: { name: "search_published_studies", description: "Search MineralFlow's registry of verified published measurements (government and university reports, each hashed and page-cited) by field, formation, quantity or region. Also returns the DOE San Andres residual-oil-zone context for a Gaines field name. A regional or other-field value is an analog, not a measurement of this reservoir.",    parameters: obj({ terms: str("Words to match, e.g. 'Wichita Albany porosity' or a field name"), field_name: str("TRRC field name for the ROZ context lookup, or empty") }) },
  async run(i: { terms: string; field_name: string }, ctx) {
    const words = i.terms.toUpperCase().split(/[\s,]+/).filter(w => w.length > 2);
    const hits = MEASUREMENTS.filter(m => {
      const doc = DOCUMENTS.find(d => d.id === m.source.documentId);
      const hay = [m.quantity, m.applicability.field, m.applicability.reservoir, m.applicability.interval, m.applicability.region, m.applicability.unit, doc?.title].join(" ").toUpperCase();
      return words.some(w => hay.includes(w));
    });
    const ids: string[] = [];
    const items = hits.map(m => {
      const doc = DOCUMENTS.find(d => d.id === m.source.documentId);
      const level = m.applicability.level === "well" ? "well" : m.applicability.level === "regional" ? "regional" : "field";
      const data = { measurement: m.id, quantity: m.quantity, value: m.value, low: m.low ?? null, high: m.high ?? null, unit: m.unit, applicability: m.applicability, comparisonOnly: m.comparisonOnly ?? null, method: m.method, limitations: m.limitations };
      const e = ctx.ledger.addEvidence({ tool: "search_published_studies", kind: "published", units: { value: m.unit, low: m.unit, high: m.unit }, comparisonOnly: !!m.comparisonOnly, summary: `${m.quantity} ${m.value} ${m.unit} (${m.applicability.level}: ${m.applicability.field ?? m.applicability.region ?? ""})`, source: { label: doc ? `${doc.authors}, ${doc.title} (${doc.publisher}${doc.published ? `, ${doc.published}` : ""})` : m.source.documentId, sha256: doc?.sha256, locator: `p. ${m.source.reportPage}, ${m.source.locator}` }, scope: { level, subject: m.applicability.field ?? m.applicability.region ?? "" }, data });
      ids.push(e.id);
      return { evidence: e.id, ...data };
    });
    let roz: unknown = null;
    if (i.field_name) {
      const ctxRoz = sanAndresRozContext("GAINES", i.field_name);
      if (ctxRoz) { const e = ctx.ledger.addEvidence({ tool: "search_published_studies", kind: "published", units: {}, summary: `DOE ROZ context for ${i.field_name}`, source: { label: rozCitation(ctxRoz) }, scope: { level: "regional", subject: i.field_name }, data: ctxRoz }); ids.push(e.id); roz = { evidence: e.id, ...ctxRoz }; }
    }
    return { content: json({ measurements: items, rozContext: roz, note: items.length ? undefined : "No registered study measures this. Registry coverage is limited to the studies MineralFlow has verified." }), evidence: ids };
  },
};

// ─── Calculations (inputs only from ledger evidence) ──────────────────────

const FT_PER_DEG_LAT = 364_000;

/** Least-squares plane z = a + b·x + c·y. */
function planeFit(pts: { x: number; y: number; z: number }[]) {
  const n = pts.length, S = (f: (p: typeof pts[0]) => number) => pts.reduce((s, p) => s + f(p), 0);
  const A = [[n, S(p => p.x), S(p => p.y)], [S(p => p.x), S(p => p.x * p.x), S(p => p.x * p.y)], [S(p => p.y), S(p => p.x * p.y), S(p => p.y * p.y)]];
  const r = [S(p => p.z), S(p => p.x * p.z), S(p => p.y * p.z)];
  const M = A.map((row, k) => [...row, r[k]]);
  for (let c = 0; c < 3; c++) {
    const piv = M.slice(c).reduce((best, row, k) => Math.abs(row[c]) > Math.abs(M[best][c]) ? c + k : best, c);
    [M[c], M[piv]] = [M[piv], M[c]];
    if (Math.abs(M[c][c]) < 1e-6) return null; // collinear wells
    for (let k = 0; k < 3; k++) if (k !== c) { const f = M[k][c] / M[c][c]; for (let j = c; j < 4; j++) M[k][j] -= f * M[c][j]; }
  }
  const [a, b, c] = [M[0][3] / M[0][0], M[1][3] / M[1][1], M[2][3] / M[2][2]];
  const rms = Math.sqrt(pts.reduce((s, p) => s + (p.z - (a + b * p.x + c * p.y)) ** 2, 0) / n);
  return { a, b, c, rms };
}

const structureFromTops: ToolDef = {
  spec: { name: "structure_from_tops", description: "Structural analysis of a formation top from completion-filing evidence: subsea depth per well (filed elevation minus filed top depth), relief, and with three or more non-collinear wells a least-squares planar dip (ft/mile and down-dip azimuth) with RMS misfit. Coordinates come from the well index.",    parameters: obj({ formation: str("Text the formation-top name contains, e.g. 'WICHITA' or 'SAN ANDRES'"), completion_evidence: strs("Evidence ids from get_completion_records") }) },
  async run(i: { formation: string; completion_evidence: string[] }, ctx) {
    const rows: { api10: string; evidence: string; elevationFt: number; datum: string; topTvdFt: number; subseaFt: number; x: number; y: number; lat: number; lng: number }[] = [];
    const skipped: string[] = [];
    for (const id of i.completion_evidence) {
      const e = evidenceOf(ctx, id);
      const d = e.data as { api10?: string; elevation?: { ft: number; datum: string } | null; formationTops?: { formation: string; tvdFt: number | null }[] };
      if (e.tool !== "get_completion_records" || !d.api10) { skipped.push(`${id}: not a completion filing`); continue; }
      const top = d.formationTops?.find(t => t.formation.toUpperCase().includes(i.formation.toUpperCase()) && t.tvdFt !== null);
      const w = ctx.wells.get(d.api10);
      if (!top) { skipped.push(`${id}: no ${i.formation} top filed`); continue; }
      if (!d.elevation) { skipped.push(`${id}: no elevation filed`); continue; }
      if (!w) { skipped.push(`${id}: well location unknown (list the field's wells first)`); continue; }
      if (rows.some(r => r.api10 === d.api10)) { skipped.push(`${id}: ${fmtApi(d.api10)} already used from another filing`); continue; }
      rows.push({ api10: d.api10, evidence: id, elevationFt: d.elevation.ft, datum: d.elevation.datum, topTvdFt: top.tvdFt!, subseaFt: d.elevation.ft - top.tvdFt!, x: 0, y: 0, lat: w.lat, lng: w.lng });
    }
    if (!rows.length) return err(`No usable ${i.formation} tops: ${skipped.join("; ")}`);
    const lat0 = rows.reduce((s, r) => s + r.lat, 0) / rows.length, lng0 = rows.reduce((s, r) => s + r.lng, 0) / rows.length;
    for (const r of rows) { r.x = (r.lng - lng0) * FT_PER_DEG_LAT * Math.cos((lat0 * Math.PI) / 180); r.y = (r.lat - lat0) * FT_PER_DEG_LAT; }
    const sub = rows.map(r => r.subseaFt);
    const fit = rows.length >= 3 ? planeFit(rows.map(r => ({ x: r.x, y: r.y, z: r.subseaFt }))) : null;
    const plane = fit ? { dipFtPerMile: Math.round(Math.hypot(fit.b, fit.c) * 5280 * 10) / 10, downDipAzimuthDeg: Math.round(((Math.atan2(-fit.b, -fit.c) * 180) / Math.PI + 360) % 360), rmsMisfitFt: Math.round(fit.rms * 10) / 10 } : null;
    const spanMiles = Math.round((Math.max(...rows.map(r => Math.hypot(r.x - rows[0].x, r.y - rows[0].y))) / 5280) * 100) / 100;
    const data = { formation: i.formation, wellsUsed: rows.length, wells: rows.map(r => ({ api10: r.api10, evidence: r.evidence, elevationFt: r.elevationFt, elevationDatum: r.datum, topTvdFt: r.topTvdFt, subseaFt: r.subseaFt, lat: r.lat, lng: r.lng })),
      highestSubseaFt: Math.max(...sub), lowestSubseaFt: Math.min(...sub), reliefFt: Math.max(...sub) - Math.min(...sub), spanFromFirstWellMiles: spanMiles, plane, skipped,
      method: "subsea = filed elevation − filed top depth (TVD); plane by least squares in local feet (equirectangular projection)",
      flags: ["W-2 filings do not state whether top depths are measured from KB or ground level; where the elevation datum differs from the depth reference, each subsea value carries an error up to the rig's KB height.", "Operator-filed formation tops are picks of unstated method and may not be consistent between operators."] };
    const e = ctx.ledger.addEvidence({ tool: "structure_from_tops", kind: "calculated", units: STRUCTURE_UNITS, summary: `${i.formation} top: ${rows.length} wells, subsea ${Math.min(...sub)} to ${Math.max(...sub)} ft${plane ? `, planar dip ${plane.dipFtPerMile} ft/mile toward ${plane.downDipAzimuthDeg}°` : ""}`, source: { label: "MineralFlow structural calculation from TRRC completion filings" }, scope: { level: rows.length > 1 ? "wells" : "well", subject: `${i.formation} top in ${rows.length} well${rows.length > 1 ? "s" : ""}: ${rows.map(r => fmtApi(r.api10)).join(", ")}` }, data, derivedFrom: rows.map(r => r.evidence) });
    return { content: json({ evidence: e.id, ...data }), evidence: [e.id] };
  },
};

const fitProductionDecline: ToolDef = {
  spec: { name: "fit_production_decline", description: "Fit an Arps decline to a lease's monthly oil history held in the ledger (from get_lease_production) and estimate the remaining volume to a 150 bbl/month limit. Lease-level, technical, not reserves.",    parameters: obj({ production_evidence: str("Evidence id from get_lease_production"), from_month: str("YYYY-MM to start the fit window, or empty for the whole online history") }) },
  async run(i: { production_evidence: string; from_month: string }, ctx) {
    const e = evidenceOf(ctx, i.production_evidence);
    const d = e.data as { monthly?: MonthlyProduction[]; lease?: string };
    if (e.tool !== "get_lease_production" || !d.monthly?.length) return err(`${i.production_evidence} holds no monthly production.`);
    const window = d.monthly.filter(r => !i.from_month || r.month >= i.from_month);
    const reported = window.filter(r => r.oilBbl !== null);
    const fit = fitArpsDecline(reported.map(r => r.oilBbl!));
    if (!fit) return err(`Too little production after ${i.from_month || "the start"} to fit a decline (${reported.length} reported months).`);
    const eur = estimateEur(fit, reported.reduce((s, r) => s + (r.oilBbl ?? 0), 0));
    const data = { lease: d.lease, window: { from: reported[0].month, to: reported.at(-1)!.month, reportedMonths: reported.length, unreportedMonthsSkipped: window.length - reported.length }, fit, forecast: eur, notReserves: NOT_RESERVES };
    const out = ctx.ledger.addEvidence({ tool: "fit_production_decline", kind: "calculated", units: DECLINE_UNITS, summary: `Arps fit for lease ${d.lease}: b ${fit.b.toFixed(2)}, current decline ${fit.currentAnnualDeclinePct.toFixed(1)}%/yr, R² ${fit.rSquared.toFixed(2)}`, source: { label: "MineralFlow decline engine (Arps)" }, scope: { level: "lease", subject: d.lease ?? "" }, data, derivedFrom: [i.production_evidence] });
    return { content: json({ evidence: out.id, ...data }), evidence: [out.id] };
  },
};

const UNITS: Record<string, Unit[]> = { area: ["acres"], net_pay: ["ft"], porosity: ["fraction", "percent"], water_saturation: ["fraction", "percent"], oil_saturation: ["fraction", "percent"], fvf: ["rb/stb"] };
const SOURCE_KIND: Record<EvidenceItem["kind"], SourceKind> = { published: "published_study", record: "production_record", measurement: "well_log", calculated: "calculated", index: "user_entry" };
const WIDTH: Record<EvidenceItem["scope"]["level"], number> = { well: 0, wells: 1, lease: 1, field: 2, regional: 3 };

const oilInPlaceTool: ToolDef = {
  spec: { name: "oil_in_place", description: "Volumetric oil in place (stb) with a low/central/high envelope, using MineralFlow's volumetric engine. Each input names the evidence item and the field path holding the value; the tool reads the value and its unit from the evidence itself, refuses comparison-only values, and flags inputs that are regional analogs. The engine stops and lists what is missing rather than assume anything.", parameters: obj({
      inputs: { type: "array", description: "One entry per input you have evidence for", items: obj({ name: { type: "string", enum: Object.keys(UNITS) }, evidence: str("Evidence id"), path: str("Field path in that evidence holding the value, e.g. 'value' or 'wells[0].topTvdFt'") }) },
      saturation_basis: { type: "string", enum: ["initial", "present"], description: "Whether the saturation is the original one or a present-day measurement" },
    }) },
  async run(i: { inputs: { name: string; evidence: string; path: string }[]; saturation_basis: "initial" | "present" }, ctx) {
    const vi: VolumetricInputs = { saturationBasis: i.saturation_basis };
    const problems: string[] = [], flags: string[] = [];
    for (const x of i.inputs) {
      const e = ctx.ledger.evidence.get(x.evidence);
      if (!e) { problems.push(`${x.name}: ${x.evidence} is not in the ledger`); continue; }
      const value = valueAt(e.data, x.path), unit = unitOf(e, x.path);
      if (typeof value !== "number") { problems.push(`${x.name}: ${x.evidence} has no numeric field at "${x.path}"`); continue; }
      if (!unit || !UNITS[x.name].some(u => normUnit(u) === normUnit(unit))) { problems.push(`${x.name}: ${x.evidence} "${x.path}" is in ${unit ?? "an undeclared unit"}; ${x.name} needs ${UNITS[x.name].join(" or ")}`); continue; }
      if (e.comparisonOnly) { problems.push(`${x.name}: ${x.evidence} is a comparison-only published value and cannot be a calculation input`); continue; }
      if (e.scope.level === "regional") flags.push(`${x.name} is a regional analog (${x.evidence}), not a measurement of this reservoir`);
      const input: Input = { value, unit: (UNITS[x.name].find(u => normUnit(u) === normUnit(unit)) ?? unit) as Unit, source: { kind: SOURCE_KIND[e.kind], citation: `${e.source.label} [${e.id}]`, locator: `${e.source.locator ? `${e.source.locator}; ` : ""}${x.path}` } };
      const key = ({ area: "area", net_pay: "netPay", porosity: "porosity", water_saturation: "waterSaturation", oil_saturation: "oilSaturation", fvf: "fvf" } as const)[x.name as "area"];
      vi[key] = input;
    }
    if (problems.length) return err(`Inputs refused: ${problems.join("; ")}`);
    const calc = oilInPlace(vi);
    const used = i.inputs.map(x => x.evidence);
    const widest = used.map(id => ctx.ledger.evidence.get(id)!.scope.level).reduce<EvidenceItem["scope"]["level"]>((w, l) => WIDTH[l] > WIDTH[w] ? l : w, "well");
    const data = { ...calc, inputFlags: flags };
    const e = ctx.ledger.addEvidence({ tool: "oil_in_place", kind: "calculated", units: calc.status === "calculated" ? { "value.central": "stb", "value.low": "stb", "value.high": "stb" } : {},
      summary: calc.status === "calculated" ? `Oil in place ${Math.round(calc.value.central)} stb (central)${flags.length ? "; includes analog inputs" : ""}` : `Oil in place not calculated: missing ${calc.missing.join(", ") || "—"}`,
      source: { label: "MineralFlow volumetric engine" }, scope: { level: widest, subject: "volumetric oil in place" }, data, derivedFrom: used });
    return { content: json({ evidence: e.id, ...data }), evidence: [e.id] };
  },
};

// ─── Reasoning record ─────────────────────────────────────────────────────

const recordHypothesis: ToolDef = {
  spec: { name: "record_hypothesis", description: "State a hypothesis about the reservoir and how the evidence could test it.", parameters: obj({ statement: str("The hypothesis"), test: str("What evidence would support or refute it") }) },
  async run(i: { statement: string; test: string }, ctx) { return { content: json({ hypothesis: ctx.ledger.hypothesis(i.statement, i.test) }), evidence: [] }; },
};

const updateHypothesis: ToolDef = {
  spec: { name: "update_hypothesis", description: "Mark a hypothesis supported, refuted or unresolved, citing the evidence that decided it.",    parameters: obj({ id: str("Hypothesis id, e.g. H1"), status: { type: "string", enum: ["supported", "refuted", "unresolved"] }, evidence: strs("Evidence ids"), reason: str("Why") }) },
  async run(i: { id: string; status: "supported" | "refuted" | "unresolved"; evidence: string[]; reason: string }, ctx) {
    if (!ctx.ledger.hasHypothesis(i.id)) return err(`${i.id} was never recorded.`);
    const unknown = i.evidence.filter(id => !ctx.ledger.evidence.has(id));
    if (unknown.length) return err(`Unknown evidence: ${unknown.join(", ")}`);
    ctx.ledger.log({ type: "hypothesis_update", ...i });
    return { content: json({ recorded: true }), evidence: [] };
  },
};

const assessEvidence: ToolDef = {
  spec: { name: "assess_evidence", description: "Grade one evidence item's relevance to the question and its reliability, with the reason. Evidence a finding relies on must be assessed.",    parameters: obj({ evidence: str("Evidence id"), relevance: grade("How directly it bears on the question"), reliability: grade("How trustworthy the source and value are"), reason: str("Why") }) },
  async run(i: { evidence: string; relevance: Grade; reliability: Grade; reason: string }, ctx) {
    const e = ctx.ledger.evidence.get(i.evidence);
    if (!e) return err(`${i.evidence} is not in the ledger.`);
    e.assessment = { relevance: i.relevance, reliability: i.reliability, reason: i.reason };
    ctx.ledger.log({ type: "assessment", ...i });
    return { content: json({ recorded: true }), evidence: [] };
  },
};

const recordGap: ToolDef = {
  spec: { name: "record_gap", description: "Record evidence the investigation needs but cannot obtain, the alternatives tried, and how its absence limits the conclusion.",    parameters: obj({ missing: str("What is missing"), why_needed: str("What it would establish"), alternatives_tried: str("What else was searched or used"), effect_on_conclusion: str("How the conclusion is limited") }) },
  async run(i: { missing: string; why_needed: string; alternatives_tried: string; effect_on_conclusion: string }, ctx) {
    ctx.ledger.log({ type: "gap", missing: i.missing, why: i.why_needed, alternatives: i.alternatives_tried, effect: i.effect_on_conclusion });
    return { content: json({ recorded: true }), evidence: [] };
  },
};

const recordContradiction: ToolDef = {
  spec: { name: "record_contradiction", description: "Record evidence that disagrees, and how it is resolved or why it cannot be.",    parameters: obj({ evidence: strs("Evidence ids in conflict"), description: str("The disagreement"), resolution: str("How it is resolved, or why it remains open") }) },
  async run(i: { evidence: string[]; description: string; resolution: string }, ctx) {
    const unknown = i.evidence.filter(id => !ctx.ledger.evidence.has(id));
    if (unknown.length) return err(`Unknown evidence: ${unknown.join(", ")}`);
    ctx.ledger.log({ type: "contradiction", ...i });
    return { content: json({ recorded: true }), evidence: [] };
  },
};

/** Evidence a claim relies on, expanded through calculations to the evidence they were derived from. */
function reliedOn(ids: string[], ctx: ToolContext): EvidenceItem[] {
  const out = new Map<string, EvidenceItem>();
  const visit = (id: string) => { const e = ctx.ledger.evidence.get(id); if (!e || out.has(id)) return; out.set(id, e); for (const d of e.derivedFrom ?? []) visit(d); };
  ids.forEach(visit);
  return [...out.values()];
}

const conclude: ToolDef = {
  spec: { name: "conclude", description: "Submit the finding as claims. Each claim declares its basis — reported (operator-filed record or index), published (verified study), calculated (a MineralFlow calculation), measured (a direct measurement MineralFlow read), or inferred (an interpretation, with its reasoning) — and its scope (well, wells, lease, field, regional). Every number a claim states must be listed in its quantities, bound to the evidence id and field path it comes from, with that field's unit. The gate rejects a claim whose numbers, units or basis do not match the evidence, whose scope is wider than its evidence covers (one well or a sample of wells is not the field) unless it is inferred with reasoning, that rests on an assumption or a comparison-only value, or that relies on evidence not yet assessed. A rejected submission returns the problems to fix.", parameters: obj({
      finding: str("The independently derived finding, in one or two sentences; any number in it must be a quantity of one of the claims"),
      claims: { type: "array", items: obj({
        statement: str("One supported statement"),
        basis: { type: "string", enum: ["measured", "reported", "published", "calculated", "inferred", "assumption"], description: "How the statement is known" },
        scope: { type: "string", enum: ["well", "wells", "lease", "field", "regional"], description: "What the statement speaks for" },
        quantities: { type: "array", description: "Every number the statement states", items: obj({ value: { type: "number" }, unit: str("The unit of the evidence field"), evidence: str("Evidence id"), path: str("Field path in that evidence, e.g. 'plane.dipFtPerMile' or 'formationTops[0].tvdFt'") }) },
        evidence: strs("Evidence ids supporting the statement"),
        reasoning: str("For an inferred claim, how the evidence leads to it; otherwise empty"),
      }) },
      uncertainty: str("How certain the finding is and why"),
      limitations: strs("What the finding cannot claim, including any assumptions"),
      further_research: strs("What would strengthen or overturn it"),
    }) },
  async run(i: { finding: string; claims: Claim[]; uncertainty: string; limitations: string[]; further_research: string[] }, ctx) {
    const problems = traceClaims(i.claims, ctx.ledger);
    const unassessed = reliedOn(i.claims.flatMap(c => c.evidence), ctx).filter(e => e.kind !== "calculated" && !e.assessment).map(e => e.id);
    if (unassessed.length) problems.push(`Assess the evidence the finding relies on before concluding: ${unassessed.join(", ")}.`);
    const bound = i.claims.flatMap(c => c.quantities.map(q => q.value));
    for (const n of statedNumbers(i.finding)) if (!n.exempt && !bound.some(v => Math.abs(Math.abs(v) - Math.abs(n.value)) <= Math.max(n.tolerance, Math.abs(v) * 1e-9)))
      problems.push(`The finding sentence states ${n.text}, which is not a quantity of any claim.`);
    if (problems.length) { ctx.ledger.log({ type: "conclusion_rejected", problems }); return { content: json({ accepted: false, problems }), evidence: [], isError: true }; }
    const finding: Finding = { question: ctx.question, finding: i.finding, claims: i.claims, uncertainty: i.uncertainty, limitations: i.limitations, furtherResearch: i.further_research };
    ctx.ledger.log({ type: "finding", finding });
    return { content: json({ accepted: true }), evidence: [], concluded: true };
  },
};

export const TOOLS: readonly ToolDef[] = [findFields, listFieldWells, getCompletionRecords, getLeaseProduction, findScannedLogs, checkTrrcWellLogs, searchPublishedStudies,
  structureFromTops, fitProductionDecline, oilInPlaceTool, recordHypothesis, updateHypothesis, assessEvidence, recordGap, recordContradiction, conclude];

export const toolSpecs = (): ToolSpec[] => TOOLS.map(t => t.spec);

export async function runTool(name: string, input: unknown, ctx: ToolContext): Promise<ToolOutcome> {
  const t = TOOLS.find(x => x.spec.name === name);
  if (!t) return err(`Unknown tool ${name}. Available: ${TOOLS.map(x => x.spec.name).join(", ")}.`);
  const problems = validateArgs(t.spec.parameters, input);
  if (problems.length) return err(`Invalid arguments for ${name}: ${problems.join("; ")}. Call it again with arguments that match its schema.`);
  try { return await t.run(input as never, ctx); }
  catch (e) { return err(`${name} failed: ${e instanceof Error ? e.message : String(e)}`); }
}
