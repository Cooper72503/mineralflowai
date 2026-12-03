/**
 * The investigator's tools. Each wraps an existing MineralFlow capability —
 * TRRC connectors (statewide), the USGS log release, the evidence registry, the
 * decline engine and the volumetric engine — and records what it returns as
 * cited evidence in the ledger. Calculation tools take their inputs from
 * evidence already in the ledger (by id), never from numbers the model supplies
 * on its own. Reasoning tools write hypotheses, assessments, gaps, declined
 * steps, contradictions and the conclusion to the ledger.
 */
import { validateArgs, type ToolSpec } from "./schema";
import { fitArpsDecline, estimateEur } from "../trrc/decline-curve";
import { oilInPlace, type VolumetricInputs } from "../engineering/volumetrics";
import type { Input, SourceKind, Unit } from "../engineering/evidence";
import { NOT_RESERVES } from "../engineering/recovery";
import { CALIBRATIONS, DOCUMENTS, MEASUREMENTS } from "../geology/evidence/registry";
import { sanAndresRozContext, rozCitation } from "../geology/san-andres-roz";
import type { MonthlyProduction } from "../geology/discovery/research-field";
import { surveyKey, USGS_LOG_RELEASE, type UsgsLogRow } from "../geology/discovery/usgs-logs";
import { headerFields } from "../geology/discovery/log-header";
import { milesBetween } from "../geology/discovery/trrc-wells";
import { ASSESSMENT_COMPONENTS, normUnit, statedNumbers, traceClaims, unitOf, valueAt, type EvidenceItem, type Finding, type Grade } from "./ledger";
import { assessmentProblems, feasibleStepsRemaining, qualitativeProblems, recommendationProblems, reservesProblems, type ClaimV2, type Recommendation } from "./gates";
import type { DataRequest } from "./contracts";
import { err, evidenceOf, fmtApi, grade, int, json, notAnInput, num, obj, str, strs, W2_UNITS, type ToolContext, type ToolDef, type ToolOutcome } from "./tool-kit";
import { WELL_TOOLS } from "./tools-wells";
import { ANALYSIS_TOOLS } from "./tools-analysis";
import { REGIONAL_TOOLS } from "./tools-regional";
import { PETRO_TOOLS } from "./tools-petro";
import { BULK_TOOLS } from "./tools-bulk";
import { ENGINEERING_TOOLS } from "./tools-engineering";
import { RASTER_TOOLS } from "./tools-raster";
import { WELLLOG_TOOLS } from "./tools-welllogs";
import { OPPORTUNITY_TOOLS } from "./tools-opportunity";
import { FORMATION_TOOLS } from "./tools-formation";

/** Reservoir-intelligence tools stay out of the tool list until set (kept off in production until the ODC report is frozen and rerun). */
export const INTELLIGENCE_TOOLS_ENABLED = () => process.env.MINERALFLOW_INTELLIGENCE_TOOLS === "true";

export type { BrainAdapters, ToolContext, ToolOutcome } from "./tool-kit";

const PRODUCTION_UNITS = { months: "count", reportedMonths: "count", cumulativeOilBbl: "bbl", cumulativeCasingheadGasMcf: "mcf", peakOilBbl: "bbl/month", last12MonthAvgOilBbl: "bbl/month",
  "annual[].oilBbl": "bbl", "monthly[].oilBbl": "bbl/month", "monthly[].gasMcf": "mcf/month", "monthly[].casingheadGasMcf": "mcf/month" };
const DECLINE_UNITS = { "fit.qi": "bbl/month", "fit.di": "1/month", "fit.b": "dimensionless", "fit.diAnnualPct": "%/year", "fit.currentAnnualDeclinePct": "%/year", "fit.rSquared": "dimensionless", "fit.monthsOfHistory": "months",
  "forecast.cumulativeToDate": "bbl", "forecast.forecastRemaining": "bbl", "forecast.eur": "bbl", "forecast.remainingReserves": "bbl", "forecast.monthsToTerminal": "months", "forecast.terminalRateBblPerMonth": "bbl/month",
  "forecast.economicLifeYears": "years", "window.reportedMonths": "count", "window.unreportedMonthsSkipped": "count" };

// ─── Retrieval ────────────────────────────────────────────────────────────

const getCompletionRecords: ToolDef = {
  spec: { name: "get_completion_records", description: "Retrieve and read a well's electronic TRRC completion filings (Form W-2/G-1, 2000s onward): depths, perforated intervals, formation tops, elevation and its datum, logs run, initial potential test (oil, gas, water), packet attachments. Paper-era wells have none on file.", parameters: obj({ api10: str("10-digit API without dashes, e.g. 4216537711") }) },
  async run(i: { api10: string }, ctx) {
    if (!/^42\d{8}$/.test(i.api10)) return err("api10 must be 10 digits starting with 42.");
    // TRRC's bulk daily completion files first (no query to TRRC's online systems); the live query only when bulk has nothing.
    const bulk = ctx.adapters.bulk ? await ctx.adapters.bulk.completions(i.api10).catch(() => []) : [];
    if (bulk.length) {
      const out = bulk.map(p => {
        const src = (p as typeof p & { source?: { file: string; sha256: string } }).source;
        const t = p.potentialTest ?? null;
        // TRRC's online viewer identifies a filing by its tracking number (the "packet" of the W-2 PDF); the bulk file's own packet id is kept beside it.
        const data = { api10: i.api10, packetId: p.trackingNo, bulkPacketId: p.packetId, formType: p.form, error: p.problems.length ? p.problems.join("; ") : null, filingStatus: p.status, filedOn: p.approvedOn ?? p.submittedOn, submittedOn: p.submittedOn, wellType: null, completedOn: p.completedOn, spudOn: p.spudOn,
          field: p.fieldName || null, fieldNumber: p.fieldNo || null, district: p.district || null, rrcLease: p.leaseNo || null, wellNo: p.wellNo || null, purpose: p.purpose, wellboreProfile: p.wellboreProfile,
          location: p.lat != null && p.lng != null ? { lat: p.lat, lng: p.lng, datum: p.latLongDatum ?? null } : null,
          elevation: p.elevationFt !== null ? { ft: p.elevationFt, datum: p.elevationDatum ?? "unknown" } : null, totalDepthTvdFt: p.tvdFt, totalDepthMdFt: p.mdFt, plugBackTvdFt: p.plugBackFt ?? null, topOfPayFt: p.topOfPayFt ?? null,
          perforations: (p.perforations ?? []).map(x => ({ fromFt: x.fromFt, toFt: x.toFt, openHole: x.openHole ?? false, lateral: x.lateral })),
          formationTops: p.formations.map(f => ({ formation: f.name, encountered: f.encountered, tvdFt: f.tvdFt, mdFt: f.mdFt, remarks: f.remark, isolated: f.isolated })),
          logsRun: [], potentialTest: t ? { testedOn: t.testedOn, hours: t.hours, oilBopd: t.oilBopd, gasMcfd: t.gasMcfd, waterBwpd: t.waterBwpd, gravityApi: t.gravityApi, gor: t.oilBopd && t.gasMcfd ? Math.round((t.gasMcfd * 1000) / t.oilBopd) : null, method: t.method, choke: t.choke } : null,
          leaseAcres: p.leaseAcres ?? null, producingWellsOnLease: p.producingWellsOnLease ?? null, attachments: [], blankFields: [] };
        const e = ctx.ledger.addEvidence({ tool: "get_completion_records", kind: "record", units: { ...W2_UNITS, totalDepthMdFt: "ft", topOfPayFt: "ft", producingWellsOnLease: "count", "location.lat": "deg", "location.lng": "deg" }, summary: `TRRC ${p.form ?? "completion"} packet ${p.trackingNo} for ${fmtApi(i.api10)} (${p.status.toLowerCase()} ${data.filedOn ?? "undated"})`,
          source: { label: `TRRC Completion Information in Data Format, ${p.form ?? "completion"} packet ${p.trackingNo}${src ? ` (daily file ${src.file})` : ""}`, url: p.form === "W-2" ? `https://webapps.rrc.texas.gov/CMPL/viewPdfReportFormAction.do?method=cmplW2FormPdf&packetSummaryId=${p.trackingNo}` : undefined, sha256: src?.sha256 || undefined, locator: `tracking ${p.trackingNo}, bulk packet ${p.packetId}` }, scope: { level: "well", subject: i.api10 }, data });
        return { evidence: e.id, ...data };
      });
      return { content: json({ filings: out, source: "TRRC bulk daily completion files (approvals and submissions since 2020-08-31)", note: "Depths as filed by the operator; the filing does not state whether depths are measured from KB or ground level. 'encountered: false' means the operator marked the formation not encountered. Gas/oil ratio is computed from the filed 24-hour rates. For a well's earlier history (all eras) call get_historical_wellbore." }), evidence: out.map(o => o.evidence) };
    }
    const c = await ctx.adapters.completions(i.api10);
    if (c.status === "failed") return err(`TRRC completions query failed: ${c.detail}`);
    if (c.status === "none_on_file") {
      const e = ctx.ledger.addEvidence({ tool: "get_completion_records", kind: "index", units: { filings: "count" }, summary: `No electronic completion filing on file for ${fmtApi(i.api10)}`, source: { label: "TRRC Completions (CMPL) wellbore query" }, scope: { level: "well", subject: i.api10 }, data: { api10: i.api10, filings: 0, detail: c.detail } });
      return { content: json({ evidence: e.id, filings: [], detail: c.detail, note: "Paper-era completion and log records are TRRC imaged records, which TRRC serves only through a browser portal. Use offsets, the USGS scanned logs and published studies instead." }), evidence: [e.id] };
    }
    const out = c.filings.map(f => {
      const r = f.record;
      const data = { api10: i.api10, packetId: f.packetId, formType: f.packetType, error: f.error, filedOn: r?.filedOn ?? null, wellType: r?.wellType ?? null, completedOn: r?.completedOn ?? null, spudOn: r?.spudOn ?? null,
        field: r?.field ?? null, rrcLease: r?.rrcLease ?? null, location: r?.location ?? null, elevation: r?.elevation ?? null, totalDepthTvdFt: r?.totalDepthTvdFt ?? null, plugBackTvdFt: r?.plugBackTvdFt ?? null,
        perforations: r?.perforations ?? [], formationTops: r?.formationTops ?? [], logsRun: r?.logsRun ?? [], potentialTest: r?.potentialTest ?? null, leaseAcres: r?.leaseAcres ?? null,
        attachments: (f.attachments ?? []).map(a => a.form), blankFields: r?.blank ?? [] };
      const e = ctx.ledger.addEvidence({ tool: "get_completion_records", kind: "record", units: W2_UNITS, summary: `TRRC ${f.packetType ?? "completion"} packet ${f.packetId} for ${fmtApi(i.api10)}`, source: { label: `TRRC ${f.packetType ?? "completion"} filing, packet ${f.packetId}`, url: f.url, sha256: f.sha256 || undefined }, scope: { level: "well", subject: i.api10 }, data });
      return { evidence: e.id, ...data };
    });
    return { content: json({ filings: out, note: "Depths are as filed by the operator; the W-2 does not state whether depths are measured from KB or ground level. The elevation's datum (GL, RKB, DF …) is as filed." }), evidence: out.map(o => o.evidence) };
  },
};

const getLeaseProduction: ToolDef = {
  spec: { name: "get_lease_production", description: "Monthly lease production from the TRRC Production Data Query (online history begins 1993; lease-level, never allocated to wells). Returns a summary; the monthly series stays in the ledger for decline analysis.", parameters: obj({ district: str("RRC district, e.g. 8A"), lease: str("RRC oil lease number") }) },
  async run(i: { district: string; lease: string }, ctx) {
    let p: Awaited<ReturnType<typeof ctx.adapters.leaseProduction>>;
    try { p = await ctx.adapters.leaseProduction(i.lease, i.district); }
    catch (e) { return err(`${e instanceof Error ? e.message : String(e)} This is a source failure, not evidence that the lease has no production; try again later in the investigation or record the gap.`); }
    if (!p || !p.rows.length) {
      const e = ctx.ledger.addEvidence({ tool: "get_lease_production", kind: "index", units: { months: "count" }, summary: `No online production rows for lease ${i.district}-${i.lease}`, source: { label: "TRRC Production Data Query" }, scope: { level: "lease", subject: `${i.district}-${i.lease}` }, data: { months: 0 } });
      return { content: json({ evidence: e.id, months: 0, note: "No rows online: the lease may predate 1993 or have been consolidated into a unit lease." }), evidence: [e.id] };
    }
    const rows: MonthlyProduction[] = p.rows;
    const reported = rows.filter(r => r.oilBbl !== null);
    const annual = Object.entries(reported.reduce<Record<string, number>>((m, r) => (m[r.month.slice(0, 4)] = (m[r.month.slice(0, 4)] ?? 0) + (r.oilBbl ?? 0), m), {})).map(([year, oilBbl]) => ({ year, oilBbl }));
    const peak = reported.reduce((a, r) => (r.oilBbl ?? 0) > (a?.oilBbl ?? -1) ? r : a, reported[0]);
    const last12 = reported.slice(-12);
    // TRRC lists every month to the end of the current year; empty future months are not reports. The span is first to last reported month.
    const summary = { lease: `${i.district}-${i.lease}`, firstMonth: (reported[0] ?? rows[0]).month, lastMonth: (reported.at(-1) ?? rows.at(-1)!).month, months: rows.length, reportedMonths: reported.length,
      cumulativeOilBbl: reported.reduce((s, r) => s + (r.oilBbl ?? 0), 0), cumulativeCasingheadGasMcf: rows.reduce((s, r) => s + (r.casingheadGasMcf ?? 0), 0),
      peakMonth: peak?.month ?? null, peakOilBbl: peak?.oilBbl ?? null, last12MonthAvgOilBbl: last12.length ? Math.round(last12.reduce((s, r) => s + (r.oilBbl ?? 0), 0) / last12.length) : null, annual };
    const e = ctx.ledger.addEvidence({ tool: "get_lease_production", kind: "record", units: PRODUCTION_UNITS, summary: `Lease ${i.district}-${i.lease}: ${summary.reportedMonths} months reported ${summary.firstMonth} to ${summary.lastMonth}`, source: { label: p.detail, locator: `lease ${i.district}-${i.lease}` }, scope: { level: "lease", subject: `${i.district}-${i.lease}` }, data: { ...summary, monthly: rows } });
    return { content: json({ evidence: e.id, ...summary, coverage: "Online history begins in 1993; earlier production is not included." }), evidence: [e.id] };
  },
};

async function usgsRows(ctx: ToolContext): Promise<UsgsLogRow[] | null> {
  if (ctx.cache.usgs === undefined) {
    const r = await ctx.adapters.usgsIndex().catch(e => { ctx.cache.usgsSource = `unreadable: ${e instanceof Error ? e.message : String(e)}`; return null; });
    ctx.cache.usgs = r?.rows ?? null;
    if (r) ctx.cache.usgsSource = r.source ?? `USGS ScienceBase item ${USGS_LOG_RELEASE.itemId}`;
  }
  return ctx.cache.usgs;
}

const findScannedLogs: ToolDef = {
  spec: { name: "find_scanned_logs", description: "Find historical scanned well logs (USGS public release, 229 Texas counties, 1918–2020) for wells: matched by the well's TRRC survey section, or by the log's coordinates within 0.15 mile where the index has them. Returns log type, depth range and the KB, DF and GL elevations printed on the log, which fix the depth datum. Scans are raster images: retrieve_log_header reads a scan's header; curve values are not read.", parameters: obj({ api10s: strs("Wells (10-digit API)"), depth_top_ft: num("Top of the interval of interest in feet, or 0"), depth_base_ft: num("Base of the interval of interest in feet, or 0") }) },
  async run(i: { api10s: string[]; depth_top_ft: number; depth_base_ft: number }, ctx) {
    const unknown = i.api10s.filter(a => !ctx.wells.has(a));
    if (unknown.length && ctx.adapters.wells) { const g = await ctx.adapters.wells.locate(unknown).catch(() => new Map()); for (const [a, w] of g) ctx.wells.set(a, { api10: a, lat: w.lat, lng: w.lng, status: w.category, category: w.category, county: "", field: "", leases: [] }); }
    const wells = i.api10s.map(a => ctx.wells.get(a)).filter((w): w is NonNullable<typeof w> => !!w);
    if (!wells.length) return err("None of these wells has a known location; look them up first (lookup_well or list_field_wells).");
    const rows = await usgsRows(ctx);
    if (!rows) return err(`The USGS log index could not be read (${ctx.cache.usgsSource ?? "no detail"}).`);
    const cells: { api10: string; county: string; survey: string; block: string; section: string }[] = [], failed: string[] = [];
    for (const w of wells) {
      const county = w.county || (await ctx.adapters.wells?.countyName(w.api10.slice(2, 5)).catch(() => null)) || "";
      const c = await ctx.adapters.surveyCell(w.lat, w.lng).catch(() => null);
      if (c) cells.push({ api10: w.api10, county, ...c }); else failed.push(w.api10);
    }
    const counties = new Set([...cells.map(c => c.county.toUpperCase()), ...(await Promise.all(wells.map(w => w.county || ctx.adapters.wells?.countyName(w.api10.slice(2, 5)).catch(() => null)))).filter(Boolean).map(c => String(c).toUpperCase())]);
    const top = i.depth_top_ft > 0 ? i.depth_top_ft : null, base = i.depth_base_ft > 0 ? i.depth_base_ft : null;
    const matches: Record<string, unknown>[] = [];
    for (const r of rows) {
      if (!counties.has(r.county.toUpperCase())) continue;
      const how: string[] = [];
      for (const c of cells) if (r.section && r.block && r.survey && c.county.toUpperCase() === r.county.toUpperCase() && `${surveyKey(r.survey)}|${r.block.toUpperCase()}|${r.section}` === `${surveyKey(c.survey)}|${c.block.toUpperCase()}|${c.section}`) how.push(`same survey section as ${c.api10}`);
      let nearest: number | null = null;
      if (r.lat != null && r.lng != null && r.lat !== 0) for (const w of wells) { const d = milesBetween(w, { lat: r.lat, lng: r.lng }); if (d <= 0.15) { how.push(`${d.toFixed(2)} mi from ${w.api10}`); nearest = nearest === null ? d : Math.min(nearest, d); } }
      if (!how.length) continue;
      matches.push({ scanId: r.scanId, wellName: r.wellName, owner: r.owner, recorded: r.recorded, category: r.category, type: r.type, topFt: r.topFt, bottomFt: r.bottomFt, totalDepthFt: r.totalDepthFt, kbFt: r.kbFt, dfFt: r.dfFt ?? null, glFt: r.glFt ?? null, matchedBy: how, nearestMiles: nearest, coversInterval: top !== null && base !== null && r.topFt !== null && r.bottomFt !== null ? r.topFt <= top && r.bottomFt >= base : null, archive: r.archive });
    }
    matches.sort((a, b) => (a.nearestMiles === null ? 1 : 0) - (b.nearestMiles === null ? 1 : 0) || Number(b.coversInterval === true) - Number(a.coversInterval === true));
    const logs = matches.slice(0, 80);
    const e = ctx.ledger.addEvidence({ tool: "find_scanned_logs", kind: "index", units: { "logs[].topFt": "ft", "logs[].bottomFt": "ft", "logs[].totalDepthFt": "ft", "logs[].kbFt": "ft", "logs[].dfFt": "ft", "logs[].glFt": "ft", "logs[].nearestMiles": "mi", total: "count" },
      summary: `${matches.length} USGS scanned logs matched to ${cells.length} wells' survey sections or locations`, source: { label: `${USGS_LOG_RELEASE.title} (doi:${USGS_LOG_RELEASE.doi}); index: ${ctx.cache.usgsSource ?? "ScienceBase"}` }, scope: { level: "wells", subject: `${wells.length} wells` }, data: { total: matches.length, sections: cells, lookupsFailed: failed, logs } });
    return { content: json({ evidence: e.id, total: matches.length, sections: cells, lookupsFailed: failed, logs, note: "A section match means the log belongs to some well in the same survey section, not necessarily this one; the well name and depths tell which. Elevations are as printed on the log." }), evidence: [e.id] };
  },
};

const retrieveLogHeader: ToolDef = {
  spec: { name: "retrieve_log_header", description: "Retrieve one USGS scanned log (by scan id from find_scanned_logs) from the release's public archive and read its header by OCR: well identity, elevations (KB, DF, GL), the depth reference ('measured from') and logged interval when legible. Keeps the scan and the header image. Large scans are refused on this server. OCR can misread; the confidence is reported.", parameters: obj({ scan_id: str("USGS county_scan_id from find_scanned_logs") }) },
  async run(i: { scan_id: string }, ctx) {
    if (!ctx.adapters.logHeader) return err("Log retrieval is not configured for this investigation.");
    const rows = await usgsRows(ctx);
    const row = rows?.find(r => r.scanId === i.scan_id);
    if (!row) return err(`Scan ${i.scan_id} is not in the USGS index; use find_scanned_logs first.`);
    const h = await ctx.adapters.logHeader(row);
    if (!h.text) return err(`Header not read: ${h.detail}`);
    const fields = headerFields(h.text);
    const data = { scanId: row.scanId, wellName: row.wellName, owner: row.owner, recorded: row.recorded, logType: row.type, index: { kbFt: row.kbFt, dfFt: row.dfFt ?? null, glFt: row.glFt ?? null, topFt: row.topFt, bottomFt: row.bottomFt }, ocrConfidence: h.confidence, fields, ocrText: h.text.slice(0, 3000), headerImageSha256: h.imageSha256, detail: h.detail };
    const e = ctx.ledger.addEvidence({ tool: "retrieve_log_header", kind: "record", units: { "index.kbFt": "ft", "index.dfFt": "ft", "index.glFt": "ft", "index.topFt": "ft", "index.bottomFt": "ft", "fields.kbFt": "ft", "fields.dfFt": "ft", "fields.glFt": "ft", "fields.loggedIntervalFt.top": "ft", "fields.loggedIntervalFt.bottom": "ft", ocrConfidence: "percent" },
      summary: `Header of USGS scan ${row.scanId} (${row.wellName}, ${row.type}); OCR confidence ${h.confidence ?? "n/a"}`, source: { label: `USGS scanned log ${row.scanId}, header read by OCR`, sha256: h.sha256 ?? undefined, locator: "first page, header" }, scope: { level: "well", subject: row.wellName }, data });
    return { content: json({ evidence: e.id, ...data }), evidence: [e.id] };
  },
};

const checkTrrcWellLogs: ToolDef = {
  spec: { name: "check_trrc_well_logs", description: "Check which wells have log images on file with TRRC (public Well Logs index). TRRC serves these images only through a records portal that refuses scripted retrieval, so MineralFlow can report their existence but not read them.", parameters: obj({ api10s: strs("Wells, 10-digit API") }) },
  async run(i: { api10s: string[] }, ctx) {
    const counts = await ctx.adapters.trrcLogIndex(i.api10s.map(a => a.slice(2)));
    const wells = i.api10s.map(a => ({ api10: a, logRecords: counts.get(a.slice(2)) ?? 0 }));
    const e = ctx.ledger.addEvidence({ tool: "check_trrc_well_logs", kind: "index", units: { "wells[].logRecords": "count" }, summary: `${wells.filter(w => w.logRecords).length} of ${wells.length} wells have TRRC log images`, source: { label: "TRRC GIS Well Logs layer (RRC_Public_Viewer_Srvs/MapServer/8)" }, scope: { level: "wells", subject: `${wells.length} wells` }, data: { wells } });
    return { content: json({ evidence: e.id, wells }), evidence: [e.id] };
  },
};

/** Units of the DOE/NETL Gaines ROZ context fields (RozPartition definitions in lib/geology/san-andres-roz.ts). */
const ROZ_CONTEXT_UNITS: Record<string, string> = {
  "partition.totalAcres": "acres", "partition.excludedAcres": "acres", "partition.assessedAcres": "acres",
  "partition.oipMMbbl.higher": "MMbbl", "partition.oipMMbbl.lower": "MMbbl", "partition.oipMMbbl.total": "MMbbl",
  "partition.technicallyRecoverableMMbbl": "MMbbl", "partition.commerciallyViableMMbbl": "MMbbl", "partition.technicallyRecoverablePctOip": "percent",
  ...Object.fromEntries(["roz1", "roz2"].flatMap(z => ["higher", "lower"].flatMap(h => [["depthFt", "ft"], ["grossFt", "ft"], ["netPayFt", "ft"], ["porosity", "fraction"], ["oilSaturation", "fraction"], ["fvf", "rb/stb"]].map(([k, u]) => [`partition.${z}.${h}.${k}`, u])))),
  "seminoleField.grossFt": "ft", "seminoleField.netPayFt": "ft", "seminoleField.oilSaturationPct": "percent",
};

const searchPublishedStudies: ToolDef = {
  spec: { name: "search_published_studies", description: "Search MineralFlow's registry of verified published measurements (government and university reports, each hashed and page-cited) by field, formation, quantity or region. Also returns the DOE San Andres residual-oil-zone context for a field where the DOE appraisal covers its county. A regional or other-field value is an analog, not a measurement of this reservoir.", parameters: obj({ terms: str("Words to match, e.g. 'Wichita Albany porosity' or a field name"), field_name: str("TRRC field name for the residual-oil-zone lookup, or empty"), county: str("County of that field, or empty") }) },
  async run(i: { terms: string; field_name: string; county: string }, ctx) {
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
    // Published calibrations (log matrix values, Archie parameters, transforms) for the reservoirs they were derived in.
    const calibrations = CALIBRATIONS.filter(c => { const hay = [c.name, c.expression, c.applicability.field, c.applicability.unit, c.applicability.reservoir, c.applicability.county].join(" ").toUpperCase(); return words.some(w => hay.includes(w)); }).map(c => {
      const parameters = Object.fromEntries(c.parameters.map(p => [p.name, p.value])), units = Object.fromEntries(c.parameters.map(p => [`parameters.${p.name}`, p.unit]));
      const doc = DOCUMENTS.find(d => d.id === c.sources[0]?.documentId);
      const e = ctx.ledger.addEvidence({ tool: "search_published_studies", kind: "published", units, summary: `${c.name} (${c.applicability.unit ?? c.applicability.field ?? ""})`,
        source: { label: doc ? `${doc.authors}, ${doc.title} (${doc.publisher}${doc.published ? `, ${doc.published}` : ""})` : c.sources[0]?.documentId ?? c.id, sha256: doc?.sha256, locator: c.sources.map(s => `p. ${s.reportPage}, ${s.locator}`).join("; ") },
        scope: { level: c.applicability.level === "well" ? "well" : "field", subject: c.applicability.unit ?? c.applicability.field ?? "" }, data: { calibration: c.id, name: c.name, expression: c.expression, parameters, applicability: c.applicability, limitations: c.limitations } });
      ids.push(e.id);
      return { evidence: e.id, calibration: c.id, name: c.name, expression: c.expression, parameters, applicability: c.applicability, limitations: c.limitations };
    });
    let roz: unknown = null;
    if (i.field_name) {
      const ctxRoz = sanAndresRozContext(i.county || "GAINES", i.field_name);
      if (ctxRoz) { const e = ctx.ledger.addEvidence({ tool: "search_published_studies", kind: "published", units: ROZ_CONTEXT_UNITS, summary: `DOE ROZ context for ${i.field_name}`, source: { label: rozCitation(ctxRoz) }, scope: { level: "regional", subject: i.field_name }, data: ctxRoz }); ids.push(e.id); roz = { evidence: e.id, ...ctxRoz }; }
    }
    return { content: json({ measurements: items, calibrations, rozContext: roz, note: items.length ? undefined : "No registered study measures this. Registry coverage is limited to the studies MineralFlow has verified; the residual-oil-zone appraisal covers the San Andres in its four assessed counties." }), evidence: ids };
  },
};

// ─── Calculations on production and volumes ───────────────────────────────

const fitProductionDecline: ToolDef = {
  spec: { name: "fit_production_decline", description: "Fit an Arps decline to a lease's monthly oil history held in the ledger (from get_lease_production) and estimate the remaining volume to a 150 bbl/month limit. Lease-level, technical, not reserves.", parameters: obj({ production_evidence: str("Evidence id from get_lease_production"), from_month: str("YYYY-MM to start the fit window, or empty for the whole online history") }) },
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
      { const no = notAnInput(e, x.name); if (no) { problems.push(no); continue; } }
      // A regional map gives a formation's gross thickness and a depth for a location; neither is net pay nor a reservoir area.
      if (e.tool === "regional_geology" || e.tool === "regional_cross_section") { problems.push(`${x.name}: ${x.evidence} is a regional map reading (gross thickness or depth at a location), not ${x.name === "net_pay" ? "net pay, which needs log or core evidence of the pay intervals" : `a ${x.name.replace("_", " ")} of this reservoir`}`); continue; }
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
  spec: { name: "update_hypothesis", description: "Mark a hypothesis supported, refuted or unresolved, citing the evidence that decided it.", parameters: obj({ id: str("Hypothesis id, e.g. H1"), status: { type: "string", enum: ["supported", "refuted", "unresolved"] }, evidence: strs("Evidence ids"), reason: str("Why") }) },
  async run(i: { id: string; status: "supported" | "refuted" | "unresolved"; evidence: string[]; reason: string }, ctx) {
    if (!ctx.ledger.hasHypothesis(i.id)) return err(`${i.id} was never recorded.`);
    const unknown = i.evidence.filter(id => !ctx.ledger.evidence.has(id));
    if (unknown.length) return err(`Unknown evidence: ${unknown.join(", ")}`);
    ctx.ledger.log({ type: "hypothesis_update", ...i });
    return { content: json({ recorded: true }), evidence: [] };
  },
};

const assessEvidence: ToolDef = {
  spec: { name: "assess_evidence", description: "Grade one evidence item's relevance to the question and its reliability, with the reason. Evidence a finding relies on must be assessed.", parameters: obj({ evidence: str("Evidence id"), relevance: grade("How directly it bears on the question"), reliability: grade("How trustworthy the source and value are"), reason: str("Why") }) },
  async run(i: { evidence: string; relevance: Grade; reliability: Grade; reason: string }, ctx) {
    const e = ctx.ledger.evidence.get(i.evidence);
    if (!e) return err(`${i.evidence} is not in the ledger.`);
    e.assessment = { relevance: i.relevance, reliability: i.reliability, reason: i.reason };
    ctx.ledger.log({ type: "assessment", ...i });
    return { content: json({ recorded: true }), evidence: [] };
  },
};

const VAGUE_SOURCE = /^(?:n\/?a|none|unknown|tbd|-+|\?+|various|any|anywhere|other sources?)$/i;
const recordGap: ToolDef = {
  spec: { name: "record_gap", description: "Record evidence the investigation needs but cannot obtain after trying the tools that could supply it, as a targeted data request: the specific item, who holds it or where it can be obtained, why it is needed and how it would change the conclusion. List the tools you called to look for it; a gap with no attempt behind it, or without a specific request, is refused.",
    parameters: obj({ missing: str("What is missing"), why_needed: str("What it would establish"), tools_tried: strs("Names of the tools you called looking for it"), alternatives_tried: str("What else was searched or used instead"), effect_on_conclusion: str("How the conclusion is limited"),
      data_request: obj({ item: str("The specific record, measurement or dataset, with well, depth interval or lease where it applies (e.g. 'Digital density-neutron and resistivity logs of 42-165-00002 across the producing interval')"), from: str("Who holds it or where it can be obtained (the operator, TRRC imaged records, a core repository, a log library, a named study …)"), why: str("What it would establish in this investigation"), would_change: str("How it could change the finding or the recommendation") }) }) },
  async run(i: { missing: string; why_needed: string; tools_tried: string[]; alternatives_tried: string; effect_on_conclusion: string; data_request: { item: string; from: string; why: string; would_change: string } }, ctx) {
    const names = new Set(TOOLS.map(t => t.spec.name)), calledTools = new Set(ctx.ledger.entries.filter(e => e.type === "tool_call").map(e => (e as { tool: string }).tool));
    const retrieval = i.tools_tried.filter(t => names.has(t) && !REASONING.has(t));
    const notCalled = retrieval.filter(t => !calledTools.has(t));
    if (!retrieval.length) return err("Before recording a gap, call the tools that could supply the missing evidence and list them in tools_tried (retrieval or calculation tools, e.g. find_scanned_logs, search_published_studies, find_nearby_wells).");
    if (notCalled.length) return err(`tools_tried lists tools this investigation has not called: ${notCalled.join(", ")}. Call them first.`);
    const r = i.data_request, problems: string[] = [];
    if (r.item.trim().length < 8) problems.push("data_request.item must name the specific record, measurement or dataset");
    if (r.from.trim().length < 3 || VAGUE_SOURCE.test(r.from.trim())) problems.push("data_request.from must say who holds it or where it can be obtained");
    if (r.why.trim().length < 15) problems.push("data_request.why must say what it would establish");
    if (r.would_change.trim().length < 15) problems.push("data_request.would_change must say how it could change the finding or recommendation");
    if (problems.length) return err(`Gap refused: ${problems.join("; ")}.`);
    const request: DataRequest = { item: r.item.trim(), from: r.from.trim(), why: r.why.trim(), wouldChange: r.would_change.trim() };
    ctx.ledger.log({ type: "gap", missing: i.missing, why: i.why_needed, alternatives: i.alternatives_tried, effect: i.effect_on_conclusion, toolsTried: retrieval, request });
    return { content: json({ recorded: true, dataRequest: request }), evidence: [] };
  },
};

const declineStep: ToolDef = {
  spec: { name: "decline_step", description: "Decline a step the conclusion gate listed as feasible (by its id), with the reason it would not change the answer or cannot be done. Declined steps appear in the audit.", parameters: obj({ step: str("Step id from the gate's list, e.g. 'test_rates'"), reason: str("Why the step is not material or not possible") }) },
  async run(i: { step: string; reason: string }, ctx) {
    if (i.reason.trim().length < 30) return err("Give a substantive reason (at least a sentence) for declining the step.");
    ctx.ledger.log({ type: "step_declined", step: i.step, reason: i.reason });
    return { content: json({ recorded: true, remaining: feasibleStepsRemaining(ctx).map(s => s.id) }), evidence: [] };
  },
};

const recordContradiction: ToolDef = {
  spec: { name: "record_contradiction", description: "Record evidence that disagrees, and how it is resolved or why it cannot be.", parameters: obj({ evidence: strs("Evidence ids in conflict"), description: str("The disagreement"), resolution: str("How it is resolved, or why it remains open") }) },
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
  spec: { name: "conclude", description: "Submit the finding as claims, an assessment and a recommendation. Each claim declares its basis — reported (operator-filed record or index), published (verified study), calculated (a MineralFlow calculation), measured (a direct measurement MineralFlow read), or inferred (an interpretation, with its reasoning) — its scope (well, wells, lease, field, regional), and its standing: established (direct evidence), interpretation (inferred from evidence) or hypothesis (proposed, not demonstrated; names the recorded hypothesis). Every number a claim states is bound to the evidence field it comes from, with that field's unit. Lithology and age words must appear in the evidence the claim cites; interpretive words (closure, homocline, seal, stratigraphic trap, bypassed pay …) belong to inferred claims. No estimate is ever called reserves (proved, probable or possible). The assessment states, for each component, whether it was completed (citing evidence of that kind), partial or not assessed; anything short of all completed is reported as a partial assessment. A pursue or reject needs at least two competing interpretations recorded and tested. The gate also rejects a conclusion while material, feasible steps remain untaken and not declined. A rejected submission returns the problems to fix.", parameters: obj({
      finding: str("The independently derived finding, in one to three sentences; every number and every geological term in it must come from a claim"),
      claims: { type: "array", items: obj({
        statement: str("One statement"),
        basis: { type: "string", enum: ["measured", "reported", "published", "calculated", "inferred", "assumption"], description: "How the statement is known" },
        scope: { type: "string", enum: ["well", "wells", "lease", "field", "regional"], description: "What the statement speaks for" },
        standing: { type: "string", enum: ["established", "interpretation", "hypothesis"], description: "Established finding, interpretation, or unproven hypothesis" },
        hypothesis: str("Recorded hypothesis id this claim states or rests on (H1 …), or empty"),
        quantities: { type: "array", description: "Every number the statement states", items: obj({ value: { type: "number" }, unit: str("The unit of the evidence field"), evidence: str("Evidence id"), path: str("Field path in that evidence, e.g. 'plane.dipFtPerMile' or 'formationTops[0].tvdFt'") }) },
        evidence: strs("Evidence ids supporting the statement"),
        reasoning: str("For an inferred claim, how the evidence leads to it; otherwise empty"),
      }) },
      uncertainty: str("How certain the finding is and why"),
      limitations: strs("What the finding cannot claim, including any assumptions"),
      further_research: strs("What would strengthen or overturn it"),
      recommendation: { type: "string", enum: ["pursue", "investigate_further", "reject", "not_applicable"], description: "For a prospect or opportunity: pursue, investigate further, or reject. not_applicable only for a research question with no prospect." },
      recommendation_reasoning: str("What the recommendation rests on and what would change it"),
      recommendation_claims: { type: "array", items: { type: "integer" }, description: "Numbers (1-based) of the claims the recommendation rests on" },
      next_steps: strs("Specific next steps (records to obtain, logs to read, tests to run)"),
      assessment: { type: "array", description: `One entry per assessment component (${ASSESSMENT_COMPONENTS.join(", ")}): completed (cite the evidence that completes it), partial (cite what was done; the note says what is missing) or not_assessed (the note says why: no obtainable evidence, a missing input, or outside the question)`,
        items: obj({ component: { type: "string", enum: [...ASSESSMENT_COMPONENTS] }, status: { type: "string", enum: ["completed", "partial", "not_assessed"] }, evidence: strs("Evidence ids"), note: str("What was done, what is missing, or why it was not assessed") }) },
    }) },
  async run(i: { finding: string; claims: (ClaimV2 & { hypothesis: string })[]; uncertainty: string; limitations: string[]; further_research: string[]; recommendation: Recommendation; recommendation_reasoning: string; recommendation_claims: number[]; next_steps: string[]; assessment: { component: string; status: string; evidence: string[]; note: string }[] }, ctx) {
    const claims: ClaimV2[] = i.claims.map(c => ({ ...c, hypothesis: c.hypothesis?.trim() || undefined }));
    const problems = traceClaims(claims, ctx.ledger);
    problems.push(...qualitativeProblems(claims, i.finding, ctx.ledger));
    problems.push(...recommendationProblems({ recommendation: i.recommendation, reasoning: i.recommendation_reasoning, claims: i.recommendation_claims, nextSteps: i.next_steps }, claims, ctx));
    problems.push(...reservesProblems([
      { label: "The finding sentence", text: i.finding, strict: true },
      ...claims.flatMap((c, n) => [{ label: `Claim ${n + 1}`, text: c.statement, strict: true }, { label: `Claim ${n + 1}'s reasoning`, text: c.reasoning ?? "", strict: true }]),
      { label: "The recommendation reasoning", text: i.recommendation_reasoning, strict: true },
      { label: "The uncertainty", text: i.uncertainty, strict: false },
      ...i.limitations.map((x, n) => ({ label: `Limitation ${n + 1}`, text: x, strict: false })),
      ...i.further_research.map((x, n) => ({ label: `Further research ${n + 1}`, text: x, strict: false })),
      ...i.next_steps.map((x, n) => ({ label: `Next step ${n + 1}`, text: x, strict: false })),
      ...i.assessment.map(a => ({ label: `The ${a.component} assessment note`, text: a.note, strict: false })),
    ], claims));
    const assessed = assessmentProblems(i.assessment, claims, i.finding, ctx.ledger);
    problems.push(...assessed.problems);
    const unassessed = reliedOn(claims.flatMap(c => c.evidence), ctx).filter(e => e.kind !== "calculated" && !e.assessment).map(e => e.id);
    if (unassessed.length) problems.push(`Assess the evidence the finding relies on before concluding: ${unassessed.join(", ")}.`);
    const bound = claims.flatMap(c => c.quantities.map(q => q.value));
    for (const n of statedNumbers(i.finding)) if (!n.exempt && !bound.some(v => Math.abs(Math.abs(v) - Math.abs(n.value)) <= Math.max(n.tolerance, Math.abs(v) * 1e-9)))
      problems.push(`The finding sentence states ${n.text}, which is not a quantity of any claim.`);
    const finalTurns = ctx.turn !== undefined && ctx.maxTurns !== undefined && ctx.turn >= ctx.maxTurns - 3;
    const remaining = finalTurns ? [] : feasibleStepsRemaining(ctx);
    if (remaining.length) problems.push(`Material steps remain that the evidence in hand makes feasible. Take them, or decline each with decline_step and a reason: ${remaining.map(s => `[${s.id}] ${s.text}`).join(" ")}`);
    if (problems.length) { ctx.ledger.log({ type: "conclusion_rejected", problems }); return { content: json({ accepted: false, problems }), evidence: [], isError: true }; }
    const finding: Finding = { question: ctx.question, finding: i.finding, claims, uncertainty: i.uncertainty, limitations: i.limitations, furtherResearch: i.further_research,
      recommendation: i.recommendation, recommendationReasoning: i.recommendation_reasoning, recommendationClaims: i.recommendation_claims, nextSteps: i.next_steps,
      assessment: assessed.assessment ?? undefined, dataRequests: ctx.ledger.dataRequests };
    ctx.ledger.log({ type: "finding", finding });
    return { content: json({ accepted: true }), evidence: [], concluded: true };
  },
};

const REASONING = new Set(["record_hypothesis", "update_hypothesis", "assess_evidence", "record_gap", "decline_step", "record_contradiction", "conclude"]);

const BASE_TOOLS: readonly ToolDef[] = [...WELL_TOOLS, getCompletionRecords, getLeaseProduction, findScannedLogs, retrieveLogHeader, checkTrrcWellLogs, ...WELLLOG_TOOLS, searchPublishedStudies,
  ...ANALYSIS_TOOLS, ...REGIONAL_TOOLS, ...PETRO_TOOLS, ...BULK_TOOLS, ...RASTER_TOOLS, ...ENGINEERING_TOOLS, fitProductionDecline, oilInPlaceTool, recordHypothesis, updateHypothesis, assessEvidence, recordGap, declineStep, recordContradiction, conclude];
/** The tool list as of this moment: the intelligence flag is read on every call, never frozen at import. */
export const activeTools = (): readonly ToolDef[] => (INTELLIGENCE_TOOLS_ENABLED() ? [...BASE_TOOLS, ...OPPORTUNITY_TOOLS, ...FORMATION_TOOLS] : BASE_TOOLS);
/** TOOLS reads activeTools() on every access (map, find, length, iteration), so its importers need no change. */
export const TOOLS: readonly ToolDef[] = new Proxy([] as ToolDef[], {
  get: (_t, k) => { const a = activeTools() as ToolDef[]; const v = Reflect.get(a, k, a); return typeof v === "function" ? v.bind(a) : v; },
  has: (_t, k) => Reflect.has(activeTools() as ToolDef[], k),
  ownKeys: () => Reflect.ownKeys(activeTools() as ToolDef[]),
  getOwnPropertyDescriptor: (_t, k) => Reflect.getOwnPropertyDescriptor(activeTools() as ToolDef[], k),
});

export const toolSpecs = (): ToolSpec[] => TOOLS.map(t => t.spec);

export async function runTool(name: string, input: unknown, ctx: ToolContext): Promise<ToolOutcome> {
  const t = TOOLS.find(x => x.spec.name === name);
  if (!t) return err(`Unknown tool ${name}. Available: ${TOOLS.map(x => x.spec.name).join(", ")}.`);
  const problems = validateArgs(t.spec.parameters, input);
  if (problems.length) return err(`Invalid arguments for ${name}: ${problems.join("; ")}. Call it again with arguments that match its schema.`);
  // A source that stalls must not stall the investigation: the model gets an error it can work around.
  const limitMs = Number(process.env.MINERALFLOW_TOOL_TIMEOUT_MS ?? 240_000);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { return await Promise.race([t.run(input as never, ctx), new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Error(`no answer within ${limitMs / 1000} s; the source may be slow or unavailable`)), limitMs); })]); }
  catch (e) { return err(`${name} failed: ${e instanceof Error ? e.message : String(e)}`); }
  finally { clearTimeout(timer); }
}
