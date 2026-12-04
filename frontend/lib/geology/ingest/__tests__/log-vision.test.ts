/**
 * The visual-metadata layer (docs/validation/raster-log-hybrid-protocol-2026-12-02.md): the proposal schema, image
 * preparation and coordinate mapping, every verification rule H1–H7 passing and refusing, the budget stop, and the
 * keying of an admission to one vision model and prompt version. The vision model is a stand-in that proposes the
 * layout of a synthetic log from where the log was drawn; OCR is the real tesseract engine.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { digitizeImage, digitizeTiff, hybridAdmitted, tesseractEngine, RASTER_VALIDATION, type OcrEngine } from "../raster-log";
import type { GrayImage } from "../raster-log-image";
import { outsideSchema, parseProposal, PROPOSAL_SCHEMA, type Proposal } from "../log-vision/schema";
import { PREP, PROMPT, PROMPT_VERSION, TOL } from "../log-vision/protocol";
import { SEP } from "../raster-separate";
import { boxToWorking, prepareImages, reduceRegion, reductionFor, toWorking, type PreparedImage } from "../log-vision/prepare";
import { chooseCurve, hasWholeName, printedNumber, ruleH1, ruleH2, ruleH3, ruleH4, ruleH5, ruleH6, ruleH7, SCALE_SOURCE, unitClass } from "../log-vision/verify";
import { visionHook, type VisionService } from "../log-vision/hybrid";
import { anthropicVision } from "../log-vision/anthropic";
import { openAICompatibleVision } from "../log-vision/openai-compatible";
import { visionModelFromEnv } from "../log-vision/from-env";
import type { HybridContext, LogVisionModel, VisionHook, VisionReply } from "../log-vision/types";
import { charge, KNOWN_PRICES, newBudget, withBudget } from "../../../brain/inference/budget";
import type { ReasoningModel } from "../../../brain/inference/types";
import { bilevelTiff, syntheticLog, type SyntheticLog } from "./raster-log-synthetic";

type Box = { x0: number; y0: number; x1: number; y1: number };
const PRICES = KNOWN_PRICES["anthropic/claude-opus-5-5"];
const USAGE = { inputTokens: 10_000, outputTokens: 2_000, cachedInputTokens: 0 };
const COST = (10_000 * PRICES.input + 2_000 * PRICES.output) / 1e6;

/** The layout of a synthetic log as a model would propose it, in the pixels of the images it was shown. */
function proposalFor(s: SyntheticLog, images: PreparedImage[]) {
  const sb = images.find(i => i.id === "scale_box")!, body = images.find(i => i.id === "body")!;
  const ux = (im: PreparedImage, x: number) => (x - im.x0) / im.factor, uy = (im: PreparedImage, y: number) => (y - im.y0) / im.factor;
  const bx = (im: PreparedImage, b: Box) => ({ x0: ux(im, b.x0), y0: uy(im, b.y0), x1: ux(im, b.x1), y1: uy(im, b.y1) });
  const X = s.geom.X;
  const curve = (name: string, unit: string, ids: string[], sc: { left: Box; right: Box }, l: string, r: string) =>
    ({ name, unit, track_ids: ids, scale_left: { text: l, image: "scale_box", box: bx(sb, sc.left) }, scale_right: { text: r, image: "scale_box", box: bx(sb, sc.right) }, scale_kind: "linear", line_style: "solid", colour: "", backup_scale: "" });
  const inBody = (b: Box) => b.y0 >= body.y0 && b.y1 <= body.y0 + body.height * body.factor;
  return {
    tracks: [["T1", X[0], X[1]], ["T2", X[2], X[3]], ["T3", X[3], X[4]]].map(([id, a, b]) => ({ id, image: "body", x_left: ux(body, a as number), x_right: ux(body, b as number) })),
    depth_column: [{ image: "body", x_left: ux(body, X[1]), x_right: ux(body, X[2]) }],
    depth_numbers: s.geom.depthNumbers.filter(n => inBody(n.box)).map(n => ({ text: n.text, image: "body", box: bx(body, n.box) })),
    curves: [curve("GAMMA RAY", "API UNITS", ["T1"], s.geom.scale.gr, "0", "150"), curve("SONIC DT", "US/FT", ["T2", "T3"], s.geom.scale.dt, "140", "40")],
    shared_tracks: [], sections: [], changes: [], notes: "",
  };
}
const parsed = (j: unknown): Proposal => { const r = parseProposal(j); if (!r.ok) throw Error(r.reason); return r.proposal; };

/** A stand-in vision model: `build` makes the reply from the images it is shown. */
function fakeModel(build: (images: PreparedImage[]) => unknown, o: { id?: string; answeredBy?: string; stop?: VisionReply["stop"]; throws?: string } = {}) {
  const calls: PreparedImage[][] = [];
  const model: LogVisionModel = { provider: "anthropic", id: o.id ?? "claude-opus-5-5", async propose(images) {
    calls.push(images as PreparedImage[]);
    if (o.throws) throw Error(o.throws);
    return { json: build(images as PreparedImage[]), usage: USAGE, model: o.answeredBy ?? o.id ?? "claude-opus-5-5", stop: o.stop ?? "end" };
  } };
  return { model, calls };
}

describe("proposal schema", () => {
  const valid = () => ({
    tracks: [{ id: "T1", image: "body", x_left: 10, x_right: 400 }], depth_column: [{ image: "body", x_left: 400, x_right: 520 }],
    depth_numbers: [{ text: "4100", image: "body", box: { x0: 440, y0: 90, x1: 470, y1: 130 } }],
    curves: [{ name: "GAMMA RAY", unit: "", track_ids: ["T1"], scale_left: { text: "0", image: "scale_box", box: { x0: 12, y0: 50, x1: 20, y1: 62 } }, scale_right: { text: "", image: "scale_box", box: { x0: 0, y0: 0, x1: 0, y1: 0 } }, scale_kind: "linear", line_style: "solid", colour: "", backup_scale: "" }],
    shared_tracks: [], sections: [{ y_top: 0, y_bottom: 900 }], changes: [], notes: "",
  });

  it("parses a valid proposal: an empty text is 'not seen' (null), the depth column is one entry or none", () => {
    const p = parsed(valid());
    expect(p.curves[0].unit).toBeNull();
    expect(p.curves[0].scale_right).toBeNull();
    expect(p.curves[0].scale_left).toMatchObject({ text: "0", image: "scale_box" });
    expect(p.depth_column).toMatchObject({ x_left: 400, x_right: 520 });
    expect(parsed({ ...valid(), depth_column: [] }).depth_column).toBeNull();
  });

  it("drops every field outside the schema, values at depth included, and counts them", () => {
    const j = valid() as Record<string, unknown> & { curves: Record<string, unknown>[] };
    j.curves[0].values = [{ depth_ft: 4100, value: 75 }];
    j.curves[0].value_at_depth = 80;
    j.interpretation = "shale";
    const r = parseProposal(j);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.dropped).toBe(3);
    expect(Object.keys(r.proposal.curves[0])).not.toContain("values");
    expect(Object.keys(r.proposal.curves[0])).not.toContain("value_at_depth");
    expect(Object.keys(r.proposal)).not.toContain("interpretation");
    expect(outsideSchema(valid(), PROPOSAL_SCHEMA)).toBe(0);
  });

  it("rejects a reply with a value of the wrong type or a missing field", () => {
    const bad = valid(); (bad.tracks[0] as Record<string, unknown>).x_left = "10";
    expect(parseProposal(bad).ok).toBe(false);
    const missing = valid() as Record<string, unknown>; delete missing.curves;
    expect(parseProposal(missing).ok).toBe(false);
    expect(parseProposal(null).ok).toBe(false);
  });

  it("has no field for a curve value at any depth, and closes every object", () => {
    const keys: string[] = [];
    const walk = (s: Record<string, unknown>) => {
      if (s.type === "object") { expect(s.additionalProperties).toBe(false); for (const [k, v] of Object.entries(s.properties as Record<string, Record<string, unknown>>)) { keys.push(k); walk(v); } }
      if (s.type === "array") walk(s.items as Record<string, unknown>);
    };
    walk(PROPOSAL_SCHEMA);
    expect(keys.filter(k => /value|reading|amplitude|measure|depth_ft/i.test(k))).toEqual([]);
    const curve = ((PROPOSAL_SCHEMA.properties as Record<string, { items: { properties: object } }>).curves.items.properties);
    expect(Object.keys(curve).sort()).toEqual(["backup_scale", "colour", "line_style", "name", "scale_kind", "scale_left", "scale_right", "track_ids", "unit"]);
  });

  it("versions the prompt, schema, image preparation and tolerances together", () => {
    expect(PROMPT_VERSION).toBe(createHash("sha256").update(JSON.stringify({ PROMPT, PROPOSAL_SCHEMA, PREP, TOL, SEP })).digest("hex").slice(0, 12));
    expect(PROMPT).toMatch(/Never report, estimate or describe a curve's value/);
  });

  it("reads printed numbers and whole names as the rules require", () => {
    expect(printedNumber("0.2")).toBe(0.2); expect(printedNumber("-200")).toBe(-200); expect(printedNumber("1 50")).toBe(150);
    expect(printedNumber("2000 OHMM")).toBe(2000); expect(printedNumber("1,000")).toBe(1000); expect(printedNumber("O")).toBeNaN();
    expect(hasWholeName("0 GAMMA RAY (GAPI) 150", "Gamma Ray")).toBe(true);
    expect(hasWholeName("0 GAMMA RAYS 150", "GAMMA RAY")).toBe(false);
    expect(hasWholeName("-160 RXO/RT 40", "RT")).toBe(false);
    expect(unitClass("usec/ft")).toBe("slowness"); expect(unitClass("pu")).toBe("porosity"); expect(unitClass("Ohm-m")).toBe("resistivity"); expect(unitClass("msec")).toBe("time"); expect(unitClass("---")).toBeNull();
  });

  it("chooses the requested curve by whole-word name, unit and depth of investigation, or refuses", () => {
    const c = (name: string, unit: string) => ({ name, unit, track_ids: ["T2"], scale_left: null, scale_right: null, scale_kind: "logarithmic" as const, line_style: "solid" as const, colour: null, backup_scale: null });
    const p = (...cs: ReturnType<typeof c>[]) => ({ ...parsed(valid()), curves: cs });
    expect(chooseCurve(p(c("Deep Resistivity", "Ohm-m"), c("Medium Resistivity", "Ohm-m")), "resistivity", "ILD", "ohm-m").curve?.name).toBe("Deep Resistivity");
    expect(chooseCurve(p(c("ILD", "OHMM"), c("ILM", "OHMM")), "resistivity", "ILD", "ohm-m").curve?.name).toBe("ILD");
    expect(chooseCurve(p(c("Resistivity A", "Ohm-m"), c("Resistivity B", "Ohm-m")), "resistivity", "ILD", "ohm-m").curve).toBeNull();
    expect(chooseCurve(p(c("RXO/RT", "")), "resistivity", "RT", "ohm-m").curve).toBeNull();
    // A porosity computed from the sonic is not the transit time.
    const sp = chooseCurve(p(c("SONIC POROSITY", "pu")), "sonic", "DT", "us/ft");
    expect(sp.curve).toBeNull();
    expect(sp.detail).toMatch(/left out/);
    // Integrated travel time (msec ticks) is not the transit time either (hybrid Kansas run finding).
    expect(chooseCurve(p(c("Sonic Int", "msec"), c("DT", "usec/ft")), "sonic", "DT", "us/ft").curve?.name).toBe("DT");
    expect(chooseCurve(p(c("Sonic Int", "msec")), "sonic", "DT", "us/ft").curve).toBeNull();
  });
});

describe("image preparation and coordinates", () => {
  it("picks the smallest reduction within the model's image limits", () => {
    expect(reductionFor(1000, 2000)).toBe(1);
    const k = reductionFor(2609, 48078);
    expect(Math.ceil(48078 / k)).toBeLessThanOrEqual(PREP.maxLongEdgePx);
    expect(Math.ceil(48078 / (k - 1))).toBeGreaterThan(PREP.maxLongEdgePx);
    const k2 = reductionFor(2500, 2500);
    expect(Math.ceil(2500 / k2) ** 2).toBeLessThanOrEqual(PREP.maxPixels);
  });

  it("reduces by block averages and maps image pixels back exactly (x0 + u·k)", () => {
    const img: GrayImage = { width: 6, height: 4, data: Uint8Array.from([0, 0, 255, 255, 100, 100, 0, 0, 255, 255, 100, 100, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50]) };
    const r = reduceRegion(img, 0, 0, 6, 4, 2);
    expect([r.width, r.height, ...r.data]).toEqual([3, 2, 0, 255, 100, 50, 50, 50]);
    const r3 = reduceRegion(img, 2, 1, 4, 3, 3); // edge blocks average what exists
    expect([r3.width, r3.height]).toEqual([2, 1]);
    const im = { id: "body" as const, description: "", png: Buffer.alloc(0), width: 100, height: 50, factor: 4, x0: 0, y0: 1000 };
    expect(toWorking(im, 10, 5)).toEqual({ x: 40, y: 1020 });
    expect(boxToWorking(im, { x0: 12, y0: 30, x1: 10, y1: 20 })).toEqual({ x0: 40, y0: 1080, x1: 48, y1: 1120 });
    expect(boxToWorking(im, { x0: 90, y0: 10, x1: 120, y1: 20 })).toBeNull();
  });

  it("shows the scale box, a body strip and the page, each within the limits, and maps a mark back to where it is", async () => {
    const W = 3000, H = 9000, data = new Uint8Array(W * H).fill(255);
    for (let y = 4567; y < 4575; y++) for (let x = 1234; x < 1242; x++) data[y * W + x] = 0;
    const ims = await prepareImages({ width: W, height: H, data }, 300, { y0: 4000, y1: 8000 });
    expect(ims.map(i => i.id)).toEqual(["scale_box", "body", "overview"]);
    expect(ims[0].factor).toBe(ims[1].factor);
    for (const im of ims) {
      expect(Math.max(im.width, im.height)).toBeLessThanOrEqual(PREP.maxLongEdgePx);
      expect(im.width * im.height).toBeLessThanOrEqual(PREP.maxPixels);
      expect([...im.png.subarray(1, 4)].map(c => String.fromCharCode(c)).join("")).toBe("PNG");
      // The darkest pixel of each image maps back onto the mark, to within one reduction block.
      const g = reduceRegion({ width: W, height: H, data }, im.x0, im.y0, Math.min(W - im.x0, im.width * im.factor), Math.min(H - im.y0, im.height * im.factor), im.factor);
      let best = 0; for (let i = 1; i < g.data.length; i++) if (g.data[i] < g.data[best]) best = i;
      const w = toWorking(im, best % g.width, Math.floor(best / g.width));
      expect(Math.abs(w.x - 1234)).toBeLessThanOrEqual(im.factor);
      expect(Math.abs(w.y - 4567)).toBeLessThanOrEqual(im.factor);
    }
    // The scale-box image reaches above the section and into it.
    expect(ims[0].y0).toBe(4000 - PREP.scaleBoxAboveIn * 300);
    expect(ims[0].y0 + ims[0].height * ims[0].factor).toBeGreaterThanOrEqual(4000 + PREP.scaleBoxBelowIn * 300 - ims[0].factor);
  });
});

describe("hybrid reading of a synthetic log (real OCR)", () => {
  let ocr: OcrEngine;
  const s = syntheticLog({ dpi: 150, top: 4000, base: 4600, noise: 15, dtName: "SONIC DT  US/FT" });
  let ctx: HybridContext, images: PreparedImage[], p: Proposal;
  const err = (curve: { depthFt: number; value: number | null }[], f: (d: number) => number) => { const e = curve.filter(c => c.value !== null).map(c => Math.abs(c.value! - f(c.depthFt))); return { mae: e.reduce((a, b) => a + b, 0) / e.length, n: e.length }; };
  const svc = (model: LogVisionModel, o: Partial<VisionService> = {}): VisionService => ({ model, prices: PRICES, budget: newBudget(5), ...o });

  beforeAll(async () => {
    const cache = process.env.OCR_CACHE_PATH ?? path.join(os.tmpdir(), "mineralflow-ocr-cache");
    mkdirSync(cache, { recursive: true }); process.env.OCR_CACHE_PATH = cache;
    ocr = await tesseractEngine();
    // What the digitizer hands the visual layer for this log.
    const capture: VisionHook = { provider: "test", modelId: "capture", promptVersion: "-", async resolve(c) { ctx = c; images = await prepareImages(c.img, c.dpi, c.section); return { kind: "unavailable", reason: "capture" }; } };
    await digitizeImage(s.image, { track: 1, mnemonic: "GR", unit: "GAPI", dpi: s.dpi, ocr, vision: capture });
    p = parsed(proposalFor(s, images));
  }, 180_000);
  afterAll(async () => { await ocr?.terminate?.(); });

  const gr = () => p.curves.find(c => c.name === "GAMMA RAY")!;

  it("H1: track edges on detected rulings map to exactly one digitizer track; otherwise refused", () => {
    const ok = ruleH1(p, gr(), images, { ...ctx, track: 0 });
    expect(ok).toMatchObject({ passed: true, track: 1, span: 1 });
    const dt = ruleH1(p, p.curves[1], images, { ...ctx, track: 0 });
    expect(dt).toMatchObject({ passed: true, track: 2, span: 2 });
    const shifted = { ...p, tracks: p.tracks.map(t => t.id === "T1" ? { ...t, x_left: t.x_left + 15 } : t) };
    expect(ruleH1(shifted, gr(), images, { ...ctx, track: 0 }).passed).toBe(false);
    // One proposed track over two digitizer tracks maps to none of them.
    const merged = { ...p, tracks: [p.tracks[0], { ...p.tracks[1], x_right: p.tracks[2].x_right }] };
    expect(ruleH1(merged, { ...p.curves[1], track_ids: ["T2"] }, images, { ...ctx, track: 0 }).detail).toMatch(/matches 0 of the digitizer's tracks/);
    expect(ruleH1(p, gr(), images, { ...ctx, track: 2, trackSpan: 1 }).detail).toMatch(/not the requested track 2/);
    expect(ruleH1(p, { ...gr(), track_ids: ["T9"] }, images, { ...ctx, track: 0 }).passed).toBe(false);
  });

  it("H2: each scale end is re-read by OCR in the proposed box and must equal what the proposal says is printed", async () => {
    const ok = await ruleH2(gr(), images, ctx);
    expect(ok).toMatchObject({ passed: true, left: 0, right: 150 });
    const wrong = await ruleH2({ ...gr(), scale_right: { ...gr().scale_right!, text: "200" } }, images, ctx);
    expect(wrong.passed).toBe(false);
    expect(wrong.detail).toMatch(/OCR reads 150 where the proposal says "200"/);
    const blank = await ruleH2({ ...gr(), scale_right: { ...gr().scale_right!, box: { x0: 200, y0: 5, x1: 215, y1: 15 } } }, images, ctx);
    expect(blank.passed).toBe(false);
    expect((await ruleH2({ ...gr(), scale_left: null }, images, ctx)).detail).toMatch(/no left scale number/);
    expect((await ruleH2({ ...gr(), scale_left: { ...gr().scale_left!, box: { x0: 5000, y0: 0, x1: 5010, y1: 10 } } }, images, ctx)).detail).toMatch(/outside/);
  }, 60_000);

  it("H3: linear or logarithmic agrees with the grid; without a grid kind, log needs a power-of-ten ratio and linear needs different ends", () => {
    const t1 = ctx.tracks.filter(t => t.index === 1);
    expect(ruleH3(gr(), t1, { left: 0, right: 150 }).passed).toBe(true);
    expect(ruleH3({ ...gr(), scale_kind: "logarithmic" }, t1, { left: 0, right: 150 }).passed).toBe(false);
    expect(ruleH3({ ...gr(), scale_kind: "unknown" }, t1, { left: 0, right: 150 }).passed).toBe(false);
    const log = { ...gr(), scale_kind: "logarithmic" as const };
    expect(ruleH3(log, undefined, { left: 0.2, right: 2000 }).passed).toBe(true);
    expect(ruleH3(log, undefined, { left: 1, right: 50 }).passed).toBe(false);
    expect(ruleH3(log, undefined, { left: 0, right: 150 }).passed).toBe(false);
    expect(ruleH3(gr(), undefined, { left: 5, right: 5 }).passed).toBe(false);
    expect(ruleH3(gr(), undefined, {}).passed).toBe(false);
  });

  it("H4: the name is in the scale box's OCR text as whole words, is no ratio, and gives the requested family and unit", async () => {
    const t1 = ctx.tracks.filter(t => t.index === 1), bottom = s.geom.scale.gr.left.y1;
    expect((await ruleH4(gr(), "gamma_ray", t1, ctx, bottom, "GAPI")).passed).toBe(true);
    expect((await ruleH4({ ...gr(), name: "GR" }, "gamma_ray", t1, ctx, bottom, "GAPI")).detail).toMatch(/does not appear as whole words/);
    expect((await ruleH4({ ...gr(), name: "RXO/RT" }, "resistivity", t1, ctx, bottom)).passed).toBe(false);
    expect((await ruleH4(gr(), "sonic", t1, ctx, bottom)).passed).toBe(false);
    expect((await ruleH4({ ...gr(), unit: "pu" }, "gamma_ray", t1, ctx, bottom, "GAPI")).detail).toMatch(/porosity unit/);
    expect((await ruleH4(gr(), "gamma_ray", undefined, ctx, bottom)).passed).toBe(false);
  }, 60_000);

  it("H5: a curve alone in its track passes; one sharing it is refused unless a deterministic property separates it", async () => {
    const t1 = ctx.tracks.filter(t => t.index === 1);
    const alone = await ruleH5(p, gr(), images, ctx, t1);
    expect(alone).toMatchObject({ passed: true });
    expect(alone.separation).toBeUndefined();
    const sp = { ...gr(), name: "SP", unit: "mV" };
    expect((await ruleH5({ ...p, curves: [...p.curves, sp] }, gr(), images, ctx, undefined)).detail).toMatch(/"SP".*not confirmed \(H1\).*single_curve_in_track/);
    // This log prints no legend line below each name: nothing confirms a separation.
    const shared = await ruleH5({ ...p, shared_tracks: [{ track_id: "T1", curve_names: ["GAMMA RAY", "CALIPER"] }] }, gr(), images, ctx, t1);
    expect(shared.passed).toBe(false);
    expect(shared.separation).toBeUndefined();
  }, 60_000);

  it("H6: the depth column and depth numbers must agree with the OCR depth ties", () => {
    const ok = ruleH6(p, images, ctx);
    expect(ok.passed).toBe(true);
    expect(ok.detail).toMatch(/[2-9] proposed depth number\(s\) agree/);
    const col = { ...p, depth_column: { ...p.depth_column!, x_left: p.tracks[0].x_left, x_right: p.tracks[0].x_left + 100 } };
    expect(ruleH6(col, images, ctx).detail).toMatch(/not where the digitizer found the depth labels/);
    const n = p.depth_numbers;
    const off = { ...p, depth_numbers: [{ ...n[0], text: String(Number(n[0].text) + 30) }, ...n.slice(1)] };
    expect(ruleH6(off, images, ctx).detail).toMatch(/disagree with the OCR depth ties/);
  });

  it("H7: a reported change splits the window; parts below and short parts are refused; section changes the digitizer shows agree", () => {
    const ims = [{ id: "body", factor: 1, x0: 0, y0: 0, width: 1000, height: 3000 }, { id: "overview", factor: 2, x0: 0, y0: 0, width: 500, height: 1500 }] as PreparedImage[];
    const c = { section: { index: 1, y0: 0, y1: 3000 }, rows: [0, 3000] as [number, number], dpi: 150 };
    const at = (kind: "scale" | "backup" | "section", image: "body" | "overview", y: number) => ({ ...p, changes: [{ kind, image, y, description: "test" }] });
    expect(ruleH7(p, ims, c)).toMatchObject({ passed: true, rows: [0, 3000] });
    expect(ruleH7(at("scale", "body", 1500), ims, c)).toMatchObject({ passed: true, rows: [0, 1500] });
    expect(ruleH7(at("backup", "overview", 750), ims, c)).toMatchObject({ passed: true, rows: [0, 1500] });
    expect(ruleH7(at("scale", "body", 100), ims, c).passed).toBe(false);
    expect(ruleH7(at("section", "overview", 2), ims, c)).toMatchObject({ passed: true, rows: [0, 3000] });
    expect(ruleH7(at("section", "body", 2000), ims, c)).toMatchObject({ passed: true, rows: [0, 2000] });
    expect(ruleH7(at("scale", "body", 3500), ims, c)).toMatchObject({ passed: true, rows: [0, 3000] });
    // Scale numbers inside the window: the rows down to them are the scale box; a section start there agrees with it.
    const inside = ruleH7(at("section", "body", 230), ims, c, 200);
    expect(inside).toMatchObject({ passed: true, rows: [215, 3000] });
    expect(ruleH7(p, ims, { ...c, rows: [0, 300] }, 200).passed).toBe(false);
  });

  it("reads the log with a verified proposal: OCR-confirmed scale, the existing tracer and QC, the record in the evidence, and still unvalidated", async () => {
    const f = fakeModel(ims => proposalFor(s, ims)), budget = newBudget(5);
    const r = await digitizeImage(s.image, { track: 0, mnemonic: "GR", unit: "GAPI", dpi: s.dpi, ocr, vision: visionHook(svc(f.model, { budget })) });
    expect(f.calls).toHaveLength(1);
    expect(r.hybrid).toMatchObject({ outcome: "verified", provider: "anthropic", modelId: "claude-opus-5-5", answeredBy: "claude-opus-5-5", promptVersion: PROMPT_VERSION, curve: "GAMMA RAY", cached: false });
    expect(r.hybrid!.costUsd).toBeCloseTo(COST, 9);
    expect(r.hybrid!.rules.map(x => `${x.rule}:${x.passed}`)).toEqual(["H0:true", "H1:true", "H2:true", "H3:true", "H4:true", "H5:true", "H6:true", "H7:true"]);
    expect(r.evidence.curves[0]).toMatchObject({ track: 1, scale: { left: 0, right: 150, log: false } });
    expect(r.evidence.qc.find(q => q.check === "scale_read")?.detail).toContain(SCALE_SOURCE);
    for (const h of ["visual_H1_track_on_rulings", "visual_H2_scale_numbers_ocr", "visual_H7_scale_changes"]) expect(r.evidence.blockingChecks).toContain(h);
    expect(err(r.curve, s.gr).mae).toBeLessThan(1.5);
    expect(r.evidence.qc.filter(q => !q.passed).map(q => q.check)).toEqual(["extractor_validated"]);
    expect(r.evidence.usable).toBe(false);
    expect(r.evidence.qc.find(q => q.check === "extractor_validated")?.detail).toMatch(/visual metadata from anthropic\/claude-opus-5-5 \(prompt [0-9a-f]{12}\)/);
    expect(budget.calls).toEqual([{ costUsd: COST, kind: "vision" }]);
  }, 120_000);

  it("reads a scale across tracks 2–3 (sonic, right to left) from the proposal", async () => {
    const f = fakeModel(ims => proposalFor(s, ims));
    const r = await digitizeImage(s.image, { track: 0, mnemonic: "DT", unit: "us/ft", dpi: s.dpi, ocr, vision: visionHook(svc(f.model)) });
    expect(r.hybrid?.outcome).toBe("verified");
    expect(r.evidence.curves[0]).toMatchObject({ track: 2, scale: { left: 140, right: 40, log: false } });
    expect(err(r.curve, s.dt).mae).toBeLessThan(0.6);
  }, 120_000);

  it("refuses the curve when any rule refuses the proposal: no values, the failed rule blocking", async () => {
    const f = fakeModel(ims => { const j = proposalFor(s, ims); j.curves[0].scale_right.text = "200"; return j; });
    const r = await digitizeImage(s.image, { track: 0, mnemonic: "GR", unit: "GAPI", dpi: s.dpi, ocr, vision: visionHook(svc(f.model)) });
    expect(r.hybrid?.outcome).toBe("refused");
    expect(r.curve).toEqual([]);
    expect(r.evidence.usable).toBe(false);
    expect(r.evidence.qc.filter(q => !q.passed).map(q => q.check)).toEqual(["visual_H2_scale_numbers_ocr", "extractor_validated"]);
    expect(r.evidence.blockingChecks).toContain("visual_H2_scale_numbers_ocr");
  }, 120_000);

  it("refuses an unusable reply (H0): no JSON, or cut off at the output limit", async () => {
    for (const f of [fakeModel(() => null), fakeModel(ims => proposalFor(s, ims), { stop: "length" }), fakeModel(() => ({ tracks: "T1" }))]) {
      const out = await visionHook(svc(f.model)).resolve(ctx);
      expect(out.kind).toBe("refused");
      if (out.kind === "refused") { expect(out.record.rules).toHaveLength(1); expect(out.record.rules[0]).toMatchObject({ rule: "H0", passed: false }); expect(out.checks[0]).toMatchObject({ check: "visual_proposal_valid", blocking: true }); }
    }
  }, 60_000);

  it("reads the log exactly as without the model when it cannot be asked: over budget, no price, a failed or declined call", async () => {
    const plain = await digitizeImage(s.image, { track: 1, mnemonic: "GR", unit: "GAPI", dpi: s.dpi, ocr });
    const over = newBudget(1); charge(over, 0.6);
    const cases: [string, VisionService][] = [
      ["budget", svc(fakeModel(ims => proposalFor(s, ims)).model, { budget: over })],
      ["no token prices", svc(fakeModel(ims => proposalFor(s, ims)).model, { prices: null })],
      ["call failed", svc(fakeModel(() => null, { throws: "HTTP 529 overloaded" }).model)],
      ["declined", svc(fakeModel(() => null, { stop: "refusal" }).model)],
    ];
    for (const [why, v] of cases) {
      const r = await digitizeImage(s.image, { track: 1, mnemonic: "GR", unit: "GAPI", dpi: s.dpi, ocr, vision: visionHook(v) });
      expect(r.hybrid, why).toBeUndefined();
      expect(r.curve, why).toEqual(plain.curve);
      expect(r.evidence.curves, why).toEqual(plain.evidence.curves);
      const vm = r.evidence.qc.find(q => q.check === "visual_metadata");
      expect(vm?.passed, why).toBe(true);
      expect(r.evidence.blockingChecks).not.toContain("visual_metadata");
      expect(r.evidence.qc.filter(q => q.check !== "visual_metadata"), why).toEqual(plain.evidence.qc);
    }
    expect(over.calls).toHaveLength(1); // nothing charged
  }, 300_000);

  it("charges vision to the investigation's ledger, so the cap stops the reasoning model and further vision calls", async () => {
    const budget = newBudget(COST * 1.9), f = fakeModel(ims => proposalFor(s, ims));
    const out = await visionHook(svc(f.model, { budget })).resolve(ctx);
    expect(out.kind).toBe("verified");
    expect(budget.spentUsd).toBeCloseTo(COST, 9);
    const reasoning = { provider: "anthropic", id: "claude-opus-5-5", next: async () => ({ usage: USAGE, toolCalls: [], stop: "end" }) } as unknown as ReasoningModel;
    await expect(withBudget(reasoning, PRICES, budget.limitUsd, budget).model.next({} as never)).rejects.toThrow(/Spending limit of \$/);
    const again = await visionHook(svc(f.model, { budget })).resolve(ctx);
    expect(again).toMatchObject({ kind: "unavailable" });
    expect(f.calls).toHaveLength(1);
  }, 60_000);

  it("does not pay twice for the same images, prompt and model", async () => {
    const budget = newBudget(5), f = fakeModel(ims => proposalFor(s, ims)), store = new Map<string, VisionReply>();
    const hook = visionHook(svc(f.model, { budget, cache: { get: k => store.get(k), set: (k, r) => store.set(k, r) } }));
    const a = await hook.resolve(ctx), b = await hook.resolve(ctx);
    expect(f.calls).toHaveLength(1);
    expect(budget.calls).toHaveLength(1);
    if (b.kind === "unavailable" || a.kind === "unavailable") throw Error("expected a proposal");
    expect(b.record).toMatchObject({ cached: true, costUsd: null });
    expect(b.record.rules.slice(1)).toEqual(a.record.rules.slice(1));
    expect(b.record.rules[0].detail).toMatch(/from this investigation's cache/);
  }, 60_000);

  it("admits hybrid metadata only for the validated family, model id and prompt version", async () => {
    expect(RASTER_VALIDATION.passed).toEqual({});
    expect(RASTER_VALIDATION.hybrid).toEqual([]);
    const h = { modelId: "claude-opus-5-5", answeredBy: "claude-opus-5-5", promptVersion: PROMPT_VERSION };
    expect(hybridAdmitted("gamma_ray", h)).toBe(false);
    RASTER_VALIDATION.hybrid.push({ family: "gamma_ray", visionModelId: "claude-opus-5-5", promptVersion: PROMPT_VERSION });
    try {
      expect(hybridAdmitted("gamma_ray", h)).toBe(true);
      expect(hybridAdmitted("sonic", h)).toBe(false);
      expect(hybridAdmitted("gamma_ray", { ...h, modelId: "other-vision-model", answeredBy: "other-vision-model" })).toBe(false);
      expect(hybridAdmitted("gamma_ray", { ...h, promptVersion: "000000000000" })).toBe(false);
      expect(hybridAdmitted("gamma_ray", { ...h, answeredBy: "claude-opus-5-5-fallback" })).toBe(false);
      const ok = await digitizeImage(s.image, { track: 0, mnemonic: "GR", unit: "GAPI", dpi: s.dpi, ocr, vision: visionHook(svc(fakeModel(ims => proposalFor(s, ims)).model)) });
      expect(ok.evidence.qc.find(q => q.check === "extractor_validated")?.passed).toBe(true);
      expect(ok.evidence.usable).toBe(true);
      expect(ok.evidence.lasText).toMatch(/printed scale, located by the visual model and confirmed by OCR/);
      const other = await digitizeImage(s.image, { track: 0, mnemonic: "GR", unit: "GAPI", dpi: s.dpi, ocr, vision: visionHook(svc(fakeModel(ims => proposalFor(s, ims), { id: "other-vision-model" }).model)) });
      expect(other.hybrid?.outcome).toBe("verified");
      expect(other.evidence.qc.find(q => q.check === "extractor_validated")?.passed).toBe(false);
      expect(other.evidence.usable).toBe(false);
      // Without visual metadata the family is still not validated.
      const plain = await digitizeImage(s.image, { track: 1, mnemonic: "GR", unit: "GAPI", dpi: s.dpi, ocr });
      expect(plain.evidence.usable).toBe(false);
    } finally { RASTER_VALIDATION.hybrid.length = 0; }
  }, 300_000);

  it("asks the model once for a TIFF read in two passes, about the image that is digitized", async () => {
    const hi = syntheticLog({ dpi: 300, top: 4000, base: 4600, noise: 15 });
    const f = fakeModel(() => ({ tracks: [], depth_column: [], depth_numbers: [], curves: [], shared_tracks: [], sections: [], changes: [], notes: "" }));
    const r = await digitizeTiff(bilevelTiff(hi.image, 300, { padRows: 20_000 }), { track: 0, mnemonic: "GR", unit: "GAPI", ocr, maxPixels: 30e6, vision: visionHook(svc(f.model)) });
    expect(r.evidence.qc.find(q => q.check === "resolution_windowing")?.detail).toMatch(/overview at 1\/2/);
    expect(f.calls).toHaveLength(1);
    expect(r.image.factor).toBe(1); // the full-resolution window, not the 1/2 overview
    expect(r.hybrid?.rules[1]).toMatchObject({ rule: "H4", passed: false });
  }, 300_000);
});

describe("vision model adapters and configuration", () => {
  const im = { id: "body", description: "a strip", png: Buffer.from("png-bytes"), width: 10, height: 20 };

  it("Anthropic: structured output with the proposal schema, adaptive thinking, base64 images; maps usage and stop reasons", async () => {
    const seen: Record<string, unknown>[] = [];
    const reply = (stop: string, text: string) => ({ model: "claude-opus-5-5", stop_reason: stop, content: [{ type: "text", text }], usage: { input_tokens: 1200, output_tokens: 300, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } });
    const m = anthropicVision({ create: async params => { seen.push(params as never); return reply("end_turn", '{"notes":"x"}') as never; } });
    expect(m.id).toBe("claude-opus-5-5");
    const r = await m.propose([im], "prompt", PROPOSAL_SCHEMA);
    expect(r).toMatchObject({ json: { notes: "x" }, stop: "end", model: "claude-opus-5-5", usage: { inputTokens: 1200, outputTokens: 300, cachedInputTokens: 0 } });
    const p = seen[0] as { model: string; thinking: unknown; output_config: { format: { type: string; schema: unknown } }; messages: { content: { type: string; source?: { data: string } }[] }[] };
    expect(p.model).toBe("claude-opus-5-5");
    expect(p.thinking).toEqual({ type: "adaptive" });
    expect(p.output_config.format).toEqual({ type: "json_schema", schema: PROPOSAL_SCHEMA });
    expect(p.messages[0].content.find(c => c.type === "image")?.source?.data).toBe(Buffer.from("png-bytes").toString("base64"));
    expect((await anthropicVision({ create: async () => reply("refusal", "") as never }).propose([im], "p", {})).stop).toBe("refusal");
    expect((await anthropicVision({ create: async () => reply("max_tokens", '{"no') as never }).propose([im], "p", {})).stop).toBe("length");
  });

  it("OpenAI-compatible: strict JSON-schema response format, data-URL images, the key only in the Authorization header", async () => {
    let req: { url: string; init: RequestInit } | null = null;
    const fetcher = (async (url: string, init: RequestInit) => { req = { url, init }; return new Response(JSON.stringify({ model: "vlm-1", choices: [{ finish_reason: "stop", message: { content: '{"notes":"y"}' } }], usage: { prompt_tokens: 900, completion_tokens: 100 } })); }) as unknown as typeof fetch;
    const m = openAICompatibleVision({ provider: "self-hosted", baseUrl: "http://gpu:8000/v1/", apiKey: "test-key", model: "vlm-1", fetcher });
    const r = await m.propose([im], "prompt", PROPOSAL_SCHEMA);
    expect(r).toMatchObject({ json: { notes: "y" }, stop: "end", model: "vlm-1", usage: { inputTokens: 900, outputTokens: 100 } });
    expect(req!.url).toBe("http://gpu:8000/v1/chat/completions");
    const body = JSON.parse(String(req!.init.body));
    expect(body.response_format).toEqual({ type: "json_schema", json_schema: { name: "log_layout", schema: PROPOSAL_SCHEMA, strict: true } });
    expect(body.messages[0].content[1].image_url.url).toMatch(/^data:image\/png;base64,/);
    expect(String(req!.init.body)).not.toContain("test-key");
    expect((req!.init.headers as Record<string, string>).Authorization).toBe("Bearer test-key");
  });

  it("is configured from the environment, defaulting to the reasoning provider, and off when none is set", () => {
    expect(visionModelFromEnv({})).toBeNull();
    expect(visionModelFromEnv({ MINERALFLOW_MODEL_PROVIDER: "anthropic", MINERALFLOW_VISION_PROVIDER: "off" })).toBeNull();
    expect(visionModelFromEnv({ MINERALFLOW_MODEL_PROVIDER: "anthropic" })).toMatchObject({ provider: "anthropic", id: "claude-opus-5-5" });
    expect(visionModelFromEnv({ MINERALFLOW_VISION_PROVIDER: "anthropic", MINERALFLOW_VISION_MODEL: "claude-other" })).toMatchObject({ id: "claude-other" });
    expect(visionModelFromEnv({ MINERALFLOW_VISION_PROVIDER: "self-hosted", MINERALFLOW_VISION_MODEL: "vlm-1", MINERALFLOW_VISION_BASE_URL: "http://gpu:8000/v1" })).toMatchObject({ provider: "self-hosted", id: "vlm-1" });
    expect(() => visionModelFromEnv({ MINERALFLOW_VISION_PROVIDER: "self-hosted" })).toThrow(/needs/);
    expect(() => visionModelFromEnv({ MINERALFLOW_VISION_PROVIDER: "mystery" })).toThrow(/anthropic, openai, self-hosted or off/);
  });
});
