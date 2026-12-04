/**
 * Streaming TIFF reader for scanned well logs.
 *
 * Imaged logs (TRRC and others) are TIFF: mostly bilevel CCITT Group 4 at 200–300 dpi and very tall
 * (an 8 MB file can be ~2,500 × 200,000 px), sometimes multi-page or tiled, sometimes LZW, PackBits,
 * Deflate or JPEG grayscale. This reader returns a grayscale image (0 = black, 255 = white) for one page
 * (IFD), averaged by an integer factor and limited to a row window, decoding strip by strip or tile-row by
 * tile-row: memory is one strip (CCITT: one row) plus the output. The full image and RGBA are never built.
 *
 * Supported: classic TIFF and BigTIFF; every IFD; strips and tiles; FillOrder 1/2; PlanarConfig 1/2;
 * Predictor 1/2; Compression 1 (none), 2 (CCITT modified Huffman), 3 (Group 3, 1-D and 2-D, T4Options),
 * 4 (Group 4), 5 (LZW), 7 (JPEG, with JPEGTables), 8 and 32946 (Deflate), 32773 (PackBits);
 * Photometric WhiteIsZero, BlackIsZero, RGB, palette, and YCbCr when JPEG-coded; 1, 2, 4, 8 and 16 bits.
 * Anything else throws with the specific reason.
 */
import { inflateSync } from "node:zlib";
import { decodeJpegLuma, hueCode, type GrayImage } from "./raster-log-image";

export interface TiffPage {
  index: number; width: number; height: number; bitsPerSample: number; samplesPerPixel: number; compression: number; photometric: number;
  fillOrder: number; planar: number; predictor: number; sampleFormat: number; t4Options: number; t6Options: number;
  rowsPerStrip: number; offsets: number[]; byteCounts: number[]; tiled: boolean; tileWidth: number; tileLength: number;
  dpiX: number | null; dpiY: number | null; colorMap: Uint16Array | null; jpegTables: Uint8Array | null; subfileType: number;
}
export interface TiffInfo { bigTiff: boolean; littleEndian: boolean; pages: TiffPage[] }

const COMPRESSION_NAME: Record<number, string> = { 1: "none", 2: "CCITT modified Huffman", 3: "CCITT Group 3", 4: "CCITT Group 4", 5: "LZW", 6: "old-style JPEG", 7: "JPEG", 8: "Deflate", 32946: "Deflate", 32773: "PackBits", 34712: "JPEG 2000", 34887: "LERC", 50000: "ZSTD", 34925: "LZMA", 50001: "WebP", 9: "JBIG", 10: "JBIG2" };
export const compressionName = (c: number) => COMPRESSION_NAME[c] ?? `code ${c}`;

export const isTiff = (b: Uint8Array) => b.length >= 8 && ((b[0] === 0x49 && b[1] === 0x49 && (b[2] === 42 || b[2] === 43) && b[3] === 0) || (b[0] === 0x4d && b[1] === 0x4d && b[2] === 0 && (b[3] === 42 || b[3] === 43)));

// ── structure ─────────────────────────────────────────────────────────────

export function tiffInfo(b: Uint8Array): TiffInfo {
  if (!isTiff(b)) throw Error("Not a TIFF file (no II/MM header with 42 or 43).");
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength), le = b[0] === 0x49;
  const big = (le ? dv.getUint16(2, true) : dv.getUint16(2, false)) === 43;
  const u16 = (o: number) => dv.getUint16(o, le), u32 = (o: number) => dv.getUint32(o, le);
  const u64 = (o: number) => { const lo = dv.getUint32(o + (le ? 0 : 4), le), hi = dv.getUint32(o + (le ? 4 : 0), le); return hi * 2 ** 32 + lo; };
  const need = (o: number, n: number, what: string) => { if (o < 0 || o + n > b.length) throw Error(`TIFF ${what} at byte ${o} runs past the end of the file (${b.length} bytes); the file is truncated or damaged.`); };
  const SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4, 16: 8, 17: 8, 18: 8 };
  if (big && (u16(4) !== 8 || u16(6) !== 0)) throw Error("BigTIFF header with an unsupported offset size.");
  let ifd = big ? u64(8) : u32(4);
  const pages: TiffPage[] = [], seen = new Set<number>();
  while (ifd && pages.length < 10000) {
    if (seen.has(ifd)) throw Error("TIFF IFD chain loops back on itself.");
    seen.add(ifd);
    need(ifd, big ? 8 : 2, "IFD");
    const n = big ? u64(ifd) : u16(ifd), es = big ? 20 : 12, base = ifd + (big ? 8 : 2);
    need(base, n * es + (big ? 8 : 4), "IFD entries");
    const tags = new Map<number, { type: number; count: number; at: number }>();
    for (let i = 0; i < n; i++) {
      const e = base + i * es, tag = u16(e), type = u16(e + 2), count = big ? u64(e + 4) : u32(e + 4), sz = (SIZE[type] ?? 1) * count;
      const inline = big ? 8 : 4, at = sz <= inline ? e + (big ? 12 : 8) : big ? u64(e + 12) : u32(e + 8);
      tags.set(tag, { type, count, at });
    }
    const vals = (tag: number): number[] => {
      const t = tags.get(tag); if (!t) return [];
      const sz = SIZE[t.type] ?? 1; need(t.at, sz * t.count, `tag ${tag}`);
      const out: number[] = [];
      for (let i = 0; i < t.count; i++) {
        const o = t.at + i * sz;
        switch (t.type) {
          case 1: case 2: case 7: out.push(b[o]); break;
          case 6: out.push(dv.getInt8(o)); break;
          case 3: out.push(u16(o)); break;
          case 8: out.push(dv.getInt16(o, le)); break;
          case 4: case 13: out.push(u32(o)); break;
          case 9: out.push(dv.getInt32(o, le)); break;
          case 5: out.push(u32(o) / (u32(o + 4) || 1)); break;
          case 10: out.push(dv.getInt32(o, le) / (dv.getInt32(o + 4, le) || 1)); break;
          case 11: out.push(dv.getFloat32(o, le)); break;
          case 12: out.push(dv.getFloat64(o, le)); break;
          case 16: case 18: out.push(u64(o)); break;
          case 17: out.push(u64(o)); break;
          default: throw Error(`TIFF tag ${tag} has unknown field type ${t.type}.`);
        }
      }
      return out;
    };
    const one = (tag: number, dflt: number) => vals(tag)[0] ?? dflt;
    const width = one(256, 0), height = one(257, 0);
    const bpsAll = vals(258), spp = one(277, 1), bps = bpsAll[0] ?? 1;
    if (bpsAll.some(v => v !== bps)) throw Error(`TIFF page ${pages.length} mixes bits per sample (${bpsAll.join(",")}); not supported.`);
    const tiled = tags.has(322) || tags.has(324);
    const unit = one(296, 2), xr = one(282, 0), yr = one(283, 0);
    const dpi = (r: number) => (r > 0 && unit !== 1 ? Math.round((unit === 3 ? r * 2.54 : r) * 100) / 100 : null);
    const cm = vals(320), jt = tags.get(347);
    pages.push({
      index: pages.length, width, height, bitsPerSample: bps, samplesPerPixel: spp, compression: one(259, 1), photometric: one(262, bps === 1 ? 0 : 1),
      fillOrder: one(266, 1), planar: one(284, 1), predictor: one(317, 1), sampleFormat: one(339, 1), t4Options: one(292, 0), t6Options: one(293, 0),
      rowsPerStrip: Math.min(one(278, height), height || 1), offsets: tiled ? vals(324) : vals(273), byteCounts: tiled ? vals(325) : vals(279), tiled,
      tileWidth: one(322, 0), tileLength: one(323, 0), dpiX: dpi(xr), dpiY: dpi(yr), colorMap: cm.length ? Uint16Array.from(cm) : null,
      jpegTables: jt ? b.subarray(jt.at, jt.at + jt.count) : null, subfileType: one(254, 0),
    });
    const next = base + n * es;
    ifd = big ? u64(next) : u32(next);
  }
  return { bigTiff: big, littleEndian: le, pages };
}

// ── CCITT (T.4 / T.6) ─────────────────────────────────────────────────────

type Code = [string, number];
const WHITE: Code[] = [
  ["00110101", 0], ["000111", 1], ["0111", 2], ["1000", 3], ["1011", 4], ["1100", 5], ["1110", 6], ["1111", 7], ["10011", 8], ["10100", 9], ["00111", 10], ["01000", 11], ["001000", 12], ["000011", 13], ["110100", 14], ["110101", 15],
  ["101010", 16], ["101011", 17], ["0100111", 18], ["0001100", 19], ["0001000", 20], ["0010111", 21], ["0000011", 22], ["0000100", 23], ["0101000", 24], ["0101011", 25], ["0010011", 26], ["0100100", 27], ["0011000", 28], ["00000010", 29], ["00000011", 30], ["00011010", 31],
  ["00011011", 32], ["00010010", 33], ["00010011", 34], ["00010100", 35], ["00010101", 36], ["00010110", 37], ["00010111", 38], ["00101000", 39], ["00101001", 40], ["00101010", 41], ["00101011", 42], ["00101100", 43], ["00101101", 44], ["00000100", 45], ["00000101", 46], ["00001010", 47],
  ["00001011", 48], ["01010010", 49], ["01010011", 50], ["01010100", 51], ["01010101", 52], ["00100100", 53], ["00100101", 54], ["01011000", 55], ["01011001", 56], ["01011010", 57], ["01011011", 58], ["01001010", 59], ["01001011", 60], ["00110010", 61], ["00110011", 62], ["00110100", 63],
  ["11011", 64], ["10010", 128], ["010111", 192], ["0110111", 256], ["00110110", 320], ["00110111", 384], ["01100100", 448], ["01100101", 512], ["01101000", 576], ["01100111", 640], ["011001100", 704], ["011001101", 768], ["011010010", 832], ["011010011", 896],
  ["011010100", 960], ["011010101", 1024], ["011010110", 1088], ["011010111", 1152], ["011011000", 1216], ["011011001", 1280], ["011011010", 1344], ["011011011", 1408], ["010011000", 1472], ["010011001", 1536], ["010011010", 1600], ["011000", 1664], ["010011011", 1728],
];
const BLACK: Code[] = [
  ["0000110111", 0], ["010", 1], ["11", 2], ["10", 3], ["011", 4], ["0011", 5], ["0010", 6], ["00011", 7], ["000101", 8], ["000100", 9], ["0000100", 10], ["0000101", 11], ["0000111", 12], ["00000100", 13], ["00000111", 14], ["000011000", 15],
  ["0000010111", 16], ["0000011000", 17], ["0000001000", 18], ["00001100111", 19], ["00001101000", 20], ["00001101100", 21], ["00000110111", 22], ["00000101000", 23], ["00000010111", 24], ["00000011000", 25], ["000011001010", 26], ["000011001011", 27], ["000011001100", 28], ["000011001101", 29], ["000001101000", 30], ["000001101001", 31],
  ["000001101010", 32], ["000001101011", 33], ["000011010010", 34], ["000011010011", 35], ["000011010100", 36], ["000011010101", 37], ["000011010110", 38], ["000011010111", 39], ["000001101100", 40], ["000001101101", 41], ["000011011010", 42], ["000011011011", 43], ["000001010100", 44], ["000001010101", 45], ["000001010110", 46], ["000001010111", 47],
  ["000001100100", 48], ["000001100101", 49], ["000001010010", 50], ["000001010011", 51], ["000000100100", 52], ["000000110111", 53], ["000000111000", 54], ["000000100111", 55], ["000000101000", 56], ["000001011000", 57], ["000001011001", 58], ["000000101011", 59], ["000000101100", 60], ["000001011010", 61], ["000001100110", 62], ["000001100111", 63],
  ["0000001111", 64], ["000011001000", 128], ["000011001001", 192], ["000001011011", 256], ["000000110011", 320], ["000000110100", 384], ["000000110101", 448], ["0000001101100", 512], ["0000001101101", 576], ["0000001001010", 640], ["0000001001011", 704], ["0000001001100", 768], ["0000001001101", 832],
  ["0000001110010", 896], ["0000001110011", 960], ["0000001110100", 1024], ["0000001110101", 1088], ["0000001110110", 1152], ["0000001110111", 1216], ["0000001010010", 1280], ["0000001010011", 1344], ["0000001010100", 1408], ["0000001010101", 1472], ["0000001011010", 1536], ["0000001011011", 1600], ["0000001100100", 1664], ["0000001100101", 1728],
];
const EXT: Code[] = [["00000001000", 1792], ["00000001100", 1856], ["00000001101", 1920], ["000000010010", 1984], ["000000010011", 2048], ["000000010100", 2112], ["000000010101", 2176], ["000000010110", 2240], ["000000010111", 2304], ["000000011100", 2368], ["000000011101", 2432], ["000000011110", 2496], ["000000011111", 2560]];

/** 13-bit lookup: entry = length·4096 + run; 0 = no code. */
function runLut(codes: Code[]): Int32Array {
  const lut = new Int32Array(1 << 13);
  for (const [bits, run] of [...codes, ...EXT]) {
    const len = bits.length, code = parseInt(bits, 2), shift = 13 - len;
    for (let j = 0; j < 1 << shift; j++) {
      const k = (code << shift) | j;
      if (lut[k]) throw Error(`CCITT code table conflict at ${bits}`);
      lut[k] = len * 4096 + run;
    }
  }
  return lut;
}
let LUTS: { w: Int32Array; b: Int32Array; m: Int8Array } | null = null;
// 2-D mode lookup on 7 bits: value = mode·8 + length. Modes: 0 P, 1 H, 2 V0, 3 VR1, 4 VR2, 5 VR3, 6 VL1, 7 VL2, 8 VL3, 9 extension, 10 EOL prefix.
function luts() {
  if (LUTS) return LUTS;
  const m = new Int8Array(128).fill(-1);
  const put = (bits: string, mode: number) => { const s = 7 - bits.length, c = parseInt(bits, 2) << s; for (let j = 0; j < 1 << s; j++) m[c | j] = mode * 8 + bits.length; };
  put("0001", 0); put("001", 1); put("1", 2); put("011", 3); put("000011", 4); put("0000011", 5); put("010", 6); put("000010", 7); put("0000010", 8); put("0000001", 9); put("0000000", 10);
  LUTS = { w: runLut(WHITE), b: runLut(BLACK), m };
  return LUTS;
}

const REV = (() => { const r = new Uint8Array(256); for (let i = 0; i < 256; i++) { let v = 0; for (let k = 0; k < 8; k++) if (i & (1 << k)) v |= 1 << (7 - k); r[i] = v; } return r; })();

class Bits {
  private buf = 0; private n = 0; pos: number;
  constructor(private b: Uint8Array, private start: number, private end: number, private rev: boolean) { this.pos = start; }
  peek(k: number): number {
    while (this.n <= 24) { const byte = this.pos < this.end ? this.b[this.pos] : 0; this.pos++; this.buf = ((this.buf << 8) | (this.rev ? REV[byte] : byte)) >>> 0; this.n += 8; }
    return (this.buf >>> (this.n - k)) & ((1 << k) - 1);
  }
  skip(k: number) { this.n -= k; }
  align() { this.n -= this.n % 8; }
  exhausted() { return this.pos - Math.floor(this.n / 8) >= this.end + 2; }
}

/**
 * Decode CCITT rows (compression 2, 3 or 4) of one strip or tile, calling `row(r, changes, count)` with the
 * changing elements of each row (first change is white→black, colours alternate).
 */
function ccittRows(data: Uint8Array, start: number, end: number, width: number, rows: number, comp: number, t4: number, rev: boolean, row: (r: number, ch: Int32Array, n: number) => boolean | void) {
  const { w: WL, b: BL, m: ML } = luts();
  const br = new Bits(data, start, end, rev);
  let ref = new Int32Array(width + 4), cur = new Int32Array(width + 4);
  let refN = 0;
  ref[0] = width; ref[1] = width;
  const run = (black: boolean): number => {
    let total = 0;
    for (;;) {
      const e = (black ? BL : WL)[br.peek(13)];
      if (!e) throw Error(`CCITT data is corrupt (no ${black ? "black" : "white"} run code) near byte ${br.pos}.`);
      br.skip(e >> 12);
      const r = e & 4095; total += r;
      if (r < 64) return total;
    }
  };
  const twoD = comp === 4 || (comp === 3 && (t4 & 1) === 1);
  for (let r = 0; r < rows; r++) {
    let use2D = comp === 4;
    if (comp === 3) {
      // EOL: 11 zeros then a one (fill bits may add zeros); no run or mode code has 11 leading zeros. Then, in
      // 2-D mode, a 1-bit tag (1 = 1-D row). Rows without an EOL are accepted.
      if (br.peek(11) === 0) {
        let zeros = 0;
        while (br.peek(1) === 0) { br.skip(1); if (++zeros > 4096 || br.exhausted()) throw Error(`CCITT Group 3 data ends at row ${r} of ${rows}.`); }
        br.skip(1);
      }
      if (twoD) { use2D = br.peek(1) === 0; br.skip(1); }
    }
    let n = 0, a0 = -1, color = 0;
    if (!use2D) {
      let x = 0;
      while (x < width) {
        x += run(color === 1);
        if (x > width) throw Error(`CCITT row ${r} runs past the image width.`);
        cur[n++] = x; color ^= 1;
      }
      if (n && cur[n - 1] === width) n--; // a run ending exactly at the edge is not a change
    } else {
      let i = 0;
      while (a0 < width) {
        while (i > 0 && ref[i - 1] > a0) i--;
        while (i < refN + 2 && (ref[i] <= a0 || (i & 1) !== color)) i++;
        const b1 = i < refN ? ref[i] : width, b2 = i + 1 < refN ? ref[i + 1] : width;
        const m = ML[br.peek(7)];
        if (m < 0) throw Error(`CCITT 2-D mode code is corrupt at row ${r}.`);
        const mode = m >> 3;
        if (mode === 10) throw Error(`CCITT data ends early: end-of-line at row ${r} of ${rows}.`);
        if (mode === 9) throw Error("CCITT uncompressed mode (extension code) is not supported.");
        br.skip(m & 7);
        if (mode === 0) { a0 = b2; }
        else if (mode === 1) {
          const s = Math.max(a0, 0), a1 = s + run(color === 1), a2 = a1 + run(color === 0);
          if (a2 > width) throw Error(`CCITT row ${r} runs past the image width.`);
          cur[n++] = a1; if (a2 < width || a1 < width) cur[n++] = a2; a0 = a2;
        } else {
          const d = mode === 2 ? 0 : mode <= 5 ? mode - 2 : -(mode - 5);
          const a1 = b1 + d;
          if (a1 < 0 || a1 > width || a1 < a0) throw Error(`CCITT row ${r} has an invalid vertical code.`);
          cur[n++] = a1; a0 = a1; color ^= 1;
        }
      }
      while (n && cur[n - 1] >= width) n--;
      for (let k = 1; k < n; k++) if (cur[k] < cur[k - 1]) throw Error(`CCITT row ${r} changes go backwards.`);
    }
    if (row(r, cur, n) === false) return;
    if (twoD) { const t = ref; ref = cur; cur = t; refN = n; ref[n] = width; ref[n + 1] = width; }
    if (comp === 2) br.align();
  }
}

// ── LZW, PackBits ─────────────────────────────────────────────────────────

function lzw(src: Uint8Array, out: Uint8Array): number {
  if (src.length >= 2 && src[0] === 0 && (src[1] & 1)) throw Error("Old-style (pre-TIFF 6.0) LZW is not supported.");
  const prefix = new Int32Array(4096), suffix = new Uint8Array(4096), first = new Uint8Array(4096), len = new Int32Array(4096);
  for (let i = 0; i < 256; i++) { prefix[i] = -1; suffix[i] = i; first[i] = i; len[i] = 1; }
  let next = 258, width = 9, old = -1, o = 0, buf = 0, n = 0, p = 0;
  const stack = new Uint8Array(4096);
  for (;;) {
    while (n < width) { buf = ((buf << 8) | (p < src.length ? src[p] : 0)) >>> 0; p++; n += 8; }
    const code = (buf >>> (n - width)) & ((1 << width) - 1); n -= width;
    if (p > src.length + 4) break;
    if (code === 257) break;
    if (code === 256) { next = 258; width = 9; old = -1; continue; }
    let c = code;
    if (old < 0) { if (o < out.length) out[o++] = code & 255; old = code; continue; }
    let k = 0;
    if (c >= next) { if (c > next) throw Error("LZW data is corrupt (code beyond the table)."); stack[k++] = first[old]; c = old; }
    while (c >= 0) { stack[k++] = suffix[c]; c = prefix[c]; if (k >= 4096) throw Error("LZW data is corrupt (string too long)."); }
    for (let j = k - 1; j >= 0 && o < out.length; j--) out[o++] = stack[j];
    if (next < 4096) { prefix[next] = old; suffix[next] = stack[k - 1]; first[next] = first[old]; len[next] = len[old] + 1; next++; }
    if (next + 1 >= 1 << width && width < 12) width++;
    old = code;
    if (o >= out.length) break;
  }
  return o;
}

function packBits(src: Uint8Array, out: Uint8Array): number {
  let p = 0, o = 0;
  while (p < src.length && o < out.length) {
    const h = (src[p++] << 24) >> 24;
    if (h >= 0) { const n = Math.min(h + 1, out.length - o, src.length - p); out.set(src.subarray(p, p + n), o); o += n; p += h + 1; }
    else if (h !== -128) { const n = Math.min(1 - h, out.length - o); out.fill(src[p++], o, o + n); o += n; }
  }
  return o;
}

// ── page → grayscale ──────────────────────────────────────────────────────

/** ITU-R 601 luma, rounded as libjpeg/Pillow do. */
const luma = (r: number, g: number, b: number) => (r * 19595 + g * 38470 + b * 7471 + 0x8000) >> 16;

class Output {
  readonly outW: number; readonly outH: number; readonly data: Uint8Array; private acc: Uint32Array; private got = 0;
  /** Colour pages decoded with `colour`: the hue code of each output pixel, from the block's mean R, G and B. */
  readonly hue: Uint8Array | null; private accRgb: Uint32Array | null;
  constructor(width: number, readonly yFrom: number, yTo: number, readonly f: number, colour = false) {
    this.outW = Math.floor(width / f); this.outH = Math.floor((yTo - yFrom) / f);
    this.data = new Uint8Array(this.outW * this.outH); this.acc = new Uint32Array(this.outW);
    this.hue = colour ? new Uint8Array(this.outW * this.outH) : null; this.accRgb = colour && f > 1 ? new Uint32Array(3 * this.outW) : null;
  }
  get end() { return this.yFrom + this.outH * this.f; }
  /** `rgb` (colour pages decoded with `colour`): the row's R, G, B, interleaved. */
  put(y: number, g: Uint8Array, rgb?: Uint8Array) {
    if (y < this.yFrom || y >= this.end) return;
    const f = this.f, w = this.outW, hue = this.hue;
    if (f === 1) {
      const o = (y - this.yFrom) * w;
      this.data.set(g.subarray(0, w), o); this.got++;
      if (hue && rgb) for (let x = 0; x < w; x++) hue[o + x] = hueCode(rgb[3 * x], rgb[3 * x + 1], rgb[3 * x + 2]);
      return;
    }
    for (let x = 0, k = 0; x < w; x++) { let s = 0; for (let i = 0; i < f; i++) s += g[k++]; this.acc[x] += s; }
    const a = this.accRgb;
    if (a && rgb) for (let x = 0, k = 0; x < w; x++) for (let i = 0; i < f; i++, k++) { a[3 * x] += rgb[3 * k]; a[3 * x + 1] += rgb[3 * k + 1]; a[3 * x + 2] += rgb[3 * k + 2]; }
    if ((y - this.yFrom) % f === f - 1) {
      const o = ((y - this.yFrom - (f - 1)) / f) * w, d = f * f;
      for (let x = 0; x < w; x++) { this.data[o + x] = Math.round(this.acc[x] / d); this.acc[x] = 0; }
      if (hue && a) { for (let x = 0; x < w; x++) hue[o + x] = hueCode(Math.round(a[3 * x] / d), Math.round(a[3 * x + 1] / d), Math.round(a[3 * x + 2] / d)); a.fill(0); }
      this.got++;
    }
  }
}

export interface TiffGray extends GrayImage { dpi: number | null; page: TiffPage; factor: number; warnings: string[] }

/**
 * Grayscale of one TIFF page (IFD), averaged by `factor`, rows [yFrom, yTo) of the full page.
 * `maxSegmentBytes` caps the decompressed size of one strip or tile (CCITT is decoded row by row). With `colour`, an
 * RGB or palette page also returns `hue`, the hue code of each output pixel (from the mean R, G, B of its block).
 */
export function decodeTiffGray(b: Uint8Array, opts: { page?: number; factor?: number; yFrom?: number; yTo?: number; maxPixels?: number; maxSegmentBytes?: number; colour?: boolean } = {}): TiffGray {
  const info = tiffInfo(b);
  const pi = opts.page ?? 0;
  const P = info.pages[pi];
  if (!P) throw Error(`The TIFF has ${info.pages.length} page(s); page index ${pi} does not exist.`);
  const { width: W, height: H, compression: C, photometric: PH, samplesPerPixel: SPP, bitsPerSample: BPS } = P;
  if (!W || !H) throw Error(`TIFF page ${pi} has no image size.`);
  const f = Math.max(1, Math.floor(opts.factor ?? 1));
  const yFrom = Math.max(0, Math.floor(opts.yFrom ?? 0)), yTo = Math.min(H, Math.ceil(opts.yTo ?? H));
  if (yTo <= yFrom) throw Error("Empty row window.");
  if (opts.maxPixels && (W / f) * ((yTo - yFrom) / f) > opts.maxPixels) throw Error(`The page is ${W}×${H} px; at 1/${f} scale the window exceeds the ${(opts.maxPixels / 1e6).toFixed(0)} Mpx limit.`);
  if (!COMPRESSION_NAME[C] || [6, 9, 10, 34712, 34887, 50000, 34925, 50001].includes(C)) throw Error(`TIFF compression ${compressionName(C)} is not supported.`);
  if (P.sampleFormat === 3) throw Error("Floating-point TIFF samples are not supported.");
  if (![1, 2, 4, 8, 16].includes(BPS)) throw Error(`${BPS} bits per sample is not supported.`);
  if (![0, 1, 2, 3, 6].includes(PH)) throw Error(`TIFF photometric interpretation ${PH} (${({ 4: "transparency mask", 5: "CMYK", 8: "CIELab", 32844: "LogL", 32845: "LogLuv" } as Record<number, string>)[PH] ?? "unknown"}) is not supported.`);
  if (PH === 6 && C !== 7) throw Error("Uncompressed or non-JPEG YCbCr TIFF is not supported.");
  if (PH === 2 && SPP < 3) throw Error("RGB TIFF with fewer than three samples per pixel.");
  if (PH === 3 && !P.colorMap) throw Error("Palette TIFF without a colour map.");
  if (P.predictor !== 1 && P.predictor !== 2) throw Error(`TIFF predictor ${P.predictor} (${P.predictor === 3 ? "floating point" : "unknown"}) is not supported.`);
  if (P.predictor === 2 && BPS < 8) throw Error("Horizontal predictor with fewer than 8 bits per sample is not supported.");
  if ([2, 3, 4].includes(C) && (BPS !== 1 || SPP !== 1)) throw Error("CCITT compression on a non-bilevel image.");
  if (C === 7 && PH === 2) throw Error("JPEG-coded RGB TIFF without the YCbCr transform is not supported.");
  const ccitt = C === 2 || C === 3 || C === 4;
  const warnings: string[] = [];
  // `colour`: an RGB or palette page also gets its hue plane (JPEG-coded pages are decoded as luminance only).
  const colour = !!opts.colour && (PH === 2 || PH === 3) && !ccitt && C !== 7;
  const out = new Output(W, yFrom, yTo, f, colour);
  const le = info.littleEndian, rev = P.fillOrder === 2;
  const maxSeg = opts.maxSegmentBytes ?? 400e6;
  const planes = P.planar === 2 && SPP > 1 ? SPP : 1, sppPerPlane = planes > 1 ? 1 : SPP;
  const segW = P.tiled ? P.tileWidth : W, segH = P.tiled ? P.tileLength : P.rowsPerStrip;
  if (P.tiled && (!segW || !segH)) throw Error("Tiled TIFF without tile size.");
  const across = P.tiled ? Math.ceil(W / segW) : 1, down = Math.ceil(H / segH), perPlane = across * down;
  if (P.offsets.length < perPlane * planes || P.byteCounts.length < perPlane * planes) throw Error(`TIFF page ${pi} lists ${P.offsets.length} data segments; ${perPlane * planes} are needed.`);
  const rowBytes = Math.ceil((segW * sppPerPlane * BPS) / 8);
  const max = (1 << BPS) - 1;
  // Palette → gray lookup.
  const pal = PH === 3 ? (() => { const n = 1 << BPS, cm = P.colorMap!, g = new Uint8Array(n); for (let i = 0; i < n; i++) g[i] = luma(cm[i] >> 8, cm[n + i] >> 8, cm[2 * n + i] >> 8); return g; })() : null;
  const palRgb = PH === 3 && colour ? (() => { const n = 1 << BPS, cm = P.colorMap!, c = new Uint8Array(3 * n); for (let i = 0; i < n; i++) { c[3 * i] = cm[i] >> 8; c[3 * i + 1] = cm[n + i] >> 8; c[3 * i + 2] = cm[2 * n + i] >> 8; } return c; })() : null;
  const sample = (row: Uint8Array, i: number): number => {
    if (BPS === 8) return row[i];
    if (BPS === 16) return le ? row[2 * i] | (row[2 * i + 1] << 8) : (row[2 * i] << 8) | row[2 * i + 1];
    const bit = i * BPS, byte = row[bit >> 3], sh = 8 - BPS - (bit & 7);
    return (byte >> sh) & max;
  };
  const to8 = (v: number) => (BPS === 8 ? v : BPS === 16 ? v >> 8 : Math.round((v * 255) / max));
  /** Convert one decoded row (all planes) of `w` pixels into gray (and, for `colour`, interleaved R, G, B into `rgb`). */
  const toGray = (rows: Uint8Array[], w: number, dst: Uint8Array, rgb?: Uint8Array | null) => {
    if (PH === 2) {
      for (let x = 0; x < w; x++) {
        const [r, g, bb] = planes > 1 ? [sample(rows[0], x), sample(rows[1], x), sample(rows[2], x)] : [sample(rows[0], x * SPP), sample(rows[0], x * SPP + 1), sample(rows[0], x * SPP + 2)];
        const r8 = to8(r), g8 = to8(g), b8 = to8(bb);
        dst[x] = luma(r8, g8, b8);
        if (rgb) { rgb[3 * x] = r8; rgb[3 * x + 1] = g8; rgb[3 * x + 2] = b8; }
      }
    } else if (pal) for (let x = 0; x < w; x++) { const i = sample(rows[0], x * sppPerPlane); dst[x] = pal[i]; if (rgb && palRgb) { rgb[3 * x] = palRgb[3 * i]; rgb[3 * x + 1] = palRgb[3 * i + 1]; rgb[3 * x + 2] = palRgb[3 * i + 2]; } }
    else for (let x = 0; x < w; x++) { const v = to8(sample(rows[0], x * sppPerPlane)); dst[x] = PH === 0 ? 255 - v : v; }
  };
  const unpredict = (row: Uint8Array) => {
    if (P.predictor !== 2) return;
    const s = sppPerPlane;
    if (BPS === 8) for (let i = s; i < segW * s; i++) row[i] = (row[i] + row[i - s]) & 255;
    else for (let i = s; i < segW * s; i++) { const a = le ? row[2 * i] | (row[2 * i + 1] << 8) : (row[2 * i] << 8) | row[2 * i + 1], p = le ? row[2 * i - 2 * s] | (row[2 * i - 2 * s + 1] << 8) : (row[2 * i - 2 * s] << 8) | row[2 * i - 2 * s + 1], v = (a + p) & 65535; if (le) { row[2 * i] = v & 255; row[2 * i + 1] = v >> 8; } else { row[2 * i] = v >> 8; row[2 * i + 1] = v & 255; } }
  };
  /** Decompressed bytes of one segment (strip or tile) of one plane. */
  const segment = (k: number, rows: number): Uint8Array => {
    const off = P.offsets[k], cnt = P.byteCounts[k];
    if (off + cnt > b.length) throw Error(`TIFF data segment ${k} runs past the end of the file; the file is truncated.`);
    let raw = b.subarray(off, off + cnt);
    const want = rowBytes * rows;
    if (want > maxSeg) throw Error(`One TIFF ${P.tiled ? "tile" : "strip"} decompresses to ${(want / 1e6).toFixed(0)} MB, over the ${(maxSeg / 1e6).toFixed(0)} MB limit.`);
    if (rev && C === 1) raw = raw.map(v => REV[v]);
    const dst = new Uint8Array(want);
    let got = want;
    if (C === 1) { dst.set(raw.subarray(0, want)); got = Math.min(want, raw.length); }
    else if (C === 5) got = lzw(raw, dst);
    else if (C === 32773) got = packBits(raw, dst);
    else if (C === 8 || C === 32946) { const inf = inflateSync(raw); dst.set(inf.subarray(0, want)); got = Math.min(want, inf.length); }
    if (got < want) warnings.push(`segment ${k}: ${got} of ${want} bytes decoded (short data; the rest is left blank)`);
    return dst;
  };
  const jpegSegment = (k: number): GrayImage => {
    const raw = b.subarray(P.offsets[k], P.offsets[k] + P.byteCounts[k]);
    let jpg = raw;
    if (P.jpegTables && P.jpegTables.length > 4) { const t = P.jpegTables; jpg = new Uint8Array(t.length - 2 + raw.length - 2); jpg.set(t.subarray(0, t.length - 2)); jpg.set(raw.subarray(2), t.length - 2); }
    return decodeJpegLuma(jpg);
  };
  const band = new Uint8Array(W * (P.tiled ? segH : 1));
  const rowGray = new Uint8Array(Math.max(W, segW));
  const rowRgb = colour ? new Uint8Array(3 * Math.max(W, segW)) : null, bandRgb = colour && P.tiled ? new Uint8Array(3 * W * segH) : null;
  const zeroLevel = PH === 0 ? 255 : 0, oneLevel = PH === 0 ? 0 : 255; // CCITT white runs are 0 bits
  for (let sy = 0; sy < down; sy++) {
    const y0 = sy * segH, rows = Math.min(segH, H - y0);
    if (y0 + rows <= yFrom) continue;
    if (y0 >= out.end) break;
    for (let sx = 0; sx < across; sx++) {
      const k = sy * across + sx, x0 = sx * segW, w = Math.min(segW, W - x0);
      const emit = (r: number, g: Uint8Array, rgb?: Uint8Array | null) => {
        if (P.tiled) { band.set(g.subarray(0, w), r * W + x0); if (bandRgb && rgb) bandRgb.set(rgb.subarray(0, 3 * w), 3 * (r * W + x0)); }
        else out.put(y0 + r, g, rgb ?? undefined);
      };
      if (ccitt) {
        const off = P.offsets[k], cnt = P.byteCounts[k];
        if (off + cnt > b.length) throw Error(`TIFF data segment ${k} runs past the end of the file; the file is truncated.`);
        ccittRows(b, off, off + cnt, segW, rows, C, P.t4Options, rev, (r, ch, n) => {
          if (!P.tiled && y0 + r < yFrom) return;
          if (!P.tiled && y0 + r >= out.end) return false;
          let x = 0, c = 0;
          for (let i = 0; i <= n; i++) { const e = i < n ? ch[i] : segW; rowGray.fill(c ? oneLevel : zeroLevel, x, e); x = e; c ^= 1; }
          emit(r, rowGray);
        });
      } else if (C === 7) {
        const g = jpegSegment(k);
        for (let r = 0; r < rows; r++) emit(r, g.data.subarray(r * g.width, r * g.width + Math.min(g.width, segW)));
      } else {
        const data = Array.from({ length: planes }, (_, p) => segment(p * perPlane + k, rows));
        for (let r = 0; r < rows; r++) {
          const rs = data.map(d => d.subarray(r * rowBytes, (r + 1) * rowBytes));
          for (const x of rs) unpredict(x);
          toGray(rs, segW, rowGray, rowRgb);
          emit(r, rowGray, rowRgb);
        }
      }
    }
    if (P.tiled) for (let r = 0; r < rows; r++) out.put(y0 + r, band.subarray(r * W, (r + 1) * W), bandRgb?.subarray(3 * r * W, 3 * (r + 1) * W));
  }
  const dpi = P.dpiX ? P.dpiX : null;
  return { width: out.outW, height: out.outH, data: out.data, ...(out.hue ? { hue: out.hue } : {}), dpi, page: P, factor: f, warnings };
}
