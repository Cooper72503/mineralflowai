/**
 * Independent field research: find, retrieve and read the public evidence for
 * one reservoir, and state exactly what the engine still lacks.
 *
 * Sources (all independent of the operator and of any third-party study):
 *  - TRRC well inventory and locations (the Mineral Finder's county index and TRRC GIS);
 *  - TRRC survey sections (GIS survey layer), for matching legal locations;
 *  - TRRC electronic completion filings (Form W-2): depths, perforations, logs run, tests, tops;
 *  - TRRC lease production (existing production loader; online history starts in 1993);
 *  - USGS scanned historical logs (CC0), matched by survey section;
 *  - BEG CONTINUUM log catalog — only when commercial metadata access is approved;
 *  - the registered published studies (evidence registry).
 * Every source records its status; a failure or an empty answer is reported, never read as "nothing exists".
 */
import type { ReservoirDef } from "../reservoirs";
import { reservoirsForField } from "../reservoirs";
import { MEASUREMENTS } from "../evidence/registry";
import type { CompletionDiscovery } from "./trrc-completions";
import { usgsLogsForField, type SurveyCell, type UsgsLogRow } from "./usgs-logs";

/** One well–lease association from the TRRC well index (a well can appear once per lease it has been carried on). */
export interface FieldWell { api10: string; lat: number; lng: number; status: string; field: string; lease: string | null; district: string | null }
export interface SourceStatus { id: string; label: string; status: "retrieved" | "none_found" | "not_queried" | "failed" | "partial"; detail: string;
  /** browser_only: public, but the host refuses scripted retrieval (bot protection) — fetched by a person or under a sanctioned bulk route, never by working around it. */
  access: "free" | "paid" | "permission_required" | "bulk_download_required" | "browser_only" }
export interface MonthlyProduction { month: string; oilBbl: number | null; gasMcf: number | null; casingheadGasMcf?: number | null }
export interface LeaseRef { lease: string; district: string }
export interface ScanRetrieval { status: "retrieved" | "skipped" | "failed"; bytes: number | null; sha256: string | null; detail: string }

export interface Adapters {
  surveyCell(lat: number, lng: number): Promise<SurveyCell | null>;
  completions(api10: string): Promise<CompletionDiscovery>;
  /** Monthly lease production, or null when the source holds no rows for the lease. Throws when the source cannot be read. */
  leaseProduction(lease: string, district: string): Promise<{ rows: MonthlyProduction[]; detail: string } | null>;
  usgsIndex(): Promise<{ rows: UsgsLogRow[]; sha256: string; source?: string } | null>;
  /** Retrieve one scanned log from its public archive (byte ranges, CRC-checked). Throws when it cannot be read. */
  usgsScan?(log: UsgsLogRow): Promise<ScanRetrieval>;
  /** Log records TRRC holds per API (8-digit, no state code), from its public Well Logs layer. */
  trrcLogIndex(api8s: string[]): Promise<Map<string, number>>;
  begAllowed: boolean;
}

export interface FieldInventory {
  reservoir: { id: string; name: string; field: string };
  generatedAt: string;
  wells: { api10: string; lat: number; lng: number; status: string; field: string;
    /** Every lease the TRRC index carries this well on (e.g. a pre-unit lease and the unit lease). */
    leases: LeaseRef[];
    surveyCell: SurveyCell | null;
    /** Log records on file with TRRC (null when the index could not be read). */
    trrcLogRecords: number | null;
    /** Imaged log headers attached to the well's completion packets. */
    logHeaders: string[];
    filings: { packetId: string; type: string | null; url: string; sha256: string; retrievedAt: string; error: string | null;
      perforations: { fromFt: number; toFt: number }[]; totalDepthTvdFt: number | null; plugBackTvdFt: number | null; formationTops: { formation: string; tvdFt: number | null }[];
      elevation: { ft: number; datum: string } | null; spudOn: string | null;
      logsRun: string[]; potentialTest: unknown; leaseAcres: number | null; firstProductionOn: string | null; blank: string[] }[];
    completionStatus: CompletionDiscovery["status"];
  }[];
  /** scan is null when the log was not requested (it misses the target interval, or no retriever is configured). */
  usgsLogs: (UsgsLogRow & { coversInterval: boolean | null; scan: ScanRetrieval | null })[];
  production: { lease: string; district: string; months: number; reportedMonths: number; first: string | null; last: string | null; cumulativeOilBbl: number; coverage: "partial"; detail: string }[];
  /** Leases whose production could not be read — a failure, not an empty answer. */
  productionFailures: (LeaseRef & { error: string })[];
  sources: SourceStatus[];
  /** What the engine's calculations need, and whether independent evidence supplies it. */
  needs: { input: string; status: "supplied" | "not_found"; evidence: string }[];
}

export async function researchField(reservoir: ReservoirDef, candidates: FieldWell[], a: Adapters, opts: { maxWells?: number; pauseMs?: number } = {}): Promise<FieldInventory> {
  // One entry per wellbore: the index lists a well once per lease association, so group by API.
  const byApi = new Map<string, { w: FieldWell; leases: Map<string, LeaseRef> }>();
  for (const w of candidates) {
    if (!reservoirsForField("GAINES", w.field).some(r => r.id === reservoir.id)) continue;
    const g = byApi.get(w.api10) ?? { w, leases: new Map<string, LeaseRef>() };
    if (w.lease && w.district) g.leases.set(`${w.district}-${w.lease}`, { lease: w.lease, district: w.district });
    byApi.set(w.api10, g);
  }
  const wells = [...byApi.values()].slice(0, opts.maxWells ?? Infinity);
  const sources: SourceStatus[] = [];
  const out: FieldInventory["wells"] = [];
  let surveyFailures = 0;
  for (const { w, leases } of wells) {
    const surveyCell = await a.surveyCell(w.lat, w.lng).catch(() => (surveyFailures++, null));
    const c = await a.completions(w.api10);
    const logHeaders = [...new Set(c.filings.flatMap(f => (f.attachments ?? []).filter(x => /^L-1 Header$/i.test(x.form) && x.url).map(x => x.url!)))];
    out.push({ api10: w.api10, lat: w.lat, lng: w.lng, status: w.status, field: w.field, leases: [...leases.values()], surveyCell, trrcLogRecords: null, logHeaders, completionStatus: c.status, filings: c.filings.map(f => ({
      packetId: f.packetId, type: f.packetType, url: f.url, sha256: f.sha256, retrievedAt: f.retrievedAt, error: f.error,
      perforations: f.record?.perforations.map(p => ({ fromFt: p.fromFt, toFt: p.toFt })) ?? [], totalDepthTvdFt: f.record?.totalDepthTvdFt ?? null, plugBackTvdFt: f.record?.plugBackTvdFt ?? null,
      formationTops: f.record?.formationTops.map(t => ({ formation: t.formation, tvdFt: t.tvdFt })) ?? [], elevation: f.record?.elevation ?? null, spudOn: f.record?.spudOn ?? null,
      logsRun: f.record?.logsRun ?? [], potentialTest: f.record?.potentialTest ?? null,
      leaseAcres: f.record?.leaseAcres ?? null, firstProductionOn: f.record?.firstProductionOn ?? null, blank: f.record?.blank ?? [] })) });
    if (opts.pauseMs) await new Promise(r => setTimeout(r, opts.pauseMs));
  }
  sources.push({ id: "trrc-inventory", label: "TRRC well inventory (Mineral Finder county index)", status: wells.length ? "retrieved" : "none_found", detail: `${wells.length} wells assigned to ${reservoir.name}.`, access: "free" });
  sources.push({ id: "trrc-gis-surveys", label: "TRRC GIS survey sections", status: surveyFailures ? "partial" : "retrieved", detail: `${out.filter(w => w.surveyCell).length} of ${out.length} wells located in a survey section${surveyFailures ? `; ${surveyFailures} lookups failed` : ""}.`, access: "free" });
  const filed = out.filter(w => w.filings.length), failed = out.filter(w => w.completionStatus === "failed");
  sources.push({ id: "trrc-w2", label: "TRRC electronic completion filings (Form W-2)", status: failed.length ? "partial" : filed.length ? "retrieved" : "none_found",
    detail: `${out.reduce((s, w) => s + w.filings.length, 0)} filings from ${filed.length} of ${out.length} wells; ${out.filter(w => w.completionStatus === "none_on_file").length} wells have none on file (paper-era wells are in TRRC imaged records)${failed.length ? `; ${failed.length} queries failed` : ""}.`, access: "free" });

  const leases = [...new Map(out.flatMap(w => w.leases.map(l => [`${l.district}-${l.lease}`, l] as const))).values()];
  const production: FieldInventory["production"] = [];
  const productionFailures: FieldInventory["productionFailures"] = [];
  const emptyLeases: LeaseRef[] = [];
  for (const l of leases) {
    let p: Awaited<ReturnType<Adapters["leaseProduction"]>>;
    try { p = await a.leaseProduction(l.lease, l.district); } catch (e) { productionFailures.push({ ...l, error: e instanceof Error ? e.message : String(e) }); continue; }
    if (!p || !p.rows.length) { emptyLeases.push(l); continue; }
    const reported = p.rows.filter(r => r.oilBbl !== null);
    production.push({ lease: l.lease, district: l.district, months: p.rows.length, reportedMonths: reported.length, first: p.rows[0].month, last: p.rows.at(-1)!.month, cumulativeOilBbl: reported.reduce((s, r) => s + (r.oilBbl ?? 0), 0), coverage: "partial", detail: p.detail });
  }
  const prodParts = [
    ...production.map(p => `lease ${p.district}-${p.lease}: ${p.reportedMonths} of ${p.months} months reported, ${p.first} to ${p.last}, ${Math.round(p.cumulativeOilBbl).toLocaleString("en-US")} bbl oil`),
    ...(emptyLeases.length ? [`no online rows for ${emptyLeases.map(l => `${l.district}-${l.lease}`).join(", ")} (pre-unit or pre-1993 leases)`] : []),
    ...productionFailures.map(f => `lease ${f.district}-${f.lease} could not be read (${f.error})`),
  ];
  sources.push({ id: "trrc-production", label: "TRRC lease production",
    status: productionFailures.length && !production.length ? "failed" : production.length || productionFailures.length ? "partial" : "none_found",
    detail: prodParts.length ? `${prodParts.join("; ")}. Online history begins in 1993, so production since first production is not established.` : "No lease production returned.", access: "free" });

  const index = await a.usgsIndex().catch(() => null);
  const cells = [...new Map(out.flatMap(w => w.surveyCell ? [[`${w.surveyCell.survey}|${w.surveyCell.block}|${w.surveyCell.section}`, w.surveyCell] as const] : [])).values()];
  const perfs = out.flatMap(w => w.filings.flatMap(f => f.perforations));
  const interval = perfs.length ? { topFt: Math.min(...perfs.map(p => p.fromFt)), baseFt: Math.max(...perfs.map(p => p.toFt)) } : undefined;
  const usgsLogs: FieldInventory["usgsLogs"] = [];
  for (const l of index ? usgsLogsForField(index.rows, "Gaines", cells, interval) : []) {
    if (!a.usgsScan || l.coversInterval === false) { usgsLogs.push({ ...l, scan: null }); continue; }
    const scan = await a.usgsScan(l).catch((e: unknown): ScanRetrieval => ({ status: "failed", bytes: null, sha256: null, detail: e instanceof Error ? e.message : String(e) }));
    usgsLogs.push({ ...l, scan });
  }
  const scans = usgsLogs.flatMap(l => l.scan ? [l.scan] : []);
  const got = scans.filter(s => s.status === "retrieved"), scanFailed = scans.filter(s => s.status === "failed"), skipped = scans.filter(s => s.status === "skipped");
  const mb = (b: number) => `${(b / 1e6).toFixed(1)} MB`;
  sources.push({ id: "usgs-logs", label: "USGS scanned historical logs (CC0)", status: !index ? "failed" : !usgsLogs.length ? "none_found" : scanFailed.length ? "partial" : "retrieved",
    detail: !index ? "The USGS log index could not be read." : `${usgsLogs.length} scanned logs in the field's survey sections${interval ? `, ${usgsLogs.filter(l => l.coversInterval).length} spanning the perforated interval ${interval.topFt}–${interval.baseFt} ft` : ""}.${a.usgsScan ? ` ${got.length} retrieved (${mb(got.reduce((s, x) => s + (x.bytes ?? 0), 0))}) from the public archive by byte range, each CRC-checked${skipped.length ? `; ${skipped.length} skipped (${skipped.map(s => s.detail).join("; ")})` : ""}${scanFailed.length ? `; ${scanFailed.length} failed (${scanFailed.map(s => s.detail).join("; ")})` : ""}.` : ` Scans are distributed in county archives (${[...new Set(usgsLogs.map(l => l.archive))].join(", ") || "—"}).`}`,
    access: usgsLogs.length && !a.usgsScan ? "bulk_download_required" : "free" });
  const logIndex = await a.trrcLogIndex(out.map(w => w.api10.slice(2))).catch(() => null);
  if (logIndex) for (const w of out) w.trrcLogRecords = logIndex.get(w.api10.slice(2)) ?? 0;
  const loggedWells = out.filter(w => (w.trrcLogRecords ?? 0) > 0);
  const headerWells = out.filter(w => w.logHeaders.length);
  sources.push({ id: "trrc-well-logs", label: "TRRC well log images", status: !logIndex ? "failed" : loggedWells.length ? "retrieved" : "none_found",
    detail: !logIndex ? "The TRRC Well Logs index could not be read." : `${loggedWells.reduce((s, w) => s + (w.trrcLogRecords ?? 0), 0)} log records for ${loggedWells.length} of ${out.length} wells${loggedWells.length ? ` (${loggedWells.map(w => w.api10.replace(/^42(\d{3})(\d{5})$/, "42-$1-$2")).join(", ")})` : ""}; imaged log headers attached to the completion packets of ${headerWells.length} wells. TRRC serves the logs as raster images through its records portal, which refuses scripted retrieval.`,
    access: loggedWells.length ? "browser_only" : "free" });
  sources.push({ id: "beg-continuum", label: "BEG CONTINUUM log and core catalog", status: a.begAllowed ? "not_queried" : "not_queried", detail: a.begAllowed ? "Approved, but not yet wired into field research." : "Not queried: BEG's permission for commercial metadata use is pending. Scans cost $10 per log and need approval to buy.", access: "permission_required" });
  const published = MEASUREMENTS.filter(m => m.applicability.field === reservoir.field);
  sources.push({ id: "published-studies", label: "Registered published studies", status: published.length ? "retrieved" : "none_found", detail: published.length ? published.map(m => `${m.quantity} ${m.value} ${m.unit}`).join("; ") : `No registered study measures the ${reservoir.field} field.`, access: "free" });

  const logsRunWells = out.filter(w => w.filings.some(f => f.logsRun.some(l => /CDL|CNL|CNS|DEN|NEUT|SONIC|BHC|POR|LDT|FDC/i.test(l)))).length;
  const topRecords = out.flatMap(w => w.filings.flatMap(f => f.formationTops.filter(t => t.tvdFt !== null).map(t => `${t.formation} ${t.tvdFt!.toLocaleString("en-US")} ft TVD at ${w.api10.replace(/^42(\d{3})(\d{5})$/, "42-$1-$2")}`)));
  const tops = out.filter(w => w.filings.some(f => f.formationTops.length)).length;
  const perfWells = out.filter(w => w.filings.some(f => f.perforations.length)).length;
  const needs: FieldInventory["needs"] = [
    { input: "Well locations", status: out.length ? "supplied" : "not_found", evidence: `${out.length} wells from TRRC.` },
    { input: "Completed (perforated) intervals", status: perfs.length ? "supplied" : "not_found", evidence: `${perfWells} wells with perforations from W-2 filings${interval ? `; ${interval.topFt.toLocaleString("en-US")}–${interval.baseFt.toLocaleString("en-US")} ft overall` : ""}.` },
    { input: "Formation tops", status: tops ? "supplied" : "not_found", evidence: `${tops} wells with a W-2 formation record${topRecords.length ? `: ${[...new Set(topRecords)].join("; ")}` : ""}.` },
    { input: "Porosity and resistivity logs (for φ, Sw, net pay)", status: "not_found", evidence: `No digital (LAS) log is found. W-2s record porosity logs run in ${logsRunWells} wells; TRRC holds raster logs for ${loggedWells.length} wells; USGS holds ${usgsLogs.length} scanned logs in the field's sections${got.length ? `, ${got.length} retrieved` : ""}. Raster logs need curve digitization before φ, Sw and net pay can be calculated.` },
    { input: "Mapped oil-bearing area", status: "not_found", evidence: "Lease acreage on W-2s is a legal boundary, not a geological limit; no structure, pay or contact map is found." },
    { input: "Oil formation volume factor (PVT)", status: "not_found", evidence: "No PVT study or field FVF found in independent sources." },
    { input: "Reservoir pressure history", status: "not_found", evidence: "No pressure survey found in independent sources." },
    { input: "Production since first production", status: "not_found", evidence: production.length ? "Online TRRC production begins in 1993; earlier field history is not found." : "No production returned." },
  ];
  return { reservoir: { id: reservoir.id, name: reservoir.name, field: reservoir.field }, generatedAt: new Date().toISOString(), wells: out, usgsLogs, production, productionFailures, sources, needs };
}
