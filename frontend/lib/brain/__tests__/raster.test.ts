import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { PDFDocument } from "pdf-lib";
import { Ledger } from "../ledger";
import { RASTER_TOOLS, _setOcrFactory } from "../tools-raster";
import { tesseractEngine, type OcrEngine } from "../../geology/ingest/raster-log";
import { bilevelTiff, syntheticLog } from "../../geology/ingest/__tests__/raster-log-synthetic";
import { createHash } from "node:crypto";
import type { BrainAdapters, LibraryLogFile, ToolContext } from "../tool-kit";
import type { UsgsLogRow } from "../../geology/discovery/usgs-logs";
import type { DigitizedCurveEvidence } from "../contracts";
import { KNOWN_PRICES, newBudget } from "../inference/budget";
import { PROMPT_VERSION } from "../../geology/ingest/log-vision/protocol";
import type { LogVisionModel } from "../../geology/ingest/log-vision/types";

async function scanPdf() {
  const s = syntheticLog({ dpi: 150, top: 4000, base: 4600, noise: 15 });
  const c = createCanvas(s.image.width, s.image.height), g = c.getContext("2d"), id = g.createImageData(s.image.width, s.image.height);
  for (let i = 0; i < s.image.data.length; i++) { id.data[i * 4] = id.data[i * 4 + 1] = id.data[i * 4 + 2] = s.image.data[i]; id.data[i * 4 + 3] = 255; }
  g.putImageData(id, 0, 0);
  const doc = await PDFDocument.create(), img = await doc.embedJpg(Buffer.from(await c.encode("jpeg", 90)));
  const w = (s.image.width / 150) * 72, h = (s.image.height / 150) * 72;
  doc.addPage([w, h]).drawImage(img, { x: 0, y: 0, width: w, height: h });
  return { bytes: await doc.save(), s };
}

const row: UsgsLogRow = { scanId: "0830999", county: "Gaines", wellName: "Test #1", owner: "Test", recorded: "1956", category: "Nuclear", type: "Gamma Ray Neutron", topFt: 4000, bottomFt: 4600, totalDepthFt: 4600, kbFt: null, section: null, block: null, survey: null, location: "", archive: "A", row: 2 };
const tool = RASTER_TOOLS.find(t => t.spec.name === "digitize_scanned_log")!;
const run = (input: Record<string, unknown>, ctx: ToolContext) => tool.run(input as never, ctx);
const base = { scan_id: "0830999", file_sha256: "", page: 1, track: 1, track_span: 1, curve: "GR", unit: "GAPI", depth_top_ft: 0, depth_base_ft: 0, scale_source: "read_on_log", scale_left: 0, scale_right: 0, scale_type: "linear", scale_evidence: "", scale_quote: "" };

describe("digitize_scanned_log", () => {
  let ocr: OcrEngine; let pdf: Uint8Array;
  beforeAll(async () => {
    const cache = process.env.OCR_CACHE_PATH ?? path.join(os.tmpdir(), "mineralflow-ocr-cache");
    mkdirSync(cache, { recursive: true }); process.env.OCR_CACHE_PATH = cache;
    ocr = await tesseractEngine();
    _setOcrFactory(async () => ({ recognize: (p, m) => ocr.recognize(p, m) }));
    pdf = (await scanPdf()).bytes;
  }, 120_000);
  afterAll(async () => { await ocr?.terminate?.(); });
  const ctx = (): ToolContext => ({ ledger: new Ledger(() => "2026-11-30T00:00:00Z"), adapters: { usgsIndex: async () => ({ rows: [row], sha256: "x" }), scannedLog: async () => ({ bytes: pdf, sha256: "abc", name: "0830999.pdf" }) } as unknown as BrainAdapters, question: "q", wells: new Map(), cache: {} });

  it("records a calculated DigitizedCurveEvidence with QC, and no values while the extractor is unvalidated", async () => {
    const c = ctx();
    const out = await run(base, c);
    expect(out.isError).toBeFalsy();
    const e = c.ledger.evidence.get(out.evidence[0])!;
    expect(e.kind).toBe("calculated");
    const d = e.data as DigitizedCurveEvidence & { flags: string[]; curve?: unknown };
    expect(d.scan).toMatchObject({ id: "0830999", sha256: "abc", page: 1 });
    expect(d.curves[0]).toMatchObject({ mnemonic: "GR", unit: "GAPI", track: 1, scale: { left: 0, right: 150, log: false } });
    expect(d.depthCalibration.residualFt).toBeLessThan(1);
    expect(d.flags.join(" ")).toMatch(/raster image/);
    const failed = d.qc.filter(q => !q.passed).map(q => q.check);
    expect(failed).toEqual(d.usable ? [] : ["extractor_validated"]);
    if (!d.usable) { expect(d.curve).toBeUndefined(); expect(d.lasText).toBeUndefined(); expect(JSON.parse(out.content).note).toMatch(/Do not interpret/); }
  }, 120_000);

  it("accepts a scale only when quoted verbatim from ledger evidence", async () => {
    const c = ctx();
    const hdr = c.ledger.addEvidence({ tool: "retrieve_log_header", kind: "record", summary: "h", source: { label: "header OCR" }, scope: { level: "well", subject: "Test #1" }, units: {}, data: { ocrText: "GAMMA RAY API UNITS 0 150 ..." } });
    const bad = await run({ ...base, scale_source: "evidence", scale_left: 0, scale_right: 200, scale_evidence: hdr.id, scale_quote: "API UNITS 0 200" }, c);
    expect(bad.isError).toBe(true);
    const wrongNums = await run({ ...base, scale_source: "evidence", scale_left: 0, scale_right: 200, scale_evidence: hdr.id, scale_quote: "API UNITS 0 150" }, c);
    expect(wrongNums.content).toMatch(/does not state both scale ends/);
    const ok = await run({ ...base, scale_source: "evidence", scale_left: 0, scale_right: 150, scale_evidence: hdr.id, scale_quote: "api units 0 150" }, c);
    expect(ok.isError).toBeFalsy();
    const e = c.ledger.evidence.get(ok.evidence[0])!;
    expect(e.derivedFrom).toEqual([hdr.id]);
    expect((e.data as DigitizedCurveEvidence).qc.find(q => q.check === "scale_read")).toMatchObject({ passed: true });
  }, 120_000);

  it("digitizes a TIFF from the log library and records the file's provenance and SHA-256", async () => {
    const s = syntheticLog({ dpi: 300, top: 4000, base: 4600, noise: 15 });
    const tif = bilevelTiff(s.image, 300), sha = createHash("sha256").update(tif).digest("hex");
    const file: LibraryLogFile = { sha256: sha, name: "4216537711_GR.tif", format: "tiff", bytes: tif.length, api10: "4216537711", catalogId: "cat-1", sourceKind: "trrc_imaged_records_manual", provenance: "Retrieved by hand from TRRC imaged records on 2026-12-02 (test)" };
    const reads: string[] = [];
    const c = ctx();
    c.adapters.logLibrary = { find: async () => [file], read: async h => { reads.push(h); return { file, bytes: tif }; } };
    const out = await run({ ...base, scan_id: "", file_sha256: sha.toUpperCase() }, c);
    expect(out.isError).toBeFalsy();
    expect(reads).toEqual([sha]);
    const e = c.ledger.evidence.get(out.evidence[0])!;
    const d = e.data as DigitizedCurveEvidence & { libraryFile: LibraryLogFile; image: { format: string; page: number } };
    expect(d.scan).toEqual({ id: "cat-1", source: "Log library (trrc_imaged_records_manual): Retrieved by hand from TRRC imaged records on 2026-12-02 (test)", sha256: sha, page: 1 });
    expect(d.libraryFile).toEqual(file);
    expect(d.image).toMatchObject({ format: "tiff", page: 0 });
    expect(e.source.sha256).toBe(sha);
    expect(e.scope.subject).toBe("API 4216537711");
    expect(d.curves[0].scale).toEqual({ left: 0, right: 150, log: false });
    expect(d.qc.filter(q => !q.passed).map(q => q.check)).toEqual(d.usable ? [] : ["extractor_validated"]);
    // An image acquired earlier in the investigation (context cache) is used without the library.
    const c2 = ctx();
    (c2.cache as Record<string, unknown>).acquiredImages = new Map([[sha, { name: file.name, format: "tiff", bytes: tif, provenance: "acquired (test)", api10: "4216537711", catalogId: "cat-1" }]]);
    const out2 = await run({ ...base, scan_id: "", file_sha256: sha }, c2);
    expect(out2.isError).toBeFalsy();
    expect((c2.ledger.evidence.get(out2.evidence[0])!.data as DigitizedCurveEvidence).scan).toMatchObject({ sha256: sha, source: "Log library (acquired_in_investigation): acquired (test)" });
  }, 120_000);

  it("requires exactly one of scan_id and file_sha256, and checks the library bytes", async () => {
    expect((await run({ ...base, scan_id: "", file_sha256: "" }, ctx())).content).toMatch(/exactly one/);
    expect((await run({ ...base, file_sha256: "a".repeat(64) }, ctx())).content).toMatch(/exactly one/);
    const c = ctx();
    expect((await run({ ...base, scan_id: "", file_sha256: "a".repeat(64) }, c)).content).toMatch(/log library is not configured/);
    const las: LibraryLogFile = { sha256: "", name: "x.las", format: "las", bytes: 3, api10: null, catalogId: null, sourceKind: "kgs", provenance: "p" };
    const bytes = new Uint8Array([1, 2, 3]), sha = createHash("sha256").update(bytes).digest("hex");
    c.adapters.logLibrary = { find: async () => [], read: async () => ({ file: { ...las, sha256: sha }, bytes }) };
    expect((await run({ ...base, scan_id: "", file_sha256: sha }, c)).content).toMatch(/LAS file/);
    expect((await run({ ...base, scan_id: "", file_sha256: "b".repeat(64) }, c)).content).toMatch(/do not match/);
  });

  it("asks a configured vision model for the layout, records it in the evidence and charges the investigation's budget", async () => {
    const budget = newBudget(5), shown: string[][] = [];
    const model: LogVisionModel = { provider: "anthropic", id: "claude-opus-5-5", async propose(images) { shown.push(images.map(i => i.id)); return { json: { tracks: [], depth_column: [], depth_numbers: [], curves: [], shared_tracks: [], sections: [], changes: [], notes: "" }, usage: { inputTokens: 10_000, outputTokens: 2_000, cachedInputTokens: 0 }, model: "claude-opus-5-5", stop: "end" }; } };
    const c = ctx();
    c.adapters.logVision = { model, prices: KNOWN_PRICES["anthropic/claude-opus-5-5"], budget };
    const out = await run({ ...base, track: 0 }, c);
    expect(out.isError).toBeFalsy();
    expect(shown).toEqual([["scale_box", "body", "overview"]]);
    expect(budget.calls).toEqual([{ costUsd: 0.08, kind: "vision" }]);
    const d = c.ledger.evidence.get(out.evidence[0])!.data as DigitizedCurveEvidence & { visualMetadata: { outcome: string; modelId: string; promptVersion: string; costUsd: number; rules: { rule: string; passed: boolean }[] } };
    expect(d.visualMetadata).toMatchObject({ outcome: "refused", modelId: "claude-opus-5-5", promptVersion: PROMPT_VERSION, costUsd: 0.08 });
    expect(d.visualMetadata.rules.find(r => r.rule === "H4")?.passed).toBe(false);
    expect(d.usable).toBe(false);
    expect(JSON.parse(out.content).visualMetadata).toMatchObject({ outcome: "refused", model: "anthropic/claude-opus-5-5" });
    // The same scan again in this investigation: the proposal is reused, not paid for twice.
    await run({ ...base, track: 0 }, c);
    expect(shown).toHaveLength(1);
    expect(budget.calls).toHaveLength(1);
    // Scale supplied from evidence: the model is not asked.
    const hdr = c.ledger.addEvidence({ tool: "retrieve_log_header", kind: "record", summary: "h", source: { label: "header OCR" }, scope: { level: "well", subject: "Test #1" }, units: {}, data: { ocrText: "GAMMA RAY API UNITS 0 150" } });
    const ev = await run({ ...base, scale_source: "evidence", scale_left: 0, scale_right: 150, scale_evidence: hdr.id, scale_quote: "API UNITS 0 150" }, c);
    expect((c.ledger.evidence.get(ev.evidence[0])!.data as { visualMetadata: unknown }).visualMetadata).toBeNull();
    expect(shown).toHaveLength(1);
  }, 180_000);

  it("refuses an unknown scan", async () => {
    const out = await run({ ...base, scan_id: "nope" }, ctx());
    expect(out.isError).toBe(true);
  });
});
