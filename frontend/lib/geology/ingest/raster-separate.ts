/**
 * Separating one curve from other curves drawn in the same track (rule H5 of the hybrid protocol, addendum v2 of
 * docs/validation/raster-log-hybrid-protocol-2026-12-02.md). Everything here is deterministic and measured on the
 * pixels:
 *
 * - the legend sample of a curve (the line drawn under its name in the scale box) is classified as solid or broken
 *   (dash and gap lengths in pixels) and, on a colour scan, by its hue;
 * - the track body is split into connected pieces of ink (horizontal grid rows are stepped over, vertical grid columns
 *   bridged as the tracer bridges them), and each piece is kept or dropped by its colour and its length along the line.
 *
 * The existing tracer and QC then run on the kept pixels alone (raster-log.ts). The vision model's reading of line
 * styles and colours is only a proposal that these measurements must confirm (log-vision/verify.ts).
 */
import { CHROMA_MIN, hueDeg, type GrayImage } from "./raster-log-image";

/** Separation tolerances (pre-registered in the protocol addendum; part of the hybrid version hash). */
export const SEP = {
  /** Legend measurement: the span inset by this fraction of its width at each side (frame rulings and end numbers). */
  legendInset: 0.03,
  /** A solid legend row has ink over at least this fraction of the measured width. */
  solidInk: 0.9,
  /** A broken legend row: at least this many runs, spread over at least this fraction of the width, ink within this range, run and gap lengths regular (coefficient of variation at most this). */
  brokenMinRuns: 6, brokenExtent: 0.8, brokenInkMin: 0.15, brokenInkMax: 0.85, brokenCv: 0.35,
  /** A curve's printed name is taken as its legend's anchor only within this distance (in) of its scale numbers' row. */
  nameToNumbersIn: 0.5,
  /** The legend line is searched below the bottom of the curve's name line, at most this far (in). */
  legendSearchIn: 0.25,
  /** A legend line is a band of consecutive inked rows at most this thick (in): its edge rows may be partial (a scanned pen line is blurred), at least one row is a line, and no row is of the other line kind. */
  legendMaxIn: 0.04,
  /** A row with ink over less than this fraction of the measured width is blank (scan specks, a crossing frame ruling). */
  legendBlankInk: 0.01,
  /** A name's printed line ends within this distance (in) below the centre of its OCR box. */
  nameLineMaxIn: 0.2,
  /** Rows just below the name line's bottom that may still hold its glyphs (descenders), in inches. */
  legendTailIn: 0.015,
  /** A legend has colour when at least this fraction of its ink has colour, and is black when at most `legendBlackFrac` has. */
  legendColourFrac: 0.6, legendBlackFrac: 0.2,
  /** Colour classes: a pixel belongs to a curve's colour when its hue is within this many degrees of the legend's hue. Two curves are told apart by colour only when their hues differ by at least twice this, or one is black and the other coloured. */
  hueTolDeg: 20,
  /** A colour named by the model is confirmed when the legend's hue lies within this many degrees of the named colour. */
  colourWordTolDeg: 40,
  /** Two broken line styles are told apart only when their dash lengths differ by at least this factor. */
  dashRatio: 1.5,
  /** Solid class: pieces at least this many times the longest dash of the other curves, and at least `solidMinIn` long. */
  solidDashMult: 4, solidMinIn: 0.3,
  /** Broken class: pieces from this to this many times its own dash length (bounded by the geometric mean with a neighbouring broken style's dash). */
  brokenMinMult: 0.5, brokenMaxMult: 2.5,
  /** Body confirmation of a broken class: the median length of the kept pieces lies within these factors of the legend dash, over at least `bodyMinPieces` pieces. */
  bodyDashLo: 0.65, bodyDashHi: 1.5, bodyMinPieces: 10,
  /** A broken curve's own gaps: untraced rows between two traced dashes count as traced up to this many times the legend gap. */
  patternGapMult: 1.5,
  /** A separated curve: a second continuous trace on the kept pixels may cover at most this fraction of the rows (25% without separation); its continuity steps over gaps up to `patternGapMult` times the longest legend gap of a broken curve in the track. */
  competingMax: 0.1,
  /** Pieces continue across a horizontal grid band at most this thick (in), shifting at most this many px per skipped row. */
  gridBandMaxIn: 0.04, bandSlopePx: 2,
  /** A piece's length along the line is the longer of its path through its row centres and its pixels over the pen's thickness, the run width at this fraction of a row's only run's widths (low: where the line runs down the page). */
  thicknessPct: 0.2,
  /** A solid curve crossing a vertical grid column may vanish inside it for at most this long (in) and still be one piece (not for a broken style: its own gaps would join its dashes). */
  maskHideIn: 0.1,
  /** Pixel colour threshold (raster-log-image.ts). */
  chromaMin: CHROMA_MIN,
} as const;

export interface Run { l: number; r: number }

const median = (xs: number[]) => { if (!xs.length) return NaN; const s = [...xs].sort((a, b) => a - b); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
const cv = (xs: number[]) => { if (xs.length < 2) return 0; const m = xs.reduce((s, x) => s + x, 0) / xs.length; return m ? Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / xs.length) / m : Infinity; };
/** Smallest angle between two hues (degrees). */
export const hueDist = (a: number, b: number) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };
/** Circular mean of hues (degrees). */
const hueMean = (hs: number[]) => { let s = 0, c = 0; for (const h of hs) { s += Math.sin((h * Math.PI) / 180); c += Math.cos((h * Math.PI) / 180); } const m = (Math.atan2(s, c) * 180) / Math.PI; return m < 0 ? m + 360 : m; };

// ── legend samples ────────────────────────────────────────────────────────

export type RowKind = { kind: "blank" | "text" } | { kind: "solid"; ink: number } | { kind: "broken"; ink: number; dash: number; gap: number; runs: number };

/** Ink runs of one row between columns xa and xb: dark pixels, and on a colour scan coloured ones (a light colour may be paler than the threshold). */
function inkRuns(img: GrayImage, T: number, y: number, xa: number, xb: number): Run[] {
  const o = y * img.width, hue = img.hue, out: Run[] = [];
  let s = -1;
  for (let x = xa; x <= xb + 1; x++) {
    const ink = x <= xb && (img.data[o + x] < T || (!!hue && hue[o + x] > 0));
    if (ink && s < 0) s = x; else if (!ink && s >= 0) { out.push({ l: s, r: x - 1 }); s = -1; }
  }
  return out;
}

/** Is a row of the scale box a solid line, a broken (dashed or dotted) line, text, or blank, over columns xa–xb? */
export function classifyRow(img: GrayImage, T: number, y: number, xa: number, xb: number): RowKind {
  const runs = inkRuns(img, T, y, xa, xb), w = xb - xa + 1;
  const ink = runs.reduce((s, u) => s + u.r - u.l + 1, 0) / w;
  if (!runs.length || ink < SEP.legendBlankInk) return { kind: "blank" };
  if (ink >= SEP.solidInk) return { kind: "solid", ink };
  const extent = (runs[runs.length - 1].r - runs[0].l + 1) / w;
  if (runs.length >= SEP.brokenMinRuns && extent >= SEP.brokenExtent && ink >= SEP.brokenInkMin && ink <= SEP.brokenInkMax) {
    // The first and last dash may be cut by the measured width; the gaps are all whole.
    const lens = runs.slice(1, -1).map(u => u.r - u.l + 1), gaps = runs.slice(1).map((u, i) => u.l - runs[i].r - 1);
    if (cv(lens) <= SEP.brokenCv && cv(gaps) <= SEP.brokenCv) return { kind: "broken", ink, dash: median(lens), gap: median(gaps), runs: runs.length };
  }
  return { kind: "text" };
}

export interface LegendSample {
  /** Rows of the legend line (y1 exclusive) and the columns it was measured over. */
  y0: number; y1: number; xa: number; xb: number;
  kind: "solid" | "broken";
  /** Broken lines: median dash and gap length (px, along the line). */
  dashPx: number | null; gapPx: number | null;
  /** Colour: "none" on a scan without colour; "black"; "colour" with its hue (degrees); "mixed" when neither. */
  colour: { kind: "none" | "black" | "colour" | "mixed"; hue: number | null; colouredFrac: number };
  detail: string;
}

/**
 * The bottom row of the printed line of text holding row `cy` (a curve's name), over columns x0–x1 (inset as for the
 * legend): rows from `cy` down until the first blank row or the first solid or broken line row. OCR word boxes are not
 * used for this: on a noisy scan they take in the frame rulings and the legend line itself. Null when row `cy` is
 * blank or a line, or the text runs on for more than SEP.nameLineMaxIn.
 */
export function textLineBottom(img: GrayImage, T: number, dpi: number, x0: number, x1: number, cy: number): number | null {
  const inset = SEP.legendInset * (x1 - x0), xa = Math.max(0, Math.round(x0 + inset)), xb = Math.min(img.width - 1, Math.round(x1 - inset));
  const y0 = Math.round(cy), max = Math.round(SEP.nameLineMaxIn * dpi);
  if (y0 < 0 || y0 >= img.height || classifyRow(img, T, y0, xa, xb).kind !== "text") return null;
  for (let y = y0 + 1; y < img.height && y - y0 <= max; y++) if (classifyRow(img, T, y, xa, xb).kind !== "text") return y - 1;
  return null;
}

/**
 * The legend line of a curve: the first line drawn below the curve's name, between columns x0 and x1 (the curve's own
 * tracks), before any other text. `below` is the bottom row of the name's printed line. The rows below it are read as
 * bands of consecutive inked rows; the first band is the legend line when it is at most SEP.legendMaxIn thick and holds
 * a solid or a broken row but not both (its other rows are the blurred edges of the pen line). A first band within
 * SEP.legendTailIn of the name is the tail of its glyphs and is passed over. Null (with the reason) when the first band
 * is text, or nothing within reach is a line.
 */
export function legendBelow(img: GrayImage, T: number, dpi: number, x0: number, x1: number, below: number): { sample: LegendSample | null; detail: string } {
  const inset = SEP.legendInset * (x1 - x0), xa = Math.max(0, Math.round(x0 + inset)), xb = Math.min(img.width - 1, Math.round(x1 - inset));
  const start = Math.max(0, Math.floor(below) + 1), end = Math.min(img.height - 1, Math.round(below + SEP.legendSearchIn * dpi)), tail = Math.round(SEP.legendTailIn * dpi);
  const maxRows = Math.max(2, Math.round(SEP.legendMaxIn * dpi));
  for (let y = start; y <= end; ) {
    const k0 = classifyRow(img, T, y, xa, xb);
    if (k0.kind === "blank") { y++; continue; }
    const rows: RowKind[] = [k0];
    let e = y; while (e + 1 <= img.height - 1 && e - y < maxRows) { const n = classifyRow(img, T, e + 1, xa, xb); if (n.kind === "blank") break; rows.push(n); e++; }
    const thick = e - y + 1, solid = rows.filter(r => r.kind === "solid").length;
    const broken = rows.filter((r): r is Extract<RowKind, { kind: "broken" }> => r.kind === "broken");
    if (thick > maxRows || (solid > 0) === (broken.length > 0)) {
      if (y - start <= tail && thick <= tail + 1) { y = e + 1; continue; }
      const why = thick > maxRows ? `ink over more than ${SEP.legendMaxIn} in` : solid ? "both solid and broken rows" : "no solid or broken row";
      return { sample: null, detail: `text at row ${y}, ${((y - below) / dpi).toFixed(2)} in below the name, before any line (${why})` };
    }
    const kind = solid ? "solid" : "broken";
    const dash = broken.length ? median(broken.map(r => r.dash)) : null, gap = broken.length ? median(broken.map(r => r.gap)) : null;
    const colour = bandColour(img, T, xa, xb, y, e + 1);
    const style = kind === "solid" ? "solid" : `broken (dash ${dash} px, gap ${gap} px)`;
    const col = colour.kind === "colour" ? `, colour hue ${Math.round(colour.hue!)}°` : colour.kind === "black" ? ", black" : colour.kind === "mixed" ? ", colour unclear" : "";
    return { sample: { y0: y, y1: e + 1, xa, xb, kind, dashPx: dash, gapPx: gap, colour, detail: `${style}${col}, rows ${y}–${e + 1}` }, detail: `legend line at rows ${y}–${e + 1}: ${style}${col}` };
  }
  return { sample: null, detail: `no line within ${SEP.legendSearchIn} in below the name` };
}

function bandColour(img: GrayImage, T: number, xa: number, xb: number, y0: number, y1: number): LegendSample["colour"] {
  if (!img.hue) return { kind: "none", hue: null, colouredFrac: 0 };
  const hs: number[] = []; let ink = 0;
  for (let y = y0; y < y1; y++) for (let x = xa; x <= xb; x++) { const i = y * img.width + x, h = img.hue[i]; if (img.data[i] < T || h > 0) { ink++; if (h > 0) hs.push(hueDeg(h)); } }
  const f = ink ? hs.length / ink : 0;
  if (f >= SEP.legendColourFrac) return { kind: "colour", hue: hueMean(hs), colouredFrac: f };
  if (f <= SEP.legendBlackFrac) return { kind: "black", hue: null, colouredFrac: f };
  return { kind: "mixed", hue: null, colouredFrac: f };
}

// ── colour words ──────────────────────────────────────────────────────────

const COLOUR_WORDS: [RegExp, number | null][] = [
  [/\b(black|gr[ae]y)\b/, null], [/\bred\b/, 0], [/\borange\b/, 30], [/\bbrown\b/, 25], [/\byellow\b/, 60], [/\bgreen\b/, 120],
  [/\b(cyan|aqua|turquoise|teal)\b/, 180], [/\bblue\b/, 225], [/\b(purple|violet)\b/, 275], [/\b(magenta|pink|fuchsia)\b/, 310],
];
/** The colour a model names: "black" (null hue) or a hue in degrees; undefined when it names none or more than one. */
export function colourWord(text: string | null | undefined): number | null | undefined {
  const t = (text ?? "").toLowerCase(), hits = COLOUR_WORDS.filter(([re]) => re.test(t));
  return hits.length === 1 ? hits[0][1] : undefined;
}

// ── separation in the body ────────────────────────────────────────────────

export interface SeparationSpec {
  /** Pixels kept by colour: those of the legend's hue (within SEP.hueTolDeg), or black ones (hue null); null when colour is not used. */
  colour: { hue: number | null } | null;
  /** Pieces kept by line style; null when line style is not used. */
  style: { kind: "solid"; minLenPx: number } | { kind: "broken"; minLenPx: number; maxLenPx: number; dashPx: number; gapPx: number } | null;
  /** The longest legend gap of any broken curve in the track (px; 0 when none): for a broken style, the competing-trace check steps over gaps up to SEP.patternGapMult times this, so a second broken curve is seen as continuous. */
  competingGapPx: number;
  detail: string;
}

/** Is the pixel in the colour class? */
export function inColour(img: GrayImage, T: number, i: number, c: { hue: number | null }): boolean {
  const h = img.hue![i];
  return c.hue === null ? h === 0 && img.data[i] < T : h > 0 && hueDist(hueDeg(h), c.hue) <= SEP.hueTolDeg;
}

export interface Piece { pixels: number; rows: number; y0: number; y1: number; len: number }

/**
 * Connected pieces of ink from per-row runs (`rows[t]` null on a horizontal grid row). The grid hides parts of a
 * curve, so pieces are joined across it as the tracer bridges it:
 * - runs in adjacent rows connect when they touch (8-connected), a vertical grid column (`mask`) next to a run
 *   counting as part of it;
 * - across a band of grid rows no thicker than `maxBand`, runs connect when they come within one pixel plus
 *   SEP.bandSlopePx per skipped row;
 * - a curve crossing a vertical grid column can vanish inside it for a few rows: a run ending at a column band
 *   connects to an earlier run on the other side of the same band, at most `hideRows` rows above.
 * Returns each run's piece index (same shape as `rows`) and the pieces, with their length along the line: the longer of
 * the path through the centres of its rows (one more than the summed steps) and its pixels over `stroke` (the pen's
 * thickness).
 */
export function connectPieces(rows: (Run[] | null)[], stroke: number, maxBand: number, mask?: { xa: number; vmask: Uint8Array }, hideRows = 0): { id: (Int32Array | null)[]; pieces: Piece[] } {
  const parent: number[] = [], id: (Int32Array | null)[] = [], ext: ({ L: number; R: number; lb: number; rb: number }[] | null)[] = [];
  const find = (a: number): number => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
  const union = (a: number, b: number) => { const x = find(a), y = find(b); if (x !== y) parent[x] = y; };
  const masked = (x: number) => !!mask && x >= mask.xa && x - mask.xa < mask.vmask.length && mask.vmask[x - mask.xa] === 1;
  // Runs that end at a column band, by band (its first column): the latest few on each side.
  const leftOf = new Map<number, { t: number; k: number }[]>(), rightOf = new Map<number, { t: number; k: number }[]>();
  const note = (m: Map<number, { t: number; k: number }[]>, band: number, t: number, k: number) => { const a = m.get(band) ?? []; a.push({ t, k }); while (a.length && t - a[0].t > hideRows) a.shift(); m.set(band, a); };
  let n = 0, prevT = -1;
  for (let t = 0; t < rows.length; t++) {
    const r = rows[t];
    if (r === null) { id.push(null); ext.push(null); continue; }
    const ids = new Int32Array(r.length), ex = r.map(u => {
      let L = u.l, R = u.r, lb = -1, rb = -1;
      if (masked(L - 1)) { while (masked(L - 1)) L--; lb = L; }
      if (masked(R + 1)) { rb = R + 1; while (masked(R + 1)) R++; }
      return { L, R, lb, rb };
    });
    for (let j = 0; j < r.length; j++) { ids[j] = n; parent.push(n); n++; }
    // prevT is the last row before t that is not a grid row, so every row between them is one.
    if (prevT >= 0 && t - prevT - 1 <= maxBand) {
      const skip = t - prevT - 1, slack = 1 + SEP.bandSlopePx * skip, pe = ext[prevT]!, pid = id[prevT]!;
      for (let j = 0; j < ex.length; j++) for (let k = 0; k < pe.length; k++) if (pe[k].L <= ex[j].R + slack && ex[j].L <= pe[k].R + slack) union(ids[j], pid[k]);
    }
    if (hideRows > 0) for (let j = 0; j < ex.length; j++) {
      const e = ex[j];
      // This run lies left of a band (ends at it): join an earlier run right of the same band, and vice versa.
      if (e.rb >= 0) { for (const v of rightOf.get(e.rb) ?? []) if (t - v.t > 1 && t - v.t <= hideRows) union(ids[j], v.k); note(leftOf, e.rb, t, ids[j]); }
      if (e.lb >= 0) { for (const v of leftOf.get(e.lb) ?? []) if (t - v.t > 1 && t - v.t <= hideRows) union(ids[j], v.k); note(rightOf, e.lb, t, ids[j]); }
    }
    id.push(ids); ext.push(ex); prevT = t;
  }
  const acc = new Map<number, Piece>();
  for (let t = 0; t < rows.length; t++) {
    const r = rows[t], ids = id[t]; if (!r || !ids) continue;
    for (let j = 0; j < r.length; j++) {
      const root = find(ids[j]); ids[j] = root;
      const pc = acc.get(root) ?? { pixels: 0, rows: 0, y0: t, y1: t, len: 0 };
      pc.pixels += r[j].r - r[j].l + 1; pc.y0 = Math.min(pc.y0, t); pc.y1 = Math.max(pc.y1, t); acc.set(root, pc);
    }
  }
  // Rows per piece (a piece may hold several runs in one row), and its path: from row to row through the pixel-weighted
  // centre of its runs in each row (grid rows stepped over count by their height).
  const path = new Map<number, { t: number; cx: number; len: number }>();
  for (let t = 0; t < rows.length; t++) {
    const r = rows[t], ids = id[t]; if (!r || !ids) continue;
    const sum = new Map<number, { w: number; c: number }>();
    for (let j = 0; j < r.length; j++) { const w = r[j].r - r[j].l + 1, a = sum.get(ids[j]) ?? { w: 0, c: 0 }; a.w += w; a.c += w * (r[j].l + r[j].r) / 2; sum.set(ids[j], a); }
    for (const [k, a] of sum) {
      acc.get(k)!.rows++;
      const cx = a.c / a.w, q = path.get(k);
      path.set(k, q ? { t, cx, len: q.len + Math.hypot(t - q.t, cx - q.cx) } : { t, cx, len: 0 });
    }
  }
  const roots = [...acc.keys()], index = new Map(roots.map((k, i) => [k, i]));
  // Length along the line: the path through the row centres (true where the line runs down the page) or the pixels over
  // the pen's thickness (true where it runs across), whichever is longer.
  const pieces = roots.map(k => { const p = acc.get(k)!; p.len = Math.max(path.get(k)!.len + 1, p.pixels / stroke); return p; });
  for (const ids of id) if (ids) for (let j = 0; j < ids.length; j++) ids[j] = index.get(ids[j])!;
  return { id, pieces };
}

/** Does the style class keep a piece? */
export function keepsPiece(style: NonNullable<SeparationSpec["style"]>, p: Piece): boolean {
  return style.kind === "solid" ? p.len >= style.minLenPx : p.len >= style.minLenPx && p.len <= style.maxLenPx;
}

/** Style-class length limits for the requested curve, from the legend samples of every curve in the track. */
export function styleClass(req: LegendSample, others: LegendSample[], dpi: number): { style: NonNullable<SeparationSpec["style"]> } | { refused: string } {
  if (req.kind === "solid") {
    const solid = others.filter(o => o.kind === "solid");
    if (solid.length) return { refused: `${solid.length} other curve(s) in the track also have a solid legend line` };
    const longest = Math.max(0, ...others.map(o => o.dashPx ?? 0));
    return { style: { kind: "solid", minLenPx: Math.max(SEP.solidDashMult * longest, SEP.solidMinIn * dpi) } };
  }
  const d = req.dashPx!, g = req.gapPx!;
  const close = others.filter(o => o.kind === "broken" && Math.max(o.dashPx!, d) / Math.min(o.dashPx!, d) < SEP.dashRatio);
  if (close.length) return { refused: `the dash of another curve (${close.map(o => `${o.dashPx} px`).join(", ")}) is within a factor ${SEP.dashRatio} of this curve's ${d} px` };
  const shorter = others.filter(o => o.kind === "broken" && o.dashPx! < d).map(o => o.dashPx!), longer = others.filter(o => o.kind === "broken" && o.dashPx! > d).map(o => o.dashPx!);
  const lo = shorter.length ? Math.sqrt(d * Math.max(...shorter)) : SEP.brokenMinMult * d;
  const hi = longer.length ? Math.min(SEP.brokenMaxMult * d, Math.sqrt(d * Math.min(...longer))) : SEP.brokenMaxMult * d;
  return { style: { kind: "broken", minLenPx: lo, maxLenPx: hi, dashPx: d, gapPx: g } };
}
