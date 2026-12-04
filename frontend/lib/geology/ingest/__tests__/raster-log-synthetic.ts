/**
 * Synthetic scanned logs for tests: an API-style layout (track 1 | depth column |
 * tracks 2–3) with a scale box, grid, rotated depth numbers and known curves, so
 * every digitized value can be compared with the truth.
 */
import { createCanvas } from "@napi-rs/canvas";
import type { GrayImage } from "../raster-log-image";

type Box = { x0: number; y0: number; x1: number; y1: number };
export interface SyntheticLog {
  image: GrayImage; dpi: number; pxPerFt: number; top: number; base: number; bodyTop: number;
  gr: (d: number) => number; dt: (d: number) => number;
  /** Where things were drawn (image pixels): track rulings X1–X5, each printed scale number's box, the depth numbers. */
  geom: { X: number[]; yOf(d: number): number; scale: { gr: { left: Box; right: Box }; dt: { left: Box; right: Box }; shared?: { left: Box; right: Box } }; depthNumbers: { text: string; box: Box }[] };
  /** With `shared`: the second curve of track 1, and the canvas pixels (R, G, B, A) for colour scans. */
  shared?: (d: number) => number;
  rgba?: Uint8ClampedArray;
}

/**
 * A second curve drawn in track 1 with the gamma ray, and a scale box as many service companies print it: each curve's
 * scale numbers and name on one line, its legend line (in its own colour and dash pattern) drawn below that line.
 */
export interface SharedTrack1 {
  name: string; left: number; right: number; f: (d: number) => number;
  /** Canvas dash pattern (px) of the second curve; none = solid. */
  dash?: number[];
  /** Colours (CSS) of the second curve and the gamma ray; default black. */
  colour?: string; grColour?: string;
  /** Dash pattern of the gamma ray; none = solid. */
  grDash?: number[];
}

export function syntheticLog(o: { dpi?: number; top?: number; base?: number; inPer100?: number; rotate?: boolean; second?: boolean; noise?: number; grWobble?: number; dtName?: string; grName?: string; grInline?: string; shared?: SharedTrack1 } = {}): SyntheticLog {
  const dpi = o.dpi ?? 150, top = o.top ?? 4000, base = o.base ?? 4400, in100 = o.inPer100 ?? 5;
  const pxPerFt = (in100 * dpi) / 100;
  const m = Math.round(0.3 * dpi), t1 = Math.round(2.5 * dpi), dc = Math.round(0.75 * dpi), t2 = Math.round(2.5 * dpi);
  const X1 = m, X2 = X1 + t1, X3 = X2 + dc, X4 = X3 + t2, X5 = X4 + t2, W = X5 + m;
  const headH = Math.round(2.2 * dpi), bodyTop = headH, H = headH + Math.round((base - top) * pxPerFt) + Math.round(0.5 * dpi);
  const c = createCanvas(W, H), g = c.getContext("2d");
  g.fillStyle = "#fff"; g.fillRect(0, 0, W, H);
  const yOf = (d: number) => bodyTop + (d - top) * pxPerFt;
  const bodyBot = yOf(base);
  const line = (x0: number, y0: number, x1: number, y1: number, w: number, col: string) => { g.strokeStyle = col; g.lineWidth = w; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); };
  // Scale box: curve names and end values.
  const fs = Math.round(0.11 * dpi);
  g.fillStyle = "#000"; g.font = `${fs}px sans-serif`;
  const text = (t: string, x: number, y: number): Box => { g.fillText(t, x, y); return { x0: x, y0: y - 0.75 * fs, x1: x + g.measureText(t).width, y1: y + 0.05 * fs }; };
  const sh = o.shared;
  let gl: Box, gr_: Box, shared: { left: Box; right: Box } | undefined;
  if (sh) {
    // Track 1: "0  GAMMA RAY  150" over its legend line, then the second curve's line over its own.
    const legend = (y: number, colour: string, dash?: number[]) => { g.save(); g.setLineDash(dash ?? []); line(X1 + 2, y, X2 - 2, y, Math.max(2, dpi / 75), colour); g.restore(); };
    const r1 = bodyTop - 0.62 * dpi, r2 = bodyTop - 0.3 * dpi;
    g.fillStyle = sh.grColour ?? "#000";
    gl = text("0", X1 + 0.03 * dpi, r1); gr_ = text("150", X2 - 0.33 * dpi, r1); text(o.grName ?? "GAMMA RAY", X1 + 0.8 * dpi, r1);
    legend(r1 + 0.08 * dpi, sh.grColour ?? "#000", sh.grDash);
    g.fillStyle = sh.colour ?? "#000";
    shared = { left: text(String(sh.left), X1 + 0.03 * dpi, r2), right: text(String(sh.right), X2 - 0.3 * dpi, r2) }; text(sh.name, X1 + 1.0 * dpi, r2);
    legend(r2 + 0.08 * dpi, sh.colour ?? "#000", sh.dash);
    g.fillStyle = "#000";
  } else {
    text(o.grName ?? "GAMMA RAY  API UNITS", X1 + 0.4 * dpi, bodyTop - 0.75 * dpi);
    gl = text("0", X1 + 0.03 * dpi, bodyTop - 0.12 * dpi);
    gr_ = text("150", X2 - 0.33 * dpi, bodyTop - 0.12 * dpi);
  }
  if (o.grInline) text(o.grInline, X1 + 0.9 * dpi, bodyTop - 0.12 * dpi); // a name printed between the scale numbers
  text(o.dtName ?? "INTERVAL TRANSIT TIME  MICROSECONDS PER FOOT", X3 + 0.4 * dpi, bodyTop - 0.75 * dpi);
  const dl = text("140", X3 + 0.03 * dpi, bodyTop - 0.12 * dpi);
  text("90", (X3 + X5) / 2 - 0.08 * dpi, bodyTop - 0.12 * dpi);
  const dr = text("40", X5 - 0.24 * dpi, bodyTop - 0.12 * dpi);
  if (!sh) line(X1, bodyTop - 0.05 * dpi, X2, bodyTop - 0.05 * dpi, 1, "#000");
  line(X3, bodyTop - 0.05 * dpi, X5, bodyTop - 0.05 * dpi, 1, "#000");
  // Grid.
  for (const [a, b] of [[X1, X2], [X3, X4], [X4, X5]]) for (let k = 1; k < 10; k++) { const x = Math.round(a + ((b - a) * k) / 10) + 0.5; line(x, bodyTop, x, bodyBot, 1, "#777"); }
  for (let d = Math.ceil(top / 2) * 2; d <= base; d += 2) {
    const y = Math.round(yOf(d)) + 0.5, w = d % 100 === 0 ? 3 : d % 10 === 0 ? 2 : 1, col = d % 10 === 0 ? "#000" : "#888";
    line(X1, y, X2, y, w, col); line(X3, y, X5, y, w, col);
  }
  for (const x of [X1, X2, X3, X4, X5]) line(x + 0.5, bodyTop, x + 0.5, bodyBot, x === X4 ? 3 : 2, "#000");
  // Depth numbers.
  g.font = `bold ${Math.round(0.13 * dpi)}px sans-serif`;
  const depthNumbers: { text: string; box: Box }[] = [];
  for (let d = Math.ceil(top / 100) * 100; d <= base; d += 100) {
    const y = yOf(d), txt = String(d), tw = g.measureText(txt).width;
    const cx = (X2 + X3) / 2, h = 0.13 * dpi;
    depthNumbers.push({ text: txt, box: o.rotate !== false ? { x0: cx - 0.75 * h + 0.045 * dpi, y0: y - tw / 2, x1: cx + 0.045 * dpi, y1: y + tw / 2 } : { x0: cx - tw / 2, y0: y + 0.045 * dpi - 0.75 * h, x1: cx + tw / 2, y1: y + 0.045 * dpi } });
    g.save();
    if (o.rotate !== false) { g.translate((X2 + X3) / 2, y); g.rotate(-Math.PI / 2); g.fillText(txt, -tw / 2, 0.045 * dpi); }
    else g.fillText(txt, (X2 + X3) / 2 - tw / 2, y + 0.045 * dpi);
    g.restore();
  }
  // Curves.
  const wob = o.grWobble ?? 1;
  const gr = (d: number) => Math.max(8, Math.min(142, 70 + 45 * wob * Math.sin(d / 7) + 18 * Math.sin(d / 23 + 1)));
  const dt = (d: number) => 72 + 16 * Math.sin(d / 11) + 6 * Math.sin(d / 3.7);
  const curve = (f: (d: number) => number, x0: number, x1: number, left: number, right: number, w: number, colour = "#000", dash: number[] = []) => {
    g.save(); g.setLineDash(dash); g.strokeStyle = colour; g.lineWidth = w; g.beginPath();
    for (let y = Math.ceil(bodyTop); y <= bodyBot; y++) { const d = top + (y - bodyTop) / pxPerFt, x = x0 + ((f(d) - left) / (right - left)) * (x1 - x0); if (y === Math.ceil(bodyTop)) g.moveTo(x, y); else g.lineTo(x, y); }
    g.stroke(); g.restore();
  };
  if (sh) curve(sh.f, X1, X2, sh.left, sh.right, Math.max(2, dpi / 75), sh.colour, sh.dash);
  curve(gr, X1, X2, 0, 150, Math.max(2, dpi / 75), sh?.grColour, sh?.grDash);
  curve(dt, X3, X5, 140, 40, Math.max(2, dpi / 75));
  if (o.second) curve(d => 40 + 30 * Math.sin(d / 5 + 2), X1, X2, 0, 150, Math.max(2, dpi / 75));
  const rgba = g.getImageData(0, 0, W, H).data, data = new Uint8Array(W * H);
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  // Gray: the luma of each pixel (the red channel when every colour is gray).
  for (let i = 0; i < data.length; i++) { let v = sh ? Math.round(0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2]) : rgba[i * 4]; if (o.noise) v = Math.max(0, Math.min(255, v + (rnd() - 0.5) * 2 * o.noise)); data[i] = v; }
  return { image: { width: W, height: H, data }, dpi, pxPerFt, top, base, bodyTop, gr, dt, ...(sh ? { shared: sh.f, rgba } : {}),
    geom: { X: [X1, X2, X3, X4, X5].map(x => x + 0.5), yOf, scale: { gr: { left: gl, right: gr_ }, dt: { left: dl, right: dr }, ...(shared ? { shared } : {}) }, depthNumbers } };
}

/**
 * Encode a gray image as a bilevel, uncompressed, min-is-white TIFF (the layout of a fax-style log scan), optionally
 * with blank rows added below (a long page around a short log). Strips of `rowsPerStrip` rows.
 */
export function bilevelTiff(img: GrayImage, dpi: number, o: { padRows?: number; rowsPerStrip?: number } = {}): Uint8Array {
  const W = img.width, H = img.height + (o.padRows ?? 0), rb = Math.ceil(W / 8), rps = o.rowsPerStrip ?? 64;
  const strips = Math.ceil(H / rps), tags = 12, ifd = 8, dataAt = ifd + 2 + tags * 12 + 4;
  const offsAt = dataAt, cntsAt = offsAt + 4 * strips, resAt = cntsAt + 4 * strips, pix = resAt + 16;
  const out = new Uint8Array(pix + rb * H), dv = new DataView(out.buffer);
  out.set([0x49, 0x49, 42, 0]); dv.setUint32(4, ifd, true); dv.setUint16(ifd, tags, true);
  const ent = (i: number, tag: number, type: number, count: number, val: number) => { const e = ifd + 2 + i * 12; dv.setUint16(e, tag, true); dv.setUint16(e + 2, type, true); dv.setUint32(e + 4, count, true); if (type === 3 && count === 1) dv.setUint16(e + 8, val, true); else dv.setUint32(e + 8, val, true); };
  [[256, 4, 1, W], [257, 4, 1, H], [258, 3, 1, 1], [259, 3, 1, 1], [262, 3, 1, 0], [273, 4, strips, strips === 1 ? pix : offsAt], [277, 3, 1, 1], [278, 4, 1, rps], [279, 4, strips, strips === 1 ? rb * Math.min(rps, H) : cntsAt], [282, 5, 1, resAt], [283, 5, 1, resAt + 8], [296, 3, 1, 2]]
    .forEach(([t, ty, c, v], i) => ent(i, t, ty, c, v));
  for (let s = 0; s < strips; s++) { dv.setUint32(offsAt + 4 * s, pix + s * rps * rb, true); dv.setUint32(cntsAt + 4 * s, rb * Math.min(rps, H - s * rps), true); }
  dv.setUint32(resAt, dpi, true); dv.setUint32(resAt + 4, 1, true); dv.setUint32(resAt + 8, dpi, true); dv.setUint32(resAt + 12, 1, true);
  for (let y = 0; y < img.height; y++) for (let x = 0; x < W; x++) if (img.data[y * W + x] < 128) out[pix + y * rb + (x >> 3)] |= 0x80 >> (x & 7);
  return out;
}

/** Encode canvas RGBA as an uncompressed 8-bit RGB TIFF (a colour log scan). */
export function rgbTiff(rgba: Uint8ClampedArray, W: number, H: number, dpi: number): Uint8Array {
  const tags = 12, ifd = 8, bpsAt = ifd + 2 + tags * 12 + 4, resAt = bpsAt + 6, pix = resAt + 16;
  const out = new Uint8Array(pix + 3 * W * H), dv = new DataView(out.buffer);
  out.set([0x49, 0x49, 42, 0]); dv.setUint32(4, ifd, true); dv.setUint16(ifd, tags, true);
  const ent = (i: number, tag: number, type: number, count: number, val: number) => { const e = ifd + 2 + i * 12; dv.setUint16(e, tag, true); dv.setUint16(e + 2, type, true); dv.setUint32(e + 4, count, true); if (type === 3 && count === 1) dv.setUint16(e + 8, val, true); else dv.setUint32(e + 8, val, true); };
  [[256, 4, 1, W], [257, 4, 1, H], [258, 3, 3, bpsAt], [259, 3, 1, 1], [262, 3, 1, 2], [273, 4, 1, pix], [277, 3, 1, 3], [278, 4, 1, H], [279, 4, 1, 3 * W * H], [282, 5, 1, resAt], [283, 5, 1, resAt + 8], [296, 3, 1, 2]]
    .forEach(([t, ty, c, v], i) => ent(i, t, ty, c, v));
  for (let k = 0; k < 3; k++) dv.setUint16(bpsAt + 2 * k, 8, true);
  dv.setUint32(resAt, dpi, true); dv.setUint32(resAt + 4, 1, true); dv.setUint32(resAt + 8, dpi, true); dv.setUint32(resAt + 12, 1, true);
  for (let i = 0; i < W * H; i++) { out[pix + 3 * i] = rgba[4 * i]; out[pix + 3 * i + 1] = rgba[4 * i + 1]; out[pix + 3 * i + 2] = rgba[4 * i + 2]; }
  return out;
}
