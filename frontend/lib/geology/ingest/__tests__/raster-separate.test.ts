/**
 * Separating curves that share a track (rule H5, addendum v2 of docs/validation/raster-log-hybrid-protocol-2026-12-02.md):
 * the legend measurement, the colour words, the style classes and the connected pieces on hand-drawn pixels; then a
 * synthetic shared track 1 read end to end with a stand-in model (real OCR), separated by line style or by colour, and
 * refused when the legend contradicts the proposal or nothing separates the curves.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { classifyRow, colourWord, connectPieces, keepsPiece, legendBelow, SEP, styleClass, textLineBottom, type LegendSample, type Run } from "../raster-separate";
import { digitizeImage, digitizeTiff, tesseractEngine, type OcrEngine } from "../raster-log";
import { hueCode, hueDeg, type GrayImage } from "../raster-log-image";
import { decodeTiffGray } from "../tiff";
import type { PreparedImage } from "../log-vision/prepare";
import { visionHook } from "../log-vision/hybrid";
import type { LogVisionModel } from "../log-vision/types";
import { KNOWN_PRICES, newBudget } from "../../../brain/inference/budget";
import { bilevelTiff, rgbTiff, syntheticLog, type SharedTrack1, type SyntheticLog } from "./raster-log-synthetic";

// ── hand-drawn pixels ─────────────────────────────────────────────────────

const W = 400;
const page = (H: number): GrayImage => ({ width: W, height: H, data: new Uint8Array(W * H).fill(255) });
/** Ink rows y0..y1 (inclusive) from x0 to x1, solid or with a [dash, gap] pattern. */
const band = (g: GrayImage, y0: number, y1: number, x0: number, x1: number, dash?: [number, number]) => {
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (!dash || (x - x0) % (dash[0] + dash[1]) < dash[0]) g.data[y * W + x] = 0;
};
/** Text-like ink: glyph blocks of uneven widths and spacing over rows y0..y1. */
const glyphs = (g: GrayImage, y0: number, y1: number) => {
  const ws = [9, 4, 12, 7, 3, 10, 6, 11, 5, 8], gaps = [3, 7, 2, 9, 4, 3, 12, 2, 6, 5];
  for (let x = 20, i = 0; x < W - 20; i++) { band(g, y0, y1, x, Math.min(W - 21, x + ws[i % 10] - 1)); x += ws[i % 10] + gaps[(i * 3) % 10]; }
};

describe("colour plane", () => {
  it("codes a pixel's hue in 2° steps, and gray or weakly coloured pixels as none", () => {
    expect(hueDeg(hueCode(224, 0, 0))).toBe(0);
    expect(hueDeg(hueCode(0, 176, 0))).toBe(120);
    expect(hueDeg(hueCode(0, 0, 255))).toBe(240);
    expect(hueCode(0, 0, 0)).toBe(0);
    expect(hueCode(128, 128, 128)).toBe(0);
    expect(hueCode(150, 120, 110)).toBe(0); // chroma under CHROMA_MIN
  });

  it("decodes a hue plane from an RGB TIFF only when asked, block by block when reduced; a bilevel page has none", () => {
    const w = 8, h = 4, rgba = new Uint8ClampedArray(w * h * 4).fill(255);
    const put = (x: number, y: number, r: number, g: number, b: number) => rgba.set([r, g, b, 255], (y * w + x) * 4);
    for (let y = 0; y < h; y++) { put(0, y, 224, 0, 0); put(1, y, 224, 0, 0); put(2, y, 0, 0, 0); put(3, y, 0, 0, 0); put(4, y, 0, 176, 0); put(5, y, 0, 176, 0); }
    const tif = rgbTiff(rgba, w, h, 100);
    expect(decodeTiffGray(tif).hue).toBeUndefined();
    const c = decodeTiffGray(tif, { colour: true });
    expect(hueDeg(c.hue![0])).toBe(0); expect(c.hue![2]).toBe(0); expect(hueDeg(c.hue![4])).toBe(120); expect(c.hue![7]).toBe(0);
    const half = decodeTiffGray(tif, { colour: true, factor: 2 });
    expect(half.width).toBe(4);
    expect(hueDeg(half.hue![0])).toBe(0); expect(half.hue![1]).toBe(0); expect(hueDeg(half.hue![2])).toBe(120); expect(half.hue![3]).toBe(0);
    const g = page(8); band(g, 2, 3, 10, 200);
    expect(decodeTiffGray(bilevelTiff(g, 100), { colour: true }).hue).toBeUndefined();
  });
});

describe("legend measurement", () => {
  it("classifies a scale-box row as a solid line, a broken line (dash and gap), text, or blank", () => {
    const g = page(40);
    band(g, 2, 2, 0, W - 1);
    band(g, 5, 5, 0, W - 1, [12, 8]);
    glyphs(g, 8, 8);
    band(g, 11, 30, 200, 202); // a frame ruling crossing the rows: specks, not ink
    expect(classifyRow(g, 128, 2, 12, 387)).toMatchObject({ kind: "solid" });
    expect(classifyRow(g, 128, 5, 12, 387)).toMatchObject({ kind: "broken", dash: 12, gap: 8 });
    expect(classifyRow(g, 128, 8, 12, 387)).toMatchObject({ kind: "text" });
    expect(classifyRow(g, 128, 15, 12, 387)).toMatchObject({ kind: "blank" });
    expect(classifyRow(g, 128, 35, 12, 387)).toMatchObject({ kind: "blank" });
  });

  it("finds the name's printed line from the pixels and the legend line below it as a pen band with blurred edges", () => {
    const g = page(80);
    glyphs(g, 10, 22);
    band(g, 30, 30, 40, 300); // a partial edge row of the pen line
    band(g, 31, 33, 0, W - 1);
    band(g, 34, 34, 100, 250);
    glyphs(g, 50, 62);
    expect(textLineBottom(g, 128, 150, 0, W, 16)).toBe(22);
    expect(textLineBottom(g, 128, 150, 0, W, 26)).toBeNull(); // a blank row is no name
    const l = legendBelow(g, 128, 150, 0, W, 22);
    expect(l.sample).toMatchObject({ kind: "solid", y0: 30, y1: 35, dashPx: null });
    // Text first: no legend.
    expect(legendBelow(g, 128, 150, 0, W, 40).sample).toBeNull();
    expect(legendBelow(g, 128, 150, 0, W, 40).detail).toMatch(/text at row 50/);
  });

  it("reads a dashed legend's dash and gap, and a name line touching its legend line", () => {
    const g = page(60);
    glyphs(g, 10, 20);
    band(g, 21, 22, 0, W - 1, [14, 10]); // no blank row between the name and its legend
    expect(textLineBottom(g, 128, 150, 0, W, 15)).toBe(20);
    expect(legendBelow(g, 128, 150, 0, W, 20).sample).toMatchObject({ kind: "broken", dashPx: 14, gapPx: 10, y0: 21, y1: 23 });
  });

  it("refuses a band thicker than a pen line, or one holding both solid and broken rows", () => {
    const thick = page(60);
    band(thick, 20, 20 + Math.round(SEP.legendMaxIn * 150) + 2, 0, W - 1);
    expect(legendBelow(thick, 128, 150, 0, W, 10).sample).toBeNull();
    const both = page(60);
    band(both, 20, 20, 0, W - 1); band(both, 21, 21, 0, W - 1, [12, 8]);
    expect(legendBelow(both, 128, 150, 0, W, 10).detail).toMatch(/both solid and broken rows/);
  });

  it("reads one colour named by the model as a hue, black as no hue, and anything else as none", () => {
    expect(colourWord("green")).toBe(120);
    expect(colourWord("Red")).toBe(0);
    expect(colourWord("dark blue")).toBe(225);
    expect(colourWord("black")).toBeNull();
    expect(colourWord("")).toBeUndefined();
    expect(colourWord(null)).toBeUndefined();
    expect(colourWord("red and blue")).toBeUndefined();
  });
});

describe("style classes and connected pieces", () => {
  const L = (kind: "solid" | "broken", dash: number | null = null, gap: number | null = null): LegendSample =>
    ({ y0: 0, y1: 1, xa: 0, xb: 100, kind, dashPx: dash, gapPx: gap, colour: { kind: "none", hue: null, colouredFrac: 0 }, detail: "" });

  it("separates a solid curve from broken ones, and broken styles only when their dashes differ enough", () => {
    expect(styleClass(L("solid"), [L("solid")], 300)).toMatchObject({ refused: expect.stringMatching(/also have a solid legend line/) });
    expect(styleClass(L("solid"), [L("broken", 14, 10), L("broken", 8, 4)], 300)).toEqual({ style: { kind: "solid", minLenPx: 90 } });
    expect(styleClass(L("solid"), [L("broken", 30, 10)], 300)).toEqual({ style: { kind: "solid", minLenPx: 120 } });
    expect(styleClass(L("broken", 14, 10), [L("broken", 12, 6)], 300)).toMatchObject({ refused: expect.stringMatching(/within a factor 1.5/) });
    const mid = styleClass(L("broken", 14, 10), [L("solid"), L("broken", 8, 4)], 300);
    expect(mid).toMatchObject({ style: { kind: "broken", dashPx: 14, gapPx: 10, maxLenPx: 35 } });
    expect((mid as { style: { minLenPx: number } }).style.minLenPx).toBeCloseTo(Math.sqrt(14 * 8), 6);
    const short = styleClass(L("broken", 8, 4), [L("broken", 14, 10)], 300) as { style: { minLenPx: number; maxLenPx: number } };
    expect(short.style.minLenPx).toBe(4);
    expect(short.style.maxLenPx).toBeCloseTo(Math.sqrt(8 * 14), 6);
    expect(keepsPiece({ kind: "broken", minLenPx: 6, maxLenPx: 30, dashPx: 12, gapPx: 8 }, { pixels: 24, rows: 12, y0: 0, y1: 11, len: 12 })).toBe(true);
    expect(keepsPiece({ kind: "broken", minLenPx: 6, maxLenPx: 30, dashPx: 12, gapPx: 8 }, { pixels: 80, rows: 40, y0: 0, y1: 39, len: 40 })).toBe(false);
    expect(keepsPiece({ kind: "solid", minLenPx: 90 }, { pixels: 400, rows: 200, y0: 0, y1: 199, len: 200 })).toBe(true);
  });

  it("splits a dashed line running down the page into its dashes, each as long as drawn", () => {
    const rows: (Run[] | null)[] = [];
    for (let t = 0; t < 200; t++) rows.push(t % 20 < 12 ? [{ l: 100 + Math.floor(t / 10), r: 101 + Math.floor(t / 10) }] : []);
    const { pieces } = connectPieces(rows, 2, 6);
    expect(pieces).toHaveLength(10);
    for (const p of pieces) { expect(p.len).toBeGreaterThanOrEqual(11.9); expect(p.len).toBeLessThan(13.5); }
    // A dash running across the page: its length is its pixels over the pen's thickness.
    const flat = connectPieces([[{ l: 10, r: 39 }], [{ l: 10, r: 39 }]], 2, 6);
    expect(flat.pieces[0].len).toBe(30);
  });

  it("joins a line across a thin grid band, and a solid line hidden in a vertical grid column only when allowed", () => {
    const rows: (Run[] | null)[] = [];
    for (let t = 0; t < 40; t++) rows.push(t >= 18 && t <= 19 ? null : [{ l: 100 + t, r: 101 + t }]);
    expect(connectPieces(rows, 2, 6).pieces).toHaveLength(1);
    expect(connectPieces(rows, 2, 1).pieces).toHaveLength(2);
    const vmask = new Uint8Array(200); vmask[50] = vmask[51] = vmask[52] = 1;
    const hid: (Run[] | null)[] = [];
    for (let t = 0; t < 50; t++) hid.push(t <= 20 ? [{ l: 47, r: 49 }] : t <= 25 ? [] : [{ l: 53, r: 55 }]);
    expect(connectPieces(hid, 2, 6, { xa: 0, vmask }, 10).pieces).toHaveLength(1);
    expect(connectPieces(hid, 2, 6, { xa: 0, vmask }, 0).pieces).toHaveLength(2);
  });
});

// ── a shared track read end to end ────────────────────────────────────────

describe("a shared track 1 read with a stand-in model (real OCR)", () => {
  let ocr: OcrEngine;
  beforeAll(async () => {
    const cache = process.env.OCR_CACHE_PATH ?? path.join(os.tmpdir(), "mineralflow-ocr-cache");
    mkdirSync(cache, { recursive: true }); process.env.OCR_CACHE_PATH = cache;
    ocr = await tesseractEngine();
  }, 180_000);
  afterAll(async () => { await ocr?.terminate?.(); });

  const dpi = 150;
  const spF = (d: number) => -90 + 45 * Math.sin(d / 9 + 1) + 10 * Math.sin(d / 3.1);
  const calF = (d: number) => 8.5 + 1.5 * Math.sin(d / 13);
  type Claim = { style: string; colour?: string };
  /** The layout as a model would propose it: both curves in T1 with their scale numbers, styles and colours as claimed. */
  const model = (s: SyntheticLog, sh: SharedTrack1, gr: Claim, second: Claim, unit: string): LogVisionModel => ({ provider: "anthropic", id: "claude-opus-5-5", async propose(ims) {
    const images = ims as PreparedImage[], sb = images.find(i => i.id === "scale_box")!, body = images.find(i => i.id === "body")!, X = s.geom.X;
    const ux = (im: PreparedImage, x: number) => (x - im.x0) / im.factor, uy = (im: PreparedImage, y: number) => (y - im.y0) / im.factor;
    const bx = (b: { x0: number; y0: number; x1: number; y1: number }) => ({ x0: ux(sb, b.x0), y0: uy(sb, b.y0), x1: ux(sb, b.x1), y1: uy(sb, b.y1) });
    const cv = (name: string, u: string, sc: { left: { x0: number; y0: number; x1: number; y1: number }; right: { x0: number; y0: number; x1: number; y1: number } }, l: string, r: string, c: Claim, ids = ["T1"]) =>
      ({ name, unit: u, track_ids: ids, scale_left: { text: l, image: "scale_box", box: bx(sc.left) }, scale_right: { text: r, image: "scale_box", box: bx(sc.right) }, scale_kind: "linear", line_style: c.style, colour: c.colour ?? "", backup_scale: "" });
    const json = {
      tracks: [["T1", X[0], X[1]], ["T2", X[2], X[3]], ["T3", X[3], X[4]]].map(([id, a, b]) => ({ id, image: "body", x_left: ux(body, a as number), x_right: ux(body, b as number) })),
      depth_column: [{ image: "body", x_left: ux(body, X[1]), x_right: ux(body, X[2]) }], depth_numbers: [],
      curves: [cv("GAMMA RAY", "", s.geom.scale.gr, "0", "150", gr), cv(sh.name, unit, s.geom.scale.shared!, String(sh.left), String(sh.right), second), cv("SONIC DT", "US/FT", s.geom.scale.dt, "140", "40", { style: "solid" }, ["T2", "T3"])],
      shared_tracks: [{ track_id: "T1", curve_names: ["GAMMA RAY", sh.name] }], sections: [], changes: [], notes: "",
    };
    return { json, usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0 }, model: "claude-opus-5-5", stop: "end" };
  } });
  const read = async (sh: SharedTrack1, gr: Claim, second: Claim, want: "GR" | "second", o: { colour?: boolean; unit?: string } = {}) => {
    const s = syntheticLog({ dpi, top: 4000, base: 4600, noise: 10, shared: sh });
    const vision = visionHook({ model: model(s, sh, gr, second, o.unit ?? "MV"), prices: KNOWN_PRICES["anthropic/claude-opus-5-5"], budget: newBudget(5) });
    const m = want === "GR" ? { mnemonic: "GR", unit: "GAPI" } : { mnemonic: sh.name === "SP" ? "SP" : "CALI", unit: sh.name === "SP" ? "mV" : "in" };
    const r = o.colour ? await digitizeTiff(rgbTiff(s.rgba!, s.image.width, s.image.height, dpi), { track: 0, ...m, ocr, vision })
      : await digitizeImage(s.image, { track: 0, ...m, dpi, ocr, vision });
    const f = want === "GR" ? s.gr : sh.f, e = r.curve.filter(c => c.value !== null).map(c => Math.abs(c.value! - f(c.depthFt)));
    const h5 = r.hybrid?.rules.find(x => x.rule === "H5");
    const qc = (name: string) => r.evidence.qc.find(q => q.check === name);
    return { r, h5, qc, n: e.length, mae: e.reduce((a, b) => a + b, 0) / Math.max(1, e.length) };
  };
  const SP_DASHED: SharedTrack1 = { name: "SP", left: -200, right: 0, f: spF, dash: [12, 8] };

  it("reads the gamma ray solid line apart from a dashed SP: the legend confirms both styles, the trace keeps the long pieces", async () => {
    const { h5, qc, n, mae } = await read(SP_DASHED, { style: "solid" }, { style: "dashed" }, "GR");
    expect(h5?.passed).toBe(true);
    expect(h5?.detail).toMatch(/separated by line style \(solid: pieces of at least/);
    expect(h5?.detail).toMatch(/"SP": broken, dash 12 px, gap 8 px \(proposed dashed: confirmed\)/);
    expect(qc("curve_separated")?.passed).toBe(true);
    expect(qc("curve_traced")?.passed).toBe(true);
    expect(qc("single_curve_in_track")?.detail).toMatch(/limit 10% for a separated curve|no second continuous trace on the separated pixels/);
    expect(n).toBeGreaterThan(1000);
    expect(mae).toBeLessThan(1);
  }, 240_000);

  it("reads the dashed SP on its dashes alone, its own gaps counted as drawn", async () => {
    const { h5, qc, n, mae } = await read(SP_DASHED, { style: "solid" }, { style: "dashed" }, "second");
    expect(h5?.passed).toBe(true);
    expect(h5?.detail).toMatch(/separated by line style \(broken: pieces of 6\.0–30\.0 px \(legend dash 12 px\)\)/);
    expect(qc("curve_separated")?.passed).toBe(true);
    expect(qc("curve_separated")?.detail).toMatch(/median length 1[12]\.\d px against the legend's 12 px dash/);
    expect(qc("curve_traced")?.detail).toMatch(/on the curve's dashes and .* in its own gaps \(at most 12\.0 rows/);
    expect(n).toBeGreaterThan(800);
    expect(mae).toBeLessThan(2);
  }, 240_000);

  it("refuses a line style the legend contradicts, a requested curve with no style, and two solid curves on a gray scan", async () => {
    const wrong = await read(SP_DASHED, { style: "solid" }, { style: "solid" }, "GR");
    expect(wrong.h5?.passed).toBe(false);
    expect(wrong.h5?.detail).toMatch(/"SP" is proposed solid but its legend line is broken, dash 12 px/);
    expect(wrong.n).toBe(0);
    const none = await read(SP_DASHED, { style: "unknown" }, { style: "dashed" }, "GR");
    expect(none.h5?.detail).toMatch(/gives no line style for "GAMMA RAY"/);
    // Colours named, but a gray scan has none to confirm them: line style alone cannot tell two solid curves apart.
    const gray = await read({ name: "CALIPER", left: 6, right: 16, f: calF, colour: "#e00000", grColour: "#00b000" }, { style: "solid", colour: "green" }, { style: "solid", colour: "red" }, "GR", { unit: "IN" });
    expect(gray.h5?.passed).toBe(false);
    expect(gray.h5?.detail).toMatch(/also have a solid legend line/);
    expect(gray.n).toBe(0);
  }, 360_000);

  it("on a colour scan, separates two solid curves by their confirmed colours and refuses a colour the legend contradicts", async () => {
    const CAL: SharedTrack1 = { name: "CALIPER", left: 6, right: 16, f: calF, colour: "#e00000", grColour: "#00b000" };
    const gr = await read(CAL, { style: "solid", colour: "green" }, { style: "solid", colour: "red" }, "GR", { colour: true, unit: "IN" });
    expect(gr.h5?.passed).toBe(true);
    expect(gr.h5?.detail).toMatch(/separated by colour: hue 120° ± 20°/);
    expect(gr.qc("curve_separated")?.passed).toBe(true);
    expect(gr.mae).toBeLessThan(1);
    const cal = await read(CAL, { style: "solid", colour: "green" }, { style: "solid", colour: "red" }, "second", { colour: true, unit: "IN" });
    expect(cal.h5?.detail).toMatch(/separated by colour: hue 0° ± 20°/);
    expect(cal.mae).toBeLessThan(0.1);
    const blue = await read(CAL, { style: "solid", colour: "blue" }, { style: "solid", colour: "red" }, "GR", { colour: true, unit: "IN" });
    expect(blue.h5?.passed).toBe(false);
    expect(blue.h5?.detail).toMatch(/"GAMMA RAY" is proposed blue but its legend line is solid, hue 120°/);
    expect(blue.n).toBe(0);
  }, 480_000);
});
