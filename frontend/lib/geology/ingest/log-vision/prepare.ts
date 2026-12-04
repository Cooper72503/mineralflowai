/**
 * Images shown to the vision model, cut from the digitizer's working image (after straightening), and the exact
 * mapping of their pixel coordinates back to it. Each image is a region of the working image reduced by an integer
 * factor k (block average): image pixel coordinate u maps to working coordinate x0 + u·k (pixel edges, so a box
 * [u0, u1] covers working columns [x0 + u0·k, x0 + u1·k]).
 */
import { hueDeg, type GrayImage } from "../raster-log-image";
import { toPng } from "../raster-log";
import type { ImageId } from "./schema";
import type { VisionImage } from "./types";
import { PREP } from "./protocol";

export interface PreparedImage extends VisionImage { id: ImageId; factor: number; x0: number; y0: number }

/** Smallest integer reduction that keeps a w × h region within the model's image limits. */
export function reductionFor(w: number, h: number, limits: { maxLongEdgePx: number; maxPixels: number } = PREP): number {
  let k = 1;
  while (Math.ceil(w / k) > limits.maxLongEdgePx || Math.ceil(h / k) > limits.maxLongEdgePx || Math.ceil(w / k) * Math.ceil(h / k) > limits.maxPixels) k++;
  return k;
}

/**
 * Rows [y0, y0+h) and columns [x0, x0+w) of the image, reduced by k (each output pixel the mean of its block; edge
 * blocks average what exists). With `colour` and a hue plane, the output keeps one: a block has colour when at least a
 * third of its pixels have, with their mean hue.
 */
export function reduceRegion(img: GrayImage, x0: number, y0: number, w: number, h: number, k: number, colour = false): GrayImage {
  const ow = Math.ceil(w / k), oh = Math.ceil(h / k), data = new Uint8Array(ow * oh), src = colour ? img.hue : undefined, hue = src ? new Uint8Array(ow * oh) : undefined;
  for (let v = 0; v < oh; v++) for (let u = 0; u < ow; u++) {
    let s = 0, n = 0, hs = 0, hc = 0, m = 0;
    for (let y = y0 + v * k; y < Math.min(y0 + h, y0 + (v + 1) * k); y++) for (let x = x0 + u * k; x < Math.min(x0 + w, x0 + (u + 1) * k); x++) {
      const i = y * img.width + x; s += img.data[i]; n++;
      if (src && src[i]) { const a = (hueDeg(src[i]) * Math.PI) / 180; hs += Math.sin(a); hc += Math.cos(a); m++; }
    }
    data[v * ow + u] = n ? Math.round(s / n) : 255;
    if (hue && m && 3 * m >= n) { let d = (Math.atan2(hs, hc) * 180) / Math.PI; if (d < 0) d += 360; hue[v * ow + u] = 1 + (Math.round(d / 2) % 180); }
  }
  return { width: ow, height: oh, data, ...(hue ? { hue } : {}) };
}

/** RGB of a hue (degrees) at full saturation and value. */
function pureRgb(h: number): [number, number, number] {
  const f = (n: number) => { const k = (n + h / 60) % 6; return Math.round(255 * (1 - Math.max(0, Math.min(k, 4 - k, 1)))); };
  return [f(5), f(3), f(1)];
}

/** PNG of an image with a hue plane: a pixel with colour is its hue at the pixel's gray level (darkened, or lightened toward white); the others gray. */
export async function toPngColour(img: GrayImage): Promise<Buffer> {
  const { createCanvas } = await import("@napi-rs/canvas");
  const c = createCanvas(img.width, img.height), g = c.getContext("2d"), id = g.createImageData(img.width, img.height), hue = img.hue!;
  for (let i = 0; i < img.data.length; i++) {
    const v = img.data[i];
    let r = v, gg = v, b = v;
    if (hue[i]) {
      const p = pureRgb(hueDeg(hue[i])), l = (p[0] * 19595 + p[1] * 38470 + p[2] * 7471 + 0x8000) >> 16;
      const t = v <= l ? v / Math.max(1, l) : (v - l) / Math.max(1, 255 - l);
      [r, gg, b] = v <= l ? p.map(q => Math.round(q * t)) : p.map(q => Math.round(q + (255 - q) * t));
    }
    id.data[i * 4] = r; id.data[i * 4 + 1] = gg; id.data[i * 4 + 2] = b; id.data[i * 4 + 3] = 255;
  }
  g.putImageData(id, 0, 0);
  return c.toBuffer("image/png");
}

/** Working-image coordinates of an image position. */
export const toWorking = (im: { factor: number; x0: number; y0: number }, u: number, v: number) => ({ x: im.x0 + u * im.factor, y: im.y0 + v * im.factor });

/** A box in an image's pixels mapped to the working image, or null when it does not lie inside that image (1 px slack). */
export function boxToWorking(im: PreparedImage, b: { x0: number; y0: number; x1: number; y1: number }) {
  const u0 = Math.min(b.x0, b.x1), u1 = Math.max(b.x0, b.x1), v0 = Math.min(b.y0, b.y1), v1 = Math.max(b.y0, b.y1);
  if (u0 < -1 || v0 < -1 || u1 > im.width + 1 || v1 > im.height + 1) return null;
  const a = toWorking(im, u0, v0), c = toWorking(im, u1, v1);
  return { x0: a.x, y0: a.y, x1: c.x, y1: c.y };
}

/**
 * The three images for one section: the scale box above it, a strip of its body (from the middle of the section), and
 * the whole page reduced. The scale box and body share one reduction factor, so their x coordinates agree.
 */
export async function prepareImages(img: GrayImage, dpi: number, section: { y0: number; y1: number }): Promise<PreparedImage[]> {
  const W = img.width, H = img.height;
  const sy0 = Math.max(0, Math.round(section.y0 - PREP.scaleBoxAboveIn * dpi)), sy1 = Math.min(H, Math.round(section.y0 + PREP.scaleBoxBelowIn * dpi));
  const k = reductionFor(W, sy1 - sy0);
  const maxRows = Math.min(PREP.maxLongEdgePx, Math.floor(PREP.maxPixels / Math.ceil(W / k))) * k;
  const bh = Math.max(1, Math.min(section.y1 - section.y0, maxRows)), by0 = Math.max(section.y0, Math.round((section.y0 + section.y1) / 2 - bh / 2));
  const ko = reductionFor(W, H);
  const regions: { id: ImageId; description: string; x0: number; y0: number; w: number; h: number; k: number }[] = [
    { id: "scale_box", description: "the top of the depth section: its scale box and the top of its log body", x0: 0, y0: sy0, w: W, h: sy1 - sy0, k },
    { id: "body", description: "a strip of the same section's log body, full page width", x0: 0, y0: by0, w: W, h: Math.min(bh, H - by0), k },
    { id: "overview", description: "the whole page, reduced", x0: 0, y0: 0, w: W, h: H, k: ko },
  ];
  const out: PreparedImage[] = [];
  for (const r of regions) {
    // A colour scan's scale box and body are shown in colour (PREP.colourImages); the overview stays gray.
    const colour = PREP.colourImages && !!img.hue && r.id !== "overview";
    const g = reduceRegion(img, r.x0, r.y0, r.w, r.h, r.k, colour);
    out.push({ id: r.id, description: r.description, png: g.hue ? await toPngColour(g) : await toPng(g), width: g.width, height: g.height, factor: r.k, x0: r.x0, y0: r.y0 });
  }
  return out;
}
