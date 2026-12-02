/**
 * Well-log discovery and acquisition tools.
 *
 * find_well_logs searches TRRC's statewide well-log catalog (every log TRRC imaged since July 2006,
 * read from its monthly Well Log Lists) and says, per log, whether MineralFlow holds the file, how it
 * can be obtained and whether it can be interpreted. acquire_well_logs loads held files into the
 * investigation (LAS → the petrophysics tools; TIFF/PDF → the digitizer) and, for files MineralFlow
 * does not hold, returns the exact route a person must follow. TRRC serves the files only through a
 * CAPTCHA-protected portal or a paid volume service; neither is automated.
 */
import { RASTER_VALIDATION } from "../geology/ingest/raster-log";
import { acquisitionPlan, CHANNELS, type AcquisitionPlan } from "../geology/welllogs/acquisition";
import type { CatalogLog, LibraryLogFile, ToolDef } from "./tool-kit";
import { err, json, obj, str, strs } from "./tool-kit";
import type { UploadedLog } from "./tools-petro";

const validatedFamilies = () => Object.entries(RASTER_VALIDATION.passed).filter(([, ok]) => ok).map(([f]) => f);
const FAMILIES = ["gamma_ray", "resistivity", "density", "neutron", "sonic", "pe", "spectral_gamma", "caliper", "sp", "mwd", "mud_log", "lithology", "bond", "cased_hole", "temperature", "dipmeter", "image", "nmr", "computed", "directional", "mit", "other"];

const compact = (p: AcquisitionPlan) => ({
  id: p.log.id, description: p.log.description, families: p.log.families, format: p.log.format, topFt: p.log.topFt, bottomFt: p.log.bottomFt, logDate: p.log.logDate, imageMb: p.log.imageMb,
  held: p.held ? { sha256: p.held.sha256, provenance: p.held.provenance } : null, interpretable: p.interpretation.kind,
});

const findWellLogs: ToolDef = {
  spec: {
    name: "find_well_logs",
    description: "Search TRRC's statewide well-log catalog — every log TRRC imaged since July 2006 (260,000+ logs, about 27,000 of them original LAS files filed by operators), read from TRRC's monthly Well Log Lists — by wells, field or county, optionally by measurement family and file format. For each log: the well, logged interval, date run, TRRC's description (the log type the operator filed under), file format (las = original digital curves; tiff = image of a printed log), whether MineralFlow holds the file, and whether it can be interpreted. For wells given by API it cross-checks the count against TRRC's GIS Well Logs layer. Logs received before July 2004 are not in this catalog (use find_scanned_logs for historical scans).",
    parameters: obj({
      api10s: strs("10-digit API numbers of the wells, or empty"), field: str("Field name, or part of it, or empty"), county: str("County name or 3-digit county code, or empty"),
      families: { type: "array", items: { type: "string", enum: FAMILIES }, description: "Keep logs with any of these measurement families, or empty for all" },
      formats: { type: "array", items: { type: "string", enum: ["las", "tiff", "pdf"] }, description: "Keep these file formats, or empty for all" },
    }),
  },
  async run(i: { api10s: string[]; field: string; county: string; families: string[]; formats: string[] }, ctx) {
    const cat = ctx.adapters.wellLogCatalog;
    if (!cat) return err("The TRRC well-log catalog is not configured for this investigation.");
    const api10s = i.api10s.map(a => a.replace(/\D/g, "")).filter(a => /^42\d{8}$/.test(a));
    if (i.api10s.length && !api10s.length) return err("api10s must be 10-digit Texas API numbers (42…).");
    if (!api10s.length && !i.field.trim() && !i.county.trim()) return err("Give wells (api10s), a field or a county.");
    let r: Awaited<ReturnType<typeof cat.search>>;
    try { r = await cat.search({ api10s, field: i.field, county: i.county, families: i.families, formats: i.formats, limit: 400 }); }
    catch (e) { return err(`The well-log catalog could not be read: ${e instanceof Error ? e.message : String(e)}. This is a source failure, not an absence of logs.`); }
    let held: LibraryLogFile[] = [];
    if (ctx.adapters.logLibrary && r.logs.length) held = await ctx.adapters.logLibrary.find({ catalogIds: r.logs.map(l => l.id) }).catch(() => []);
    const heldBy = new Map(held.filter(h => h.catalogId).map(h => [h.catalogId!, h]));
    const plans = r.logs.map(l => acquisitionPlan(l, heldBy.get(l.id) ?? null, validatedFamilies()));
    // Cross-check: TRRC's GIS Well Logs layer counts the imaged logs per well (it carries nothing else).
    let gis: Map<string, number> | null = null, gisNote: string | null = null;
    if (api10s.length && api10s.length <= 200) {
      try { gis = await ctx.adapters.trrcLogIndex(api10s.map(a => a.slice(2))); }
      catch (e) { gisNote = `GIS Well Logs layer unreadable: ${e instanceof Error ? e.message : String(e)}`; }
    }
    const byWell = new Map<string, AcquisitionPlan[]>();
    for (const p of plans) { const k = p.log.api10 ?? "unknown"; (byWell.get(k) ?? byWell.set(k, []).get(k)!).push(p); }
    for (const a of api10s) if (!byWell.has(a)) byWell.set(a, []);
    const wells = [...byWell].map(([api10, ps]) => {
      const first = ps[0]?.log;
      const gisCount = gis ? gis.get(api10.slice(2)) ?? 0 : null;
      return { api10, lease: first ? `${first.leaseName ?? ""}${first.wellNumber ? ` #${first.wellNumber}` : ""}`.trim() || null : null, operator: first?.operator ?? null, field: first?.fieldName ?? null,
        catalogLogs: ps.length, gisWellLogRecords: gisCount, gisAgrees: gisCount === null ? null : gisCount === ps.length,
        las: ps.filter(p => p.log.format === "las").length, images: ps.filter(p => p.log.format === "tiff" || p.log.format === "pdf").length, held: ps.filter(p => p.held).length,
        logs: ps.map(compact) };
    });
    const summary = { wells: wells.length, logs: plans.length, las: plans.filter(p => p.log.format === "las").length, tiff: plans.filter(p => p.log.format === "tiff").length, pdf: plans.filter(p => p.log.format === "pdf").length,
      held: plans.filter(p => p.held).length, truncated: r.truncated, wellsWithoutLogs: wells.filter(w => !w.catalogLogs).map(w => w.api10) };
    const notHeld = plans.filter(p => !p.held);
    const access = notHeld.length ? `${notHeld.length} file(s) are not held. TRRC serves them only through: ${Object.values(CHANNELS).slice(0, 3).map(c => `${c.name} (${c.requires}; ${c.cost})`).join("; ")}. None of these is automated. Use acquire_well_logs for the exact route per file and cite it in record_gap.` : null;
    const listings = [...new Map(plans.map(p => [p.log.listing.sourceUrl, `${p.log.listing.month} list (${p.log.listing.sourceUrl}${p.log.listing.sourceSha256 ? `, SHA-256 ${p.log.listing.sourceSha256.slice(0, 16)}…` : ""})`])).values()];
    const data = { query: { api10s, field: i.field || null, county: i.county || null, families: i.families, formats: i.formats }, summary, wells, access, validatedRasterFamilies: validatedFamilies(), rasterValidation: RASTER_VALIDATION.summary,
      gisCrossCheck: gisNote ?? (gis ? "TRRC GIS Well Logs layer (RRC_Public_Viewer_Srvs/MapServer/8) record counts per well" : null), listings: listings.slice(0, 40),
      plans: plans.map(p => ({ id: p.log.id, api10: p.log.api10, status: p.status, interpretation: p.interpretation, routes: p.routes, listing: p.log.listing })) };
    const e = ctx.ledger.addEvidence({ tool: "find_well_logs", kind: "index",
      units: { "wells[].logs[].topFt": "ft", "wells[].logs[].bottomFt": "ft", "wells[].logs[].imageMb": "MB", "wells[].catalogLogs": "count", "wells[].gisWellLogRecords": "count", "summary.logs": "count", "summary.las": "count", "summary.tiff": "count", "summary.held": "count" },
      summary: `TRRC well-log catalog: ${summary.logs} log(s) for ${summary.wells} well(s) — ${summary.las} LAS, ${summary.tiff} TIFF${summary.pdf ? `, ${summary.pdf} PDF` : ""}; ${summary.held} held by MineralFlow`,
      source: { label: r.source, locator: listings.slice(0, 3).join("; ") }, scope: { level: api10s.length === 1 ? "well" : api10s.length ? "wells" : "field", subject: api10s.length === 1 ? api10s[0] : api10s.length ? `${api10s.length} wells` : (i.field || i.county) }, data });
    return { content: json({ evidence: e.id, summary, wells, access, rasterValidation: RASTER_VALIDATION.summary, note: r.truncated ? "More logs match than were returned; narrow by wells, family or format." : undefined }), evidence: [e.id] };
  },
};

const acquireWellLogs: ToolDef = {
  spec: {
    name: "acquire_well_logs",
    description: "Obtain well-log files found with find_well_logs, by catalog id (TRRC's file name). A file MineralFlow holds is loaded into this investigation and checked against its SHA-256: an LAS file becomes available to list_uploaded_logs and the petrophysics tools; a TIFF or PDF image to digitize_scanned_log. For a file MineralFlow does not hold, this returns the route a person must follow — TRRC serves log files only through its CAPTCHA-protected imaged-records portal, Energy-Depot volume purchase, a Central Records request or the operator — so you can record it as a data request (record_gap).",
    parameters: obj({ log_ids: strs("Catalog ids from find_well_logs (up to 25)") }),
  },
  async run(i: { log_ids: string[] }, ctx) {
    const cat = ctx.adapters.wellLogCatalog;
    if (!cat) return err("The TRRC well-log catalog is not configured for this investigation.");
    const ids = [...new Set(i.log_ids.map(s => s.trim()).filter(Boolean))];
    if (!ids.length || ids.length > 25) return err("Give between 1 and 25 catalog ids.");
    let logs: CatalogLog[];
    try { logs = (await cat.search({ ids, limit: 50 })).logs; } catch (e) { return err(`The well-log catalog could not be read: ${e instanceof Error ? e.message : String(e)}`); }
    const unknown = ids.filter(id => !logs.some(l => l.id === id));
    const held = ctx.adapters.logLibrary ? await ctx.adapters.logLibrary.find({ catalogIds: ids }) : [];
    const heldBy = new Map(held.filter(h => h.catalogId).map(h => [h.catalogId!, h]));
    const results: Record<string, unknown>[] = [];
    const cache = ctx.cache;
    for (const l of logs) {
      const plan = acquisitionPlan(l, heldBy.get(l.id) ?? null, validatedFamilies());
      if (!plan.held) {
        results.push({ id: l.id, api10: l.api10, status: "not_held", format: l.format, description: l.description, interval: [l.topFt, l.bottomFt], logDate: l.logDate, routes: plan.routes, interpretation: plan.interpretation,
          dataRequest: { item: `${l.format === "las" ? "Original LAS file" : "Well-log image"} ${l.id} of API ${l.api10} (${l.description ?? "log"}, ${l.topFt ?? "?"}–${l.bottomFt ?? "?"} ft, run ${l.logDate ?? "date not listed"})`,
            from: `TRRC imaged records (Oil & Gas Well Logs, a person must pass its CAPTCHA), Energy-Depot volume order, TRRC Central Records, or the well's current operator${l.operator ? ` (filed by ${l.operator})` : ""}` } });
        continue;
      }
      try {
        const { file, bytes } = await ctx.adapters.logLibrary!.read(plan.held.sha256);
        if (file.format === "las") {
          const up: UploadedLog = { name: file.name, sha256: file.sha256, bytes: bytes.length, text: Buffer.from(bytes).toString("latin1"), provenance: file.provenance };
          cache.acquiredLogs = [...(cache.acquiredLogs ?? []).filter(x => x.sha256 !== up.sha256), up];
          delete cache.parsedLogs;
          results.push({ id: l.id, api10: l.api10, status: "loaded", format: "las", sha256: file.sha256, provenance: file.provenance, next: "list_uploaded_logs, then evaluate_log_interval" });
        } else {
          (cache.acquiredImages ??= new Map()).set(file.sha256, { name: file.name, format: file.format, bytes, provenance: file.provenance, api10: l.api10, catalogId: l.id });
          results.push({ id: l.id, api10: l.api10, status: "loaded", format: file.format, sha256: file.sha256, provenance: file.provenance, interpretation: plan.interpretation, next: `digitize_scanned_log with file_sha256 ${file.sha256}` });
        }
      } catch (e) {
        results.push({ id: l.id, api10: l.api10, status: "failed", error: e instanceof Error ? e.message : String(e), note: "The held copy could not be read; this is a storage failure, not evidence about the log." });
      }
    }
    for (const id of unknown) results.push({ id, status: "not_in_catalog", note: "Not a catalog id; use the ids find_well_logs returned." });
    const loaded = results.filter(r => r.status === "loaded").length, notHeld = results.filter(r => r.status === "not_held").length;
    const e = ctx.ledger.addEvidence({ tool: "acquire_well_logs", kind: "index", units: {},
      summary: `Well-log acquisition: ${loaded} loaded from MineralFlow's library, ${notHeld} not held (manual retrieval or purchase required)${unknown.length ? `, ${unknown.length} unknown id(s)` : ""}`,
      source: { label: "MineralFlow log library and TRRC access channels (imaged records portal, Energy-Depot, Central Records)" }, scope: { level: "wells", subject: [...new Set(logs.map(l => l.api10))].join(", ") }, data: { results } });
    return { content: json({ evidence: e.id, results }), evidence: [e.id] };
  },
};

export const WELLLOG_TOOLS: readonly ToolDef[] = [findWellLogs, acquireWellLogs];
