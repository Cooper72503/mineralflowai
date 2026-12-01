/**
 * Synthetic scanned logs for tests: an API-style layout (track 1 | depth column |
 * tracks 2–3) with a scale box, grid, rotated depth numbers and known curves, so
 * every digitized value can be compared with the truth.
 */
import { createCanvas } from "@napi-rs/canvas";
import type { GrayImage } from "../raster-log-image";

export interface SyntheticLog {
  image: GrayImage; dpi: number; pxPerFt: number; top: number; base: number; bodyTop: number;
  gr: (d: number) => number; dt: (d: number) => number;
}

export function syntheticLog(o: { dpi?: number; top?: number; base?: number; inPer100?: number; rotate?: boolean; second?: boolean; noise?: number; grWobble?: number } = {}): SyntheticLog {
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
  g.fillStyle = "#000"; g.font = `${Math.round(0.11 * dpi)}px sans-serif`;
  g.fillText("GAMMA RAY  API UNITS", X1 + 0.4 * dpi, bodyTop - 0.75 * dpi);
  g.fillText("0", X1 + 0.03 * dpi, bodyTop - 0.12 * dpi);
  g.fillText("150", X2 - 0.33 * dpi, bodyTop - 0.12 * dpi);
  g.fillText("INTERVAL TRANSIT TIME  MICROSECONDS PER FOOT", X3 + 0.4 * dpi, bodyTop - 0.75 * dpi);
  g.fillText("140", X3 + 0.03 * dpi, bodyTop - 0.12 * dpi);
  g.fillText("90", (X3 + X5) / 2 - 0.08 * dpi, bodyTop - 0.12 * dpi);
  g.fillText("40", X5 - 0.24 * dpi, bodyTop - 0.12 * dpi);
  line(X1, bodyTop - 0.05 * dpi, X2, bodyTop - 0.05 * dpi, 1, "#000");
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
  for (let d = Math.ceil(top / 100) * 100; d <= base; d += 100) {
    const y = yOf(d), txt = String(d), tw = g.measureText(txt).width;
    g.save();
    if (o.rotate !== false) { g.translate((X2 + X3) / 2, y); g.rotate(-Math.PI / 2); g.fillText(txt, -tw / 2, 0.045 * dpi); }
    else g.fillText(txt, (X2 + X3) / 2 - tw / 2, y + 0.045 * dpi);
    g.restore();
  }
  // Curves.
  const wob = o.grWobble ?? 1;
  const gr = (d: number) => Math.max(8, Math.min(142, 70 + 45 * wob * Math.sin(d / 7) + 18 * Math.sin(d / 23 + 1)));
  const dt = (d: number) => 72 + 16 * Math.sin(d / 11) + 6 * Math.sin(d / 3.7);
  const curve = (f: (d: number) => number, x0: number, x1: number, left: number, right: number, w: number) => {
    g.strokeStyle = "#000"; g.lineWidth = w; g.beginPath();
    for (let y = Math.ceil(bodyTop); y <= bodyBot; y++) { const d = top + (y - bodyTop) / pxPerFt, x = x0 + ((f(d) - left) / (right - left)) * (x1 - x0); if (y === Math.ceil(bodyTop)) g.moveTo(x, y); else g.lineTo(x, y); }
    g.stroke();
  };
  curve(gr, X1, X2, 0, 150, Math.max(2, dpi / 75));
  curve(dt, X3, X5, 140, 40, Math.max(2, dpi / 75));
  if (o.second) curve(d => 40 + 30 * Math.sin(d / 5 + 2), X1, X2, 0, 150, Math.max(2, dpi / 75));
  const rgba = g.getImageData(0, 0, W, H).data, data = new Uint8Array(W * H);
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < data.length; i++) { let v = rgba[i * 4]; if (o.noise) v = Math.max(0, Math.min(255, v + (rnd() - 0.5) * 2 * o.noise)); data[i] = v; }
  return { image: { width: W, height: H, data }, dpi, pxPerFt, top, base, bodyTop, gr, dt };
}
