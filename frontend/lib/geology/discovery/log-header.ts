/**
 * Read a scanned well log's header (the logging company's heading block with
 * well identity, elevations, depth reference and logged interval) by rendering
 * the top of the scan and reading it with OCR. Curve values are not read.
 *
 * Scans are single tall raster pages; the header is normally at the top. Large
 * scans are refused rather than risk exhausting the worker's memory.
 */
export interface HeaderOcr { text: string; confidence: number | null; png: Buffer; widthPx: number; heightPx: number; orientation: "top" }
export interface HeaderFields { kbFt: number | null; dfFt: number | null; glFt: number | null; measuredFrom: string | null; loggedIntervalFt: { top: number; bottom: number } | null }

export async function readLogHeader(pdf: Uint8Array, opts: { maxBytes?: number; widthPx?: number } = {}): Promise<HeaderOcr> {
  const maxBytes = opts.maxBytes ?? 20e6;
  if (pdf.byteLength > maxBytes) throw Error(`The scan is ${(pdf.byteLength / 1e6).toFixed(1)} MB; header reading is limited to ${(maxBytes / 1e6).toFixed(0)} MB.`);
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const canvasMod = await import("@napi-rs/canvas");
  const doc = await pdfjs.getDocument({ data: pdf.slice(0), disableFontFace: true, useSystemFonts: false, verbosity: 0 }).promise;
  try {
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const width = opts.widthPx ?? 1700, scale = width / base.width;
    const viewport = page.getViewport({ scale });
    const height = Math.min(Math.ceil(viewport.height), Math.ceil(width * 2.2));
    const canvas = canvasMod.createCanvas(width, height);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, width, height);
    await page.render({ canvasContext: ctx, viewport, canvas } as never).promise;
    const png = canvas.toBuffer("image/png");
    page.cleanup?.();
    const tesseract = await import("tesseract.js");
    const cachePath = process.env.OCR_CACHE_PATH ?? (process.env.VERCEL ? "/tmp" : undefined);
    const worker = await tesseract.createWorker("eng", undefined, cachePath ? { cachePath } : undefined);
    try {
      const { data } = await worker.recognize(png);
      return { text: data.text ?? "", confidence: typeof data.confidence === "number" ? Math.round(data.confidence) : null, png, widthPx: width, heightPx: height, orientation: "top" };
    } finally { await worker.terminate(); }
  } finally { await doc.destroy(); }
}

const elev = (text: string, label: RegExp) => { const m = text.match(new RegExp(`${label.source}[^0-9\\n]{0,12}(\\d{3,5}(?:\\.\\d)?)`, "i")); const v = m ? Number(m[1]) : NaN; return Number.isFinite(v) && v > 0 && v < 12000 ? v : null; };
/** Elevations, depth reference and logged interval as printed on a header, when OCR legibly captured them. */
export function headerFields(text: string): HeaderFields {
  const t = text.replace(/[|]/g, " ");
  const measured = t.match(/(?:measured|logs?\s+measured|drilling\s+measured)\s+from[:\s]+([A-Z. ]{2,14})/i)?.[1]?.trim() ?? null;
  const interval = t.match(/(?:first\s+reading|top\s+(?:logged\s+)?interval)[^0-9]{0,20}(\d{3,5})[\s\S]{0,80}?(?:last\s+reading|bottom\s+(?:logged\s+)?interval)[^0-9]{0,20}(\d{3,5})/i);
  return { kbFt: elev(t, /\bK\.?\s?B\.?/), dfFt: elev(t, /\bD\.?\s?F\.?/), glFt: elev(t, /\bG\.?\s?L\.?/), measuredFrom: measured, loggedIntervalFt: interval ? { top: Number(interval[1]), bottom: Number(interval[2]) } : null };
}
