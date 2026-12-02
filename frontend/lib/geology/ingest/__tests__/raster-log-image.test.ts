import { describe, expect, it } from "vitest";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { PDFDocument } from "pdf-lib";
import { decodeJpegLuma, jpegInfo, pageGray, pageImage } from "../raster-log-image";

/** A synthetic scan-like image: white paper, grid, a wiggly dark curve. */
function drawing(w: number, h: number) {
  const c = createCanvas(w, h), g = c.getContext("2d");
  g.fillStyle = "#fff"; g.fillRect(0, 0, w, h);
  g.strokeStyle = "#888"; g.lineWidth = 1;
  for (let x = 10; x < w; x += 37) { g.beginPath(); g.moveTo(x + 0.5, 0); g.lineTo(x + 0.5, h); g.stroke(); }
  for (let y = 5; y < h; y += 23) { g.beginPath(); g.moveTo(0, y + 0.5); g.lineTo(w, y + 0.5); g.stroke(); }
  g.strokeStyle = "#000"; g.lineWidth = 3; g.beginPath();
  for (let y = 0; y < h; y++) { const x = w / 2 + (w / 3) * Math.sin(y / 17); if (y) g.lineTo(x, y); else g.moveTo(x, y); }
  g.stroke();
  return c;
}

async function reference(jpeg: Buffer) {
  const img = await loadImage(jpeg);
  const c = createCanvas(img.width, img.height), g = c.getContext("2d");
  g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, img.width, img.height).data, out = new Float64Array(img.width * img.height);
  for (let i = 0; i < out.length; i++) out[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  return { w: img.width, h: img.height, y: out };
}

describe("baseline JPEG luma decoding", () => {
  it("matches the platform decoder at full scale, in a row window and averaged by 2", async () => {
    const jpeg = Buffer.from(await drawing(203, 461).encode("jpeg", 92));
    const info = jpegInfo(new Uint8Array(jpeg));
    expect(info).toMatchObject({ width: 203, height: 461, sof: 0 });
    const ref = await reference(jpeg);
    const full = decodeJpegLuma(new Uint8Array(jpeg));
    expect([full.width, full.height]).toEqual([203, 461]);
    let err = 0; for (let i = 0; i < full.data.length; i++) err += Math.abs(full.data[i] - ref.y[i]);
    expect(err / full.data.length).toBeLessThan(3);

    const win = decodeJpegLuma(new Uint8Array(jpeg), { yFrom: 100, yTo: 300 });
    expect(win.height).toBe(200);
    let werr = 0; for (let y = 0; y < 200; y++) for (let x = 0; x < 203; x++) werr += Math.abs(win.data[y * 203 + x] - full.data[(y + 100) * 203 + x]);
    expect(werr / (200 * 203)).toBeLessThan(0.01);

    const half = decodeJpegLuma(new Uint8Array(jpeg), { factor: 2 });
    expect([half.width, half.height]).toEqual([101, 230]);
    const avg = (full.data[0] + full.data[1] + full.data[203] + full.data[204]) / 4;
    expect(Math.abs(half.data[0] - avg)).toBeLessThanOrEqual(1);
  });

  it("extracts the scan image from a one-image PDF page with its resolution", async () => {
    const jpeg = Buffer.from(await drawing(300, 900).encode("jpeg", 90));
    const doc = await PDFDocument.create();
    const img = await doc.embedJpg(jpeg);
    const page = doc.addPage([72, 216]); // 300 px over 1 in → 300 dpi
    page.drawImage(img, { x: 0, y: 0, width: 72, height: 216 });
    const pdf = await doc.save();
    const p = await pageImage(pdf, 1);
    expect(p).toMatchObject({ filter: "DCTDecode", width: 300, height: 900, dpiX: 300, dpiY: 300, pages: 1 });
    const g = await pageGray(pdf, 1, { factor: 3 });
    expect([g.image.width, g.image.height]).toEqual([100, 300]);
    await expect(pageImage(pdf, 2)).rejects.toThrow(/page 2 does not exist/);
  });
});
