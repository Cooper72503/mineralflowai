import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { PDFDocument } from "pdf-lib";
import { Ledger } from "../ledger";
import { RASTER_TOOLS, _setOcrFactory } from "../tools-raster";
import { tesseractEngine, type OcrEngine } from "../../geology/ingest/raster-log";
import { syntheticLog } from "../../geology/ingest/__tests__/raster-log-synthetic";
import type { BrainAdapters, ToolContext } from "../tool-kit";
import type { UsgsLogRow } from "../../geology/discovery/usgs-logs";
import type { DigitizedCurveEvidence } from "../contracts";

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
const base = { scan_id: "0830999", page: 1, track: 1, track_span: 1, curve: "GR", unit: "GAPI", depth_top_ft: 0, depth_base_ft: 0, scale_source: "read_on_log", scale_left: 0, scale_right: 0, scale_type: "linear", scale_evidence: "", scale_quote: "" };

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

  it("refuses an unknown scan", async () => {
    const out = await run({ ...base, scan_id: "nope" }, ctx());
    expect(out.isError).toBe(true);
  });
});
