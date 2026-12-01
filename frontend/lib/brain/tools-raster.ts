/**
 * Brain tools for workstream "raster" (master integration). Owned by that workstream;
 * registered in tools.ts by the lead. Each tool records what it returns as cited evidence.
 *
 * digitize_scanned_log traces one curve on a USGS scanned log (a raster image of a
 * printed log) and records a DigitizedCurveEvidence item: depth calibration, the
 * scale and where it came from, every QC check, a confidence, and — only when every
 * blocking check passed — the digitized values and LAS text. An unusable
 * digitization carries no values, so nothing downstream can interpret it.
 */
import type { DigitizedCurveEvidence } from "./contracts";
import type { UsgsLogRow } from "../geology/discovery/usgs-logs";
import { USGS_LOG_RELEASE } from "../geology/discovery/usgs-logs";
import { digitizeScan, tesseractEngine, RASTER_VALIDATION, type OcrEngine, type ScaleInput } from "../geology/ingest/raster-log";
import { err, int, json, num, obj, str, type ToolContext, type ToolDef } from "./tool-kit";

let ocrFactory: () => Promise<OcrEngine> = tesseractEngine;
/** Tests replace the OCR engine factory. */
export const _setOcrFactory = (f: () => Promise<OcrEngine>) => { ocrFactory = f; };

async function usgsRows(ctx: ToolContext): Promise<UsgsLogRow[] | null> {
  if (ctx.cache.usgs === undefined) {
    const r = await ctx.adapters.usgsIndex().catch(e => { ctx.cache.usgsSource = `unreadable: ${e instanceof Error ? e.message : String(e)}`; return null; });
    ctx.cache.usgs = r?.rows ?? null;
    if (r) ctx.cache.usgsSource = r.source ?? `USGS ScienceBase item ${USGS_LOG_RELEASE.itemId}`;
  }
  return ctx.cache.usgs;
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
const numbersIn = (s: string) => (s.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);

/** A scale supplied by the model must be stated in a ledger evidence item, quoted verbatim, with both end values in the quote. */
function scaleFromEvidence(ctx: ToolContext, i: Input): ScaleInput | string {
  if (!i.scale_evidence) return "scale_source is \"evidence\" but scale_evidence names no evidence item.";
  const e = ctx.ledger.evidence.get(i.scale_evidence);
  if (!e) return `${i.scale_evidence} is not in the ledger.`;
  if (!i.scale_quote.trim()) return "scale_quote must quote the text in that evidence item that states the scale.";
  if (!norm(JSON.stringify(e.data)).includes(norm(i.scale_quote))) return `The quote "${i.scale_quote}" does not appear in ${e.id}; quote the evidence verbatim.`;
  const ns = numbersIn(i.scale_quote);
  if (!ns.includes(i.scale_left) || !ns.includes(i.scale_right)) return `The quote does not state both scale ends (${i.scale_left} and ${i.scale_right}).`;
  if (i.scale_left === i.scale_right) return "Scale ends must differ.";
  return { left: i.scale_left, right: i.scale_right, log: i.scale_type === "log", source: `${e.id} (${e.source.label}): "${i.scale_quote}"`, confidence: null };
}

interface Input { scan_id: string; page: number; track: number; track_span: number; curve: string; unit: string; depth_top_ft: number; depth_base_ft: number; scale_source: "read_on_log" | "evidence"; scale_left: number; scale_right: number; scale_type: "linear" | "log"; scale_evidence: string; scale_quote: string }

const FLAGS = [
  "Digitized from a raster image of a printed log: a traced pixel path mapped through the printed scale, not a recorded digital curve.",
  "Depth comes from depth numbers read on the image by OCR; the header's OCR text is not used as curve data.",
  "Usable only if every blocking QC check passed; otherwise no values are recorded.",
];

const digitizeScannedLog: ToolDef = {
  spec: {
    name: "digitize_scanned_log",
    description: "Digitize one curve from a USGS scanned log (scan id from find_scanned_logs): finds the log body and tracks, calibrates depth from the depth numbers printed on the log (OCR), takes the track scale from the log's scale box (OCR) or from evidence you cite, traces the curve and runs QC (depth-fit residual, label agreement, rows traced, continuity, a second curve in the track, off-scale/wrap, scale confidence, grid vs scale). The result is usable — with values and LAS text — only if every blocking check passes; otherwise it records the reasons and no values. Works on single-curve tracks (e.g. gamma ray in track 1 of a gamma ray–neutron log, sonic across tracks 2–3); tracks with several overlapping curves are refused. Takes tens of seconds.",
    parameters: obj({
      scan_id: str("USGS county_scan_id from find_scanned_logs"),
      page: int("PDF page, normally 1"),
      track: int("1 = the track left of the depth column; 2, 3 = tracks right of it, left to right"),
      track_span: int("Number of adjacent tracks the curve's scale spans: 1, or 2 for a scale across tracks 2 and 3"),
      curve: str("Mnemonic of the curve to trace, e.g. GR, NEUT, DT, RES"),
      unit: str("Unit printed for the curve, e.g. GAPI, us/ft, ohm-m, cps"),
      depth_top_ft: num("Top of the depth window in feet, or 0 for the whole section"),
      depth_base_ft: num("Base of the depth window in feet, or 0"),
      scale_source: { type: "string", enum: ["read_on_log", "evidence"], description: "read_on_log: read the scale box above the track by OCR. evidence: use scale_left/right/type, stated in a ledger evidence item quoted in scale_quote" },
      scale_left: num("Value at the track's left edge (scale_source evidence), else 0"),
      scale_right: num("Value at the track's right edge (scale_source evidence), else 0"),
      scale_type: { type: "string", enum: ["linear", "log"], description: "Scale type (scale_source evidence); ignored when read on the log" },
      scale_evidence: str("Evidence id stating the scale (scale_source evidence), else empty"),
      scale_quote: str("Verbatim text of that evidence stating the scale, else empty"),
    }),
  },
  async run(i: Input, ctx) {
    if (!ctx.adapters.scannedLog) return err("Scanned-log retrieval is not configured for this investigation.");
    if (i.track < 1 || i.track > 6 || i.track_span < 1 || i.track_span > 3) return err("track must be 1–6 and track_span 1–3.");
    const rows = await usgsRows(ctx);
    const row = rows?.find(r => r.scanId === i.scan_id);
    if (!row) return err(`Scan ${i.scan_id} is not in the USGS index; use find_scanned_logs first.`);
    let scale: ScaleInput | null = null;
    if (i.scale_source === "evidence") { const s = scaleFromEvidence(ctx, i); if (typeof s === "string") return err(s); scale = s; }
    const window = i.depth_base_ft > i.depth_top_ft && i.depth_base_ft > 0 ? { topFt: i.depth_top_ft, baseFt: i.depth_base_ft } : null;
    let pdf: Awaited<ReturnType<NonNullable<typeof ctx.adapters.scannedLog>>>;
    try { pdf = await ctx.adapters.scannedLog(row); } catch (e) { return err(`Scan retrieval failed: ${e instanceof Error ? e.message : String(e)}. This is a source failure, not evidence about the log.`); }
    if (!pdf) return err(`Scan ${row.scanId} exceeds this server's scan size limit; it cannot be digitized here.`);
    const ocr = await ocrFactory();
    let r: Awaited<ReturnType<typeof digitizeScan>>;
    try { r = await digitizeScan(pdf.bytes, { page: i.page || 1, track: i.track, trackSpan: i.track_span, mnemonic: i.curve, unit: i.unit, scale, depthWindow: window, ocr }); }
    catch (e) { return err(`Digitization failed: ${e instanceof Error ? e.message : String(e)}`); }
    finally { await ocr.terminate?.(); }
    const ev = r.evidence;
    const evidence: DigitizedCurveEvidence = { scan: { id: row.scanId, source: `${USGS_LOG_RELEASE.title} (doi:${USGS_LOG_RELEASE.doi}), ${pdf.name}`, sha256: pdf.sha256, page: i.page || 1 }, curves: ev.curves, depthCalibration: ev.depthCalibration, samples: ev.samples, stepFt: ev.stepFt, confidence: ev.confidence, qc: ev.qc, usable: ev.usable, validation: ev.validation, ...(ev.lasText ? { lasText: ev.lasText } : {}) };
    const failed = ev.qc.filter(q => !q.passed && ev.blockingChecks.includes(q.check));
    const sec = r.section;
    const data = { ...evidence, flags: FLAGS, blockingChecks: ev.blockingChecks, logType: row.type, wellName: row.wellName, image: r.image,
      sections: r.sections.map(s => ({ index: s.index, depthTopFt: s.depthTopFt === null ? null : Math.round(s.depthTopFt), depthBaseFt: s.depthBaseFt === null ? null : Math.round(s.depthBaseFt), pxPerFt: s.pxPerFt === null ? null : Math.round(s.pxPerFt * 100) / 100, labels: s.labels, calibrated: s.calibrated })),
      section: sec?.index ?? null, tracks: r.tracks.map(t => ({ index: t.index, widthIn: Math.round(((t.x1 - t.x0) / r.image.dpi) * 100) / 100 })),
      depthLabels: r.labels.slice(0, 60).map(l => ({ read: l.text, confidence: Math.round(l.confidence), agrees: l.inlier })), scaleRead: r.scaleRead, trace: r.trace,
      ...(ev.usable ? { curve: r.curve } : {}) };
    const unit = i.unit;
    const e = ctx.ledger.addEvidence({ tool: "digitize_scanned_log", kind: "calculated",
      units: { stepFt: "ft", samples: "count", confidence: "fraction", "depthCalibration.residualFt": "ft", "depthCalibration.tiePoints": "count", "curves[].scale.left": unit, "curves[].scale.right": unit, "curve[].depthFt": "ft", "curve[].value": unit, "sections[].depthTopFt": "ft", "sections[].depthBaseFt": "ft", "sections[].pxPerFt": "px/ft" },
      summary: `${ev.usable ? "Digitized" : "Unusable digitization of"} ${i.curve.toUpperCase()} from USGS scan ${row.scanId} (${row.wellName}, ${row.type}), track ${i.track}${i.track_span > 1 ? `–${i.track + i.track_span - 1}` : ""}; confidence ${ev.confidence}${failed.length ? `; failed: ${failed.map(f => f.check).join(", ")}` : ""}`,
      source: { label: `USGS scanned log ${row.scanId}, digitized from the raster image by MineralFlow`, sha256: pdf.sha256, locator: `page ${i.page || 1}${sec ? `, section ${sec.index}` : ""}, track ${i.track}` },
      scope: { level: "well", subject: row.wellName }, data, derivedFrom: scale && i.scale_evidence ? [i.scale_evidence] : undefined });
    const vals = r.curve.map(c => c.value).filter((v): v is number => v !== null);
    return { content: json({ evidence: e.id, usable: ev.usable, confidence: ev.confidence, failedChecks: failed.map(f => `${f.check}: ${f.detail}`), qc: ev.qc.map(q => `${q.passed ? "pass" : "FAIL"} ${q.check}: ${q.detail}`),
      depthCalibration: ev.depthCalibration, scale: ev.curves[0]?.scale ?? null, sections: data.sections, tracks: data.tracks,
      ...(ev.usable ? { samples: ev.samples, stepFt: ev.stepFt, depthRangeFt: [r.curve[0]?.depthFt, r.curve.at(-1)?.depthFt], range: { min: Math.min(...vals), max: Math.max(...vals) } } : { note: "Not usable: no values were recorded. Do not interpret this curve." }),
      validation: RASTER_VALIDATION.summary, flags: FLAGS }), evidence: [e.id] };
  },
};

export const RASTER_TOOLS: readonly ToolDef[] = [digitizeScannedLog];
