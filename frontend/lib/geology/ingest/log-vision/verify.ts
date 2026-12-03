/**
 * Rules H1–H7 (docs/validation/raster-log-hybrid-protocol-2026-12-02.md): each part of the model's proposal that the
 * extraction would use is confirmed from the pixels by the existing deterministic code — the vertical rulings and
 * tracks the digitizer found, the tesseract re-read of each printed scale number, gridKind(), the whole-word name
 * rules, curveFamily(), and the OCR depth ties. The model's reading of a number is never used: the scale values are
 * the OCR values, used only when they equal what the model says is printed.
 */
import { cleanCrop, curveFamily, gridKind, namedFamily, scaleBoxWords, tightReread, type ScaleInput, type TrackInfo } from "../raster-log";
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

/** H5: a track holding more than one curve is refused (no colour or line-style separation is implemented). */
export function ruleH5(p: Proposal, c: ProposedCurve): RuleResult {
  const others = new Set<string>();
  for (const s of p.shared_tracks) if (c.track_ids.includes(s.track_id)) for (const n of s.curve_names) if (n.trim().toUpperCase() !== c.name.trim().toUpperCase()) others.add(n);
  for (const o of p.curves) if (o !== c && o.track_ids.some(id => c.track_ids.includes(id))) others.add(o.name);
  if (others.size) return { rule: "H5", passed: false, detail: `the proposal places other curves in the track of "${c.name}" (${[...others].map(n => `"${n}"`).join(", ")}); separating curves by colour or line style is not implemented, so the curve is refused (single_curve_in_track)` };
  return { rule: "H5", passed: true, detail: `no other curve proposed in track ${c.track_ids.join("+")}` };
}

/** H2: each scale end re-read by OCR in the model's box (padded by part of its own height) reads the number printed. */
export async function ruleH2(c: ProposedCurve, images: PreparedImage[], ctx: Pick<HybridContext, "img" | "dpi" | "ocr">): Promise<RuleResult & { left?: number; right?: number; confidence?: number; bottom?: number }> {
  const ends: { side: string; v: number; conf: number; bottom: number }[] = [];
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
    ends.push({ side, v: r.value, conf: r.confidence, bottom: b.y1 });
  }
  return { rule: "H2", passed: true, detail: `OCR reads ${ends[0].v} (left, confidence ${Math.round(ends[0].conf)}) and ${ends[1].v} (right, confidence ${Math.round(ends[1].conf)}) in the proposed boxes, as printed`, left: ends[0].v, right: ends[1].v, confidence: Math.min(ends[0].conf, ends[1].conf), bottom: Math.max(ends[0].bottom, ends[1].bottom) };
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
export async function verifyProposal(p: Proposal, images: PreparedImage[], ctx: HybridContext): Promise<{ curve: ProposedCurve | null; rules: RuleResult[]; track?: number; span?: number; scale?: ScaleInput; rows?: [number, number] }> {
  const pick = chooseCurve(p, ctx.family, ctx.mnemonic, ctx.unit);
  if (!pick.curve) return { curve: null, rules: [{ rule: "H4", passed: false, detail: pick.detail }] };
  const c = pick.curve;
  const h1 = ruleH1(p, c, images, ctx);
  const h5 = ruleH5(p, c);
  const h2 = await ruleH2(c, images, ctx);
  const h3 = ruleH3(c, h1.tracks, h2);
  // Where the curve's scale numbers are printed: confirmed by OCR (H2), or else as proposed, only to find the scale box H4 reads.
  const proposedBottom = [c.scale_left, c.scale_right].flatMap(e => { const b = e ? boxToWorking(imgOf(images, e.image), e.box) : null; return b ? [b.y1] : []; });
  const h4 = await ruleH4(c, ctx.family, h1.tracks, ctx, h2.bottom ?? (proposedBottom.length ? Math.max(...proposedBottom) : undefined), ctx.unit);
  const h6 = ruleH6(p, images, ctx);
  const h7 = ruleH7(p, images, ctx, h2.passed ? h2.bottom : undefined);
  const rules: RuleResult[] = [h1, h2, h3, { ...h4, detail: `${pick.detail}; ${h4.detail}` }, h5, h6, h7].map(({ rule, passed, detail }) => ({ rule, passed, detail }));
  if (!rules.every(r => r.passed)) return { curve: c, rules };
  return { curve: c, rules, track: h1.track, span: h1.span, rows: h7.rows,
    scale: { left: h2.left!, right: h2.right!, log: c.scale_kind === "logarithmic", source: SCALE_SOURCE, confidence: h2.confidence ?? null } };
}
