/**
 * Image access for scanned well logs (part of the raster-log extractor).
 *
 * USGS scanned-log PDFs hold one tall raster image per page, stored as a
 * baseline JPEG (DCTDecode, 4:2:0, restart marker every MCU row) at 300 dpi:
 * up to ~2,700 × 160,000 px. Decoding such an image to RGBA (pdf.js, canvas)
 * would need 1–2 GB, more than the worker has. This module instead pulls the
 * JPEG out of the PDF and decodes only its luminance plane, band by band,
 * optionally averaged down by an integer factor and limited to a row window
 * (restart markers let it seek without decoding the rows above). Grayscale at
 * one byte per pixel is all curve tracing and OCR need.
 *
 * Other image encodings (CCITT, Flate, JBIG2) fall back to pdf.js rendering under
 * a pixel budget.
 */
import { PDFDocument, PDFName, PDFDict, PDFRawStream, PDFArray, PDFNumber, PDFRef } from "pdf-lib";

export interface GrayImage {
  width: number; height: number; data: Uint8Array;
  /**
   * Colour scans only (an RGB or palette TIFF decoded with `colour`): the hue of each pixel, aligned with `data` — 0
   * for a pixel without colour (black, gray, white: chroma below CHROMA_MIN), else 1 + its hue in 2° steps (1–180).
   */
  hue?: Uint8Array;
}

/** A pixel has colour when max(R,G,B) − min(R,G,B) is at least this (0–255). */
export const CHROMA_MIN = 64;

/** Hue code of an RGB pixel: 0 without colour, else 1 + round(hue° / 2) mod 180. */
export function hueCode(r: number, g: number, b: number): number {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), c = mx - mn;
  if (c < CHROMA_MIN) return 0;
  let h = mx === r ? ((g - b) / c) % 6 : mx === g ? (b - r) / c + 2 : (r - g) / c + 4;
  h *= 60; if (h < 0) h += 360;
  return 1 + (Math.round(h / 2) % 180);
}

/** Hue in degrees of a non-zero hue code. */
export const hueDeg = (code: number) => (code - 1) * 2;

/** A page's scan image, as stored in the PDF. */
export interface PageImage { page: number; pages: number; filter: string; width: number; height: number; dpiX: number | null; dpiY: number | null; bytes: Uint8Array }

/** The single raster image on a PDF page (the form USGS and most scan converters produce). */
export async function pageImage(pdf: Uint8Array, page = 1): Promise<PageImage> {
  const doc = await PDFDocument.load(pdf, { updateMetadata: false, ignoreEncryption: true });
  const pages = doc.getPageCount();
  if (page < 1 || page > pages) throw Error(`The scan has ${pages} page(s); page ${page} does not exist.`);
  const leaf = doc.getPage(page - 1).node;
  const res = leaf.Resources();
  const xo = res?.lookupMaybe(PDFName.of("XObject"), PDFDict);
  const images: { stream: PDFRawStream; dict: PDFDict }[] = [];
  for (const [, v] of xo?.entries() ?? []) {
    const s = v instanceof PDFRef ? doc.context.lookup(v) : v;
    if (s instanceof PDFRawStream && s.dict.get(PDFName.of("Subtype"))?.toString() === "/Image") images.push({ stream: s, dict: s.dict });
  }
  if (images.length !== 1) throw Error(`Page ${page} holds ${images.length} raster images; the extractor reads pages that are one scanned image.`);
  const { stream, dict } = images[0];
  const num = (k: string) => { const o = dict.lookup(PDFName.of(k)); return o instanceof PDFNumber ? o.asNumber() : NaN; };
  const f = dict.lookup(PDFName.of("Filter"));
  const filter = f instanceof PDFArray ? f.asArray().map(x => x.toString()).join(" ") : f?.toString() ?? "none";
  const width = num("Width"), height = num("Height");
  const box = leaf.MediaBox().asArray().map(x => (x instanceof PDFNumber ? x.asNumber() : NaN));
  const wPt = box[2] - box[0], hPt = box[3] - box[1];
  const dpiX = Number.isFinite(wPt) && wPt > 0 ? Math.round((width / wPt) * 72) : null;
  const dpiY = Number.isFinite(hPt) && hPt > 0 ? Math.round((height / hPt) * 72) : null;
  return { page, pages, filter: filter.replace(/^\//, ""), width, height, dpiX, dpiY, bytes: stream.contents };
}

/** Render a page with pdf.js to grayscale (non-JPEG scans). Refuses images beyond `maxPixels`. */
export async function renderPageGray(pdf: Uint8Array, page: number, factor: number, maxPixels = 120e6): Promise<GrayImage> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const canvasMod = await import("@napi-rs/canvas");
  const doc = await pdfjs.getDocument({ data: pdf.slice(0), disableFontFace: true, useSystemFonts: false, verbosity: 0 }).promise;
  try {
    const p = await doc.getPage(page);
    const img = await pageImage(pdf, page).catch(() => null);
    const base = p.getViewport({ scale: 1 });
    const scale = img && img.dpiX ? img.dpiX / 72 / factor : 300 / 72 / factor;
    const vp = p.getViewport({ scale });
    const width = Math.ceil(vp.width), height = Math.ceil(vp.height);
    if (width * height > maxPixels) throw Error(`Page ${page} would render to ${width}×${height} px (${base.width}×${base.height} pt); the limit on this server is ${(maxPixels / 1e6).toFixed(0)} Mpx.`);
    const canvas = canvasMod.createCanvas(width, height);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, width, height);
    await p.render({ canvasContext: ctx, viewport: vp, canvas } as never).promise;
    const data = new Uint8Array(width * height);
    for (let y0 = 0; y0 < height; y0 += 1024) {
      const h = Math.min(1024, height - y0), rgba = ctx.getImageData(0, y0, width, h).data;
      for (let i = 0, o = y0 * width; i < rgba.length; i += 4, o++) data[o] = (rgba[i] * 299 + rgba[i + 1] * 587 + rgba[i + 2] * 114) / 1000;
    }
    return { width, height, data };
  } finally { await doc.destroy(); }
}

// ── baseline JPEG, luminance only ─────────────────────────────────────────

const ZZ = new Uint8Array([0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63]);
const COS = (() => { const c = new Float64Array(64); for (let x = 0; x < 8; x++) for (let u = 0; u < 8; u++) c[x * 8 + u] = 0.5 * (u === 0 ? Math.SQRT1_2 : 1) * Math.cos(((2 * x + 1) * u * Math.PI) / 16); return c; })();

interface Huff { lut: Uint16Array; maxcode: Int32Array; valptr: Int32Array; mincode: Int32Array; vals: Uint8Array }
function buildHuff(counts: Uint8Array, vals: Uint8Array): Huff {
  const lut = new Uint16Array(512), maxcode = new Int32Array(18).fill(-1), valptr = new Int32Array(17), mincode = new Int32Array(17);
  let code = 0, k = 0;
  for (let len = 1; len <= 16; len++) {
    valptr[len] = k; mincode[len] = code;
    for (let i = 0; i < counts[len - 1]; i++, k++, code++) {
      if (len <= 9) { const shift = 9 - len, base = code << shift; for (let j = 0; j < 1 << shift; j++) lut[base + j] = (len << 8) | vals[k]; }
    }
    maxcode[len] = counts[len - 1] ? code - 1 : -1;
    code <<= 1;
  }
  return { lut, maxcode, valptr, mincode, vals };
}

export interface JpegInfo { width: number; height: number; components: { id: number; h: number; v: number }[]; sof: number; restartInterval: number; adobeTransform: number | null }

interface Comp { id: number; h: number; v: number; tq: number; td: number; ta: number; pred: number }

function parseHeaders(b: Uint8Array) {
  if (b[0] !== 0xff || b[1] !== 0xd8) throw Error("Not a JPEG stream (no SOI marker).");
  const q: Int32Array[] = [], dc: Huff[] = [], ac: Huff[] = [];
  let width = 0, height = 0, sof = -1, ri = 0, adobe: number | null = null;
  let comps: Comp[] = [];
  let p = 2;
  for (;;) {
    while (p < b.length && b[p] !== 0xff) p++;
    while (p < b.length && b[p] === 0xff) p++;
    if (p >= b.length) throw Error("JPEG ends before its scan.");
    const m = b[p++];
    if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01) continue;
    const len = (b[p] << 8) | b[p + 1], seg = p + 2, end = p + len;
    if (m === 0xdb) {
      for (let s = seg; s < end;) {
        const pq = b[s] >> 4, tq = b[s] & 15; s++;
        const t = new Int32Array(64);
        for (let i = 0; i < 64; i++) { t[ZZ[i]] = pq ? (b[s] << 8) | b[s + 1] : b[s]; s += pq ? 2 : 1; }
        q[tq] = t;
      }
    } else if (m === 0xc4) {
      for (let s = seg; s < end;) {
        const tc = b[s] >> 4, th = b[s] & 15, counts = b.subarray(s + 1, s + 17);
        const n = counts.reduce((a, c) => a + c, 0);
        const h = buildHuff(counts, b.slice(s + 17, s + 17 + n));
        (tc === 0 ? dc : ac)[th] = h; s += 17 + n;
      }
    } else if (m === 0xdd) ri = (b[seg] << 8) | b[seg + 1];
    else if (m === 0xee && len >= 12 && String.fromCharCode(...b.subarray(seg, seg + 5)) === "Adobe") adobe = b[seg + 11];
    else if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      sof = m - 0xc0;
      height = (b[seg + 1] << 8) | b[seg + 2]; width = (b[seg + 3] << 8) | b[seg + 4];
      const n = b[seg + 5]; comps = [];
      for (let i = 0; i < n; i++) comps.push({ id: b[seg + 6 + i * 3], h: b[seg + 7 + i * 3] >> 4, v: b[seg + 7 + i * 3] & 15, tq: b[seg + 8 + i * 3], td: 0, ta: 0, pred: 0 });
    } else if (m === 0xda) {
      const ns = b[seg], scan: Comp[] = [];
      for (let i = 0; i < ns; i++) {
        const c = comps.find(c => c.id === b[seg + 1 + i * 2]);
        if (!c) throw Error("JPEG scan names an undeclared component.");
        c.td = b[seg + 2 + i * 2] >> 4; c.ta = b[seg + 2 + i * 2] & 15; scan.push(c);
      }
      return { width, height, sof, ri, adobe, comps, scan, q, dc, ac, dataStart: end };
    }
    p = end;
  }
}

export function jpegInfo(b: Uint8Array): JpegInfo {
  const h = parseHeaders(b);
  return { width: h.width, height: h.height, components: h.comps.map(c => ({ id: c.id, h: c.h, v: c.v })), sof: h.sof, restartInterval: h.ri, adobeTransform: h.adobe };
}

/**
 * Decode the luminance plane of a baseline (sequential, Huffman) JPEG. `factor`
 * averages factor×factor pixel blocks; rows [yFrom, yTo) of the full image are
 * returned. Progressive and arithmetic-coded JPEGs are refused.
 */
export function decodeJpegLuma(b: Uint8Array, opts: { factor?: number; yFrom?: number; yTo?: number } = {}): GrayImage {
  const H = parseHeaders(b);
  if (H.sof !== 0 && H.sof !== 1) throw Error(`JPEG SOF${H.sof} (progressive or arithmetic) is not supported; only baseline scans are.`);
  if (!H.width || !H.height) throw Error("JPEG has no frame size.");
  const f = Math.max(1, Math.floor(opts.factor ?? 1));
  const yFrom = Math.max(0, Math.floor(opts.yFrom ?? 0)), yTo = Math.min(H.height, Math.ceil(opts.yTo ?? H.height));
  if (yTo <= yFrom) throw Error("Empty row window.");
  const luma = H.comps[0];
  if (!H.scan.includes(luma)) throw Error("The first JPEG scan does not carry the luminance component.");
  const hmax = Math.max(...H.comps.map(c => c.h)), vmax = Math.max(...H.comps.map(c => c.v));
  const interleaved = H.scan.length > 1;
  // Geometry of the unit that is decoded at a time: an MCU (interleaved) or one luma block (non-interleaved).
  const unitW = interleaved ? 8 * hmax : 8, unitH = interleaved ? 8 * vmax : 8;
  const lumaW = Math.ceil((H.width * luma.h) / hmax), lumaH = Math.ceil((H.height * luma.v) / vmax);
  const unitsPerLine = interleaved ? Math.ceil(H.width / unitW) : Math.ceil(lumaW / 8);
  const unitRows = interleaved ? Math.ceil(H.height / unitH) : Math.ceil(lumaH / 8);
  // Luma pixel (x,y) relative to image pixels: luma is full resolution when luma.h === hmax.
  if (luma.h !== hmax || luma.v !== vmax) throw Error("The luminance component is subsampled; not supported.");
  const outW = Math.floor(H.width / f), outH = Math.floor((yTo - yFrom) / f);
  const out = new Uint8Array(outW * outH);
  const bandW = unitsPerLine * unitW;
  const band = new Uint8Array(bandW * unitH);
  const acc = new Uint32Array(outW);
  let accRows = 0, outRow = 0;

  // Bit reader.
  let pos = H.dataStart, bitBuf = 0, bitCnt = 0;
  const fill = () => {
    while (bitCnt <= 24) {
      let byte = 0;
      if (pos < b.length) {
        byte = b[pos];
        if (byte === 0xff) { const nx = b[pos + 1]; if (nx === 0) pos += 2; else byte = 0; } else pos++;
      }
      bitBuf = ((bitBuf << 8) | byte) >>> 0; bitCnt += 8;
    }
  };
  const decode = (t: Huff): number => {
    if (bitCnt < 16) fill();
    const e = t.lut[(bitBuf >>> (bitCnt - 9)) & 511];
    if (e) { bitCnt -= e >> 8; return e & 255; }
    for (let len = 10; len <= 16; len++) {
      const code = (bitBuf >>> (bitCnt - len)) & ((1 << len) - 1);
      if (code <= t.maxcode[len]) { bitCnt -= len; return t.vals[t.valptr[len] + code - t.mincode[len]]; }
    }
    throw Error("Corrupt JPEG data (bad Huffman code).");
  };
  const receive = (s: number): number => {
    if (bitCnt < s) fill();
    const v = (bitBuf >>> (bitCnt - s)) & ((1 << s) - 1); bitCnt -= s;
    return v < 1 << (s - 1) ? v - (1 << s) + 1 : v;
  };
  const coef = new Float64Array(64), tmp = new Float64Array(64);
  /** Decode one block; when `dst` is given, IDCT it into the band at (bx, by). */
  const block = (c: Comp, dst: boolean, bx: number, by: number) => {
    const dcT = H.dc[c.td], acT = H.ac[c.ta], q = H.q[c.tq];
    const s0 = decode(dcT); c.pred += s0 ? receive(s0) : 0;
    let any = false;
    if (dst) { coef.fill(0); coef[0] = c.pred * q[0]; }
    for (let k = 1; k < 64;) {
      const rs = decode(acT), r = rs >> 4, s = rs & 15;
      if (!s) { if (r === 15) { k += 16; continue; } break; }
      k += r;
      const v = receive(s);
      if (dst && k < 64) { const z = ZZ[k]; coef[z] = v * q[z]; any = true; }
      k++;
    }
    if (!dst) return;
    if (!any) {
      const v = Math.max(0, Math.min(255, Math.round(coef[0] / 8 + 128)));
      for (let y = 0; y < 8; y++) band.fill(v, (by + y) * bandW + bx, (by + y) * bandW + bx + 8);
      return;
    }
    for (let v = 0; v < 8; v++) {
      const r = v * 8; let nz = false;
      for (let u = 0; u < 8; u++) if (coef[r + u] !== 0) { nz = true; break; }
      for (let x = 0; x < 8; x++) {
        if (!nz) { tmp[r + x] = 0; continue; }
        let s = 0; for (let u = 0; u < 8; u++) s += COS[x * 8 + u] * coef[r + u];
        tmp[r + x] = s;
      }
    }
    for (let y = 0; y < 8; y++) {
      const o = (by + y) * bandW + bx;
      for (let x = 0; x < 8; x++) {
        let s = 0; for (let v = 0; v < 8; v++) s += COS[y * 8 + v] * tmp[v * 8 + x];
        const p = Math.round(s + 128); band[o + x] = p < 0 ? 0 : p > 255 ? 255 : p;
      }
    }
  };
  const emitBand = (unitRow: number) => {
    const y0 = unitRow * unitH;
    for (let r = 0; r < unitH; r++) {
      const y = y0 + r;
      if (y < yFrom || y >= yTo || y >= H.height) continue;
      if (outRow >= outH) return;
      const o = r * bandW;
      if (f === 1) { out.set(band.subarray(o, o + outW), outRow * outW); outRow++; continue; }
      for (let x = 0; x < outW; x++) { let s = 0; const bx = o + x * f; for (let k = 0; k < f; k++) s += band[bx + k]; acc[x] += s; }
      if (++accRows === f) {
        const d = f * f, base = outRow * outW;
        for (let x = 0; x < outW; x++) { out[base + x] = Math.round(acc[x] / d); acc[x] = 0; }
        accRows = 0; outRow++;
      }
    }
  };
  const resetDc = () => { for (const c of H.scan) c.pred = 0; };

  const firstUnitRow = Math.floor(yFrom / unitH), lastUnitRow = Math.min(unitRows - 1, Math.floor((yTo - 1) / unitH));
  let unit = 0;
  const ri = H.ri;
  // Seek with restart markers: interval k's data begins right after the k-th RST marker.
  if (ri > 0 && firstUnitRow > 0) {
    const targetInterval = Math.floor((firstUnitRow * unitsPerLine) / ri);
    if (targetInterval > 0) {
      let seen = 0, i = H.dataStart;
      for (; i < b.length - 1; i++) if (b[i] === 0xff && b[i + 1] >= 0xd0 && b[i + 1] <= 0xd7 && ++seen === targetInterval) break;
      if (seen === targetInterval) { pos = i + 2; bitBuf = 0; bitCnt = 0; unit = targetInterval * ri; resetDc(); }
    }
  }
  const total = unitsPerLine * (lastUnitRow + 1);
  let sinceRestart = ri > 0 ? unit % ri : 0;
  for (; unit < total; unit++) {
    if (ri > 0 && sinceRestart === ri) {
      // Byte-align, then consume the RST marker (search forward if the stream is damaged).
      bitBuf = 0; bitCnt = 0;
      while (pos < b.length - 1 && !(b[pos] === 0xff && b[pos + 1] >= 0xd0 && b[pos + 1] <= 0xd7)) pos++;
      pos += 2; resetDc(); sinceRestart = 0;
    }
    const ur = Math.floor(unit / unitsPerLine), uc = unit % unitsPerLine;
    const keep = ur >= firstUnitRow;
    if (interleaved) {
      for (const c of H.scan) for (let v = 0; v < c.v; v++) for (let h = 0; h < c.h; h++) block(c, keep && c === luma, uc * unitW + h * 8, v * 8);
    } else block(luma, keep, uc * 8, 0);
    sinceRestart++;
    if (uc === unitsPerLine - 1 && keep) emitBand(ur);
  }
  return { width: outW, height: outRow < outH ? outRow : outH, data: outRow < outH ? out.subarray(0, outRow * outW) : out };
}

/** Grayscale of a page's scan: JPEG luma when the image is DCT-encoded, pdf.js rendering otherwise. */
export async function pageGray(pdf: Uint8Array, page: number, opts: { factor?: number; yFrom?: number; yTo?: number; maxPixels?: number } = {}): Promise<{ image: GrayImage; source: PageImage; factor: number }> {
  const src = await pageImage(pdf, page);
  const factor = opts.factor ?? 1;
  const maxPixels = opts.maxPixels ?? 250e6;
  const rows = (opts.yTo ?? src.height) - (opts.yFrom ?? 0);
  if ((src.width / factor) * (rows / factor) > maxPixels) throw Error(`The scan is ${src.width}×${src.height} px; at 1/${factor} scale the window exceeds this server's ${(maxPixels / 1e6).toFixed(0)} Mpx limit.`);
  if (src.filter === "DCTDecode") {
    const info = jpegInfo(src.bytes);
    if (info.components.length === 3 && info.adobeTransform === 0) throw Error("The scan's JPEG stores RGB without a colour transform; its first plane is not luminance.");
    return { image: decodeJpegLuma(src.bytes, opts), source: src, factor };
  }
  const full = await renderPageGray(pdf, page, factor, maxPixels);
  if (opts.yFrom === undefined && opts.yTo === undefined) return { image: full, source: src, factor };
  const y0 = Math.floor((opts.yFrom ?? 0) / factor), y1 = Math.min(full.height, Math.ceil((opts.yTo ?? src.height) / factor));
  return { image: { width: full.width, height: y1 - y0, data: full.data.slice(y0 * full.width, y1 * full.width) }, source: src, factor };
}
