import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { clearRulings, curveFamily, namedFamily, namesRatio, depthMap, digitizeImage, digitizeScanBytes, digitizeTiff, fitDepth, gridKind, lasText, otsu, tesseractEngine, RASTER_VALIDATION, type OcrEngine } from "../raster-log";
import { parseLas } from "../las";
import { bilevelTiff, syntheticLog } from "./raster-log-synthetic";

describe("raster-log pure parts", () => {
  it("fits depth robustly and ignores misread labels", () => {
    const pts = [100, 200, 300, 400, 500].map((y, i) => ({ y, v: 4000 + 100 * i }));
    pts.push({ y: 350, v: 9300 }); // OCR misread
    const f = fitDepth(pts, 5)!;
    expect(f.inliers).toHaveLength(5);
    expect(f.b).toBeCloseTo(1, 9);
    expect(f.a).toBeCloseTo(3900, 6);
    expect(f.rmsFt).toBeLessThan(1e-9);
  });

  it("uses piecewise depth only when it predicts tie points better than a straight line", () => {
    // Paper stretched 4% below row 3000: one straight line misplaces depths by several feet.
    const yOf = (d: number) => (d <= 4300 ? (d - 4000) * 10 : 3000 + (d - 4300) * 10.4);
    const ties = Array.from({ length: 13 }, (_, i) => 4000 + i * 50).map(v => ({ y: yOf(v), v }));
    const line = fitDepth(ties, 50)!;
    const m = depthMap(line, ties);
    expect(m.piecewise).toBe(true);
    expect(m.residualFt).toBeLessThan(0.4); // leave-one-out: only the knee point is mispredicted (by 1 ft)
    for (const d of [4025, 4310, 4555]) { expect(Math.abs(m.at(yOf(d)) - d)).toBeLessThan(0.05); expect(Math.abs(m.yAt(d) - yOf(d))).toBeLessThan(0.5); }
    // A straight scan with reading noise keeps the line.
    const noisy = Array.from({ length: 13 }, (_, i) => ({ y: i * 500 + (i % 2 ? 3 : -3), v: 4000 + i * 50 }));
    const m2 = depthMap(fitDepth(noisy, 50)!, noisy);
    expect(m2.piecewise).toBe(false);
  });

  it("clears box borders and grid lines from a header crop but keeps digits", () => {
    const W = 200, H = 60, g = { width: W, height: H, data: new Uint8Array(W * H).fill(255) };
    for (let x = 0; x < W; x++) { g.data[5 * W + x] = 0; g.data[50 * W + x] = 0; }            // box top and bottom
    for (let y = 5; y <= 50; y++) g.data[y * W + 10] = 0;                                      // box side (45 px)
    for (let y = 20; y < 34; y++) { g.data[y * W + 14] = 0; g.data[y * W + 22] = 0; }          // a "0" beside it (14 px)
    clearRulings(g, 128, 200);
    expect(g.data[5 * W + 100]).toBe(255); expect(g.data[30 * W + 10]).toBe(255);
    expect(g.data[25 * W + 14]).toBe(0); expect(g.data[25 * W + 22]).toBe(0);
  });

  it("does not take a ratio curve's name for a resistivity curve (validation finding)", () => {
    expect(namedFamily("RXO/RT")).toBe("other");
    expect(namedFamily("RxoRt")).toBe("other");
    expect(namedFamily("DT (usec/ft)")).toBe("sonic");
    expect(namedFamily("DT us/ft")).toBe("sonic");
    expect(namedFamily("Sonic Int")).toBe("sonic");
    expect(namedFamily("ILD")).toBe("resistivity");
    expect(namedFamily("Gamma Ray (GAPI)")).toBe("gamma_ray");
    expect(namesRatio("RXO/RT")).toBe(true); expect(namesRatio("RxoRt")).toBe(true); expect(namesRatio("Rxo / Rt")).toBe(true);
    expect(namesRatio("Gamma Ray (GAPI)")).toBe(false); expect(namesRatio("DT us/ft")).toBe(false); expect(namesRatio("RXO")).toBe(false);
  });

  it("classifies the neutron porosity mnemonics NPOR, CNPOR and TNPH as neutron (hybrid Kansas run finding)", () => {
    expect(curveFamily("NPOR", "pu")).toBe("neutron"); expect(curveFamily("CNPOR", "%")).toBe("neutron"); expect(curveFamily("TNPH", "v/v")).toBe("neutron");
  });

  it("names DELTA-T and DELTA TIME as sonic, as consecutive words; DELTA alone (DELTA RHO) is not (hybrid Kansas run finding)", () => {
    expect(namedFamily("DELTA-T")).toBe("sonic"); expect(namedFamily("DELTA TIME")).toBe("sonic"); expect(namedFamily("Delta Time (usec/ft)")).toBe("sonic");
    expect(namedFamily("DELTA RHO")).toBe("other"); expect(namedFamily("TIME DELTA")).toBe("other");
    expect(curveFamily("DELTA-T", "")).toBe("sonic"); expect(curveFamily("DELTA TIME", "")).toBe("sonic"); expect(curveFamily("DELTA RHO", "g/cc")).not.toBe("sonic");
  });

  it("tells a uniform grid from a logarithmic one", () => {
    const lin = Array.from({ length: 9 }, (_, k) => 100 + (k + 1) * 50);
    expect(gridKind(lin, 100, 600).kind).toBe("linear");
    const log: number[] = []; for (let d = 0; d < 2; d++) for (let k = 2; k <= 10; k++) log.push(100 + 250 * (d + Math.log10(k)));
    expect(gridKind(log.filter(x => x < 599), 100, 600).kind).toBe("log");
  });

  it("writes LAS 2.0 that the LAS reader accepts", () => {
    const t = lasText({ well: "scan 1", source: "test", mnemonic: "GR", unit: "GAPI", step: 0.5, rows: [{ d: 100, v: 50 }, { d: 100.5, v: null }, { d: 101, v: 60 }], notes: ["digitized"] });
    const las = parseLas(t);
    expect(las.errors).toEqual([]);
    expect(las.curves.map(c => c.mnemonic)).toEqual(["DEPT", "GR"]);
    expect(las.rows[1][1]).toBeNaN();
  });

  it("classifies curve families", () => {
    expect(curveFamily("GR", "GAPI")).toBe("gamma_ray");
    expect(curveFamily("DT", "us/ft")).toBe("sonic");
    expect(curveFamily("NEUT", "cps")).toBe("neutron");
    expect(curveFamily("ILD", "ohm-m")).toBe("resistivity");
  });

  it("finds a threshold between paper and ink", () => {
    const s = syntheticLog({ base: 4100 });
    const t = otsu(s.image);
    expect(t).toBeGreaterThan(80); expect(t).toBeLessThan(220);
  });
});

describe("digitizing a synthetic scanned log (real OCR)", () => {
  let ocr: OcrEngine;
  beforeAll(async () => {
    const cache = process.env.OCR_CACHE_PATH ?? path.join(os.tmpdir(), "mineralflow-ocr-cache");
    mkdirSync(cache, { recursive: true }); process.env.OCR_CACHE_PATH = cache;
    ocr = await tesseractEngine();
  }, 120_000);
  afterAll(async () => { await ocr?.terminate?.(); });

  const log = syntheticLog({ dpi: 150, top: 4000, base: 4600, noise: 20 });
  const err = (curve: { depthFt: number; value: number | null }[], f: (d: number) => number) => { const e = curve.filter(c => c.value !== null).map(c => Math.abs(c.value! - f(c.depthFt))); return { mae: e.reduce((a, b) => a + b, 0) / e.length, max: Math.max(...e), n: e.length }; };

  it("calibrates depth from turned depth numbers, reads the scale, traces gamma ray — and stays unusable until validated", async () => {
    const r = await digitizeImage(log.image, { track: 1, mnemonic: "GR", unit: "GAPI", dpi: log.dpi, ocr });
    const qc = Object.fromEntries(r.evidence.qc.map(q => [q.check, q.passed]));
    expect(qc).toMatchObject({ log_body_found: true, depth_labels_read: true, depth_labels_monotonic: true, depth_fit_residual: true, grid_depth_agreement: true, track_found: true, scale_read: true, scale_grid_agreement: true, curve_traced: true, curve_continuity: true, single_curve_in_track: true });
    expect(r.evidence.depthCalibration.residualFt).toBeLessThan(0.5);
    expect(r.evidence.curves[0].scale).toEqual({ left: 0, right: 150, log: false });
    const e = err(r.curve, log.gr);
    expect(e.n).toBeGreaterThan(1000);
    expect(e.mae).toBeLessThan(1.5);
    // Not validated against real scans → blocked, with no LAS.
    if (!RASTER_VALIDATION.passed.gamma_ray) { expect(r.evidence.usable).toBe(false); expect(r.evidence.lasText).toBeUndefined(); expect(r.evidence.qc.filter(q => !q.passed).map(q => q.check)).toEqual(["extractor_validated"]); }
  }, 120_000);

  it("reads a scale spanning two tracks and maps a right-to-left sonic scale", async () => {
    const r = await digitizeImage(log.image, { track: 2, trackSpan: 2, mnemonic: "DT", unit: "us/ft", dpi: log.dpi, ocr });
    expect(r.evidence.curves[0].scale).toEqual({ left: 140, right: 40, log: false });
    const e = err(r.curve, log.dt);
    expect(e.mae).toBeLessThan(0.6);
  }, 120_000);

  it("refuses a track that holds two curves", async () => {
    const two = syntheticLog({ dpi: 150, top: 4000, base: 4500, second: true });
    const r = await digitizeImage(two.image, { track: 1, mnemonic: "GR", unit: "GAPI", dpi: two.dpi, ocr, scale: { left: 0, right: 150, log: false, source: "test evidence", confidence: null } });
    expect(r.evidence.qc.find(q => q.check === "single_curve_in_track")?.passed).toBe(false);
    expect(r.evidence.usable).toBe(false);
  }, 120_000);

  it("digitizes a bilevel TIFF scan, re-reading the log section at full resolution when the page is too big", async () => {
    const hi = syntheticLog({ dpi: 300, top: 4000, base: 4600, noise: 20 });
    const tif = bilevelTiff(hi.image, 300, { padRows: 20_000 });
    // Whole page fits: one pass at full resolution.
    const one = await digitizeScanBytes(tif, { page: 1, track: 1, mnemonic: "GR", unit: "GAPI", ocr });
    expect(one.image).toMatchObject({ format: "tiff", page: 0, pages: 1, factor: 1, dpi: 300 });
    const qc1 = Object.fromEntries(one.evidence.qc.map(q => [q.check, q.passed]));
    expect(qc1).toMatchObject({ depth_labels_read: true, depth_fit_residual: true, scale_read: true, curve_traced: true, single_curve_in_track: true });
    expect(err(one.curve, hi.gr).mae).toBeLessThan(1.5);
    // Page over the pixel budget: overview at 1/2, then the section alone at 1/1.
    const two = await digitizeTiff(tif, { track: 1, mnemonic: "GR", unit: "GAPI", ocr, maxPixels: 30e6 });
    expect(two.image.factor).toBe(1);
    expect(two.image.rows![1] - two.image.rows![0]).toBeLessThan(hi.image.height + 100);
    expect(two.evidence.qc.find(q => q.check === "resolution_windowing")?.detail).toMatch(/overview at 1\/2/);
    expect(two.evidence.curves[0].scale).toEqual({ left: 0, right: 150, log: false });
    expect(err(two.curve, hi.gr).mae).toBeLessThan(1.5);
  }, 300_000);

  it("refuses a scale printed for a ratio curve (RXO/RT) as the requested curve's scale (hybrid Kansas run finding)", async () => {
    const ratio = syntheticLog({ dpi: 150, top: 4000, base: 4600, noise: 15, grName: "RESISTIVITY RATIO", grInline: "RXO/RT" });
    const r = await digitizeImage(ratio.image, { track: 1, mnemonic: "GR", unit: "GAPI", dpi: ratio.dpi, ocr });
    const q = r.evidence.qc.find(c => c.check === "scale_box_names_curve");
    expect(q?.passed).toBe(false);
    expect(q?.detail).toMatch(/a ratio of two curves/);
    expect(r.evidence.blockingChecks).toContain("scale_box_names_curve");
  }, 120_000);

  it("reports the missing track rather than guessing", async () => {
    const r = await digitizeImage(log.image, { track: 5, mnemonic: "GR", unit: "GAPI", dpi: log.dpi, ocr });
    expect(r.evidence.qc.find(q => q.check === "track_found")?.passed).toBe(false);
    expect(r.curve).toEqual([]);
  }, 120_000);
});
