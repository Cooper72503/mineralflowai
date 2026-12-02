import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { decodeTiffGray, isTiff, tiffInfo } from "../tiff";

// Fixtures: synthetic rasters encoded by libtiff/Pillow (see fixtures/tiff/make-fixtures.sh); refs.json holds
// Pillow's (libtiff's) decode of each page as 8-bit gray.
const DIR = join(__dirname, "fixtures", "tiff");
type Ref = { width: number; height: number; sha256: string; gray?: string };
const REFS: Record<string, Ref[]> = JSON.parse(readFileSync(join(DIR, "refs.json"), "utf8"));
const file = (n: string) => new Uint8Array(readFileSync(join(DIR, n)));
const sha = (d: Uint8Array) => createHash("sha256").update(d).digest("hex");
const refGray = (r: Ref) => new Uint8Array(gunzipSync(Buffer.from(r.gray!, "base64")));

/** Block-average a full-resolution reference the way decodeTiffGray does. */
function average(full: Uint8Array, w: number, f: number, y0: number, y1: number) {
  const ow = Math.floor(w / f), oh = Math.floor((y1 - y0) / f), out = new Uint8Array(ow * oh);
  for (let oy = 0; oy < oh; oy++) for (let ox = 0; ox < ow; ox++) {
    let s = 0;
    for (let j = 0; j < f; j++) for (let i = 0; i < f; i++) s += full[(y0 + oy * f + j) * w + ox * f + i];
    out[oy * ow + ox] = Math.round(s / (f * f));
  }
  return out;
}

describe("decodeTiffGray matches libtiff (Pillow) on every supported variant", () => {
  const exact = Object.keys(REFS).filter(n => !n.includes("jpeg"));
  it.each(exact)("%s", name => {
    const b = file(name);
    expect(isTiff(b)).toBe(true);
    REFS[name].forEach((ref, page) => {
      const g = decodeTiffGray(b, { page });
      expect([g.width, g.height]).toEqual([ref.width, ref.height]);
      expect(g.warnings).toEqual([]);
      expect(sha(g.data)).toBe(ref.sha256);
    });
  });

  // Gray JPEG: within IDCT rounding of libjpeg. YCbCr JPEG: we return the coded luma (Y); Pillow's reference is
  // the luma of its clamped RGB, which differs where colours saturate, so only that file gets a wider max.
  it.each(Object.keys(REFS).filter(n => n.includes("jpeg")))("%s (lossy)", name => {
    const ref = REFS[name][0], want = refGray(ref);
    const g = decodeTiffGray(file(name));
    expect([g.width, g.height]).toEqual([ref.width, ref.height]);
    let maxErr = 0, sum = 0;
    for (let i = 0; i < want.length; i++) { const e = Math.abs(want[i] - g.data[i]); maxErr = Math.max(maxErr, e); sum += e; }
    expect(maxErr).toBeLessThanOrEqual(name.includes("ycbcr") ? 16 : 1);
    expect(sum / want.length).toBeLessThan(name.includes("ycbcr") ? 0.2 : 0.02);
  });
});

describe("structure", () => {
  it("reads classic and BigTIFF headers, pages, tiles, fill order and dpi", () => {
    expect(tiffInfo(file("b0-g4-bigtiff.tif")).bigTiff).toBe(true);
    const mp = tiffInfo(file("multipage.tif"));
    expect(mp.pages.map(p => p.compression)).toEqual([4, 5, 2]);
    const t = tiffInfo(file("b0-g4-tiled.tif")).pages[0];
    expect([t.tiled, t.tileWidth, t.tileLength]).toEqual([true, 128, 64]);
    expect(tiffInfo(file("b0-g4-fill2.tif")).pages[0].fillOrder).toBe(2);
    expect(tiffInfo(file("b0-g3-2d-fill.tif")).pages[0].t4Options).toBe(5);
    expect(tiffInfo(file("rgb-lzw-pred2-planar.tif")).pages[0]).toMatchObject({ planar: 2, predictor: 2, samplesPerPixel: 3 });
  });

  it("a page past the last one is refused", () => {
    expect(() => decodeTiffGray(file("b0-g4.tif"), { page: 1 })).toThrow(/1 page\(s\); page index 1/);
  });
});

describe("factor and row window", () => {
  it.each(["b0-g4.tif", "b0-g4-strips7.tif", "b0-g4-tiled.tif", "b0-g3-2d.tif", "g8-lzw-pred2.tif", "g8-zip-tiled-bigtiff.tif", "rgb-lzw-pred2-planar.tif"])("%s", name => {
    const b = file(name), full = decodeTiffGray(b);
    for (const [f, y0, end] of [[1, 37, 71], [3, 0, full.height], [4, 13, 77], [2, 50, 51 + 2]] as const) {
      const y1 = Math.min(end, full.height), g = decodeTiffGray(b, { factor: f, yFrom: y0, yTo: y1 });
      expect(Buffer.from(g.data).equals(Buffer.from(average(full.data, full.width, f, y0, y1)))).toBe(true);
    }
  });
});

describe("unsupported or damaged files throw with the reason", () => {
  it.each([
    ["bad-oldjpeg.tif", /old-style JPEG is not supported/],
    ["bad-jbig.tif", /JBIG is not supported/],
    ["bad-pred3.tif", /predictor 3 \(floating point\) is not supported/],
    ["bad-truncated.tif", /past the end of the file|truncated/],
  ])("%s", (name, re) => {
    expect(() => decodeTiffGray(file(name))).toThrow(re);
  });

  it("refuses a window over the pixel limit and non-TIFF bytes", () => {
    expect(() => decodeTiffGray(file("b0-g4.tif"), { maxPixels: 1000 })).toThrow(/Mpx limit/);
    expect(() => tiffInfo(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0, 0, 0, 0]))).toThrow(/Not a TIFF/);
  });
});
