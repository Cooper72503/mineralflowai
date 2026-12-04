/**
 * Rules H1–H7 (docs/validation/raster-log-hybrid-protocol-2026-12-02.md): each part of the model's proposal that the
 * extraction would use is confirmed from the pixels by the existing deterministic code — the vertical rulings and
 * tracks the digitizer found, the tesseract re-read of each printed scale number, gridKind(), the whole-word name
 * rules, curveFamily(), and the OCR depth ties. The model's reading of a number is never used: the scale values are
 * the OCR values, used only when they equal what the model says is printed.
 */
import { cleanCrop, curveFamily, gridKind, namedFamily, scaleBoxWords, tightReread, type OcrWord, type ScaleInput, type TrackInfo } from "../raster-log";
import { colourWord, hueDist, legendBelow, SEP, styleClass, textLineBottom, type LegendSample, type SeparationSpec } from "../raster-separate";
import { boxToWorking, type PreparedImage } from "./prepare";
import { TOL } from "./protocol";
import type { Proposal, ProposedCurve } from "./schema";
import type { HybridContext, RuleResult } from "./types";

export const SCALE_SOURCE = "printed scale, located by the visual model and confirmed by OCR";

/** A number as printed, after removing spaces, thousands separators and a trailing unit; NaN when it is not a number. */
export function printedNumber(text: string): number {
  const s = text.replace(/\s+/g, "").replace(/,/g, "").replace(/[^\d.]+$/, "");
  return /^[+-]?(\d+\.?\d*|\.\d+)$/.test(s) ? Number(s) : NaN;
}

/** Whole words of a text: split on white space only, outer brackets and punctuation removed; "/" stays inside a word, so "RXO/RT" is one word. */
export const words = (text: string) => text.toUpperCase().split(/\s+/).map(w => w.replace(/^[([{"'.,;:]+|[)\]}"'.,;:]+$/g, "")).filter(Boolean);

/** Does `name` appear in `text` as whole words (its words consecutive)? */
export function hasWholeName(text: string, name: string): boolean {
  const t = words(text), n = words(name);
  if (!n.length) return false;
  for (let i = 0; i + n.length <= t.length; i++) if (n.every((w, k) => t[i + k] === w)) return true;
  return false;
}

/**
 * The measurement a printed unit belongs to, or null when the unit is absent or not recognised. A curve whose unit
 * belongs to another measurement than the requested unit's is a different curve, whatever its name says (e.g.
 * "SONIC POROSITY" in p.u. is a porosity computed from the sonic, not the transit time).
 */
export function unitClass(unit: string | null | undefined): string | null {
  const u = (unit ?? "").toUpperCase().replace(/\s+/g, "").replace(/[µΜ]/g, "U");
  if (!u) return null;
  if (/^(U|MICRO)?(S|SEC)\/(FT|F|M)$|^USEC\/FT$|^USF$|^US\/FT$/.test(u)) return "slowness";
  if (/^(PU|P\.U\.|%|V\/V|M3\/M3|DEC|FRAC|PERCENT|LPU|SSPU|LSPU)$/.test(u)) return "porosity";
  if (/^OHM-?MM?$|^OHM-?M2\/M$|^OHMM$|^OHMS?$/.test(u)) return "resistivity";
  if (/^(G?API|GAPI|NAPI|APIUNITS|APIGR)$/.test(u)) return "API-unit";
  if (/^MV$|^MILLIVOLTS?$/.test(u)) return "potential";
  if (/^(G\/CC|G\/C3|G\/CM3|KG\/M3)$/.test(u)) return "density";
  if (/^(IN|INCH|INCHES|MM|CM)$/.test(u)) return "length";
  if (/^(MS|MSEC|MILLISEC|MILLISECONDS?)$/.test(u)) return "time";
  if (/^(LB|LBS|LBF|KLB|DAN|KN|N)$/.test(u)) return "force";
  return null;
}

/** Name words that single out the depth of investigation a resistivity mnemonic stands for (log nomenclature). */
const DEPTH_WORDS: Record<string, string[]> = {
  DEEP: ["ILD", "RILD", "LLD", "RLLD", "RT", "RD", "AT90", "AO90", "RLA5", "M2R9", "HDRS", "IDPH"],
  MEDIUM: ["ILM", "RILM", "AT60", "AO60", "HMRS", "IMPH", "RM"],
  SHALLOW: ["LLS", "RLLS", "SFL", "SFLU", "MSFL", "RXO", "RS"],
};

/**
 * Choose the proposed curve for the requested family: names identifying the family (whole words, no ratio) whose
 * printed unit is not another measurement's; then the requested mnemonic as a whole word; then, for resistivity, the
 * one curve named by the requested mnemonic's depth of investigation ("DEEP" for ILD, LLD, RT, ...).
 */
export function chooseCurve(p: Proposal, family: string, mnemonic: string, unit = ""): { curve: ProposedCurve | null; detail: string } {
  const fam = family.replace("_", " "), want = unitClass(unit);
  const otherUnit = (c: ProposedCurve) => { const k = unitClass(c.unit); return !!(want && k && k !== want); };
  const byName = p.curves.filter(c => namedFamily(c.name) === family), named = byName.filter(c => !otherUnit(c));
  const all = p.curves.map(c => `"${c.name}"`).join(", ") || "none";
  const excluded = byName.filter(otherUnit).map(c => `"${c.name}" (${c.unit})`);
  const note = excluded.length ? `; ${excluded.join(", ")} left out: its unit is not a ${want} unit like the requested ${unit}` : "";
  if (!named.length) return { curve: null, detail: `no proposed curve's name identifies a ${fam} curve (proposed: ${all})${note}` };
  if (named.length === 1) return { curve: named[0], detail: `"${named[0].name}" is the only proposed ${fam} curve${note}` };
  const m = mnemonic.toUpperCase();
  const exact = named.filter(c => words(c.name).includes(m));
  if (exact.length === 1) return { curve: exact[0], detail: `"${exact[0].name}" names the requested ${m} among ${named.length} ${fam} curves${note}` };
  const part = named.filter(c => c.name.toUpperCase().includes(m));
  if (part.length === 1) return { curve: part[0], detail: `"${part[0].name}" contains the requested ${m} among ${named.length} ${fam} curves${note}` };
  const depth = Object.entries(DEPTH_WORDS).find(([, ms]) => ms.includes(m))?.[0];
  if (family === "resistivity" && depth) {
    const d = named.filter(c => words(c.name).includes(depth));
    if (d.length === 1) return { curve: d[0], detail: `"${d[0].name}" is the one ${depth.toLowerCase()} resistivity curve among ${named.length}, as the requested ${m} reads ${depth.toLowerCase()}${note}` };
  }
  return { curve: null, detail: `${named.length} proposed curves name a ${fam} curve (${named.map(c => `"${c.name}"`).join(", ")}) and none is singled out by the requested ${m}${note}` };
}

const imgOf = (images: PreparedImage[], id: string) => images.find(i => i.id === id)!;

/** H1: track edges on detected rulings; each proposed track is exactly one digitizer track; the span is contiguous. */
export function ruleH1(p: Proposal, c: ProposedCurve, images: PreparedImage[], ctx: Pick<HybridContext, "img" | "rulings" | "tracks" | "track" | "trackSpan">): RuleResult & { track?: number; span?: number; tracks?: TrackInfo[] } {
  const tol = Math.max(TOL.h1EdgeMinPx, TOL.h1EdgeFracWidth * ctx.img.width);
  const fail = (detail: string): RuleResult => ({ rule: "H1", passed: false, detail });
  if (!c.track_ids.length) return fail(`the proposal gives no track for "${c.name}"`);
  const near = (x: number) => ctx.rulings.reduce((m, r) => Math.min(m, Math.abs(r - x)), Infinity);
  const idx: number[] = [];
  for (const id of c.track_ids) {
    const t = p.tracks.find(k => k.id === id);
    if (!t) return fail(`track ${id} of "${c.name}" is not among the proposed tracks`);
    const im = imgOf(images, t.image), xl = im.x0 + Math.min(t.x_left, t.x_right) * im.factor, xr = im.x0 + Math.max(t.x_left, t.x_right) * im.factor;
    const dl = near(xl), dr = near(xr);
    if (dl > tol || dr > tol) return fail(`track ${id} edges at ${Math.round(xl)}–${Math.round(xr)} px: the nearest detected vertical rulings are ${dl.toFixed(1)} and ${dr.toFixed(1)} px away (tolerance ${tol.toFixed(1)} px)`);
    const match = ctx.tracks.filter(d => Math.abs(d.x0 - xl) <= tol && Math.abs(d.x1 - xr) <= tol);
    if (match.length !== 1) return fail(`track ${id} (${Math.round(xl)}–${Math.round(xr)} px) matches ${match.length} of the digitizer's tracks (${ctx.tracks.map(d => `#${d.index} ${Math.round(d.x0)}–${Math.round(d.x1)}`).join(", ") || "none"}); it must match exactly one`);
    idx.push(match[0].index);
  }
  const sorted = [...new Set(idx)].sort((a, b) => a - b);
  if (sorted.length !== idx.length || sorted.some((v, i) => i && v !== sorted[i - 1] + 1)) return fail(`the tracks of "${c.name}" map to digitizer tracks ${idx.join(", ")}, which are not one contiguous span`);
  const track = sorted[0], span = sorted.length;
  if (ctx.track && (ctx.track !== track || (ctx.trackSpan ?? 1) !== span)) return fail(`the proposal places "${c.name}" in track ${track}${span > 1 ? `–${track + span - 1}` : ""}, not the requested track ${ctx.track}${(ctx.trackSpan ?? 1) > 1 ? `–${ctx.track + ctx.trackSpan - 1}` : ""}`);
  return { rule: "H1", passed: true, detail: `"${c.name}" in track ${c.track_ids.join("+")} = digitizer track ${track}${span > 1 ? `–${track + span - 1}` : ""}; every edge within ${tol.toFixed(1)} px of a detected ruling`, track, span, tracks: ctx.tracks.filter(d => d.index >= track && d.index < track + span) };
}

/** Names of the other curves the proposal places in the track(s) of `c` (as curves, or in its shared-track list). */
export function sharingCurves(p: Proposal, c: ProposedCurve): string[] {
  const same = (a: string, b: string) => a.trim().toUpperCase() === b.trim().toUpperCase();
  const others: string[] = [];
  for (const o of p.curves) if (o !== c && o.track_ids.some(id => c.track_ids.includes(id)) && !others.some(n => same(n, o.name))) others.push(o.name);
  for (const s of p.shared_tracks) if (c.track_ids.includes(s.track_id)) for (const n of s.curve_names) if (!same(n, c.name) && !others.some(m => same(m, n))) others.push(n);
  return others;
}

type Box = { x0: number; y0: number; x1: number; y1: number };

/**
 * Where a curve's name is printed in the scale box: its words consecutive in the OCR words (whole words), inside the
 * span; the match nearest to the row `nearY` when given. Returns the name's box and the bottom of the printed line
 * it is on (every OCR word overlapping it vertically by half its height, inside the span).
 */
export function locateName(ws: OcrWord[], name: string, x0: number, x1: number, nearY?: number): { box: Box; lineBottom: number } | { none: string } {
  const n = words(name), inSpan = ws.filter(w => (w.x0 + w.x1) / 2 >= x0 && (w.x0 + w.x1) / 2 <= x1), norm = inSpan.map(w => words(w.text).join(" "));
  if (!n.length) return { none: "no name" };
  const hits: Box[] = [];
  for (let i = 0; i + n.length <= inSpan.length; i++) if (n.every((w, k) => norm[i + k] === w)) { const m = inSpan.slice(i, i + n.length); hits.push({ x0: Math.min(...m.map(w => w.x0)), y0: Math.min(...m.map(w => w.y0)), x1: Math.max(...m.map(w => w.x1)), y1: Math.max(...m.map(w => w.y1)) }); }
  if (!hits.length) return { none: `"${name}" is not in the OCR words of the scale box` };
  if (nearY === undefined && hits.length > 1) return { none: `"${name}" is printed ${hits.length} times in the scale box` };
  const box = nearY === undefined ? hits[0] : hits.sort((a, b) => Math.abs((a.y0 + a.y1) / 2 - nearY) - Math.abs((b.y0 + b.y1) / 2 - nearY))[0];
  const h = box.y1 - box.y0, line = inSpan.filter(w => Math.min(w.y1, box.y1) - Math.max(w.y0, box.y0) >= 0.5 * Math.min(h, w.y1 - w.y0));
  return { box, lineBottom: Math.max(box.y1, ...line.map(w => w.y1)) };
}

const STYLE_KIND: Record<ProposedCurve["line_style"], "solid" | "broken" | null> = { solid: "solid", dashed: "broken", dotted: "broken", dash_dot: "broken", other: null, unknown: null };
const legendText = (l: LegendSample) => `${l.kind === "solid" ? "solid" : `broken, dash ${l.dashPx} px, gap ${l.gapPx} px`}${l.colour.kind === "colour" ? `, hue ${Math.round(l.colour.hue!)}°` : l.colour.kind === "black" ? ", black" : l.colour.kind === "mixed" ? ", colour unclear" : ""}`;
/** Can two legend colours share a colour class? (unclear colour: assume they can) */
const colourOverlaps = (a: LegendSample["colour"], b: LegendSample["colour"]) =>
  a.kind === "mixed" || b.kind === "mixed" || a.kind === "none" || b.kind === "none" || (a.kind === "black" && b.kind === "black") || (a.kind === "colour" && b.kind === "colour" && hueDist(a.hue!, b.hue!) < 2 * SEP.hueTolDeg);

/**
 * H5 Shared tracks (protocol addendum v2). With no other curve proposed in the track, it passes. Otherwise the
 * requested curve is read only when a deterministic property separates it from every other curve the proposal places
 * there:
 * - each curve's own tracks are confirmed as H1 confirms the requested curve's (edges on detected rulings), and its
 *   legend line (the first line drawn below its printed name across those tracks, before any other text) is found and
 *   measured: solid or broken (dash and gap lengths), and on a colour scan its colour;
 * - the model's line style (solid or broken) and colour for each curve are proposals: each one given must agree with
 *   the measured legend, and the requested curve's must be given;
 * - colour separates when the requested curve's colour class (confirmed) differs from another's; line style separates
 *   what colour does not: a solid curve from broken ones, or broken styles whose dashes differ by SEP.dashRatio.
 * The body is then traced on the separated pixels alone, with the trace QC applied to them (raster-log.ts).
 */
export async function ruleH5(p: Proposal, c: ProposedCurve, images: PreparedImage[], ctx: Pick<HybridContext, "img" | "dpi" | "ocr" | "threshold" | "rulings" | "tracks">, spanTracks: TrackInfo[] | undefined, numbersRow?: number): Promise<RuleResult & { separation?: SeparationSpec }> {
  const others = sharingCurves(p, c);
  if (!others.length) return { rule: "H5", passed: true, detail: `no other curve proposed in track ${c.track_ids.join("+")}` };
  const fail = (why: string): RuleResult => ({ rule: "H5", passed: false, detail: `the proposal places ${others.map(n => `"${n}"`).join(", ")} in the track of "${c.name}"; ${why} (single_curve_in_track)` });
  if (!spanTracks?.length) return fail("the span was not confirmed (H1), so the curves cannot be separated");
  const { img, dpi, ocr, threshold: T } = ctx;
  const same = (a: string, b: string) => a.trim().toUpperCase() === b.trim().toUpperCase();
  // Rows of each curve's printed scale numbers: confirmed by OCR (H2) for the requested curve, else as proposed.
  const rowOf = (k: ProposedCurve) => { const bs = [k.scale_left, k.scale_right].flatMap(e => { const b = e ? boxToWorking(imgOf(images, e.image), e.box) : null; return b ? [b] : []; }); return bs.length ? bs.reduce((s, b) => s + (b.y0 + b.y1) / 2, 0) / bs.length : undefined; };
  // Each curve's own columns: the requested curve's confirmed span; another's tracks confirmed on the rulings likewise.
  type Entry = { name: string; curve: ProposedCurve | null; near?: number; x0: number; x1: number };
  const entries: Entry[] = [{ name: c.name, curve: c, near: numbersRow ?? rowOf(c), x0: spanTracks[0].x0, x1: spanTracks[spanTracks.length - 1].x1 }];
  for (const n of others) {
    const k = p.curves.find(o => same(o.name, n)) ?? null;
    const ids = k ? k.track_ids : p.shared_tracks.filter(s => s.curve_names.some(m => same(m, n))).map(s => s.track_id);
    const h1 = ruleH1(p, { ...(k ?? c), name: n, track_ids: ids }, images, { ...ctx, track: 0, trackSpan: 1 });
    if (!h1.passed || !h1.tracks?.length) return fail(`the tracks of "${n}" are not confirmed (${h1.detail}), so its legend cannot be measured`);
    entries.push({ name: n, curve: k, near: k ? rowOf(k) : undefined, x0: h1.tracks[0].x0, x1: h1.tracks[h1.tracks.length - 1].x1 });
  }
  const known = entries.flatMap(e => (e.near === undefined ? [] : [e.near]));
  if (!known.length) return fail("no curve's scale numbers are placed, so the scale box cannot be read");
  const top = Math.min(...known), lowest = Math.max(...known), bodyTop = lowest + 0.6 * dpi;
  const X0 = Math.min(...entries.map(e => e.x0)), X1 = Math.max(...entries.map(e => e.x1));
  const sb = await scaleBoxWords(img, dpi, X0, X1, bodyTop, ocr, Math.max(1.6, (bodyTop - top) / dpi + 0.8));
  if (!sb) return fail("the scale box could not be read");
  // Each curve's legend line, measured across its own tracks.
  const legends: { name: string; curve: ProposedCurve | null; l: LegendSample }[] = [];
  for (const e of entries) {
    const at = locateName(sb.words, e.name, e.x0, e.x1, e.near);
    if ("none" in at) return fail(`the legend of "${e.name}" cannot be located: ${at.none}`);
    if (e.near !== undefined && Math.abs((at.box.y0 + at.box.y1) / 2 - e.near) > SEP.nameToNumbersIn * dpi) return fail(`"${e.name}" is printed ${((Math.abs((at.box.y0 + at.box.y1) / 2 - e.near)) / dpi).toFixed(2)} in from its scale numbers (more than ${SEP.nameToNumbersIn} in), so its legend cannot be told`);
    const bottom = textLineBottom(img, T, dpi, e.x0, e.x1, (at.box.y0 + at.box.y1) / 2);
    if (bottom === null) return fail(`the printed line of "${e.name}" is not found in the pixels at its OCR position`);
    const lg = legendBelow(img, T, dpi, e.x0, e.x1, bottom);
    if (process.env.SEP_DEBUG) console.error("H5-LEGEND", e.name, JSON.stringify(at), lg.detail, sb.words.filter(w => Math.abs((w.y0 + w.y1) / 2 - (at.box.y0 + at.box.y1) / 2) < 0.15 * dpi && w.x1 >= e.x0 && w.x0 <= e.x1).map(w => `${w.text}@${w.x0},${w.y0}-${w.x1},${w.y1}`).join(" "));
    if (!lg.sample) return fail(`no legend line found below "${e.name}" (${lg.detail})`);
    legends.push({ name: e.name, curve: e.curve, l: lg.sample });
  }
  const [req, ...rest] = legends;
  const clash = rest.find(o => Math.min(o.l.y1, req.l.y1) > Math.max(o.l.y0, req.l.y0) && Math.min(o.l.xb, req.l.xb) > Math.max(o.l.xa, req.l.xa));
  if (clash) return fail(`"${clash.name}" and "${c.name}" lead to the same legend line (rows ${req.l.y0}–${req.l.y1})`);
  // The model's line styles and colours are proposals: each one given must agree with the measured legend.
  const notes: string[] = [];
  for (const g of legends) {
    const k = g.curve, claimed = k ? STYLE_KIND[k.line_style] : null;
    if (g === req && !claimed) return fail(`the proposal gives no line style for "${c.name}" (${c.line_style}), so its legend reading cannot be confirmed`);
    if (claimed && claimed !== g.l.kind) return fail(`"${g.name}" is proposed ${k!.line_style} but its legend line is ${legendText(g.l)}`);
    const word = k && img.hue ? colourWord(k.colour) : undefined;
    if (word !== undefined) {
      const ok = word === null ? g.l.colour.kind === "black" : g.l.colour.kind === "colour" && hueDist(g.l.colour.hue!, word) <= SEP.colourWordTolDeg;
      if (!ok) return fail(`"${g.name}" is proposed ${k!.colour} but its legend line is ${legendText(g.l)}`);
    }
    notes.push(`"${g.name}": ${legendText(g.l)}${claimed ? ` (proposed ${k!.line_style}${word !== undefined ? `, ${k!.colour}` : ""}: confirmed)` : " (no style proposed)"}`);
  }
  // Colour first (only when the requested curve's colour was proposed and confirmed), then line style for what colour leaves.
  const reqWord = img.hue ? colourWord(c.colour) : undefined;
  const useColour = reqWord !== undefined && (req.l.colour.kind === "colour" || req.l.colour.kind === "black");
  const left = useColour ? rest.filter(o => colourOverlaps(o.l.colour, req.l.colour)) : rest;
  const colour = useColour ? { hue: req.l.colour.kind === "colour" ? req.l.colour.hue! : null } : null;
  const colourText = colour ? (colour.hue === null ? "black (no colour)" : `hue ${Math.round(colour.hue)}° ± ${SEP.hueTolDeg}°`) : "";
  if (!left.length) return { rule: "H5", passed: true, detail: `separated by colour: ${colourText}; ${notes.join("; ")}`, separation: { colour, style: null, detail: `separated from ${rest.map(o => `"${o.name}"`).join(", ")} by colour (${colourText})` } };
  const sc = styleClass(req.l, left.map(o => o.l), dpi);
  if ("refused" in sc) return fail(`${useColour ? `colour leaves ${left.map(o => `"${o.name}"`).join(", ")} with it, and ` : ""}line style does not separate them: ${sc.refused}; ${notes.join("; ")}`);
  const st = sc.style, styleText = st.kind === "solid" ? `solid: pieces of at least ${st.minLenPx.toFixed(1)} px` : `broken: pieces of ${st.minLenPx.toFixed(1)}–${st.maxLenPx.toFixed(1)} px (legend dash ${st.dashPx} px)`;
  return { rule: "H5", passed: true, detail: `separated by ${colour ? `colour (${colourText}) and ` : ""}line style (${styleText}); ${notes.join("; ")}`,
    separation: { colour, style: st, detail: `separated from ${rest.map(o => `"${o.name}"`).join(", ")} by ${colour ? `colour (${colourText}) and ` : ""}line style (${styleText})` } };
}

/** H2: each scale end re-read by OCR in the model's box (padded by part of its own height) reads the number printed. */
export async function ruleH2(c: ProposedCurve, images: PreparedImage[], ctx: Pick<HybridContext, "img" | "dpi" | "ocr">): Promise<RuleResult & { left?: number; right?: number; confidence?: number; bottom?: number; row?: number }> {
  const ends: { side: string; v: number; conf: number; bottom: number; mid: number }[] = [];
  for (const [side, e] of [["left", c.scale_left], ["right", c.scale_right]] as const) {
    if (!e) return { rule: "H2", passed: false, detail: `no ${side} scale number proposed for "${c.name}"` };
    const want = printedNumber(e.text);
    if (!Number.isFinite(want)) return { rule: "H2", passed: false, detail: `the ${side} scale text "${e.text}" is not a number` };
    const b = boxToWorking(imgOf(images, e.image), e.box);
    if (!b || b.x1 - b.x0 < 1 || b.y1 - b.y0 < 1) return { rule: "H2", passed: false, detail: `the ${side} scale box of "${c.name}" lies outside the ${e.image} image or is empty` };
    const pad = TOL.h2PadFracHeight * (b.y1 - b.y0), W = ctx.img.width, H = ctx.img.height;
    const crop = cleanCrop(ctx.img, ctx.dpi, Math.max(0, Math.floor(b.x0 - pad - 0.5 * ctx.dpi)), Math.min(W - 1, Math.ceil(b.x1 + pad + 0.5 * ctx.dpi)), Math.max(0, Math.floor(b.y0 - pad - 0.3 * ctx.dpi)), Math.min(H, Math.ceil(b.y1 + pad + 0.3 * ctx.dpi)));
    const r = await tightReread(crop, b, pad, ctx.dpi, ctx.ocr);
    if (!Number.isFinite(r.value)) return { rule: "H2", passed: false, detail: `the ${side} scale number of "${c.name}" (printed "${e.text}" per the proposal, box ${Math.round(b.x0)},${Math.round(b.y0)}–${Math.round(b.x1)},${Math.round(b.y1)} px) could not be read by OCR (read "${r.text}")` };
    if (r.value !== want) return { rule: "H2", passed: false, detail: `the ${side} scale number of "${c.name}": OCR reads ${r.value} where the proposal says "${e.text}" is printed` };
    ends.push({ side, v: r.value, conf: r.confidence, bottom: b.y1, mid: (b.y0 + b.y1) / 2 });
  }
  return { rule: "H2", passed: true, detail: `OCR reads ${ends[0].v} (left, confidence ${Math.round(ends[0].conf)}) and ${ends[1].v} (right, confidence ${Math.round(ends[1].conf)}) in the proposed boxes, as printed`, left: ends[0].v, right: ends[1].v, confidence: Math.min(ends[0].conf, ends[1].conf), bottom: Math.max(ends[0].bottom, ends[1].bottom), row: (ends[0].mid + ends[1].mid) / 2 };
}

/** H3: linear or logarithmic agrees with gridKind() of the span's grid; with no grid kind, a log claim needs positive ends a power of ten apart. */
export function ruleH3(c: ProposedCurve, spanTracks: TrackInfo[] | undefined, ends: { left?: number; right?: number }): RuleResult {
  if (c.scale_kind === "unknown") return { rule: "H3", passed: false, detail: `the proposal does not say whether the scale of "${c.name}" is linear or logarithmic` };
  const claim = c.scale_kind === "logarithmic" ? "log" : "linear";
  if (spanTracks?.length) {
    const x0 = spanTracks[0].x0, x1 = spanTracks[spanTracks.length - 1].x1;
    const gk = gridKind(spanTracks.flatMap(t => [...t.gridLines, t.x1]).filter(g => g > x0 + 1 && g < x1 - 1), x0, x1);
    if (gk.kind) return { rule: "H3", passed: gk.kind === claim, detail: `proposed ${c.scale_kind}; ${gk.detail}` };
  }
  if (ends.left === undefined || ends.right === undefined) return { rule: "H3", passed: false, detail: `proposed ${c.scale_kind}; the grid gives no kind and the scale ends were not confirmed` };
  const { left: l, right: r } = ends;
  if (claim === "log") {
    const ratio = Math.max(l, r) / Math.min(l, r), d = Math.log10(ratio);
    const ok = l > 0 && r > 0 && ratio >= 10 && Math.abs(d - Math.round(d)) < 1e-9;
    return { rule: "H3", passed: ok, detail: `proposed logarithmic; the grid gives no kind, so the ends must be positive and a power of ten (≥10) apart: ${l} and ${r}${ok ? "" : " are not"}` };
  }
  return { rule: "H3", passed: l !== r, detail: `proposed linear; the grid gives no kind, so the ends must differ: ${l} and ${r}` };
}

/**
 * H4: the proposed name appears as whole words in the OCR text of the scale box; it is no ratio; name and unit give
 * the requested family. The scale box read is the one holding the curve's scale numbers: the OCR band of the existing
 * scale-box reader ends a little below the lowest of those numbers (`numbersBottom`, working rows), or at the
 * section's first row when no number position is known.
 */
export async function ruleH4(c: ProposedCurve, family: string, spanTracks: TrackInfo[] | undefined, ctx: Pick<HybridContext, "img" | "dpi" | "ocr" | "section">, numbersBottom?: number, requestedUnit = ""): Promise<RuleResult> {
  const fam = family.replace("_", " ");
  if (namedFamily(c.name) !== family) return { rule: "H4", passed: false, detail: `"${c.name}" does not name a ${fam} curve as whole words (a ratio names none)` };
  const cf = curveFamily(c.name, c.unit ?? "");
  if (cf !== family) return { rule: "H4", passed: false, detail: `name "${c.name}" and unit "${c.unit ?? ""}" give the family ${cf.replace("_", " ")}, not ${fam}` };
  const uc = unitClass(c.unit), want = unitClass(requestedUnit);
  if (uc && want && uc !== want) return { rule: "H4", passed: false, detail: `"${c.name}" is printed in ${c.unit}, a ${uc} unit, not a ${want} unit like the requested ${requestedUnit}` };
  if (!spanTracks?.length) return { rule: "H4", passed: false, detail: "the curve's span was not confirmed (H1), so its scale box cannot be read" };
  const bodyTop = numbersBottom !== undefined ? numbersBottom + TOL.h4BelowNumbersIn * ctx.dpi : ctx.section.y0;
  const sb = await scaleBoxWords(ctx.img, ctx.dpi, spanTracks[0].x0, spanTracks[spanTracks.length - 1].x1, bodyTop, ctx.ocr);
  const text = sb?.text ?? "";
  if (!hasWholeName(text, c.name)) return { rule: "H4", passed: false, detail: `"${c.name}" does not appear as whole words in the OCR text of the scale box ("${text.slice(0, 160)}")` };
  return { rule: "H4", passed: true, detail: `"${c.name}" (${c.unit ?? "no unit"}) appears in the OCR text of the scale box and names a ${fam} curve` };
}

/** H6: the proposed depth column lies on the digitizer's, and the proposed depth numbers agree with the OCR depth labels within the tie tolerance. */
export function ruleH6(p: Proposal, images: PreparedImage[], ctx: Pick<HybridContext, "depthCol" | "labels" | "ftPerPx" | "tieTolPx" | "section">): RuleResult {
  const notes: string[] = [];
  if (p.depth_column && ctx.depthCol) {
    const im = imgOf(images, p.depth_column.image), a = im.x0 + Math.min(p.depth_column.x_left, p.depth_column.x_right) * im.factor, b = im.x0 + Math.max(p.depth_column.x_left, p.depth_column.x_right) * im.factor;
    const ov = Math.max(0, Math.min(b, ctx.depthCol.x1) - Math.max(a, ctx.depthCol.x0)), need = TOL.h6ColumnOverlap * (ctx.depthCol.x1 - ctx.depthCol.x0);
    if (ov < need) return { rule: "H6", passed: false, detail: `the proposed depth column (${Math.round(a)}–${Math.round(b)} px) is not where the digitizer found the depth labels (${Math.round(ctx.depthCol.x0)}–${Math.round(ctx.depthCol.x1)} px)` };
    notes.push("depth column agrees");
  } else notes.push(p.depth_column ? "the digitizer found no depth column to compare" : "no depth column proposed");
  // Depth at a label centre, from the OCR labels that agree with the calibration (label centres, as the model's boxes are).
  const L = ctx.labels.filter(l => l.inlier && l.value !== null).sort((a, b) => a.y - b.y);
  const at = (y: number) => { if (L.length < 2) return NaN; let k = 0; while (k < L.length - 2 && y > L[k + 1].y) k++; const a = L[k], b = L[k + 1]; return a.value! + ((b.value! - a.value!) * (y - a.y)) / (b.y - a.y); };
  const bad: string[] = [];
  let checked = 0;
  for (const n of p.depth_numbers) {
    const v = /^\d+$/.test(n.text.trim()) ? Number(n.text.trim()) : NaN, im = imgOf(images, n.image), b = boxToWorking(im, n.box);
    if (!Number.isFinite(v) || !b) continue;
    const yc = (b.y0 + b.y1) / 2;
    if (yc < ctx.section.y0 || yc > ctx.section.y1) continue;
    const ocr = at(yc), tolFt = (ctx.tieTolPx + im.factor) * ctx.ftPerPx;
    if (!Number.isFinite(ocr)) continue;
    checked++;
    if (Math.abs(ocr - v) > tolFt) bad.push(`"${n.text}" at row ${Math.round(yc)} where the OCR labels give ${ocr.toFixed(1)} ft (tolerance ${tolFt.toFixed(1)} ft)`);
  }
  if (bad.length) return { rule: "H6", passed: false, detail: `proposed depth numbers disagree with the OCR depth ties: ${bad.slice(0, 3).join("; ")}` };
  notes.push(`${checked} proposed depth number(s) agree with the OCR labels`);
  return { rule: "H6", passed: true, detail: notes.join("; ") };
}

/**
 * H7: a scale, backup or section change reported inside the window splits it; only the part above the first change
 * is covered by the scale verified in the scale box above the section, and the parts below are refused. A section
 * change where the digitizer found one continuous section contradicts it and refuses the part below.
 *
 * When the curve's confirmed scale numbers (H2) lie inside the window — the scale box is framed by the track rulings,
 * so the detected section starts at the top of the scale box — the rows down to just below those numbers are header,
 * not log body, and are left out; a section start reported there agrees with the scale box.
 */
export function ruleH7(p: Proposal, images: PreparedImage[], ctx: Pick<HybridContext, "section" | "rows" | "dpi">, numbersBottom?: number): RuleResult & { rows?: [number, number] } {
  let [r0] = ctx.rows;
  const r1 = ctx.rows[1], notes: string[] = [], cuts: { y: number; why: string }[] = [];
  if (numbersBottom !== undefined && numbersBottom >= r0 && numbersBottom < r1) {
    r0 = Math.ceil(numbersBottom + TOL.h7BelowNumbersIn * ctx.dpi);
    notes.push(`rows ${ctx.rows[0]}–${r0} lie in the scale box (the curve's scale numbers end at row ${Math.round(numbersBottom)}) and are left out`);
  }
  const top = Math.max(ctx.section.y0, r0);
  for (const ch of p.changes) {
    const im = imgOf(images, ch.image), y = im.y0 + ch.y * im.factor;
    if (ch.y < -1 || ch.y > im.height + 1) continue;
    const margin = Math.max(TOL.h7SectionMarginIn * ctx.dpi, TOL.h7SectionMarginImagePx * im.factor);
    if (ch.kind === "section" && (y <= top + margin || Math.abs(y - ctx.section.y1) <= margin || y > ctx.section.y1)) continue;
    if (y <= r0 || y >= r1) continue;
    cuts.push({ y, why: ch.kind === "section" ? `a section change the digitizer's section detection does not show (${ch.description})` : `a ${ch.kind} change (${ch.description})` });
  }
  const head = notes.length ? `${notes.join("; ")}; ` : "";
  if (r1 - r0 < TOL.h7MinPartIn * ctx.dpi) return { rule: "H7", passed: false, detail: `${head}less than ${TOL.h7MinPartIn} in of the window remains below the scale box` };
  if (!cuts.length) return { rule: "H7", passed: true, detail: `${head}no scale, backup or section change reported inside the window`, rows: [r0, r1] };
  cuts.sort((a, b) => a.y - b.y);
  const end = Math.floor(cuts[0].y), rest = `rows ${end}–${r1} refused (${cuts.map(c => `${c.why} at row ${Math.round(c.y)}`).join("; ")})`;
  if (end - r0 < TOL.h7MinPartIn * ctx.dpi) return { rule: "H7", passed: false, detail: `${head}less than ${TOL.h7MinPartIn} in of the window lies above the first reported change; ${rest}` };
  return { rule: "H7", passed: true, detail: `${head}window split: rows ${r0}–${end} carry the verified scale; ${rest}`, rows: [r0, end] };
}

/** Run every rule on a proposal. The outcome is verified only when every rule passed. */
export async function verifyProposal(p: Proposal, images: PreparedImage[], ctx: HybridContext): Promise<{ curve: ProposedCurve | null; rules: RuleResult[]; track?: number; span?: number; scale?: ScaleInput; rows?: [number, number]; separation?: SeparationSpec }> {
  const pick = chooseCurve(p, ctx.family, ctx.mnemonic, ctx.unit);
  if (!pick.curve) return { curve: null, rules: [{ rule: "H4", passed: false, detail: pick.detail }] };
  const c = pick.curve;
  const h1 = ruleH1(p, c, images, ctx);
  const h2 = await ruleH2(c, images, ctx);
  const h3 = ruleH3(c, h1.tracks, h2);
  // Where the curve's scale numbers are printed: confirmed by OCR (H2), or else as proposed, only to find the scale box H4 reads.
  const proposedBottom = [c.scale_left, c.scale_right].flatMap(e => { const b = e ? boxToWorking(imgOf(images, e.image), e.box) : null; return b ? [b.y1] : []; });
  const h4 = await ruleH4(c, ctx.family, h1.tracks, ctx, h2.bottom ?? (proposedBottom.length ? Math.max(...proposedBottom) : undefined), ctx.unit);
  const h5 = await ruleH5(p, c, images, ctx, h1.tracks, h2.passed && h2.row !== undefined ? h2.row : undefined);
  const h6 = ruleH6(p, images, ctx);
  const h7 = ruleH7(p, images, ctx, h2.passed ? h2.bottom : undefined);
  const rules: RuleResult[] = [h1, h2, h3, { ...h4, detail: `${pick.detail}; ${h4.detail}` }, h5, h6, h7].map(({ rule, passed, detail }) => ({ rule, passed, detail }));
  if (!rules.every(r => r.passed)) return { curve: c, rules };
  return { curve: c, rules, track: h1.track, span: h1.span, rows: h7.rows, ...(h5.separation ? { separation: h5.separation } : {}),
    scale: { left: h2.left!, right: h2.right!, log: c.scale_kind === "logarithmic", source: SCALE_SOURCE, confidence: h2.confidence ?? null } };
}
