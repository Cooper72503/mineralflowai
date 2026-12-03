/**
 * Brain tools for workstream "raster" (master integration). Owned by that workstream;
 * registered in tools.ts by the lead. Each tool records what it returns as cited evidence.
 *
 * digitize_scanned_log traces one curve on a scanned log (a raster image of a printed
 * log): a USGS scan, or a TIFF/PDF log image held in MineralFlow's log library (e.g. a
 * TRRC imaged log retrieved by hand), and records a DigitizedCurveEvidence item: depth calibration, the
 * scale and where it came from, every QC check, a confidence, and — only when every
 * blocking check passed — the digitized values and LAS text. An unusable
 * digitization carries no values, so nothing downstream can interpret it.
 */
import { createHash } from "node:crypto";
import type { DigitizedCurveEvidence } from "./contracts";
import type { UsgsLogRow } from "../geology/discovery/usgs-logs";
import { USGS_LOG_RELEASE } from "../geology/discovery/usgs-logs";
import { digitizeScan, digitizeScanBytes, tesseractEngine, type OcrEngine, type ScaleInput } from "../geology/ingest/raster-log";
import { visionHook } from "../geology/ingest/log-vision/hybrid";
import type { HybridRecord, VisionHook } from "../geology/ingest/log-vision/types";
import { err, int, json, num, obj, str, type LibraryLogFile, type ToolContext, type ToolDef } from "./tool-kit";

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

/**
 * The visual layer for this investigation, when a vision model is configured: its calls are charged to the
 * investigation's budget (the adapter's ledger) and a proposal already obtained for the same images is reused.
 */
function visionFor(ctx: ToolContext): VisionHook | null {
  const svc = ctx.adapters.logVision;
  if (!svc) return null;
  const replies = (ctx.cache.visionReplies ??= new Map());
  return visionHook({ ...svc, cache: svc.cache ?? { get: k => replies.get(k), set: (k, r) => replies.set(k, r) } });
}

/** What the evidence records about the visual metadata: model, prompt version, cost, each rule's result, and the proposal. */
const visualMetadata = (h: HybridRecord | undefined) => h ? { outcome: h.outcome, provider: h.provider, modelId: h.modelId, answeredBy: h.answeredBy, promptVersion: h.promptVersion, costUsd: h.costUsd, cached: h.cached, usage: h.usage, curve: h.curve, rules: h.rules, images: h.images, proposal: h.proposal } : null;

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

interface Input { scan_id: string; file_sha256: string; page: number; track: number; track_span: number; curve: string; unit: string; depth_top_ft: number; depth_base_ft: number; scale_source: "read_on_log" | "evidence"; scale_left: number; scale_right: number; scale_type: "linear" | "log"; scale_evidence: string; scale_quote: string }

const FLAGS = [
  "Digitized from a raster image of a printed log: a traced pixel path mapped through the printed scale, not a recorded digital curve.",
  "Depth comes from depth numbers read on the image by OCR; the header's OCR text is not used as curve data.",
  "Usable only if every blocking QC check passed; otherwise no values are recorded.",
  "Where a vision model proposed the layout (visualMetadata), it supplied positions and printed text only; the scale values are the OCR re-read of the printed numbers, and every part used was confirmed from the pixels (rules H1–H7).",
];

const digitizeScannedLog: ToolDef = {
  spec: {
    name: "digitize_scanned_log",
    description: "Digitize one curve from a scanned log image — a USGS scan (scan_id from find_scanned_logs) or a TIFF/PDF log image in the log library (file_sha256) — give exactly one of the two: finds the log body and tracks, calibrates depth from the depth numbers printed on the log (OCR), takes the track scale from the log's scale box (OCR) or from evidence you cite, traces the curve and runs QC (depth-fit residual, label agreement, rows traced, continuity, a second curve in the track, off-scale/wrap, scale confidence, grid vs scale). The result is usable — with values and LAS text — only if every blocking check passes; otherwise it records the reasons and no values. Works on single-curve tracks (e.g. gamma ray in track 1 of a gamma ray–neutron log, sonic across tracks 2–3); tracks with several overlapping curves are refused. When a vision model is configured and the scale is read on the log, the model proposes the layout (tracks, which printed scale belongs to which curve, shared tracks, scale changes) — never a value — and the digitizer uses only what it confirms from the pixels (rules H1–H7; a refused proposal refuses the curve); the model's cost counts against this investigation's budget, and when the budget is reached the log is read without it. Takes tens of seconds.",
    parameters: obj({
      scan_id: str("USGS county_scan_id from find_scanned_logs, or empty when file_sha256 is given"),
      file_sha256: str("SHA-256 of a TIFF or PDF log image in the log library, or empty when scan_id is given"),
      page: int("Page counted from 1 (PDF page, or TIFF page/IFD), normally 1"),
      track: int("1 = the track left of the depth column; 2, 3 = tracks right of it, left to right; 0 = find the track whose scale box names the curve (then track_span is chosen too)"),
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
    const scanId = (i.scan_id ?? "").trim(), fileSha = (i.file_sha256 ?? "").trim().toLowerCase();
    if (!scanId === !fileSha) return err("Give exactly one of scan_id (a USGS scan) or file_sha256 (a log-library file); leave the other empty.");
    if (i.track < 0 || i.track > 6 || i.track_span < 1 || i.track_span > 3) return err("track must be 0–6 (0 = find it) and track_span 1–3.");
    if (fileSha) return runLibrary(i, fileSha, ctx);
    if (!ctx.adapters.scannedLog) return err("Scanned-log retrieval is not configured for this investigation.");
    const rows = await usgsRows(ctx);
    const row = rows?.find(r => r.scanId === scanId);
    if (!row) return err(`Scan ${i.scan_id} is not in the USGS index; use find_scanned_logs first.`);
    let scale: ScaleInput | null = null;
    if (i.scale_source === "evidence") { const s = scaleFromEvidence(ctx, i); if (typeof s === "string") return err(s); scale = s; }
    const window = i.depth_base_ft > i.depth_top_ft && i.depth_base_ft > 0 ? { topFt: i.depth_top_ft, baseFt: i.depth_base_ft } : null;
    let pdf: Awaited<ReturnType<NonNullable<typeof ctx.adapters.scannedLog>>>;
    try { pdf = await ctx.adapters.scannedLog(row); } catch (e) { return err(`Scan retrieval failed: ${e instanceof Error ? e.message : String(e)}. This is a source failure, not evidence about the log.`); }
    if (!pdf) return err(`Scan ${row.scanId} exceeds this server's scan size limit; it cannot be digitized here.`);
    const ocr = await ocrFactory();
    let r: Awaited<ReturnType<typeof digitizeScan>>;
    try { r = await digitizeScan(pdf.bytes, { page: i.page || 1, track: i.track, trackSpan: i.track_span, mnemonic: i.curve, unit: i.unit, scale, depthWindow: window, ocr, vision: visionFor(ctx) }); }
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
      visualMetadata: visualMetadata(r.hybrid), ...(ev.usable ? { curve: r.curve } : {}) };
    const e = ctx.ledger.addEvidence({ tool: "digitize_scanned_log", kind: "calculated", units: unitsOf(i.unit),
      summary: `${ev.usable ? "Digitized" : "Unusable digitization of"} ${i.curve.toUpperCase()} from USGS scan ${row.scanId} (${row.wellName}, ${row.type}), track ${i.track}${i.track_span > 1 ? `–${i.track + i.track_span - 1}` : ""}; confidence ${ev.confidence}${failed.length ? `; failed: ${failed.map(f => f.check).join(", ")}` : ""}`,
      source: { label: `USGS scanned log ${row.scanId}, digitized from the raster image by MineralFlow`, sha256: pdf.sha256, locator: `page ${i.page || 1}${sec ? `, section ${sec.index}` : ""}, track ${i.track}` },
      scope: { level: "well", subject: row.wellName }, data, derivedFrom: scale && i.scale_evidence ? [i.scale_evidence] : undefined });
    return reply(e.id, r, data);
  },
};

const unitsOf = (unit: string) => ({ stepFt: "ft", samples: "count", confidence: "fraction", "depthCalibration.residualFt": "ft", "depthCalibration.tiePoints": "count", "curves[].scale.left": unit, "curves[].scale.right": unit, "curve[].depthFt": "ft", "curve[].value": unit, "sections[].depthTopFt": "ft", "sections[].depthBaseFt": "ft", "sections[].pxPerFt": "px/ft" });

type Digitized = Awaited<ReturnType<typeof digitizeScanBytes>>;

/** Evidence data common to both sources (everything except the source description). */
function common(r: Digitized) {
  const sec = r.section;
  return {
    flags: FLAGS, blockingChecks: r.evidence.blockingChecks, image: r.image,
    sections: r.sections.map(s => ({ index: s.index, depthTopFt: s.depthTopFt === null ? null : Math.round(s.depthTopFt), depthBaseFt: s.depthBaseFt === null ? null : Math.round(s.depthBaseFt), pxPerFt: s.pxPerFt === null ? null : Math.round(s.pxPerFt * 100) / 100, labels: s.labels, calibrated: s.calibrated })),
    section: sec?.index ?? null, tracks: r.tracks.map(t => ({ index: t.index, widthIn: Math.round(((t.x1 - t.x0) / r.image.dpi) * 100) / 100 })),
    depthLabels: r.labels.slice(0, 60).map(l => ({ read: l.text, confidence: Math.round(l.confidence), agrees: l.inlier })), scaleRead: r.scaleRead, trace: r.trace,
    visualMetadata: visualMetadata(r.hybrid),
    ...(r.evidence.usable ? { curve: r.curve } : {}),
  };
}

function reply(id: string, r: Digitized, data: { sections: unknown; tracks: unknown }, extra: Record<string, unknown> = {}) {
  const ev = r.evidence, failed = ev.qc.filter(q => !q.passed && ev.blockingChecks.includes(q.check));
  const vals = r.curve.map(c => c.value).filter((v): v is number => v !== null);
  return { content: json({ evidence: id, usable: ev.usable, confidence: ev.confidence, failedChecks: failed.map(f => `${f.check}: ${f.detail}`), qc: ev.qc.map(q => `${q.passed ? "pass" : "FAIL"} ${q.check}: ${q.detail}`),
    depthCalibration: ev.depthCalibration, scale: ev.curves[0]?.scale ?? null, sections: data.sections, tracks: data.tracks, ...extra,
    ...(r.hybrid ? { visualMetadata: { outcome: r.hybrid.outcome, model: `${r.hybrid.provider}/${r.hybrid.answeredBy ?? r.hybrid.modelId}`, promptVersion: r.hybrid.promptVersion, costUsd: r.hybrid.costUsd, curve: r.hybrid.curve, refusedBy: r.hybrid.rules.filter(x => !x.passed).map(x => `${x.rule}: ${x.detail}`) } } : {}),
    ...(ev.usable ? { samples: ev.samples, stepFt: ev.stepFt, depthRangeFt: [r.curve[0]?.depthFt, r.curve.at(-1)?.depthFt], range: { min: Math.min(...vals), max: Math.max(...vals) } } : { note: "Not usable: no values were recorded. Do not interpret this curve." }),
    validation: ev.validation, flags: FLAGS }), evidence: [id] };
}

/** A TIFF or PDF log image from the log library, identified by its SHA-256; its provenance is recorded with the evidence. */
/** Images already acquired in this investigation (acquire_well_logs keeps them in the context cache by SHA-256). */
type AcquiredImage = { name: string; format: LibraryLogFile["format"]; bytes: Uint8Array; provenance: string; api10: string | null; catalogId: string | null; sourceKind?: string };

async function runLibrary(i: Input, sha: string, ctx: ToolContext) {
  if (!/^[0-9a-f]{64}$/.test(sha)) return err("file_sha256 must be a 64-character hexadecimal SHA-256.");
  const held = (ctx.cache as { acquiredImages?: Map<string, AcquiredImage> }).acquiredImages?.get(sha);
  const lib = ctx.adapters.logLibrary;
  if (!held && !lib) return err("The log library is not configured for this investigation, and no image with that SHA-256 was acquired in it.");
  let got: { file: LibraryLogFile; bytes: Uint8Array };
  if (held) got = { file: { sha256: sha, name: held.name, format: held.format, bytes: held.bytes.length, api10: held.api10, catalogId: held.catalogId, sourceKind: held.sourceKind ?? "acquired_in_investigation", provenance: held.provenance }, bytes: held.bytes };
  else try { got = await lib!.read(sha); } catch (e) { return err(`Log-library read failed: ${e instanceof Error ? e.message : String(e)}. This is a source failure, not evidence about the log.`); }
  const { file, bytes } = got;
  if (createHash("sha256").update(bytes).digest("hex") !== sha) return err(`The bytes returned for ${sha} do not match that SHA-256; the file is not used.`);
  if (file.format === "las") return err(`${file.name} is a LAS file (a digital log); it needs no digitizing — read it with the LAS tools.`);
  let scale: ScaleInput | null = null;
  if (i.scale_source === "evidence") { const s = scaleFromEvidence(ctx, i); if (typeof s === "string") return err(s); scale = s; }
  const window = i.depth_base_ft > i.depth_top_ft && i.depth_base_ft > 0 ? { topFt: i.depth_top_ft, baseFt: i.depth_base_ft } : null;
  const page = i.page || 1;
  const ocr = await ocrFactory();
  let r: Digitized;
  try { r = await digitizeScanBytes(bytes, { page, track: i.track, trackSpan: i.track_span, mnemonic: i.curve, unit: i.unit, scale, depthWindow: window, ocr, vision: visionFor(ctx) }); }
  catch (e) { return err(`Digitization of ${file.name} failed: ${e instanceof Error ? e.message : String(e)}`); }
  finally { await ocr.terminate?.(); }
  const ev = r.evidence;
  const libraryFile = { sha256: file.sha256, name: file.name, format: file.format, bytes: file.bytes, api10: file.api10, catalogId: file.catalogId, sourceKind: file.sourceKind, provenance: file.provenance };
  const evidence: DigitizedCurveEvidence = { scan: { id: file.catalogId ?? file.name, source: `Log library (${file.sourceKind}): ${file.provenance}`, sha256: sha, page }, curves: ev.curves, depthCalibration: ev.depthCalibration, samples: ev.samples, stepFt: ev.stepFt, confidence: ev.confidence, qc: ev.qc, usable: ev.usable, validation: ev.validation, ...(ev.lasText ? { lasText: ev.lasText } : {}) };
  const data = { ...evidence, ...common(r), libraryFile };
  const failed = ev.qc.filter(q => !q.passed && ev.blockingChecks.includes(q.check));
  const sec = r.section, subject = file.api10 ? `API ${file.api10}` : file.name;
  const e = ctx.ledger.addEvidence({ tool: "digitize_scanned_log", kind: "calculated", units: unitsOf(i.unit),
    summary: `${ev.usable ? "Digitized" : "Unusable digitization of"} ${i.curve.toUpperCase()} from log image ${file.name}${file.api10 ? ` (API ${file.api10})` : ""}, page ${page}, track ${i.track}${i.track_span > 1 ? `–${i.track + i.track_span - 1}` : ""}; confidence ${ev.confidence}${failed.length ? `; failed: ${failed.map(f => f.check).join(", ")}` : ""}`,
    source: { label: `Log image ${file.name} from the log library (${file.sourceKind}), digitized from the raster image by MineralFlow`, sha256: sha, locator: `page ${page}${sec ? `, section ${sec.index}` : ""}, track ${i.track}` },
    scope: { level: "well", subject }, data, derivedFrom: scale && i.scale_evidence ? [i.scale_evidence] : undefined });
  return reply(e.id, r, data, { image: r.image, libraryFile: { name: file.name, sha256: sha, sourceKind: file.sourceKind } });
}

export const RASTER_TOOLS: readonly ToolDef[] = [digitizeScannedLog];
