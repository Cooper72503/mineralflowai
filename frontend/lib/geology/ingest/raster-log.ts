/**
 * Digitize one curve from a scanned (raster) well log.
 *
 * Steps, each with its own quality-control check:
 *  1. Layout: binarize (Otsu), find the log body sections (row ranges where long
 *     vertical rulings persist), the vertical lines of each section, the depth
 *     column (the ruling-free gap between tracks that carries the depth numbers)
 *     and the tracks either side of it.
 *  2. Depth calibration: locate the depth numbers in the depth column, read them
 *     by OCR (digits only, upright or turned 90°), fit depth = a + b·row robustly
 *     (all pairs, then least squares on the agreeing labels), check monotonicity,
 *     the residual, and the agreement of the horizontal grid spacing with the fit.
 *     Where a heavy grid line sits at a consistent offset from every label, the
 *     line rows are the tie points.
 *  3. Scale: from text read on the log above the track (OCR, with its confidence)
 *     or from evidence supplied by the caller. Never assumed. The track's grid
 *     spacing is tested against the scale type (linear or logarithmic).
 *  4. Curve tracing: mask the grid, find dark runs per row, choose the most
 *     continuous path through them by dynamic programming (gaps and restarts are
 *     allowed and counted), then look for a second continuous path (another curve
 *     in the track), off-scale (pegged) stretches and wrap-arounds.
 *  5. Values: map the traced column to the scale (linear or log), resample to a
 *     regular depth step, write LAS 2.0 when usable.
 *
 * A digitized curve is usable only when every blocking check passes. Header OCR
 * is never curve interpretation; this module reads only the depth numbers and the
 * track scale, and traces pixels.
 */
import type { DigitizedCurveEvidence } from "../../brain/contracts";
import { pageGray, pageImage, type GrayImage } from "./raster-log-image";
import { compressionName, decodeTiffGray, isTiff, tiffInfo } from "./tiff";
import { connectPieces, inColour, keepsPiece, SEP, type SeparationSpec } from "./raster-separate";
import type { HybridRecord, VisionHook } from "./log-vision/types";

// ── public types ──────────────────────────────────────────────────────────

export interface OcrWord { text: string; confidence: number; x0: number; y0: number; x1: number; y1: number }
/** OCR of a PNG; "digits": 0–9 in a block of lines; "line": one line of a number (0–9 . -); "text": sparse text. */
export interface OcrEngine { recognize(png: Buffer, mode: "digits" | "text" | "line"): Promise<OcrWord[]>; terminate?(): Promise<void> }

export interface ScaleInput { left: number; right: number; log: boolean; source: string; confidence: number | null }

export interface DigitizeOptions {
  /** 1 = the track left of the depth column; 2, 3 … = tracks right of it, left to right. */
  track: number;
  /** Adjacent tracks the curve's scale spans (2 for a scale printed across tracks 2 and 3). */
  trackSpan?: number;
  mnemonic: string;
  unit: string;
  /** Scale from evidence; when absent it is read on the log by OCR. */
  scale?: ScaleInput | null;
  /** Restrict to a depth window (ft). */
  depthWindow?: { topFt: number; baseFt: number } | null;
  /** 1-based section index (as listed in the result); default: the best calibrated section. */
  section?: number | null;
  stepFt?: number;
  /** Pixels per inch of the image as given (after any reduction). */
  dpi: number;
  ocr: OcrEngine;
  /** Visual metadata from a multimodal model, verified by rules H1–H7 (log-vision/); used when the scale is read on the log. */
  vision?: VisionHook | null;
}

export interface QcCheck { check: string; passed: boolean; detail: string; blocking: boolean }
export interface TrackInfo { index: number; x0: number; x1: number; gridLines: number[] }
export interface SectionInfo { index: number; y0: number; y1: number; depthTopFt: number | null; depthBaseFt: number | null; pxPerFt: number | null; labels: number; calibrated: boolean; detail: string }
export interface DepthLabel { y: number; text: string; value: number | null; confidence: number; inlier: boolean; tieY: number | null }

export interface DigitizeResult {
  evidence: Omit<DigitizedCurveEvidence, "scan"> & { blockingChecks: string[] };
  sections: SectionInfo[];
  section: SectionInfo | null;
  tracks: TrackInfo[];
  labels: DepthLabel[];
  scaleRead: { left: number | null; right: number | null; log: boolean | null; confidence: number | null; text: string; detail: string; label?: string } | null;
  /** Resampled curve (depth ft, value or null). */
  curve: { depthFt: number; value: number | null }[];
  trace: { rows: number; traced: number; offScale: number; wraps: number; restarts: number; competingRows: number };
  /** The visual metadata used or refused (model, prompt version, proposal, H-rule results, cost), when a vision model was asked. */
  hybrid?: HybridRecord;
}

// ── image helpers ─────────────────────────────────────────────────────────

export function otsu(img: GrayImage): number {
  const hist = new Float64Array(256), step = Math.max(1, Math.floor(img.data.length / 2e6));
  let n = 0;
  for (let i = 0; i < img.data.length; i += step) { hist[img.data[i]]++; n++; }
  let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sB = 0, wB = 0, best = 0, t = 128;
  for (let i = 0; i < 256; i++) {
    wB += hist[i]; if (!wB) continue;
    const wF = n - wB; if (!wF) break;
    sB += i * hist[i];
    const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) ** 2;
    if (v > best) { best = v; t = i; }
  }
  // Thin rulings in a reduced (averaged) or bilevel scan are mid-grey: keep the threshold above 60% of the way from ink to paper.
  let ink = 0, paper = 255, acc = 0;
  for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc >= 0.01 * n) { ink = i; break; } }
  acc = 0; for (let i = 255; i >= 0; i--) { acc += hist[i]; if (acc >= 0.3 * n) { paper = i; break; } }
  return Math.max(70, Math.min(200, Math.max(t, Math.round(ink + 0.6 * (paper - ink)))));
}

interface Line { x0: number; x1: number; c: number; w: number; strength: number }

const median = (xs: number[]) => { if (!xs.length) return NaN; const s = [...xs].sort((a, b) => a - b); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };

/** Per block of rows (0.25 in), how many rows of each column belong to a vertical dark run of at least 0.2 in. */
export function verticalPresence(img: GrayImage, T: number, dpi: number) {
  const { width: W, height: H, data } = img;
  const Bh = Math.max(8, Math.round(0.25 * dpi)), L = Math.max(6, Math.round(0.2 * dpi));
  const nb = Math.ceil(H / Bh);
  const cnt = new Uint16Array(nb * W);
  const run = new Uint32Array(W);
  const flush = (x: number, yEnd: number) => {
    const len = run[x]; if (len < L) return;
    for (let y0 = yEnd - len; y0 < yEnd;) { const b = Math.floor(y0 / Bh), y1 = Math.min(yEnd, (b + 1) * Bh); cnt[b * W + x] += y1 - y0; y0 = y1; }
  };
  for (let y = 0; y < H; y++) {
    const o = y * W;
    for (let x = 0; x < W; x++) { if (data[o + x] < T) run[x]++; else if (run[x]) { flush(x, y); run[x] = 0; } }
  }
  for (let x = 0; x < W; x++) if (run[x]) flush(x, H);
  return { cnt, Bh, nb, W, H };
}

/** Sub-pixel centres of the vertical rulings present in one block. */
export function blockCentres(P: ReturnType<typeof verticalPresence>, b: number, frac = 0.6): number[] {
  const { cnt, Bh, W, H } = P, need = frac * Math.min(Bh, H - b * Bh), out: number[] = [];
  for (let x = 0; x < W;) {
    if (cnt[b * W + x] < need) { x++; continue; }
    let e = x, sw = 0, sx = 0; while (e + 1 < W && cnt[b * W + e + 1] >= need) e++;
    for (let k = x; k <= e; k++) { sw += cnt[b * W + k]; sx += k * cnt[b * W + k]; }
    if (e - x < 12) out.push(sx / sw);
    x = e + 1;
  }
  return out;
}

/**
 * Undo horizontal drift (scan skew, paper wander): follow the rulings block by block, matching each block's
 * ruling centres to the previous block's, and shift every row so the rulings stand vertical. In place.
 */
export function straighten(img: GrayImage, T: number, dpi: number): { maxShiftPx: number; blocks: number } {
  const P = verticalPresence(img, T, dpi);
  const shift = new Float64Array(P.nb);
  // Template of ruling positions in corrected coordinates; each block is aligned to it around the previous block's
  // shift, so a matching error in one block does not carry into the next.
  const tpl: { x: number; seen: number }[] = [];
  let cur = 0, used = 0;
  for (let b = 0; b < P.nb; b++) {
    const cs = blockCentres(P, b);
    if (cs.length >= 3 && tpl.length >= 3) {
      const d: number[] = [];
      for (const c of cs) { let best = Infinity; for (const t of tpl) { const e = c - (t.x + cur); if (Math.abs(e) < Math.abs(best)) best = e; } if (Math.abs(best) <= 4) d.push(best); }
      if (d.length >= Math.max(3, 0.4 * cs.length)) { cur += median(d); used++; }
    }
    shift[b] = cur;
    if (cs.length >= 3) {
      for (const c of cs) { const x = c - cur, t = tpl.find(t => Math.abs(t.x - x) <= 2); if (t) { t.x = 0.9 * t.x + 0.1 * x; t.seen = b; } else tpl.push({ x, seen: b }); }
      for (let i = tpl.length - 1; i >= 0; i--) if (b - tpl[i].seen > 40) tpl.splice(i, 1);
    }
  }
  // Reference: the median shift, so the correction is centred; smooth over 3 blocks.
  const ref = median([...shift]);
  const sm = new Float64Array(P.nb);
  for (let b = 0; b < P.nb; b++) { let s = 0, n = 0; for (let k = Math.max(0, b - 1); k <= Math.min(P.nb - 1, b + 1); k++) { s += shift[k]; n++; } sm[b] = s / n - ref; }
  let maxShift = 0;
  const row = new Uint8Array(img.width);
  for (let y = 0; y < img.height; y++) {
    const fb = (y + 0.5) / P.Bh - 0.5, b0 = Math.max(0, Math.min(P.nb - 1, Math.floor(fb))), b1 = Math.min(P.nb - 1, b0 + 1), t = Math.max(0, Math.min(1, fb - b0));
    const s = Math.round(sm[b0] * (1 - t) + sm[b1] * t);
    if (!s) continue;
    maxShift = Math.max(maxShift, Math.abs(s));
    const o = y * img.width;
    row.set(img.data.subarray(o, o + img.width));
    for (let x = 0; x < img.width; x++) { const sx = x + s; img.data[o + x] = sx >= 0 && sx < img.width ? row[sx] : 255; }
    // A colour scan's hue plane moves with its pixels.
    if (img.hue) { row.set(img.hue.subarray(o, o + img.width)); for (let x = 0; x < img.width; x++) { const sx = x + s; img.hue[o + x] = sx >= 0 && sx < img.width ? row[sx] : 0; } }
  }
  return { maxShiftPx: maxShift, blocks: used };
}

/** Row ranges where long vertical rulings persist (log body), with per-block column presence. */
function findSections(img: GrayImage, T: number, dpi: number) {
  const P = verticalPresence(img, T, dpi), { cnt, Bh, nb, W, H } = P;
  const present = (b: number, x: number) => cnt[b * W + x] >= 0.8 * Math.min(Bh, H - b * Bh);
  const groups = new Int32Array(nb);
  for (let b = 0; b < nb; b++) { let g = 0, prev = false; for (let x = 0; x < W; x++) { const p = present(b, x); if (p && !prev) g++; prev = p; } groups[b] = g; }
  const sections: { y0: number; y1: number; b0: number; b1: number }[] = [];
  for (let b = 0; b < nb;) {
    if (groups[b] < 4) { b++; continue; }
    let e = b; while (e + 1 < nb && (groups[e + 1] >= 4 || (e + 2 < nb && groups[e + 2] >= 4))) e++;
    if ((e - b + 1) * Bh >= 3 * dpi) sections.push({ y0: b * Bh, y1: Math.min(H, (e + 1) * Bh), b0: b, b1: e });
    b = e + 1;
  }
  const linesOf = (s: { b0: number; b1: number }): Line[] => {
    const nbs = s.b1 - s.b0 + 1, frac = new Float64Array(W);
    for (let x = 0; x < W; x++) { let k = 0; for (let b = s.b0; b <= s.b1; b++) if (present(b, x)) k++; frac[x] = k / nbs; }
    const out: Line[] = [];
    for (let x = 0; x < W;) {
      if (frac[x] < 0.6) { x++; continue; }
      let e = x, m = 0; while (e + 1 < W && frac[e + 1] >= 0.6) e++;
      for (let k = x; k <= e; k++) m = Math.max(m, frac[k]);
      out.push({ x0: x, x1: e, c: (x + e) / 2, w: e - x + 1, strength: m }); x = e + 1;
    }
    return out;
  };
  return sections.map(s => ({ y0: s.y0, y1: s.y1, lines: linesOf(s) }));
}

/** Fraction of dark pixels in a rectangle, sampling every `step` rows. */
function darkFrac(img: GrayImage, T: number, x0: number, x1: number, y0: number, y1: number, step = 2) {
  let d = 0, n = 0;
  for (let y = y0; y < y1; y += step) { const o = y * img.width; for (let x = x0; x <= x1; x++) { n++; if (img.data[o + x] < T) d++; } }
  return n ? d / n : 0;
}

interface Layout { depthCol: { x0: number; x1: number } | null; tracks: TrackInfo[]; detail: string }

function layoutOf(img: GrayImage, T: number, dpi: number, sec: { y0: number; y1: number; lines: Line[] }): Layout {
  const { lines } = sec;
  if (lines.length < 3) return { depthCol: null, tracks: [], detail: `only ${lines.length} vertical rulings` };
  let best: { i: number; frac: number } | null = null;
  for (let i = 0; i + 1 < lines.length; i++) {
    const gap = lines[i + 1].x0 - lines[i].x1;
    if (gap < 0.3 * dpi || gap > 1.4 * dpi) continue;
    const frac = darkFrac(img, T, lines[i].x1 + 2, lines[i + 1].x0 - 2, sec.y0, sec.y1, 4);
    if (frac < 0.08 && (!best || frac < best.frac)) best = { i, frac };
  }
  if (!best) return { depthCol: null, tracks: [], detail: "no ruling-free depth column between tracks" };
  const dl = lines[best.i], dr = lines[best.i + 1];
  // An outer ruling that is thinner than the ruling inside it and off the grid spacing is a page margin or frame
  // line, not the track edge (the track edge is the heavy line); drop it.
  const trimOuter = (ls: Line[], fromLeft: boolean): Line[] => {
    let a = ls.slice();
    for (let k = 0; k < 2 && a.length >= 4; k++) {
      const o = fromLeft ? a[0] : a[a.length - 1], n = fromLeft ? a[1] : a[a.length - 2], inner = fromLeft ? a.slice(1) : a.slice(0, -1);
      const sp = median(inner.slice(1).map((l, i) => Math.abs(l.c - inner[i].c))), gap = Math.abs(n.c - o.c);
      if (n.w >= o.w + 2 && Math.abs(gap - sp) > 0.25 * sp) { trimmed.push(Math.round(o.c)); a = fromLeft ? a.slice(1) : a.slice(0, -1); } else break;
    }
    return a;
  };
  const trimmed: number[] = [];
  const left = trimOuter(lines.slice(0, best.i + 1), true), right = trimOuter(lines.slice(best.i + 1), false);
  const tracks: TrackInfo[] = [];
  const grid = (a: number, b: number) => lines.filter(l => l.c > a + 1 && l.c < b - 1).map(l => l.c);
  if (left.length >= 2 && dl.c - left[0].c > 0.8 * dpi) tracks.push({ index: 1, x0: left[0].c, x1: dl.c, gridLines: grid(left[0].c, dl.c) });
  if (right.length >= 2) {
    const wMed = median(right.map(l => l.w));
    const heavy = right.slice(1, -1).filter(l => l.w >= Math.max(2, 1.5 * wMed));
    let bounds = [dr.c, ...heavy.map(l => l.c), right[right.length - 1].c];
    const t1w = tracks[0] ? tracks[0].x1 - tracks[0].x0 : null;
    if (bounds.length === 2 && t1w && bounds[1] - bounds[0] > 1.6 * t1w) {
      const mid = (bounds[0] + bounds[1]) / 2, near = right.filter(l => Math.abs(l.c - mid) < 0.03 * (bounds[1] - bounds[0])).sort((a, b) => Math.abs(a.c - mid) - Math.abs(b.c - mid))[0];
      if (near) bounds = [bounds[0], near.c, bounds[1]];
    }
    // Prefer API track widths: when track 1 is known, split the right side into tracks of about its width,
    // at the ruling nearest each expected boundary (heavy rulings may mark half-track divisions).
    if (t1w) {
      const total = right[right.length - 1].c - dr.c, k = Math.round(total / t1w);
      if (k >= 1 && Math.abs(total / k - t1w) < 0.15 * t1w) {
        const want = Array.from({ length: k - 1 }, (_, i) => dr.c + ((i + 1) * total) / k);
        const picked = want.map(w => right.slice().sort((a, b) => Math.abs(a.c - w) - Math.abs(b.c - w))[0]).filter(l => l && Math.abs(l.c - (want[0] + 0)) >= 0).map(l => l.c);
        if (picked.every((c, i) => Math.abs(c - want[i]) < 0.04 * total)) bounds = [dr.c, ...picked, right[right.length - 1].c];
      }
    }
    bounds = bounds.filter((b, i) => i === 0 || b - bounds[i - 1] > 0.5 * dpi);
    for (let i = 0; i + 1 < bounds.length; i++) tracks.push({ index: i + 2, x0: bounds[i], x1: bounds[i + 1], gridLines: grid(bounds[i], bounds[i + 1]) });
  }
  return { depthCol: { x0: dl.x1 + 1, x1: dr.x0 - 1 }, tracks, detail: `depth column ${dl.x1 + 1}–${dr.x0 - 1} px; ${tracks.length} track(s)${trimmed.length ? `; margin line(s) at ${trimmed.join(", ")} px left out` : ""}` };
}

// ── depth labels ──────────────────────────────────────────────────────────

interface Cluster { y0: number; y1: number; x0: number; x1: number }

function labelClusters(img: GrayImage, T: number, dpi: number, col: { x0: number; x1: number }, y0: number, y1: number): Cluster[] {
  const xa = col.x0 + 2, xb = col.x1 - 2, w = xb - xa + 1;
  if (w < 4) return [];
  const rows: number[] = [];
  for (let y = y0; y < y1; y++) {
    let d = 0; const o = y * img.width;
    for (let x = xa; x <= xb; x++) if (img.data[o + x] < T) d++;
    rows.push(d > 0 && d < 0.7 * w ? d : 0);
  }
  const join = Math.max(2, Math.round(0.04 * dpi)), out: Cluster[] = [];
  for (let i = 0; i < rows.length;) {
    if (!rows[i]) { i++; continue; }
    let e = i, gap = 0;
    for (let k = i + 1; k < rows.length; k++) { if (rows[k]) { e = k; gap = 0; } else if (++gap > join) break; }
    const h = e - i + 1;
    if (h >= 0.05 * dpi && h <= 0.8 * dpi) {
      let x0 = Infinity, x1 = -Infinity;
      for (let y = y0 + i; y <= y0 + e; y++) { const o = y * img.width; for (let x = xa; x <= xb; x++) if (img.data[o + x] < T) { if (x < x0) x0 = x; if (x > x1) x1 = x; } }
      if (x1 - x0 + 1 >= 0.03 * dpi) out.push({ y0: y0 + i, y1: y0 + e, x0, x1 });
    }
    i = e + 1;
  }
  return out;
}

/** Upright, upscaled patch of a cluster; rot: 0, 90 (turn clockwise) or -90. */
function patch(img: GrayImage, c: Cluster, rot: number, up: number, pad: number) {
  const x0 = Math.max(0, c.x0 - pad), x1 = Math.min(img.width - 1, c.x1 + pad), y0 = Math.max(0, c.y0 - pad), y1 = Math.min(img.height - 1, c.y1 + pad);
  const sw = x1 - x0 + 1, sh = y1 - y0 + 1;
  const w = (rot ? sh : sw) * up, h = (rot ? sw : sh) * up, data = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const u = Math.floor(x / up), v = Math.floor(y / up);
    // rot 90 (clockwise): dest(u,v) ← src(x = v, y = sh-1-u); rot -90: src(x = sw-1-v, y = u)
    const sx = rot === 90 ? v : rot === -90 ? sw - 1 - v : u, sy = rot === 90 ? sh - 1 - u : rot === -90 ? u : v;
    data[y * w + x] = img.data[(y0 + sy) * img.width + x0 + sx];
  }
  return { width: w, height: h, data };
}

export async function toPng(img: GrayImage): Promise<Buffer> {
  const { createCanvas } = await import("@napi-rs/canvas");
  const c = createCanvas(img.width, img.height), g = c.getContext("2d");
  const id = g.createImageData(img.width, img.height);
  for (let i = 0; i < img.data.length; i++) { const v = img.data[i]; id.data[i * 4] = v; id.data[i * 4 + 1] = v; id.data[i * 4 + 2] = v; id.data[i * 4 + 3] = 255; }
  g.putImageData(id, 0, 0);
  return c.toBuffer("image/png");
}

/** OCR every cluster at one rotation, stacked into a single image; returns text and confidence per cluster. */
async function readClusters(img: GrayImage, clusters: Cluster[], rot: number, dpi: number, ocr: OcrEngine) {
  const pad = Math.max(2, Math.round(0.02 * dpi));
  const short = (c: Cluster) => (rot ? c.x1 - c.x0 + 1 : c.y1 - c.y0 + 1);
  const up = Math.max(1, Math.min(4, Math.round(36 / Math.max(1, median(clusters.map(short))))));
  const patches = clusters.map(c => patch(img, c, rot, up, pad));
  // Patches are stacked into sheets; a long log has hundreds of depth numbers, and the OCR engine refuses (and its
  // worker dies on) images taller than 32,767 px, so each sheet stays under 30,000 px.
  const gapY = 24, W = Math.max(...patches.map(p => p.width)) + 40, out: { text: string; confidence: number }[] = [];
  for (let i = 0; i < patches.length;) {
    let j = i, Hh = gapY;
    while (j < patches.length && (j === i || Hh + patches[j].height + gapY <= 30000)) { Hh += patches[j].height + gapY; j++; }
    const sheet = { width: W, height: Hh, data: new Uint8Array(W * Hh).fill(255) };
    const slots: { y0: number; y1: number }[] = [];
    let y = gapY;
    for (const p of patches.slice(i, j)) { for (let r = 0; r < p.height; r++) sheet.data.set(p.data.subarray(r * p.width, (r + 1) * p.width), (y + r) * W + 20); slots.push({ y0: y, y1: y + p.height }); y += p.height + gapY; }
    const words = await ocr.recognize(await toPng(sheet), "digits");
    for (const s of slots) {
      const ws = words.filter(w => { const cy = (w.y0 + w.y1) / 2; return cy >= s.y0 - gapY / 2 && cy < s.y1 + gapY / 2; }).sort((a, b) => a.x0 - b.x0);
      out.push({ text: ws.map(w => w.text).join("").replace(/\D/g, ""), confidence: ws.length ? Math.min(...ws.map(w => w.confidence)) : 0 });
    }
    i = j;
  }
  return out;
}

interface Fit { a: number; b: number; inliers: number[]; rmsFt: number; maxFt: number }

/** Robust depth = a + b·y over (y, value) labels: every pair proposes a line; the most-agreeing one is refined by least squares. */
export function fitDepth(pts: { y: number; v: number }[], tolPx: number): Fit | null {
  if (pts.length < 2) return null;
  let best: { inl: number[]; err: number } | null = null;
  for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
    const dy = pts[j].y - pts[i].y, dv = pts[j].v - pts[i].v;
    if (dy <= 0 || dv <= 0) continue;
    const b = dv / dy, a = pts[i].v - b * pts[i].y;
    const inl: number[] = []; let err = 0;
    for (let k = 0; k < pts.length; k++) { const e = Math.abs(pts[k].y - (pts[k].v - a) / b); if (e <= tolPx) { inl.push(k); err += e; } }
    if (!best || inl.length > best.inl.length || (inl.length === best.inl.length && err < best.err)) best = { inl, err };
  }
  if (!best || best.inl.length < 2) return null;
  const P = best.inl.map(k => pts[k]), n = P.length;
  const my = P.reduce((s, p) => s + p.y, 0) / n, mv = P.reduce((s, p) => s + p.v, 0) / n;
  const sxy = P.reduce((s, p) => s + (p.y - my) * (p.v - mv), 0), sxx = P.reduce((s, p) => s + (p.y - my) ** 2, 0);
  if (sxx === 0) return null;
  const b = sxy / sxx, a = mv - b * my;
  const res = P.map(p => p.v - (a + b * p.y));
  return { a, b, inliers: best.inl, rmsFt: Math.sqrt(res.reduce((s, r) => s + r * r, 0) / n), maxFt: Math.max(...res.map(Math.abs)) };
}

/** Horizontal grid lines inside a track: rows where most of the width is dark, grouped. */
function horizontalLines(img: GrayImage, T: number, x0: number, x1: number, y0: number, y1: number) {
  const xa = Math.ceil(x0) + 3, xb = Math.floor(x1) - 3, w = xb - xa + 1;
  const isLine = new Uint8Array(y1 - y0);
  for (let y = y0; y < y1; y++) { let d = 0; const o = y * img.width; for (let x = xa; x <= xb; x++) if (img.data[o + x] < T) d++; if (d >= 0.45 * w) isLine[y - y0] = 1; }
  const out: { y: number; t: number }[] = [];
  for (let i = 0; i < isLine.length;) { if (!isLine[i]) { i++; continue; } let e = i; while (e + 1 < isLine.length && isLine[e + 1]) e++; out.push({ y: y0 + (i + e) / 2, t: e - i + 1 }); i = e + 1; }
  return { lines: out, mask: isLine };
}

/** Depth as a function of image row: the robust line, or (when it predicts tie points better) piecewise-linear through them. */
export interface DepthMap { at(y: number): number; yAt(d: number): number; piecewise: boolean; residualFt: number; detail: string }

/**
 * Choose between the straight-line depth fit and piecewise-linear interpolation through the tie points, by
 * leave-one-out error: each interior tie point is predicted from the line refitted without it, and from its two
 * neighbours. Piecewise is used only when it predicts clearly better (paper stretch, a drifting recorder), and its
 * reported residual is that leave-one-out error, not zero.
 */
export function depthMap(fit: Fit, ties: { y: number; v: number }[]): DepthMap {
  const line: DepthMap = { at: y => fit.a + fit.b * y, yAt: d => (d - fit.a) / fit.b, piecewise: false, residualFt: fit.rmsFt, detail: "straight-line fit" };
  const tp = [...ties].sort((p, q) => p.y - q.y).filter((p, i, a) => i === 0 || (p.y > a[i - 1].y && p.v > a[i - 1].v));
  if (tp.length < 6) return line;
  const rms = (xs: number[]) => Math.sqrt(xs.reduce((s, x) => s + x * x, 0) / xs.length);
  const looLine = tp.slice(1, -1).map(p => { const q = tp.filter(x => x !== p), n = q.length, my = q.reduce((s, x) => s + x.y, 0) / n, mv = q.reduce((s, x) => s + x.v, 0) / n; let sxy = 0, sxx = 0; for (const x of q) { sxy += (x.y - my) * (x.v - mv); sxx += (x.y - my) ** 2; } const b = sxy / sxx; return p.v - (mv + b * (p.y - my)); });
  const looPiece = tp.slice(1, -1).map((p, k) => { const a = tp[k], b = tp[k + 2]; return p.v - (a.v + ((b.v - a.v) * (p.y - a.y)) / (b.y - a.y)); });
  const rL = rms(looLine), rP = rms(looPiece);
  if (!(rP < 0.7 * rL && rL > 0.3)) return { ...line, detail: `straight-line fit (leave-one-out ${rL.toFixed(2)} ft; piecewise ${rP.toFixed(2)} ft is not better)` };
  const seg = (y: number) => { let k = 0; while (k < tp.length - 2 && y > tp[k + 1].y) k++; return k; };
  const at = (y: number) => {
    if (y <= tp[0].y) return tp[0].v + fit.b * (y - tp[0].y);
    if (y >= tp[tp.length - 1].y) return tp[tp.length - 1].v + fit.b * (y - tp[tp.length - 1].y);
    const k = seg(y), a = tp[k], b = tp[k + 1]; return a.v + ((b.v - a.v) * (y - a.y)) / (b.y - a.y);
  };
  const yAt = (d: number) => {
    if (d <= tp[0].v) return tp[0].y + (d - tp[0].v) / fit.b;
    if (d >= tp[tp.length - 1].v) return tp[tp.length - 1].y + (d - tp[tp.length - 1].v) / fit.b;
    let k = 0; while (k < tp.length - 2 && d > tp[k + 1].v) k++;
    const a = tp[k], b = tp[k + 1]; return a.y + ((d - a.v) * (b.y - a.y)) / (b.v - a.v);
  };
  return { at, yAt, piecewise: true, residualFt: rP, detail: `piecewise-linear through ${tp.length} tie points (leave-one-out ${rP.toFixed(2)} ft vs ${rL.toFixed(2)} ft for a straight line)` };
}

interface Calibration { map: DepthMap | null; fit: Fit | null; labels: DepthLabel[]; method: string; tiePoints: number; detail: string; step: number | null; monotonic: boolean; agree: number; gridFt: number | null; gridOk: boolean | null }

async function calibrate(img: GrayImage, T: number, dpi: number, sec: { y0: number; y1: number }, lay: Layout, ocr: OcrEngine): Promise<Calibration> {
  const none = (detail: string): Calibration => ({ map: null, fit: null, labels: [], method: "none", tiePoints: 0, detail, step: null, monotonic: false, agree: 0, gridFt: null, gridOk: null });
  if (!lay.depthCol) return none(lay.detail);
  const ext = Math.round(0.15 * dpi), clusters = labelClusters(img, T, dpi, lay.depthCol, Math.max(0, sec.y0 - ext), Math.min(img.height, sec.y1 + ext));
  if (clusters.length < 3) return none(`${clusters.length} text marks in the depth column`);
  const tall = clusters.filter(c => c.y1 - c.y0 > 1.4 * (c.x1 - c.x0)).length > clusters.length / 2;
  const tolPx = Math.max(3, 0.06 * dpi);
  let bestRead: { rot: number; reads: { text: string; confidence: number }[]; fit: Fit | null; pts: { y: number; v: number; k: number }[] } | null = null;
  for (const rot of tall ? [90, -90] : [0]) {
    const reads = await readClusters(img, clusters, rot, dpi, ocr);
    const pts = reads.map((r, k) => ({ y: (clusters[k].y0 + clusters[k].y1) / 2, v: r.text.length >= 2 && r.text.length <= 5 ? Number(r.text) : NaN, k })).filter(p => Number.isFinite(p.v) && p.v > 0 && p.v < 40000);
    const fit = fitDepth(pts, tolPx);
    const score = (fit?.inliers.length ?? 0) * 1000 - (fit?.rmsFt ?? 0);
    const bestScore = bestRead ? (bestRead.fit?.inliers.length ?? 0) * 1000 - (bestRead.fit?.rmsFt ?? 0) : -Infinity;
    if (score > bestScore) bestRead = { rot, reads, fit, pts };
  }
  const { reads, fit: fit0, pts, rot } = bestRead!;
  const inl = new Set((fit0?.inliers ?? []).map(i => pts[i].k));
  const labels: DepthLabel[] = clusters.map((c, k) => ({ y: (c.y0 + c.y1) / 2, text: reads[k].text, value: reads[k].text && Number.isFinite(Number(reads[k].text)) ? Number(reads[k].text) : null, confidence: reads[k].confidence, inlier: inl.has(k), tieY: null }));
  const parsed = pts.length;
  if (!fit0 || fit0.inliers.length < 2) return { ...none(`${parsed} numbers read in the depth column; no two agree on a depth scale`), labels };
  const inLabels = labels.filter(l => l.inlier).sort((a, b) => a.y - b.y);
  const vals = inLabels.map(l => l.value!);
  const diffs = vals.slice(1).map((v, i) => v - vals[i]);
  const monotonic = diffs.every(d => d > 0);
  const step = diffs.length ? median(diffs.map(d => d)) : null;
  // Heavy grid line next to each label (adjacent track), at a consistent offset → tie points.
  const tr = lay.tracks.find(t => t.index === 2) ?? lay.tracks[0];
  let fitPts = pts.map(p => ({ y: p.y, v: p.v }));
  let fit = fit0, method = `depth numbers read by OCR (${rot ? `turned ${rot > 0 ? "clockwise" : "anticlockwise"}` : "upright"}), label centres as tie points`;
  let gridFt: number | null = null, gridOk: boolean | null = null;
  if (tr) {
    const { lines } = horizontalLines(img, T, tr.x0, tr.x1, sec.y0, sec.y1);
    const ties: { y: number; v: number; off: number; l: DepthLabel }[] = [];
    for (const l of inLabels) {
      const c = clusters[labels.indexOf(l)], half = (c.y1 - c.y0) / 2 + 0.04 * dpi;
      const cand = lines.filter(g => Math.abs(g.y - l.y) <= half).sort((a, b) => b.t - a.t || Math.abs(a.y - l.y) - Math.abs(b.y - l.y))[0];
      if (cand && cand.t >= 2) ties.push({ y: cand.y, v: l.value!, off: cand.y - l.y, l });
    }
    const offMed = median(ties.map(t => t.off)), mad = median(ties.map(t => Math.abs(t.off - offMed)));
    if (ties.length >= Math.max(3, 0.7 * inLabels.length) && mad <= 0.015 * dpi) {
      const f2 = fitDepth(ties.map(t => ({ y: t.y, v: t.v })), tolPx);
      if (f2 && f2.inliers.length >= 0.8 * ties.length) { fit = f2; fitPts = ties.map(t => ({ y: t.y, v: t.v })); method = `depth numbers read by OCR, tied to the heavy grid line beside each number (offset ${(offMed / dpi).toFixed(2)} in, consistent within ${(mad / dpi).toFixed(3)} in)`; for (const t of ties) t.l.tieY = t.y; }
    }
    // Minor grid spacing vs the fit.
    const ys = lines.map(g => g.y), d = ys.slice(1).map((y, i) => y - ys[i]).filter(x => x > 2);
    if (d.length >= 10) {
      gridFt = median(d) * fit.b;
      const nice = [1, 2, 5, 10, 20, 25, 50, 100].find(n => Math.abs(gridFt! - n) / n < 0.1);
      gridOk = nice !== undefined;
    }
  }
  const map = depthMap(fit, fit.inliers.map(i => fitPts[i]));
  if (map.piecewise) method += `; ${map.detail}`;
  return { map, fit, labels, method, tiePoints: fit.inliers.length, detail: `${parsed} of ${clusters.length} depth marks read as numbers; ${fit0.inliers.length} agree`, step, monotonic, agree: fit0.inliers.length / Math.max(1, parsed), gridFt, gridOk };
}

// ── scale ─────────────────────────────────────────────────────────────────

/** A crop of the image with long rulings whitened (see clearRulings), read through `at` in image coordinates. */
export interface CleanCrop { at(x: number, y: number): number; xa: number; xb: number; y0: number; y1: number; crop: GrayImage }

/** Copy rows [y0, y1) and columns [xa, xb] of the image and whiten the rulings in the copy. */
export function cleanCrop(img: GrayImage, dpi: number, xa: number, xb: number, y0: number, y1: number): CleanCrop {
  const crop = { width: xb - xa + 1, height: y1 - y0, data: new Uint8Array((xb - xa + 1) * (y1 - y0)) };
  for (let y = 0; y < crop.height; y++) crop.data.set(img.data.subarray((y0 + y) * img.width + xa, (y0 + y) * img.width + xb + 1), y * crop.width);
  // Box borders and grid lines next to a number read as "1" or "|" (e.g. "|0" → "10"): whiten long rulings first.
  clearRulings(crop, otsu(crop), dpi);
  const at = (x: number, y: number) => (x >= xa && x <= xb && y >= y0 && y < y1 ? crop.data[(y - y0) * crop.width + x - xa] : 255);
  return { at, xa, xb, y0, y1, crop };
}

/** Sparse OCR of the scale box above a span (`aboveIn`, default 1.6 in, above the body top; the span widened by 15% each side), rulings whitened first. */
export async function scaleBoxWords(img: GrayImage, dpi: number, x0: number, x1: number, bodyTop: number, ocr: OcrEngine, aboveIn = 1.6): Promise<{ words: OcrWord[]; text: string; box: CleanCrop } | null> {
  const y0 = Math.max(0, Math.round(bodyTop - aboveIn * dpi)), y1 = Math.min(img.height, Math.round(bodyTop + 0.05 * dpi));
  const pad = 0.15 * (x1 - x0), xa = Math.max(0, Math.round(x0 - pad)), xb = Math.min(img.width - 1, Math.round(x1 + pad));
  if (y1 - y0 < 10) return null;
  const box = cleanCrop(img, dpi, xa, xb, y0, y1), crop = box.crop;
  const up = dpi < 250 ? 2 : 1;
  const big = up === 1 ? crop : (() => { const w = crop.width * up, h = crop.height * up, d = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d[y * w + x] = crop.data[Math.floor(y / up) * crop.width + Math.floor(x / up)]; return { width: w, height: h, data: d }; })();
  const words = (await ocr.recognize(await toPng(big), "text")).map(w => ({ ...w, x0: w.x0 / up + xa, x1: w.x1 / up + xa, y0: w.y0 / up + y0, y1: w.y1 / up + y0 }));
  return { words, text: words.map(w => w.text).join(" "), box };
}

/**
 * Read one printed number on its own: the box (padded by `pad` px) is tightened to its glyphs — the longest band of
 * rows holding ink, then the columns holding ink in it (drops specks left by dotted rulings) — enlarged to a size the
 * OCR reads reliably, and read as one line of digits (then as digits if line mode drops a lone glyph). The value is
 * NaN unless exactly one word was read.
 */
export async function tightReread(c: CleanCrop, box: { x0: number; y0: number; x1: number; y1: number }, pad: number, dpi: number, ocr: OcrEngine): Promise<{ value: number; text: string; confidence: number }> {
  const { at, xa, xb, y0, y1 } = c, p = Math.round(pad);
  let xa2 = Math.max(xa, Math.round(box.x0) - p), xb2 = Math.min(xb, Math.round(box.x1) + p), ya = Math.max(y0, Math.round(box.y0) - p), yb = Math.min(y1 - 1, Math.round(box.y1) + p);
  const T2 = 128, inkRow = (y: number) => { for (let x = xa2; x <= xb2; x++) if (at(x, y) < T2) return true; return false; };
  let bs = -1, be = -1;
  for (let y = ya, s0 = -1; y <= yb + 1; y++) { const ink = y <= yb && inkRow(y); if (ink && s0 < 0) s0 = y; else if (!ink && s0 >= 0) { if (y - s0 > be - bs) { bs = s0; be = y; } s0 = -1; } }
  if (bs >= 0) {
    let cx0 = xb2, cx1 = xa2; for (let y = bs; y < be; y++) for (let x = xa2; x <= xb2; x++) if (at(x, y) < T2) { cx0 = Math.min(cx0, x); cx1 = Math.max(cx1, x); }
    const q = Math.max(2, Math.round(0.01 * dpi)); ya = Math.max(y0, bs - q); yb = Math.min(y1 - 1, be - 1 + q); xa2 = Math.max(xa, cx0 - q); xb2 = Math.min(xb, cx1 + q);
  }
  if (xb2 < xa2 || yb < ya) return { value: NaN, text: "", confidence: 0 };
  const w = xb2 - xa2 + 1, h = yb - ya + 1, u = Math.max(1, Math.min(6, Math.round(40 / Math.max(4, be - bs)))), pw = w * u + 60, ph = h * u + 60, d = new Uint8Array(pw * ph).fill(255);
  for (let y = 0; y < h * u; y++) for (let x = 0; x < w * u; x++) d[(y + 30) * pw + x + 30] = at(xa2 + Math.floor(x / u), ya + Math.floor(y / u));
  const png = await toPng({ width: pw, height: ph, data: d });
  let ws = (await ocr.recognize(png, "line")).filter(q => /\d/.test(q.text));
  if (!ws.length) ws = (await ocr.recognize(png, "digits")).filter(q => /\d/.test(q.text)); // a lone digit is often dropped in line mode
  return { value: ws.length === 1 ? Number(ws[0].text.replace(/[^\d.-]/g, "")) : NaN, text: ws.map(q => q.text).join(" "), confidence: ws.length === 1 ? ws[0].confidence : 0 };
}

/** Numbers printed just above the span (the scale box): leftmost near the left edge, rightmost near the right edge. */
async function readScale(img: GrayImage, dpi: number, x0: number, x1: number, bodyTop: number, ocr: OcrEngine) {
  const sb = await scaleBoxWords(img, dpi, x0, x1, bodyTop, ocr);
  if (!sb) return null;
  const { words, text } = sb, { at, xa, xb, y0, y1 } = sb.box;
  const nums = words.map(w => ({ w, v: Number(w.text.replace(/[,]/g, "").replace(/^[^\d.-]+|[^\d.]+$/g, "")) })).filter(n => /\d/.test(n.w.text) && Number.isFinite(n.v));
  const span = x1 - x0, tol = 0.12 * span;
  const near = (x: number) => nums.filter(n => Math.abs((n.w.x0 + n.w.x1) / 2 - x) <= tol || Math.abs(n.w.x0 - x) <= tol / 2 || Math.abs(n.w.x1 - x) <= tol / 2);
  const L = near(x0), R = near(x1);
  // A lone number at one edge (sparse OCR often drops a single glyph such as "0"): read the other edge of that printed line on its own.
  const probe = async (n: typeof nums[number], atX: number) => {
    const cy = (n.w.y0 + n.w.y1) / 2, hh = Math.max(n.w.y1 - n.w.y0, 0.06 * dpi) * 0.9;
    const ya = Math.max(y0, Math.round(cy - hh)), yb = Math.min(y1 - 1, Math.round(cy + hh));
    const xa2 = Math.max(xa, Math.round(atX - 0.1 * span)), xb2 = Math.min(xb, Math.round(atX + 0.1 * span));
    const w = xb2 - xa2 + 1, h = yb - ya + 1, u = Math.max(1, Math.round(48 / h)), pw = w * u + 40, ph = h * u + 40, d = new Uint8Array(pw * ph).fill(255);
    for (let y = 0; y < h * u; y++) for (let x = 0; x < w * u; x++) d[(y + 20) * pw + x + 20] = at(xa2 + Math.floor(x / u), ya + Math.floor(y / u));
    const ws = await ocr.recognize(await toPng({ width: pw, height: ph, data: d }), "line");
    return ws.filter(q => /\d/.test(q.text)).map(q => ({ w: { ...q, x0: xa2 + (q.x0 - 20) / u, x1: xa2 + (q.x1 - 20) / u, y0: ya + (q.y0 - 20) / u, y1: ya + (q.y1 - 20) / u }, v: Number(q.text.replace(/[^\d.-]/g, "")) })).filter(q => Number.isFinite(q.v));
  };
  if (L.length && !R.length) for (const l of L) { const got = (await probe(l, x1)).filter(q => near(x1).length === 0 && Math.abs((q.w.x0 + q.w.x1) / 2 - x1) <= tol); R.push(...got); nums.push(...got); }
  else if (R.length && !L.length) for (const r of R) { const got = (await probe(r, x0)).filter(q => Math.abs((q.w.x0 + q.w.x1) / 2 - x0) <= tol); L.push(...got); nums.push(...got); }
  // Pair a left and right number on the same printed line (closest in y).
  let pair: { l: typeof nums[number]; r: typeof nums[number] } | null = null, pairs = 0;
  for (const l of L) for (const r of R) {
    if (l === r || Math.abs((l.w.y0 + l.w.y1) / 2 - (r.w.y0 + r.w.y1) / 2) > 0.08 * dpi) continue;
    pairs++;
    if (!pair || (l.w.y1 > pair.l.w.y1)) pair = { l, r };
  }
  if (!pair) return { left: null, right: null, log: null, confidence: null, text, detail: `no number pair at both edges of the track in the scale box (${nums.length} numbers read)` };
  const row = nums.filter(n => Math.abs((n.w.y0 + n.w.y1) / 2 - (pair!.l.w.y0 + pair!.l.w.y1) / 2) <= 0.08 * dpi).sort((a, b) => a.w.x0 - b.w.x0).map(n => n.v);
  let log: boolean | null = null;
  if (row.length >= 3 && row.every(v => v > 0)) {
    const r = row.slice(1).map((v, i) => v / row[i]), d = row.slice(1).map((v, i) => v - row[i]);
    const cv = (xs: number[]) => { const m = xs.reduce((s, x) => s + x, 0) / xs.length; return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / xs.length) / Math.abs(m || 1); };
    log = cv(r) < 0.05 && Math.abs(r[0] - 1) > 0.5 ? true : cv(d) < 0.05 ? false : null;
  }
  // Words between the two end numbers on their printed line: the curve's name (identification only, never a value).
  const pl = pair.l, pr = pair.r, cy = (pl.w.y0 + pl.w.y1 + pr.w.y0 + pr.w.y1) / 4;
  const label = words.filter(w => !/\d/.test(w.text) && w.x0 >= pl.w.x1 - 2 && w.x1 <= pr.w.x0 + 2 && Math.abs((w.y0 + w.y1) / 2 - cy) <= 0.08 * dpi).map(w => w.text).join(" ");
  // Confirm each end number on its own: a tight, cleaned, enlarged crop read as one line of digits.
  const verify = async (n: typeof nums[number]) => {
    const r = await tightReread(sb.box, n.w, 0.03 * dpi, dpi, ocr);
    return { same: r.value === n.v, confidence: r.confidence, text: r.text };
  };
  const [vl, vr] = [await verify(pl), await verify(pr)];
  const confidence = vl.same && vr.same ? Math.max(Math.min(pl.w.confidence, pr.w.confidence), Math.min(vl.confidence, vr.confidence)) : 0;
  const check = vl.same && vr.same ? `each confirmed on its own (confidence ${Math.round(vl.confidence)}, ${Math.round(vr.confidence)})` : `re-reading each number on its own gave "${vl.text}" and "${vr.text}", which does not confirm the pair`;
  return { left: pl.v, right: pr.v, log, confidence, text, label, detail: `${pl.w.text} at the left edge and ${pr.w.text} at the right edge of the scale box, ${check}${label ? `; named "${label}"` : ""}${pairs > 1 ? `; ${pairs} candidate pairs (more than one scale printed)` : ""}${row.length >= 3 ? `; printed line: ${row.join(" ")}` : ""}` };
}

/**
 * Whiten rulings in a header crop so OCR sees only glyphs: horizontal dark runs of at least 0.3 in and vertical dark
 * runs of at least 0.17 in (taller than printed digits). In place.
 */
export function clearRulings(g: GrayImage, T: number, dpi: number) {
  const { width: W, height: H, data } = g, hMin = Math.round(0.3 * dpi), vMin = Math.round(0.17 * dpi);
  const kill = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) { let s = -1; for (let x = 0; x <= W; x++) { const d = x < W && data[y * W + x] < T; if (d && s < 0) s = x; else if (!d && s >= 0) { if (x - s >= hMin) kill.fill(1, y * W + s, y * W + x); s = -1; } } }
  for (let x = 0; x < W; x++) { let s = -1; for (let y = 0; y <= H; y++) { const d = y < H && data[y * W + x] < T; if (d && s < 0) s = y; else if (!d && s >= 0) { if (y - s >= vMin) for (let k = s; k < y; k++) kill[k * W + x] = 1; s = -1; } } }
  for (let i = 0; i < data.length; i++) if (kill[i]) data[i] = 255;
}

/** Is the vertical grid of a span uniform (linear) or logarithmic? */
export function gridKind(lines: number[], x0: number, x1: number): { kind: "linear" | "log" | null; detail: string } {
  const f = lines.map(x => (x - x0) / (x1 - x0)).filter(v => v > 0.01 && v < 0.99).sort((a, b) => a - b);
  if (f.length < 3) return { kind: null, detail: `${f.length} interior grid lines; too few to tell` };
  // Linear: best uniform division count N.
  let lin = Infinity, linN = 0;
  for (let N = 2; N <= 40; N++) { const e = Math.sqrt(f.reduce((s, v) => s + (v * N - Math.round(v * N)) ** 2 / (N * N), 0) / f.length); const cover = new Set(f.map(v => Math.round(v * N))).size / (N - 1); if (cover >= 0.7 && e < lin) { lin = e; linN = N; } }
  // Log: D decades over the span; lines at log10(k)/D within each decade.
  let lg = Infinity, lgD = 0;
  for (let D = 1; D <= 6; D++) { const pos: number[] = []; for (let d = 0; d < D; d++) for (let k = 1; k <= 10; k++) pos.push((d + Math.log10(k)) / D); const e = Math.sqrt(f.reduce((s, v) => s + Math.min(...pos.map(p => (p - v) ** 2)), 0) / f.length); const cover = pos.filter(p => p > 0.01 && p < 0.99 && f.some(v => Math.abs(v - p) < 0.01)).length / pos.filter(p => p > 0.01 && p < 0.99).length; if (cover >= 0.6 && e < lg) { lg = e; lgD = D; } }
  if (lin < 0.006 && lin <= lg) return { kind: "linear", detail: `${f.length} grid lines fit ${linN} equal divisions (rms ${(lin * 100).toFixed(2)}% of width)` };
  if (lg < 0.006) return { kind: "log", detail: `${f.length} grid lines fit ${lgD} logarithmic decade(s) (rms ${(lg * 100).toFixed(2)}% of width)` };
  return { kind: null, detail: `grid fits neither equal divisions (rms ${(lin * 100).toFixed(2)}%) nor log decades (rms ${(lg * 100).toFixed(2)}%)` };
}

// ── tracing ───────────────────────────────────────────────────────────────

interface Run { l: number; r: number }
interface TraceOut { x: Float64Array; restarts: number; competingRows: number; stroke: number }

/** Dark runs of one row of a track; `ink` (a separated curve's pixel class) replaces "darker than T" when given. */
function runsInRow(img: GrayImage, T: number, y: number, xa: number, xb: number, vmask: Uint8Array, ink?: (i: number) => boolean): Run[] {
  const o = y * img.width, out: Run[] = [];
  const on = ink ?? ((i: number) => img.data[i] < T);
  let start = -1;
  for (let x = xa; x <= xb + 1; x++) {
    let dark = false;
    if (x <= xb) {
      if (vmask[x - xa]) {
        // Bridge a masked grid column when the pixels either side of the mask band are dark.
        let l = x, r = x; while (l > xa && vmask[l - xa]) l--; while (r < xb && vmask[r - xa]) r++;
        dark = on(o + l) && on(o + r) && !vmask[l - xa] && !vmask[r - xa];
      } else dark = on(o + x);
    }
    if (dark && start < 0) start = x;
    else if (!dark && start >= 0) { out.push({ l: start, r: x - 1 }); start = -1; }
  }
  return out;
}

/** Most continuous path through per-row dark runs (dynamic programming with skips and restarts). */
function tracePath(rows: (Run[] | null)[], stroke: number, exclude?: Float64Array): { x: Float64Array; runs: (Run | null)[]; restarts: number } {
  const N = rows.length, LOOK = 6, RESTART = 30, SKIP = 1.5;
  type St = { cost: number; pt: number; pj: number };
  const obs: { t: number; runs: Run[] }[] = [];
  for (let t = 0; t < N; t++) {
    let r = rows[t]; if (!r || !r.length) continue;
    if (exclude) r = r.filter(u => !(Number.isFinite(exclude[t]) && exclude[t] >= u.l - stroke && exclude[t] <= u.r + stroke));
    if (r.length) obs.push({ t, runs: r.length > 14 ? r.slice(0, 14) : r });
  }
  const st: St[][] = [];
  let gBest = { cost: 0, k: -1, j: -1 };
  const bestUpTo: { cost: number; k: number; j: number }[] = [];
  for (let k = 0; k < obs.length; k++) {
    const cur = obs[k].runs, row: St[] = [];
    for (let j = 0; j < cur.length; j++) {
      const u = cur[j], cu = (u.l + u.r) / 2, wide = u.r - u.l + 1 > 4 * stroke ? 0.5 : 0;
      let best: St = { cost: (k ? bestUpTo[k - 1].cost : 0) + RESTART + wide, pt: k ? bestUpTo[k - 1].k : -1, pj: k ? bestUpTo[k - 1].j : -1 };
      if (!k) best = { cost: wide, pt: -1, pj: -1 };
      for (let p = Math.max(0, k - LOOK); p < k; p++) {
        const gapRows = obs[k].t - obs[p].t, skipped = k - p - 1;
        for (let i = 0; i < obs[p].runs.length; i++) {
          const v = obs[p].runs[i], d = Math.max(0, u.l - v.r, v.l - u.r) - 1 - 0.75 * (gapRows - 1);
          const jump = d > 0 ? (d / stroke) ** 2 : 0;
          if (jump > RESTART) continue;
          const c = st[p][i].cost + jump + 0.02 * Math.abs(cu - (v.l + v.r) / 2) / stroke + SKIP * skipped + wide;
          if (c < best.cost) best = { cost: c, pt: p, pj: i };
        }
      }
      row.push(best);
    }
    st.push(row);
    // Best end state so far (ending here costs the rows not traced after it, charged lazily via restart).
    let b = { cost: Infinity, k: -1, j: -1 };
    for (let j = 0; j < row.length; j++) if (row[j].cost < b.cost) b = { cost: row[j].cost, k, j };
    const prev = k ? bestUpTo[k - 1] : { cost: Infinity, k: -1, j: -1 };
    bestUpTo.push(prev.cost + SKIP < b.cost ? { cost: prev.cost + SKIP, k: prev.k, j: prev.j } : b);
    gBest = bestUpTo[k];
  }
  const x = new Float64Array(N).fill(NaN), runs: (Run | null)[] = new Array(N).fill(null);
  let restarts = 0;
  for (let k = gBest.k, j = gBest.j; k >= 0;) {
    const u = obs[k].runs[j]; x[obs[k].t] = (u.l + u.r) / 2; runs[obs[k].t] = u;
    const s = st[k][j];
    if (s.pt >= 0 && !(s.pt >= k - LOOK)) restarts++;
    else if (s.pt >= 0) { const v = obs[s.pt].runs[s.pj], d = Math.max(0, u.l - v.r, v.l - u.r) - 1 - 0.75 * (obs[k].t - obs[s.pt].t - 1); if (d / stroke > 6) restarts++; }
    k = s.pt; j = s.pj;
  }
  return { x, runs, restarts };
}

/** A track's grid between rows y0 and y1: the vertical grid columns (masked, bridged) and the horizontal grid rows (skipped). */
interface TrackGrid { xa: number; xb: number; vmask: Uint8Array; hmask: Uint8Array }

function trackGrid(img: GrayImage, T: number, dpi: number, x0: number, x1: number, gridLines: number[], y0: number, y1: number): TrackGrid {
  const xa = Math.ceil(x0) + 2, xb = Math.floor(x1) - 2, w = xb - xa + 1;
  // Vertical grid: sharp peaks of the column darkness profile.
  const prof = new Float64Array(w);
  for (let y = y0; y < y1; y += 2) { const o = y * img.width; for (let x = xa; x <= xb; x++) if (img.data[o + x] < T) prof[x - xa]++; }
  const n = Math.ceil((y1 - y0) / 2); for (let i = 0; i < w; i++) prof[i] /= n;
  const half = Math.max(4, Math.round(0.08 * dpi)), vmask = new Uint8Array(w);
  for (let i = 0; i < w; i++) {
    const win: number[] = []; for (let k = Math.max(0, i - half); k <= Math.min(w - 1, i + half); k += 2) win.push(prof[k]);
    if (prof[i] - median(win) > 0.2) vmask[i] = 1;
  }
  for (const g of gridLines) for (let x = Math.round(g) - 1; x <= Math.round(g) + 1; x++) if (x >= xa && x <= xb) vmask[x - xa] = 1;
  const { mask: hmask } = horizontalLines(img, T, x0, x1, y0, y1);
  return { xa, xb, vmask, hmask };
}

/** Per-row runs of a track (null on grid rows) and the stroke width (median width of a row's only run). */
function trackRows(img: GrayImage, T: number, g: TrackGrid, y0: number, y1: number, ink?: (i: number) => boolean): { rows: (Run[] | null)[]; stroke: number; widths: number[] } {
  const rows: (Run[] | null)[] = [];
  const widths: number[] = [];
  for (let y = y0; y < y1; y++) {
    if (g.hmask[y - y0]) { rows.push(null); continue; }
    const r = runsInRow(img, T, y, g.xa, g.xb, g.vmask, ink); rows.push(r);
    if (widths.length < 20000 && r.length === 1) widths.push(r[0].r - r[0].l + 1);
  }
  return { rows, stroke: Math.max(1.5, median(widths.length ? widths : [2])), widths };
}

/**
 * The runs of one curve separated from the others in its track (H5, protocol addendum v2): by colour, the pixels of
 * its legend's colour class; by line style, the connected pieces whose length along the line fits its legend's
 * style. The stroke is measured on the colour class before pieces are dropped.
 */
function separatedRows(img: GrayImage, T: number, dpi: number, g: TrackGrid, y0: number, y1: number, spec: SeparationSpec) {
  const c = spec.colour;
  const { rows, stroke, widths } = trackRows(img, T, g, y0, y1, c ? (i: number) => inColour(img, T, i, c) : undefined);
  const classPx = rows.reduce((s, r) => s + (r ? r.reduce((t, u) => t + u.r - u.l + 1, 0) : 0), 0);
  if (!spec.style) return { rows, stroke, classPx, pieces: null as null | { all: number; kept: number; keptMedianLen: number | null } };
  // Line thickness for piece lengths: a row's run is widest where the line runs across, so the thin end of the widths (SEP.thicknessPct) is the pen.
  const ws = [...widths].sort((a, b) => a - b), thick = Math.max(1, ws.length ? ws[Math.floor(SEP.thicknessPct * (ws.length - 1))] : 2);
  // A broken curve's own gaps would join its dashes across a hidden crossing, so only a solid style joins them.
  const st = spec.style, hide = st.kind === "solid" ? Math.round(SEP.maskHideIn * dpi) : 0;
  const { id, pieces } = connectPieces(rows, thick, Math.round(SEP.gridBandMaxIn * dpi), { xa: g.xa, vmask: g.vmask }, hide);
  const keep = pieces.map(p => keepsPiece(st, p));
  const kept = rows.map((r, t) => (r ? r.filter((_, j) => keep[id[t]![j]]) : null));
  const keptLens = pieces.filter((_, k) => keep[k]).map(p => p.len);
  return { rows: kept, stroke, classPx, pieces: { all: pieces.length, kept: keptLens.length, keptMedianLen: keptLens.length ? median(keptLens) : null } };
}

function traceTrack(img: GrayImage, T: number, dpi: number, x0: number, x1: number, gridLines: number[], y0: number, y1: number): TraceOut & { hmask: Uint8Array } {
  const g = trackGrid(img, T, dpi, x0, x1, gridLines, y0, y1);
  const { rows, stroke } = trackRows(img, T, g, y0, y1);
  return { ...traceRows(rows, stroke, dpi), hmask: g.hmask };
}

/**
 * The most continuous path through a track's runs, and how much of a second continuous path competes with it. With
 * `patternGap` (px), the second path also continues over a gap that long (down the page or across it): a broken
 * curve's own gaps, so a second dashed or dotted curve is seen as continuous too.
 */
function traceRows(rows: (Run[] | null)[], stroke: number, dpi: number, patternGap = 0): TraceOut {
  const p1 = tracePath(rows, stroke);
  // A second continuous path through the runs the first did not use = another curve in the track.
  const p2 = tracePath(rows, stroke, p1.x);
  // Continuous stretches of the second path (grid rows, which carry no observation, are stepped over).
  let competing = 0, seg = 0, last: Run | null = null, lastT = -1;
  const minSeg = Math.round(0.2 * dpi);
  for (let t = 0; t < rows.length; t++) {
    if (rows[t] === null) continue;
    const b = p2.runs[t];
    if (!b && last && t - lastT <= patternGap) continue;
    const dx = b && last ? Math.max(0, b.l - last.r, last.l - b.r) : Infinity;
    if (dx <= 2 + 0.75 * (t - lastT - 1) || (patternGap > 0 && Math.hypot(dx, t - lastT - 1) <= patternGap + 2)) seg += t - lastT;
    else { if (seg >= minSeg) competing += seg; seg = 0; }
    last = b; lastT = t;
  }
  if (seg >= minSeg) competing += seg;
  // Discount straight vertical remnants of the grid in the second path.
  let straight = 0;
  for (let t = 0; t + minSeg < rows.length; t += minSeg) {
    const xs: number[] = []; for (let k = t; k < t + minSeg; k++) if (Number.isFinite(p2.x[k])) xs.push(p2.x[k]);
    if (xs.length > 0.8 * minSeg && Math.max(...xs) - Math.min(...xs) <= 1) straight += xs.length;
  }
  return { x: p1.x, restarts: p1.restarts, competingRows: Math.max(0, competing - straight), stroke };
}

// ── LAS ───────────────────────────────────────────────────────────────────

export function lasText(o: { well: string; source: string; mnemonic: string; unit: string; step: number; rows: { d: number; v: number | null }[]; notes: string[] }): string {
  const NULL = -999.25, f = (v: number) => v.toFixed(4);
  const head = [
    "~VERSION INFORMATION", " VERS.                2.0 : CWLS LOG ASCII STANDARD - VERSION 2.0", " WRAP.                 NO : ONE LINE PER DEPTH STEP",
    "~WELL INFORMATION", `#MNEM.UNIT      DATA                 : DESCRIPTION`,
    ` STRT.FT        ${f(o.rows[0].d)} : START DEPTH`, ` STOP.FT        ${f(o.rows[o.rows.length - 1].d)} : STOP DEPTH`, ` STEP.FT        ${f(o.step)} : STEP`, ` NULL.          ${NULL} : NULL VALUE`,
    ` WELL.          ${o.well.replace(/:/g, " ")} : WELL`, ` SRVC.          DIGITIZED FROM RASTER SCAN : SERVICE COMPANY`,
    "~CURVE INFORMATION", " DEPT.FT                : DEPTH", ` ${o.mnemonic.toUpperCase().slice(0, 8)}.${o.unit.replace(/\s+/g, "_")}  : DIGITIZED ${o.mnemonic.toUpperCase()} (raster trace, not a recorded digital curve)`,
    "~OTHER", ...[`Source: ${o.source}`, ...o.notes].map(s => ` ${s}`),
    "~A  DEPTH  " + o.mnemonic.toUpperCase(),
  ];
  return head.join("\n") + "\n" + o.rows.map(r => `${f(r.d)} ${r.v === null ? NULL : r.v.toFixed(4)}`).join("\n") + "\n";
}

// ── validation status ─────────────────────────────────────────────────────

/**
 * What this extractor has been validated against. A curve family is "passed" only when digitized
 * scans agreed with independently recorded or digitized LAS for the same wells within the stated
 * error; otherwise every digitization of that family is unusable for interpretation.
 */
export interface HybridAdmission { family: string; visionModelId: string; promptVersion: string }
export const RASTER_VALIDATION: { passed: Record<string, boolean>; hybrid: HybridAdmission[]; summary: string; hybridSummary: string } = {
  passed: {},
  /**
   * Families admitted for digitization with visual metadata, each for one vision model id and prompt version only
   * (docs/validation/raster-log-hybrid-protocol-2026-12-02.md: Kansas P1 and P2 in the hybrid arm, and the held-out
   * Texas set). Admission is a code change made by a person after the decision rule is met.
   */
  hybrid: [],
  summary: "Validated on 2026-12-02 against 75 public scan/LAS pairs (Kansas Geological Survey, pre-registered criteria in docs/validation/raster-log-acceptance-criteria-2026-12-02.md): no curve family passed, so digitized values are not usable for interpretation.",
  hybridSummary: "No curve family is admitted for digitization with visual metadata (protocol docs/validation/raster-log-hybrid-protocol-2026-12-02.md), so digitized values are not usable for interpretation.",
};
/** Is this family admitted for digitization with visual metadata from exactly this model and prompt version? */
export const hybridAdmitted = (family: string, h: Pick<HybridRecord, "modelId" | "answeredBy" | "promptVersion">): boolean =>
  (h.answeredBy === null || h.answeredBy === h.modelId) && RASTER_VALIDATION.hybrid.some(a => a.family === family && a.visionModelId === h.modelId && a.promptVersion === h.promptVersion);
/**
 * The family a scale-box name identifies, from whole words only: a ratio such as "RXO/RT" (or "RxoRt" as OCR may
 * read it) names no measured curve, and a curve is named only by a word that is one of the family's names.
 */
const NAMES: Record<string, string[]> = {
  gamma_ray: ["GR", "GAMMA", "GAPI", "SGR", "CGR"], sp: ["SP"], neutron: ["NEU", "NEUT", "NEUTRON", "NPHI", "CNL", "NPOR", "CNPOR", "NPHS", "CNLS", "TNPH"],
  sonic: ["DT", "DTC", "DELT", "SONIC", "AC", "ACOUSTIC"], resistivity: ["ILD", "ILM", "RILD", "RILM", "LLD", "LLS", "RT", "SFL", "RES", "RESISTIVITY", "INDUCTION", "AT90", "AT60", "HDRS", "HMRS", "LL3", "LL8", "RLA5", "M2R9"],
};
// Units are not names: drop parentheses and unit forms with a slash before looking for a ratio.
const bareLabel = (label: string) => label.toUpperCase().replace(/\([^)]*\)/g, " ").replace(/\b(U|MICRO)?(SEC|S)\s*\/\s*(FT|F|M)\b|\bG\s*\/\s*(CC|C3|CM3)\b|\b(V|M3)\s*\/\s*(V|M3)\b|\bOHM\s*-?\s*M\d?\s*\/\s*M\b/g, " ");
/** Does a scale-box label name a ratio of two curves (e.g. "RXO/RT", or "RxoRt" as OCR may read it)? */
export const namesRatio = (label: string): boolean => { const bare = bareLabel(label); return /\/|RATIO/.test(bare) || /\bRXO\s*RT\b/.test(bare); };
/** Names of two words, matched as consecutive words: "DELTA-T" and "DELTA TIME" are the sonic transit time ("DELTA" alone is not: "DELTA RHO" is the density correction). */
const PHRASES: Record<string, string[][]> = { sonic: [["DELTA", "T"], ["DELTA", "TIME"]] };
export const namedFamily = (label: string): string => {
  const bare = bareLabel(label);
  if (namesRatio(label)) return "other";
  const words = bare.split(/[^A-Z0-9]+/).filter(Boolean);
  const phrase = (ps: string[][]) => ps.some(p => words.some((_, i) => p.every((w, k) => words[i + k] === w)));
  const fams = [...new Set([...Object.entries(NAMES).filter(([, ns]) => words.some(w => ns.includes(w))).map(([f]) => f), ...Object.entries(PHRASES).filter(([, ps]) => phrase(ps)).map(([f]) => f)])];
  return fams.length === 1 ? fams[0] : "other";
};
export const curveFamily = (mnemonic: string, unit: string): string => {
  const m = `${mnemonic} ${unit}`.toUpperCase();
  if (/\bGR\b|GAMMA|GAPI|RA-?EQ/.test(m)) return "gamma_ray";
  if (/NEU|NPHI|NPOR|TNPH|NPHS|CNL|GNT|NCNT/.test(m)) return "neutron";
  if (/\bDT\b|SONIC|AC\b|US\/F|USEC|\bDELTA[\s-]*T(IME)?\b/.test(m)) return "sonic";
  if (/RES|ILD|ILM|LLD|LLS|RT\b|SN\b|LN\b|OHM/.test(m)) return "resistivity";
  if (/\bSP\b|MV\b/.test(m)) return "sp";
  return "other";
};

// ── main ──────────────────────────────────────────────────────────────────

export async function digitizeImage(img: GrayImage, o: DigitizeOptions): Promise<DigitizeResult> {
  const dpi = o.dpi, T = otsu(img), stepFt = o.stepFt ?? 0.5;
  let span = Math.max(1, o.trackSpan ?? 1);
  const qc: QcCheck[] = [];
  const add = (check: string, passed: boolean, detail: string, blocking = true) => qc.push({ check, passed, detail, blocking });
  const st = straighten(img, T, dpi);
  add("scan_straightened", true, st.maxShiftPx ? `rows shifted up to ${st.maxShiftPx} px to make the rulings vertical (skew or paper drift; informational)` : "rulings already vertical (informational)", false);
  const raw = findSections(img, T, dpi).sort((a, b) => b.y1 - b.y0 - (a.y1 - a.y0)).slice(0, 4).sort((a, b) => a.y0 - b.y0);
  const sections: SectionInfo[] = [];
  const cal: { cal: Calibration; lay: Layout; sec: (typeof raw)[number] }[] = [];
  for (const [i, s] of raw.entries()) {
    const lay = layoutOf(img, T, dpi, s);
    const c = await calibrate(img, T, dpi, s, lay, o.ocr);
    const ok = !!c.fit && c.fit.inliers.length >= 4;
    sections.push({ index: i + 1, y0: s.y0, y1: s.y1, depthTopFt: c.map ? c.map.at(s.y0) : null, depthBaseFt: c.map ? c.map.at(s.y1) : null, pxPerFt: c.fit ? 1 / c.fit.b : null, labels: c.fit?.inliers.length ?? 0, calibrated: ok, detail: `${lay.detail}; ${c.detail}` });
    cal.push({ cal: c, lay, sec: s });
  }
  const covers = (s: SectionInfo) => !o.depthWindow || (s.depthTopFt !== null && s.depthBaseFt !== null && Math.min(s.depthBaseFt, o.depthWindow.baseFt) - Math.max(s.depthTopFt, o.depthWindow.topFt) > 0);
  const pickIdx = o.section ? o.section - 1 : sections.map((s, i) => ({ s, i })).filter(x => x.s.calibrated && covers(x.s)).sort((a, b) => (b.s.pxPerFt ?? 0) - (a.s.pxPerFt ?? 0) || b.s.labels - a.s.labels)[0]?.i ?? -1;
  const base = (detail: string, extra: Partial<DigitizeResult> = {}): DigitizeResult => {
    add("log_body_found", false, detail);
    const bestCal = cal.slice().sort((a, b) => b.cal.labels.length - a.cal.labels.length)[0];
    return finish(o, qc, null, stepFt, [], { sections, section: null, tracks: bestCal?.lay.tracks ?? [], labels: bestCal?.cal.labels ?? [], scaleRead: null, trace: { rows: 0, traced: 0, offScale: 0, wraps: 0, restarts: 0, competingRows: 0 }, ...extra });
  };
  if (!sections.length) return base("no log body (long vertical rulings over at least 3 in) found on the page");
  if (pickIdx < 0 || pickIdx >= sections.length) return base(`no calibrated section${o.depthWindow ? ` covering ${o.depthWindow.topFt}–${o.depthWindow.baseFt} ft` : ""}: ${sections.map(s => `#${s.index} ${s.detail}`).join(" | ")}`);
  const { cal: c, lay, sec } = cal[pickIdx];
  const section = sections[pickIdx];
  const fit = c.fit, dm = c.map;
  add("log_body_found", true, `section ${section.index} of ${sections.length}: rows ${sec.y0}–${sec.y1}; ${lay.detail}`);
  // Depth QC.
  add("depth_labels_read", !!fit && fit.inliers.length >= 4 && c.agree >= 0.6, `${c.detail} (${Math.round(c.agree * 100)}% agreement; need ≥4 labels and ≥60%)`);
  add("depth_labels_monotonic", c.monotonic && !!fit, c.monotonic ? `agreeing labels increase downward${c.step ? `, median step ${c.step} ft` : ""}` : "agreeing labels do not increase steadily with depth");
  add("depth_fit_residual", !!fit && !!dm && dm.residualFt <= 2 && fit.maxFt <= 5, fit && dm ? `${dm.piecewise ? `piecewise, leave-one-out rms ${dm.residualFt.toFixed(2)} ft (straight line: rms ${fit.rmsFt.toFixed(2)} ft` : `rms ${fit.rmsFt.toFixed(2)} ft`}, max ${fit.maxFt.toFixed(2)} ft${dm.piecewise ? ")" : ""} over ${fit.inliers.length} tie points (limits 2 ft rms, 5 ft max)` : "no fit");
  if (c.gridOk !== null) add("grid_depth_agreement", c.gridOk, `minor grid spacing ${c.gridFt!.toFixed(2)} ft by the depth fit${c.gridOk ? " (a standard interval)" : " — not a standard interval; the depth fit or line detection is suspect"}`);
  else add("grid_depth_agreement", true, "too few horizontal grid lines to compare (not blocking)", false);
  if (fit) { const inPer100 = (100 / fit.b) / dpi; add("depth_scale_plausible", true, `${inPer100.toFixed(2)} in per 100 ft at ${dpi} dpi (informational)`, false); }
  const fam = curveFamily(o.mnemonic, o.unit);
  const depthOut = fit ? { method: c.method, residualFt: dm ? dm.residualFt : fit.rmsFt, tiePoints: c.tiePoints } : null;
  const noTrace = { rows: 0, traced: 0, offScale: 0, wraps: 0, restarts: 0, competingRows: 0 };
  // Visual metadata (docs/validation/raster-log-hybrid-protocol-2026-12-02.md): a multimodal model proposes the
  // layout; the extraction uses only what rules H1–H7 confirm from the pixels (track from the rulings, scale numbers
  // re-read by OCR, curve name in the OCR text). A refused proposal refuses the curve. Without a model, or over the
  // investigation's budget, the log is read as before.
  let hybrid: HybridRecord | undefined, hybridRows: [number, number] | null = null, separation: SeparationSpec | null = null;
  if (o.vision && !o.scale && fit && dm) {
    const rows: [number, number] = o.depthWindow ? [Math.max(sec.y0, Math.floor(dm.yAt(o.depthWindow.topFt))), Math.min(sec.y1, Math.ceil(dm.yAt(o.depthWindow.baseFt)))] : [sec.y0, sec.y1];
    const out = await o.vision.resolve({ img, dpi, threshold: T, section: { index: section.index, y0: sec.y0, y1: sec.y1 }, rulings: sec.lines.map(l => l.c), tracks: lay.tracks, depthCol: lay.depthCol, labels: c.labels,
      depthAt: dm.at, ftPerPx: fit.b, tieTolPx: Math.max(3, 0.06 * dpi), family: fam, mnemonic: o.mnemonic, unit: o.unit, track: o.track, trackSpan: span, rows, ocr: o.ocr });
    if (out.kind === "unavailable") add("visual_metadata", true, `not used: ${out.reason}; the log is read without it (informational)`, false);
    else {
      hybrid = out.record;
      qc.push(...out.checks);
      if (out.kind === "refused") return finish(o, qc, depthOut, stepFt, [], { sections, section, tracks: lay.tracks, labels: c.labels, scaleRead: null, trace: noTrace, hybrid });
      o = { ...o, track: out.track, trackSpan: out.span, scale: out.scale }; span = out.span; hybridRows = out.rows; separation = out.separation ?? null;
    }
  }
  // Track and span: as asked, or (track 0) the track whose scale box names the curve's family. The header text is
  // used only to identify the track, never as a value.
  let pre: DigitizeResult["scaleRead"] = null;
  if (!o.track) {
    const tried: string[] = [];
    for (const [t, sp] of [[1, 1], [2, 2], [2, 1], [3, 1], [4, 1]] as const) {
      const ts = lay.tracks.filter(k => k.index >= t && k.index < t + sp);
      if (ts.length !== sp || fam === "other") continue;
      const sr = await readScale(img, dpi, ts[0].x0, ts[ts.length - 1].x1, sec.y0, o.ocr);
      tried.push(`track ${t}${sp > 1 ? `–${t + sp - 1}` : ""}: ${sr?.label ? `"${sr.label}"` : "no curve name read"}`);
      if (sr?.label && namedFamily(sr.label) === fam) { o = { ...o, track: t, trackSpan: sp }; span = sp; pre = sr; break; }
    }
    if (!o.track) {
      add("track_found", false, `no scale box above a track names a ${fam.replace("_", " ")} curve (${tried.join("; ") || "no tracks"}); give the track`);
      return finish(o, qc, fit ? { method: c.method, residualFt: dm ? dm.residualFt : fit.rmsFt, tiePoints: c.tiePoints } : null, stepFt, [], { sections, section, tracks: lay.tracks, labels: c.labels, scaleRead: null, trace: { rows: 0, traced: 0, offScale: 0, wraps: 0, restarts: 0, competingRows: 0 } });
    }
    add("track_identified", true, `track ${o.track}${span > 1 ? `–${o.track + span - 1}` : ""}: its scale box names "${pre!.label}" (informational)`, false);
  }
  const first = lay.tracks.find(t => t.index === o.track);
  const spanTracks = first ? lay.tracks.filter(t => t.index >= o.track && t.index < o.track + span) : [];
  if (!first || spanTracks.length !== span) {
    add("track_found", false, `track ${o.track}${span > 1 ? `–${o.track + span - 1}` : ""} not found; detected ${lay.tracks.map(t => `#${t.index} ${Math.round(t.x0)}–${Math.round(t.x1)} px`).join(", ") || "none"}`);
    return finish(o, qc, depthOut, stepFt, [], { sections, section, tracks: lay.tracks, labels: c.labels, scaleRead: null, trace: noTrace, hybrid });
  }
  const x0 = spanTracks[0].x0, x1 = spanTracks[spanTracks.length - 1].x1;
  add("track_found", true, `span ${Math.round(x0)}–${Math.round(x1)} px (${((x1 - x0) / dpi).toFixed(2)} in)`);
  // Scale.
  let scale: ScaleInput | null = o.scale ?? null;
  let scaleRead: DigitizeResult["scaleRead"] = null;
  if (!scale) {
    scaleRead = pre ?? await readScale(img, dpi, x0, x1, sec.y0, o.ocr);
    const named = scaleRead?.label ? namedFamily(scaleRead.label) : "other";
    // A scale printed for a ratio of two curves (e.g. RXO/RT) is not this curve's scale (finding of the hybrid Kansas run).
    if (scaleRead?.label && fam !== "other" && namesRatio(scaleRead.label)) add("scale_box_names_curve", false, `the scale box above the track names "${scaleRead.label}", a ratio of two curves, not a ${fam.replace("_", " ")} curve — its scale is not this curve's`);
    else if (named !== "other" && fam !== "other") add("scale_box_names_curve", named === fam, `the scale box above the track names "${scaleRead!.label}" (${named.replace("_", " ")})${named === fam ? "" : `, not a ${fam.replace("_", " ")} curve — wrong track?`}`, named !== fam);
    if (scaleRead && scaleRead.left !== null && scaleRead.right !== null && scaleRead.left !== scaleRead.right) {
      const ambiguous = /candidate pairs/.test(scaleRead.detail);
      const conf = scaleRead.confidence ?? 0;
      add("scale_read", conf >= 80 && !ambiguous, `read on the log: ${scaleRead.left} to ${scaleRead.right} (OCR confidence ${Math.round(conf)}; need ≥80${ambiguous ? "; more than one scale printed — supply the scale with evidence" : ""}); ${scaleRead.detail}`);
      scale = { left: scaleRead.left, right: scaleRead.right, log: scaleRead.log ?? false, source: "read on the log (OCR of the scale box)", confidence: conf };
    } else add("scale_read", false, `no scale on the log could be read (${scaleRead?.detail ?? "no scale box above the track"}); supply the scale with evidence`);
  } else if (hybrid) {
    // The OCR re-read of a printed number keeps the confidence floor of a scale read on the log.
    const conf = scale.confidence ?? 0;
    add("scale_read", conf >= 80, `${scale.left} to ${scale.right} ${o.unit}${scale.log ? " (logarithmic)" : ""} — ${scale.source} (OCR confidence ${Math.round(conf)}; need ≥80)`);
  } else add("scale_read", true, `from evidence: ${scale.left} to ${scale.right} ${o.unit}${scale.log ? " (logarithmic)" : ""} — ${scale.source}`);
  const gridLines = spanTracks.flatMap(t => [...t.gridLines, t.x1]).filter(g => g > x0 + 1 && g < x1 - 1);
  const gk = gridKind(gridLines, x0, x1);
  if (scale) {
    const scaleKind = scale.log ? "log" : "linear";
    if (gk.kind) add("scale_grid_agreement", gk.kind === scaleKind, `${gk.detail}; scale is ${scaleKind}`);
    else add("scale_grid_agreement", true, `${gk.detail} (not blocking)`, false);
    if (scale.log && (scale.left <= 0 || scale.right <= 0)) add("scale_valid", false, "a logarithmic scale needs positive end values");
  }
  // Trace.
  let ty0 = sec.y0, ty1 = sec.y1;
  if (dm && o.depthWindow) { ty0 = Math.max(sec.y0, Math.floor(dm.yAt(o.depthWindow.topFt))); ty1 = Math.min(sec.y1, Math.ceil(dm.yAt(o.depthWindow.baseFt))); }
  // H7: below a scale, backup or section change the verified scale no longer applies; those rows are left out.
  if (hybridRows) { ty0 = Math.max(ty0, hybridRows[0]); ty1 = Math.min(ty1, hybridRows[1]); }
  if (ty1 - ty0 < 10) { add("curve_traced", false, "depth window holds no rows of this section"); return finish(o, qc, depthOut, stepFt, [], { sections, section, tracks: lay.tracks, labels: c.labels, scaleRead, trace: noTrace, hybrid }); }
  let tr: TraceOut & { hmask: Uint8Array }, stray = 0;
  if (separation) {
    // H5: the curve shares its track; only the pixels of its own colour or line style are traced.
    const g = trackGrid(img, T, dpi, x0, x1, gridLines, ty0, ty1), sr = separatedRows(img, T, dpi, g, ty0, ty1, separation);
    // A broken curve's competitors may be broken too, so the second trace steps over their gaps; a solid curve keeps
    // only pieces of at least SEP.solidMinIn, each one continuous on its own.
    tr = { ...traceRows(sr.rows, sr.stroke, dpi, separation.style?.kind === "broken" ? Math.round(SEP.patternGapMult * separation.competingGapPx) : 0), hmask: g.hmask };
    const st = separation.style, pc = sr.pieces;
    // A broken style: rows whose kept ink lies farther from the trace (within its own gaps above and below) than a dash
    // and its gaps could reach belong to another curve of the same class (single_curve_in_track).
    if (st?.kind === "broken") {
      const G = Math.round(SEP.patternGapMult * st.gapPx), D = st.maxLenPx + G;
      for (let t = 0; t < sr.rows.length; t++) {
        const r = sr.rows[t]; if (!r || !r.length) continue;
        const near: number[] = []; for (let k = Math.max(0, t - G); k <= Math.min(sr.rows.length - 1, t + G); k++) if (Number.isFinite(tr.x[k])) near.push(tr.x[k]);
        if (near.length && r.some(u => near.every(x => Math.max(0, u.l - x, x - u.r) > D))) stray++;
      }
    }
    const ok = sr.classPx > 0 && (!st || (pc !== null && (st.kind === "solid" ? pc.kept > 0 : pc.kept >= SEP.bodyMinPieces && pc.keptMedianLen !== null && pc.keptMedianLen >= SEP.bodyDashLo * st.dashPx && pc.keptMedianLen <= SEP.bodyDashHi * st.dashPx)));
    const pieces = pc ? `; ${pc.kept} of ${pc.all} connected pieces kept${st?.kind === "broken" ? `, their median length ${pc.keptMedianLen === null ? "—" : pc.keptMedianLen.toFixed(1)} px against the legend's ${st.dashPx} px dash (need ${SEP.bodyDashLo}–${SEP.bodyDashHi}× over ≥${SEP.bodyMinPieces} pieces)` : ""}` : "";
    add("curve_separated", ok, `${separation.detail}; ${sr.classPx} px of the curve's ${separation.colour ? "colour" : "ink"} class in the window${pieces}`);
  } else tr = traceTrack(img, T, dpi, x0, x1, gridLines, ty0, ty1);
  const rowsN = ty1 - ty0, gridRows = tr.hmask.reduce((s, v) => s + v, 0);
  const width = x1 - x0, edge = 0.012 * width + tr.stroke;
  const vals = new Float64Array(rowsN).fill(NaN);
  let traced = 0, off = 0, wraps = 0, jumps = 0, prev = NaN, wrapped = false;
  for (let t = 0; t < rowsN; t++) {
    const x = tr.x[t]; if (!Number.isFinite(x)) continue;
    traced++;
    // A wrap-around (edge to opposite edge between adjacent traced rows) toggles an unread stretch until the trace wraps back.
    if (Number.isFinite(prev) && Math.abs(x - prev) > 0.6 * width && (Math.min(x, prev) - x0 < edge * 2) && (x1 - Math.max(x, prev) < edge * 2)) { wraps++; wrapped = !wrapped; }
    else if (Number.isFinite(prev) && Math.abs(x - prev) > 0.25 * width) jumps++;
    prev = x;
    if (wrapped || x - x0 < edge || x1 - x < edge) { off++; continue; }
    vals[t] = (x - x0) / width;
  }
  // A broken (dashed or dotted) curve separated by its line style: the rows of its own gaps — between two traced dashes,
  // no longer than SEP.patternGapMult × its legend's gap — are part of the curve as drawn.
  let patternRows = 0, maxPattern = 0;
  if (separation?.style?.kind === "broken") {
    maxPattern = SEP.patternGapMult * separation.style.gapPx;
    for (let t = 0, last = -1; t < rowsN; t++) {
      if (!Number.isFinite(tr.x[t])) continue;
      if (last >= 0 && t - last - 1 <= maxPattern) for (let k = last + 1; k < t; k++) if (!tr.hmask[k]) patternRows++;
      last = t;
    }
  }
  const nonGrid = Math.max(1, rowsN - gridRows), tracedFrac = (traced + patternRows) / nonGrid;
  add("curve_traced", tracedFrac >= 0.85, `${(tracedFrac * 100).toFixed(1)}% of non-grid rows traced (need ≥85%)${patternRows ? `: ${((100 * traced) / nonGrid).toFixed(1)}% on the curve's dashes and ${((100 * patternRows) / nonGrid).toFixed(1)}% in its own gaps (at most ${maxPattern.toFixed(1)} rows, ${SEP.patternGapMult}× the legend gap)` : ""}; ${tr.restarts} restart(s)`);
  add("curve_continuity", jumps <= 0.01 * traced, `${jumps} jump(s) over a quarter of the track width between adjacent traced rows (limit 1% of rows)`);
  const compLimit = separation ? SEP.competingMax : 0.25, compPct = Math.round(compLimit * 100), compRows = Math.max(tr.competingRows, stray);
  const compText = stray > tr.competingRows ? `kept ink away from the trace (another curve of the same line style) in ${(100 * stray / rowsN).toFixed(1)}% of rows` : `a second continuous trace${separation ? " on the separated pixels" : ""} covers ${(100 * tr.competingRows / rowsN).toFixed(1)}% of rows`;
  add("single_curve_in_track", compRows <= compLimit * rowsN, compRows ? `${compText} (limit ${compPct}%${separation ? " for a separated curve" : ""}): ${compRows > compLimit * rowsN ? "another curve shares this track and the traces cannot be told apart reliably" : "short stretches (backup trace, annotation or crossing)"}` : `no second continuous trace${separation ? " on the separated pixels" : ""}`);
  add("off_scale_and_wrap", off <= 0.2 * Math.max(1, traced), `${off} row(s) at the track edge or inside a wrap-around (left unread; limit 20% of traced rows), ${wraps} wrap-around(s)`);
  // Values.
  const rows: { d: number; v: number | null }[] = [];
  if (fit && dm && scale) {
    const d0 = Math.ceil(dm.at(ty0) / stepFt) * stepFt, d1 = Math.floor(dm.at(ty1 - 1) / stepFt) * stepFt;
    const maxGap = Math.max(2, Math.round(1 / fit.b)); // at most ~1 ft of untraced rows bridged
    for (let d = d0; d <= d1 + 1e-9; d += stepFt) {
      const y = dm.yAt(d) - ty0, i = Math.floor(y);
      let v: number | null = null;
      // nearest traced rows above and below
      let lo = i, hi = i + 1;
      while (lo >= 0 && i - lo <= maxGap && !Number.isFinite(vals[lo])) lo--;
      while (hi < rowsN && hi - i <= maxGap && !Number.isFinite(vals[hi])) hi++;
      if (lo >= 0 && hi < rowsN && Number.isFinite(vals[lo]) && Number.isFinite(vals[hi]) && hi - lo <= 2 * maxGap) {
        const f = vals[lo] + ((vals[hi] - vals[lo]) * (y - lo)) / (hi - lo);
        v = scale.log ? 10 ** (Math.log10(scale.left) + f * (Math.log10(scale.right) - Math.log10(scale.left))) : scale.left + f * (scale.right - scale.left);
      }
      rows.push({ d: Math.round(d * 1000) / 1000, v });
    }
  }
  const resolution = fit ? `${(1 / fit.b).toFixed(2)} px per ft vertically; ${(width / 100).toFixed(1)} px per 1% of track width` : "";
  if (fit) add("resolution", 1 / fit.b >= 1, `${resolution}${1 / fit.b < 1 ? " — coarser than 1 px per ft" : ""}`, false);
  return finish(o, qc, fit ? { method: c.method, residualFt: dm ? dm.residualFt : fit.rmsFt, tiePoints: c.tiePoints } : null, stepFt, rows, { sections, section, tracks: lay.tracks, labels: c.labels, scaleRead, trace: { rows: rowsN, traced, offScale: off, wraps, restarts: tr.restarts, competingRows: tr.competingRows }, hybrid }, scale);
}

function finish(o: DigitizeOptions, qc: QcCheck[], depth: { method: string; residualFt: number; tiePoints: number } | null, stepFt: number, rows: { d: number; v: number | null }[], rest: Omit<DigitizeResult, "evidence" | "curve">, scale?: ScaleInput | null): DigitizeResult {
  const fam = curveFamily(o.mnemonic, o.unit);
  const h = rest.hybrid;
  // A digitization that used visual metadata is validated only for the model and prompt version that were validated.
  const validated = h ? hybridAdmitted(fam, h) : RASTER_VALIDATION.passed[fam] === true;
  const what = h ? `${fam.replace("_", " ")} digitization with visual metadata from ${h.provider}/${h.answeredBy ?? h.modelId} (prompt ${h.promptVersion})` : `${fam.replace("_", " ")} digitization`;
  const summary = h ? RASTER_VALIDATION.hybridSummary : RASTER_VALIDATION.summary;
  qc.push({ check: "extractor_validated", passed: validated, detail: validated ? `${what} validated: ${summary}` : `${what} has not passed validation against matching digital logs${h ? " for that model and prompt version" : ""}. ${summary}`, blocking: true });
  const blockingFailed = qc.filter(c => c.blocking && !c.passed);
  const usable = blockingFailed.length === 0 && rows.some(r => r.v !== null);
  const valid = rows.filter(r => r.v !== null).length;
  // Confidence: share of blocking checks passed, scaled by the continuous quality measures.
  const share = qc.filter(c => c.blocking && c.passed).length / Math.max(1, qc.filter(c => c.blocking).length);
  const fitQ = depth ? Math.max(0, 1 - depth.residualFt / 4) : 0;
  const coverQ = rows.length ? valid / rows.length : 0;
  const scaleQ = scale ? (scale.confidence === null ? 1 : Math.min(1, scale.confidence / 100)) : 0;
  let confidence = share * Math.cbrt(Math.max(0, fitQ * coverQ * scaleQ));
  if (!usable) confidence = Math.min(confidence, 0.4);
  const curves = scale ? [{ mnemonic: o.mnemonic.toUpperCase(), unit: o.unit, track: o.track, scale: { left: scale.left, right: scale.right, log: scale.log } }] : [];
  const evidence: DigitizeResult["evidence"] = {
    curves,
    depthCalibration: depth ?? { method: "none", residualFt: NaN, tiePoints: 0 },
    samples: valid, stepFt,
    confidence: Math.round(confidence * 100) / 100,
    qc: qc.map(({ check, passed, detail }) => ({ check, passed, detail: `${detail}`, })),
    usable,
    validation: summary,
    blockingChecks: qc.filter(c => c.blocking).map(c => c.check),
  };
  if (usable) evidence.lasText = lasText({ well: o.mnemonic, source: "raster digitization", mnemonic: o.mnemonic, unit: o.unit, step: stepFt, rows, notes: [`Depth: ${depth?.method}; residual ${depth?.residualFt.toFixed(2)} ft`, `Scale: ${scale?.left} to ${scale?.right}${scale?.log ? " log" : ""} (${scale?.source})`, `Confidence ${evidence.confidence}`] });
  return { evidence, curve: rows.map(r => ({ depthFt: r.d, value: r.v })), ...rest };
}

/**
 * Digitize a curve on one page of a scanned-log PDF. The page image is reduced by the smallest integer
 * factor that keeps it under `maxPixels` (worker memory), and digitized at the resulting resolution.
 */
export async function digitizeScan(pdf: Uint8Array, o: Omit<DigitizeOptions, "dpi"> & { page?: number; maxPixels?: number }): Promise<DigitizeResult & { image: ScanImageInfo }> {
  const page = o.page ?? 1, maxPixels = o.maxPixels ?? 120e6;
  const src = await pageImage(pdf, page);
  const srcDpi = src.dpiX && src.dpiX > 50 ? src.dpiX : 300;
  let factor = 1; while ((src.width / factor) * (src.height / factor) > maxPixels) factor++;
  const { image } = await pageGray(pdf, page, { factor, maxPixels });
  const dpi = srcDpi / factor;
  const r = await digitizeImage(image, { ...o, dpi });
  if (!src.dpiX) r.evidence.qc.push({ check: "image_resolution_known", passed: false, detail: "the PDF page size does not give the scan resolution; 300 dpi was used for the layout search (not blocking — depth and scale are calibrated from the image itself)" });
  return { ...r, image: { format: "pdf", page, pages: null, widthPx: image.width, heightPx: image.height, dpi, factor, encoding: src.filter } };
}

export interface ScanImageInfo {
  format: "pdf" | "tiff";
  /** PDF: 1-based page; TIFF: 0-based IFD index. */
  page: number;
  pages: number | null;
  widthPx: number; heightPx: number; dpi: number; factor: number; encoding: string;
  /** TIFF: rows [from, to) of the full-resolution page that were digitized (all rows when not windowed). */
  rows?: [number, number];
  warnings?: string[];
}

/**
 * Digitize a curve on one page (IFD, 0-based) of a scanned-log TIFF. The page is streamed (never held at full
 * resolution unless it fits `maxPixels`): an overview at the smallest factor that fits finds and calibrates the log
 * sections; when that overview was reduced, the chosen section (or, if none calibrated, the longest) is decoded again
 * on its own at the finest factor that fits, with the header area above it, and digitized from that.
 */
export async function digitizeTiff(tiff: Uint8Array, o: Omit<DigitizeOptions, "dpi"> & { page?: number; maxPixels?: number }): Promise<DigitizeResult & { image: ScanImageInfo }> {
  const info = tiffInfo(tiff), page = o.page ?? 0, P = info.pages[page];
  if (!P) throw Error(`The TIFF has ${info.pages.length} page(s); page index ${page} does not exist.`);
  const maxPixels = o.maxPixels ?? 120e6, srcDpi = P.dpiX && P.dpiX > 50 ? P.dpiX : 300;
  const factorFor = (rows: number) => { let f = 1; while ((P.width / f) * (rows / f) > maxPixels) f++; return f; };
  const encoding = `TIFF ${compressionName(P.compression)}, ${P.bitsPerSample}-bit${P.samplesPerPixel > 1 ? ` × ${P.samplesPerPixel}` : ""}${P.tiled ? ", tiled" : ""}`;
  const run = async (y0: number, y1: number, f: number, extra: Partial<DigitizeOptions>) => {
    // A colour page is decoded with its hue plane when the visual layer runs (colour images for the model, H5 colour separation).
    const colour = !!("vision" in extra ? extra.vision : o.vision);
    const g = decodeTiffGray(tiff, { page, factor: f, yFrom: y0, yTo: y1, colour });
    const r = await digitizeImage({ width: g.width, height: g.height, data: g.data, ...(g.hue ? { hue: g.hue } : {}) }, { ...o, ...extra, dpi: srcDpi / f });
    return { r, image: { format: "tiff" as const, page, pages: info.pages.length, widthPx: g.width, heightPx: g.height, dpi: srcDpi / f, factor: f, encoding, rows: [y0, y1] as [number, number], warnings: g.warnings } };
  };
  const f1 = factorFor(P.height);
  // The visual model is asked once, about the image that is finally digitized, never about a reduced overview that a
  // finer pass replaces.
  let best = await run(0, P.height, f1, f1 > 1 ? { vision: null } : {});
  let asked = f1 === 1 || !o.vision;
  const notes: string[] = [];
  if (f1 > 1 && best.r.sections.length) {
    const first = best.r;
    const target = first.section ?? (o.section ? first.sections[o.section - 1] : null) ?? [...first.sections].sort((a, b) => b.y1 - b.y0 - (a.y1 - a.y0))[0];
    const y0 = Math.max(0, target.y0 * f1 - Math.round(2 * srcDpi)), y1 = Math.min(P.height, (target.y1 + 1) * f1 + Math.round(0.3 * srcDpi));
    const f2 = factorFor(y1 - y0);
    if (f2 < f1) {
      const second = await run(y0, y1, f2, { section: null });
      if (second.r.section || !first.section) { best = second; asked = true; notes.push(`overview at 1/${f1} found ${first.sections.length} section(s); section ${target.index} (page rows ${y0}–${y1}) was decoded again at 1/${f2} and digitized from that`); }
      else notes.push(`section ${target.index} decoded again at 1/${f2} gave no calibrated section; the 1/${f1} overview result is kept`);
    }
  }
  // (Only a calibrated section is ever shown to the model.)
  if (!asked && best.r.section) { best = await run(0, P.height, f1, {}); notes.push(`the 1/${f1} image was digitized again with the visual metadata`); }
  const r = best.r;
  if (notes.length) r.evidence.qc.push({ check: "resolution_windowing", passed: true, detail: `${notes.join("; ")} (informational)` });
  if (!P.dpiX) r.evidence.qc.push({ check: "image_resolution_known", passed: false, detail: "the TIFF does not state its resolution; 300 dpi was used for the layout search (not blocking — depth and scale are calibrated from the image itself)" });
  if (best.image.warnings.length) r.evidence.qc.push({ check: "image_decoded_cleanly", passed: false, detail: `TIFF decoding warnings: ${best.image.warnings.slice(0, 3).join("; ")} (not blocking; blank rows trace as gaps)` });
  return { ...r, image: best.image };
}

/** Digitize from scan bytes of either format: PDF (page 1-based) or TIFF (page 1-based here; IFD = page − 1). */
export async function digitizeScanBytes(bytes: Uint8Array, o: Omit<DigitizeOptions, "dpi"> & { page?: number; maxPixels?: number }): Promise<DigitizeResult & { image: ScanImageInfo }> {
  const page = o.page ?? 1;
  if (isTiff(bytes)) return digitizeTiff(bytes, { ...o, page: page - 1 });
  if (bytes.length > 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) return digitizeScan(bytes, { ...o, page });
  throw Error("The scan is neither a PDF nor a TIFF; only those image formats are supported.");
}

/** Default OCR engine: tesseract.js, one worker reused for every recognition in a digitization. */
export async function tesseractEngine(): Promise<OcrEngine> {
  const tesseract = await import("tesseract.js");
  const cachePath = process.env.OCR_CACHE_PATH ?? (process.env.VERCEL ? "/tmp" : undefined);
  const worker = await tesseract.createWorker("eng", undefined, cachePath ? { cachePath } : undefined);
  let mode: string | null = null;
  return {
    async recognize(png, m) {
      if (m !== mode) {
        await worker.setParameters(m === "digits" ? { tessedit_char_whitelist: "0123456789", tessedit_pageseg_mode: "6" as never } : m === "line" ? { tessedit_char_whitelist: "0123456789.-", tessedit_pageseg_mode: "7" as never } : { tessedit_char_whitelist: "", tessedit_pageseg_mode: "11" as never });
        mode = m;
      }
      const { data } = await worker.recognize(png);
      return (data.words ?? []).map(w => ({ text: w.text, confidence: w.confidence, x0: w.bbox.x0, y0: w.bbox.y0, x1: w.bbox.x1, y1: w.bbox.y1 }));
    },
    async terminate() { await worker.terminate(); },
  };
}
