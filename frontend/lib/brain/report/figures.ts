/**
 * Report figures as plain shape lists, drawn once and rendered twice (website
 * SVG and PDF). Every figure is built only from retrieved evidence and
 * MineralFlow calculation outputs; when the data a figure needs does not exist,
 * the builder returns an Unavailable panel with the reason instead of drawing
 * anything. No surface, log curve, depth or property is invented to complete a
 * picture: correlation lines join filed tops and are labelled as such.
 */
export type Shape =
  | { t: "rect"; x: number; y: number; w: number; h: number; fill?: string; stroke?: string; sw?: number; dash?: string; opacity?: number }
  | { t: "line"; x1: number; y1: number; x2: number; y2: number; stroke: string; sw?: number; dash?: string }
  | { t: "poly"; pts: [number, number][]; stroke?: string; fill?: string; sw?: number; dash?: string; closed?: boolean }
  | { t: "circle"; cx: number; cy: number; r: number; fill?: string; stroke?: string; sw?: number }
  | { t: "text"; x: number; y: number; s: string; size?: number; fill?: string; anchor?: "start" | "middle" | "end"; bold?: boolean; rotate?: number };
export interface Figure { kind: "figure"; id: string; title: string; w: number; h: number; shapes: Shape[]; caption: string; legend?: { label: string; color: string; shape?: "dot" | "bar" | "line" | "dash" }[] }
export interface Unavailable { kind: "unavailable"; id: string; title: string; reason: string }
export type Panel = Figure | Unavailable;

export const INK = "#142D3E", MUTED = "#5B6B7A", FAINT = "#9AA8B4", GRID = "#E2E8EC", TEAL = "#087F7A", PAPER = "#F6F8F9";
export const OIL = "#2E7D32", WATER = "#1F6FB2", GAS = "#C62828", PERF = "#B3261E";
/** Formation colours: muted earth tones assigned by stratigraphic order, so a formation keeps its colour in every figure. No lithology or age is implied. */
const FORMATION_PALETTE = ["#C9A66B", "#8FB3A6", "#D9C38A", "#9FB0C7", "#B7A0B8", "#C98B6B", "#A3B98B", "#7FA7A0", "#D1B08F", "#8C9CB8", "#B5B58B", "#C4A0A0", "#A7C4C9", "#C2B48F"];
export const formationKey = (n: string) => n.toUpperCase().replace(/\bTOP( OF)?\b/g, "").replace(/[^A-Z0-9]/g, "");
export function formationColors(namesInDepthOrder: string[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const n of namesInDepthOrder) { const k = formationKey(n); if (!m.has(k)) m.set(k, FORMATION_PALETTE[m.size % FORMATION_PALETTE.length]); }
  return m;
}
const nice = (span: number, target = 6) => { const raw = span / target, p = 10 ** Math.floor(Math.log10(raw)), f = raw / p; return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p; };
const ticks = (lo: number, hi: number, target = 6) => { const s = nice(hi - lo || 1, target), out: number[] = []; for (let v = Math.ceil(lo / s) * s; v <= hi + 1e-9; v += s) out.push(+v.toFixed(6)); return out; };
const short = (api: string) => api.replace(/^42(\d{3})(\d{5})$/, "$2");
const fmt = (n: number) => Math.round(n).toLocaleString("en-US");
const unavailable = (id: string, title: string, reason: string): Unavailable => ({ kind: "unavailable", id, title, reason });

// ─── inputs shared by the figures ─────────────────────────────────────────
export interface WellPoint { api10: string; lat: number; lng: number; status: string; distanceMiles: number | null; fields?: string[] }
export interface WellColumn { api10: string; elevationFt: number | null; datum: string | null; tdFt: number | null; tops: { name: string; tvdFt: number; correlated?: boolean }[]; perforations: { fromFt: number; toFt: number }[]; test: { oil: number | null; water: number | null; gas: number | null } | null; evidence: string[]; correlatedFrom?: string | null }

// ─── location and offset map ──────────────────────────────────────────────
const STATUS_STYLE: Record<string, { fill: string; stroke: string; label: string }> = {
  oil: { fill: OIL, stroke: OIL, label: "Oil well" }, gas: { fill: GAS, stroke: GAS, label: "Gas well" }, oil_gas: { fill: "#8E6D2F", stroke: "#8E6D2F", label: "Oil and gas well" },
  dry: { fill: "#FFFFFF", stroke: INK, label: "Dry hole" }, plugged_oil: { fill: "#B9C2C9", stroke: OIL, label: "Plugged oil well" }, plugged_gas: { fill: "#B9C2C9", stroke: GAS, label: "Plugged gas well" },
  plugged_oil_gas: { fill: "#B9C2C9", stroke: "#8E6D2F", label: "Plugged oil and gas well" }, plugged: { fill: "#B9C2C9", stroke: INK, label: "Plugged well" }, shut_in: { fill: "#FFFFFF", stroke: OIL, label: "Shut-in well" },
  injection: { fill: WATER, stroke: WATER, label: "Injection or disposal" }, water_supply: { fill: "#7CC6D6", stroke: "#3B8EA5", label: "Water supply" }, location_only: { fill: "none", stroke: FAINT, label: "Permitted or cancelled location" }, other: { fill: FAINT, stroke: FAINT, label: "Other" }, unmapped: { fill: FAINT, stroke: FAINT, label: "Not mapped" },
};
function wellSymbol(x: number, y: number, status: string, r = 4): Shape[] {
  const st = STATUS_STYLE[status] ?? STATUS_STYLE.other;
  if (status === "injection") return [{ t: "poly", pts: [[x, y - r - 1], [x + r + 1, y + r], [x - r - 1, y + r]], fill: st.fill, stroke: st.stroke, sw: 1, closed: true }];
  const out: Shape[] = [{ t: "circle", cx: x, cy: y, r: status === "location_only" ? r - 1.5 : r, fill: st.fill, stroke: st.stroke, sw: 1.1 }];
  if (status === "dry") for (const a of [0, 45, 90, 135]) { const dx = Math.cos((a * Math.PI) / 180) * (r + 2.5), dy = Math.sin((a * Math.PI) / 180) * (r + 2.5); out.push({ t: "line", x1: x - dx, y1: y - dy, x2: x + dx, y2: y + dy, stroke: INK, sw: 0.8 }); }
  if (status.startsWith("plugged")) out.push({ t: "line", x1: x - r - 1.5, y1: y + r + 1.5, x2: x + r + 1.5, y2: y - r - 1.5, stroke: INK, sw: 1 });
  return out;
}

/**
 * The subject well and the wells around it. For a field, lease or location request there is no subject well: `subject.label`
 * names the centre instead (the requested point, or the centroid of the field's located wells), drawn as a point, not a well.
 */
export function locationMap(subject: { api10: string; lat: number; lng: number; status: string; label?: string; caption?: string } | null, wells: WellPoint[], labelled: Set<string>, sourceIds: string[]): Panel {
  const title = "Well location and offsets";
  if (!subject) return unavailable("location", title, "The subject well has no TRRC map location in the retrieved evidence.");
  if (!wells.length) return unavailable("location", title, "No offset wells were retrieved around the subject.");
  const W = 700, H = 560, M = 40;
  const miLat = 364_000 / 5280, miLng = miLat * Math.cos((subject.lat * Math.PI) / 180);
  const pts = wells.map(w => ({ ...w, x: (w.lng - subject.lng) * miLng, y: (w.lat - subject.lat) * miLat }));
  const ext = Math.max(0.25, ...pts.map(p => Math.max(Math.abs(p.x), Math.abs(p.y)))) * 1.08;
  const sx = (x: number) => W / 2 + (x / ext) * (W / 2 - M), sy = (y: number) => H / 2 - (y / ext) * (H / 2 - M);
  const shapes: Shape[] = [{ t: "rect", x: M - 10, y: M - 10, w: W - 2 * M + 20, h: H - 2 * M + 20, fill: "#FBFCFC", stroke: GRID }];
  for (const r of [0.25, 0.5, 1, 2, 3, 5].filter(r => r <= ext)) { const rad = (r / ext) * (W / 2 - M); shapes.push({ t: "circle", cx: W / 2, cy: H / 2, r: rad, fill: "none", stroke: GRID, sw: 1 }, { t: "text", x: W / 2 + rad * 0.707 + 3, y: H / 2 - rad * 0.707 - 3, s: `${r} mi`, size: 9, fill: FAINT }); }
  const order = (s: string) => (s === "location_only" ? 0 : s === "oil" ? 1 : 2);
  for (const p of [...pts].sort((a, b) => order(a.status) - order(b.status))) {
    shapes.push(...wellSymbol(sx(p.x), sy(p.y), p.status));
    if (labelled.has(p.api10)) shapes.push({ t: "text", x: sx(p.x) + 7, y: sy(p.y) - 6, s: short(p.api10), size: 8.5, fill: INK });
  }
  shapes.push({ t: "circle", cx: W / 2, cy: H / 2, r: 9, fill: "none", stroke: TEAL, sw: 2 }, ...(subject.label ? [{ t: "circle" as const, cx: W / 2, cy: H / 2, r: 3, fill: TEAL }] : wellSymbol(W / 2, H / 2, subject.status, 5)), { t: "rect", x: W / 2 + 10, y: H / 2 + 6, w: subject.label ? Math.max(128, subject.label.length * 6.2) : 128, h: 14, fill: "#FFFFFF", opacity: 0.92 }, { t: "text", x: W / 2 + 12, y: H / 2 + 16, s: subject.label ?? `Subject ${subject.api10.replace(/^42(\d{3})(\d{5})$/, "42-$1-$2")}`, size: 10, fill: TEAL, bold: true });
  const scale = [0.25, 0.5, 1, 2].find(m => (m / ext) * (W / 2 - M) >= 60) ?? 2, sl = (scale / ext) * (W / 2 - M);
  shapes.push({ t: "line", x1: M, y1: H - M + 4, x2: M + sl, y2: H - M + 4, stroke: INK, sw: 2 }, { t: "text", x: M, y: H - M - 4, s: `${scale} mi`, size: 9, fill: MUTED },
    { t: "poly", pts: [[W - M - 8, M + 22], [W - M, M + 2], [W - M + 8, M + 22]], fill: INK, closed: true }, { t: "text", x: W - M, y: M + 36, s: "N", size: 11, fill: INK, anchor: "middle", bold: true });
  const present = [...new Set(pts.map(p => p.status))];
  const swatch = (st: { fill: string; stroke: string }) => (st.fill === "none" || st.fill === "#FFFFFF" ? st.stroke : st.fill);
  return { kind: "figure", id: "location", title, w: W, h: H, shapes, legend: present.map(s => ({ label: STATUS_STYLE[s]?.label ?? s, color: swatch(STATUS_STYLE[s] ?? STATUS_STYLE.other), shape: "dot" as const })),
    caption: `${subject.caption ? `${subject.caption} ` : ""}${wells.length} mapped wells within ${ext.toFixed(2)} mi of the ${subject.label ? "centre" : "subject"}, plotted from TRRC GIS locations with TRRC's map status. Labelled wells are those whose completion filings the investigation read. Range rings in miles. Sources: ${sourceIds.join(", ")}.` };
}

// ─── stratigraphic column ─────────────────────────────────────────────────
export function stratColumn(column: { name: string; depthFt: number; basis: string; status: string; range?: [number, number] | null; wells?: number }[], reference: string, colors: Map<string, string>, td: number | null, sourceIds: string[]): Panel {
  const title = "Stratigraphic column";
  if (column.length < 2) return unavailable("strat", title, "Fewer than two formation tops are identifiable for the subject or a nearby well.");
  const W = 700, top = column[0].depthFt, base = td && td > column.at(-1)!.depthFt ? td : column.at(-1)!.depthFt + Math.max(200, (column.at(-1)!.depthFt - top) * 0.08);
  const H = 40 + Math.max(420, column.length * 44), y = (d: number) => 30 + ((d - top) / (base - top)) * (H - 50), X0 = 150, CW = 90;
  const shapes: Shape[] = [{ t: "text", x: X0 + CW / 2, y: 18, s: "Formation", size: 9, fill: MUTED, anchor: "middle" }, { t: "text", x: 80, y: 18, s: "Top (ft)", size: 9, fill: MUTED, anchor: "end" }, { t: "text", x: X0 + CW + 20, y: 18, s: "At the subject", size: 9, fill: MUTED }];
  // Labels keep at least 28 units apart; a leader line joins a displaced label to its formation top.
  let lastLabel = -Infinity, lastDepthLabel = -Infinity;
  column.forEach((f, k) => {
    const y1 = y(f.depthFt), y2 = y(column[k + 1]?.depthFt ?? base), ly = Math.max(y1 + 11, lastLabel + 28), dy = Math.max(y1 + 3, lastDepthLabel + 11);
    lastLabel = ly; lastDepthLabel = dy;
    shapes.push({ t: "rect", x: X0, y: y1, w: CW, h: Math.max(2, y2 - y1), fill: colors.get(formationKey(f.name)) ?? FAINT, stroke: INK, sw: 0.6 },
      { t: "line", x1: 86, y1, x2: X0, y2: y1, stroke: FAINT, sw: 0.6 }, { t: "text", x: 80, y: dy, s: fmt(f.depthFt), size: 9, fill: INK, anchor: "end" },
      { t: "poly", pts: [[X0 + CW, y1], [X0 + CW + 12, y1], [X0 + CW + 16, ly - 4]], stroke: FAINT, sw: 0.6 },
      { t: "text", x: X0 + CW + 20, y: ly, s: f.name, size: 9.5, fill: INK, bold: true },
      { t: "text", x: X0 + CW + 20, y: ly + 12, s: [f.status, f.range && f.range[1] > f.range[0] ? `offset tops ${fmt(f.range[0])}–${fmt(f.range[1])} ft` : null, f.wells ? `${f.wells} well${f.wells > 1 ? "s" : ""}` : null].filter(Boolean).join(" · "), size: 8, fill: MUTED });
  });
  if (td) shapes.push({ t: "line", x1: X0 - 10, y1: y(td), x2: X0 + CW + 10, y2: y(td), stroke: PERF, sw: 1.4 }, { t: "text", x: X0 - 14, y: y(td) + 3, s: `TD ${fmt(td)}`, size: 9, fill: PERF, anchor: "end" });
  return { kind: "figure", id: "strat", title, w: W, h: H, shapes, caption: `Formation tops in order, from ${reference}. Interval heights are drawn to that well's depths (true vertical depth, ft). Lithology is not shown because no retrieved evidence states it. Sources: ${sourceIds.join(", ")}.` };
}

// ─── cross-section through filed tops ─────────────────────────────────────
export function crossSection(columns: (WellColumn & { distanceMiles: number; along: number; isSubject: boolean })[], colors: Map<string, string>, sourceIds: string[]): Panel {
  const title = "Section through filed formation tops";
  const usable = columns.filter(c => c.elevationFt !== null && c.tops.length >= 1);
  if (usable.length < 2) return unavailable("xsec", title, "Fewer than two wells have filed formation tops and an elevation, so no section can be drawn from evidence.");
  const W = 700, H = 460, L = 70, R = 118, T = 50, B = 40;
  const sub = (c: WellColumn, d: number) => c.elevationFt! - d;
  const all = usable.flatMap(c => [...c.tops.map(t => sub(c, t.tvdFt)), ...(c.tdFt ? [sub(c, c.tdFt)] : [])]);
  const hi = Math.max(...all) + 150, lo = Math.min(...all) - 150;
  const xs = usable.map(c => c.along), x0 = Math.min(...xs), x1 = Math.max(...xs);
  const X = (a: number) => L + (x1 === x0 ? 0.5 : (a - x0) / (x1 - x0)) * (W - L - R), Y = (z: number) => T + ((hi - z) / (hi - lo)) * (H - T - B);
  const shapes: Shape[] = [];
  for (const v of ticks(lo, hi, 7)) shapes.push({ t: "line", x1: L, y1: Y(v), x2: W - R, y2: Y(v), stroke: GRID, sw: 0.6 }, { t: "text", x: L - 6, y: Y(v) + 3, s: fmt(v), size: 8.5, fill: MUTED, anchor: "end" });
  shapes.push({ t: "text", x: 14, y: (T + H - B) / 2, s: "Subsea (ft)", size: 9, fill: MUTED, anchor: "middle", rotate: -90 });
  const sorted = [...usable].sort((a, b) => a.along - b.along);
  // Correlation lines join the same named top in neighbouring wells.
  for (let k = 0; k + 1 < sorted.length; k++) {
    const a = sorted[k], b = sorted[k + 1];
    for (const t of a.tops) { const u = b.tops.find(x => formationKey(x.name) === formationKey(t.name)); if (u) shapes.push({ t: "line", x1: X(a.along), y1: Y(sub(a, t.tvdFt)), x2: X(b.along), y2: Y(sub(b, u.tvdFt)), stroke: colors.get(formationKey(t.name)) ?? FAINT, sw: 1.6, dash: t.correlated || u.correlated ? "4 3" : undefined }); }
  }
  for (const c of sorted) {
    const x = X(c.along), zTop = Math.max(...c.tops.map(t => sub(c, t.tvdFt))) + 100, zBot = c.tdFt ? sub(c, c.tdFt) : Math.min(...c.tops.map(t => sub(c, t.tvdFt))) - 60;
    shapes.push({ t: "line", x1: x, y1: Y(Math.min(hi, zTop)), x2: x, y2: Y(zBot), stroke: c.isSubject ? TEAL : INK, sw: c.isSubject ? 2 : 1.4, dash: c.correlatedFrom ? "5 3" : undefined });
    for (const p of c.perforations) shapes.push({ t: "rect", x: x - 3.5, y: Y(sub(c, p.fromFt)), w: 7, h: Math.max(1.5, Y(sub(c, p.toFt)) - Y(sub(c, p.fromFt))), fill: PERF });
    for (const t of c.tops) shapes.push({ t: "circle", cx: x, cy: Y(sub(c, t.tvdFt)), r: 3, fill: t.correlated ? "#FFFFFF" : colors.get(formationKey(t.name)) ?? FAINT, stroke: INK, sw: 0.7 });
    if (c.tdFt) shapes.push({ t: "line", x1: x - 6, y1: Y(sub(c, c.tdFt)), x2: x + 6, y2: Y(sub(c, c.tdFt)), stroke: INK, sw: 1.4 });
    shapes.push({ t: "text", x, y: T - 26, s: c.isSubject ? "Subject" : short(c.api10), size: 9, fill: c.isSubject ? TEAL : INK, anchor: "middle", bold: c.isSubject }, { t: "text", x, y: T - 14, s: c.isSubject ? short(c.api10) : `${c.distanceMiles.toFixed(2)} mi`, size: 8, fill: MUTED, anchor: "middle" });
  }
  const names = [...new Map(sorted.flatMap(c => c.tops).sort((a, b) => a.tvdFt - b.tvdFt).map(t => [formationKey(t.name), t.name])).values()];
  // Label each formation once, beside the rightmost well that carries it.
  const used = new Map<string, number[]>();
  for (const n of names) {
    const k = formationKey(n), host = [...sorted].reverse().find(c => c.tops.some(t => formationKey(t.name) === k)); if (!host) continue;
    const t = host.tops.find(x => formationKey(x.name) === k)!, ys = used.get(host.api10) ?? [];
    let ly = Y(sub(host, t.tvdFt)) + 0.5; while (ys.some(v => Math.abs(v - ly) < 11)) ly += 11;
    ys.push(ly); used.set(host.api10, ys);
    shapes.push({ t: "rect", x: X(host.along) + 6, y: ly - 8.5, w: n.length * 5.2 + 6, h: 11, fill: "#FFFFFF", opacity: 0.85 }, { t: "text", x: X(host.along) + 9, y: ly, s: n, size: 8, fill: INK });
  }
  return { kind: "figure", id: "xsec", title, w: W, h: H, shapes,
    legend: [...names.map(n => ({ label: n, color: colors.get(formationKey(n)) ?? FAINT, shape: "line" as const })), { label: "Perforations", color: PERF, shape: "bar" }, { label: "Correlated, not filed", color: MUTED, shape: "dash" }],
    caption: `Wells ordered along the section line; horizontal spacing is distance along that line, not to scale with depth. Depths are subsea (filed elevation minus filed top). Coloured lines join the same named top in neighbouring wells: a straight-line correlation between filed picks, not a mapped surface. Dashed wells and hollow markers are correlated from a nearby well rather than filed. Sources: ${sourceIds.join(", ")}.` };
}

// ─── completion and perforation diagram ───────────────────────────────────
export function completionDiagram(columns: (WellColumn & { distanceMiles: number; isSubject: boolean })[], colors: Map<string, string>, sourceIds: string[]): Panel {
  const title = "Perforated intervals and tests by well";
  const shown = columns.filter(c => c.perforations.length || c.tops.length || c.tdFt).slice(0, 9);
  if (!shown.length) return unavailable("completions", title, "No completion filing with perforations, tops or total depth was retrieved.");
  const W = 700, H = 470, L = 64, T = 46, B = 64, colW = (W - L - 20) / shown.length;
  const depths = shown.flatMap(c => [...c.perforations.flatMap(p => [p.fromFt, p.toFt]), ...c.tops.map(t => t.tvdFt), ...(c.tdFt ? [c.tdFt] : [])]);
  const d0 = Math.max(0, Math.min(...depths) - 300), d1 = Math.max(...depths) + 200;
  const Y = (d: number) => T + ((d - d0) / (d1 - d0)) * (H - T - B);
  const shapes: Shape[] = [];
  for (const v of ticks(d0, d1, 8)) shapes.push({ t: "line", x1: L, y1: Y(v), x2: W - 10, y2: Y(v), stroke: GRID, sw: 0.6 }, { t: "text", x: L - 6, y: Y(v) + 3, s: fmt(v), size: 8.5, fill: MUTED, anchor: "end" });
  shapes.push({ t: "text", x: 14, y: (T + H - B) / 2, s: "Depth (ft TVD)", size: 9, fill: MUTED, anchor: "middle", rotate: -90 });
  shown.forEach((c, k) => {
    const x = L + colW * (k + 0.5), bottom = c.tdFt ?? Math.max(...c.perforations.map(p => p.toFt), ...c.tops.map(t => t.tvdFt));
    shapes.push({ t: "rect", x: x - 6, y: Y(d0), w: 12, h: Y(bottom) - Y(d0), fill: c.correlatedFrom ? "none" : "#EEF2F4", stroke: c.isSubject ? TEAL : INK, sw: c.isSubject ? 1.6 : 0.8, dash: c.correlatedFrom ? "4 3" : undefined });
    for (const t of c.tops) shapes.push({ t: "line", x1: x - colW / 2 + 6, y1: Y(t.tvdFt), x2: x + colW / 2 - 6, y2: Y(t.tvdFt), stroke: colors.get(formationKey(t.name)) ?? FAINT, sw: 1.4, dash: t.correlated ? "3 2" : undefined });
    for (const p of c.perforations) shapes.push({ t: "rect", x: x - 9, y: Y(p.fromFt), w: 18, h: Math.max(2, Y(p.toFt) - Y(p.fromFt)), fill: PERF, opacity: 0.9 });
    if (c.tdFt) shapes.push({ t: "text", x, y: Y(c.tdFt) + 12, s: `TD ${fmt(c.tdFt)}`, size: 8, fill: MUTED, anchor: "middle" });
    shapes.push({ t: "text", x, y: T - 24, s: c.isSubject ? "Subject" : short(c.api10), size: 9, fill: c.isSubject ? TEAL : INK, anchor: "middle", bold: c.isSubject }, { t: "text", x, y: T - 12, s: c.isSubject ? short(c.api10) : `${c.distanceMiles.toFixed(2)} mi`, size: 8, fill: MUTED, anchor: "middle" });
    const test = c.test ? `${c.test.oil ?? "–"} / ${c.test.water ?? "–"}` : c.isSubject && !c.perforations.length ? "no record" : "no test";
    shapes.push({ t: "text", x, y: H - B + 18, s: test, size: 8.5, fill: INK, anchor: "middle" });
  });
  shapes.push({ t: "text", x: L - 6, y: H - B + 18, s: "Test oil / water bbl/d", size: 8, fill: MUTED, anchor: "end" });
  const names = [...new Map(shown.flatMap(c => c.tops).sort((a, b) => a.tvdFt - b.tvdFt).map(t => [formationKey(t.name), t.name])).values()];
  return { kind: "figure", id: "completions", title, w: W, h: H, shapes, legend: [{ label: "Perforated interval", color: PERF, shape: "bar" }, ...names.map(n => ({ label: n, color: colors.get(formationKey(n)) ?? FAINT, shape: "line" as const }))],
    caption: `Each column is a wellbore drawn to its filed depths: perforated intervals in red, formation tops as coloured ticks, total depth where filed. The figure under each well is its initial-potential test (oil / water, bbl/d) as filed; commingled tests cannot be split by formation. A dashed column has no electronic record of its own. Sources: ${sourceIds.join(", ")}.` };
}

// ─── structure contour map ────────────────────────────────────────────────
export interface StructureInput { formation: string; wells: { api10: string; xMi: number; yMi: number; subseaNormalizedFt: number; residualFt: number | null }[]; plane: { dipFtPerMile: number; dipSeFtPerMile: number | null; downDipAzimuthDeg: number; azimuthSeDeg: number | null; rmsMisfitFt: number } | null; quadratic?: { betterThanPlane: boolean; crest: { lat: number; lng: number; subseaFt: number } | null; closure: { present: boolean; amplitudeFt: number | null } | null } | null; surface: { lat0: number; lng0: number; miPerDegLat: number; miPerDegLng: number; plane: number[] | null; quadratic: number[] | null }; datum?: { applied: boolean } }
function contourSegs(grid: number[][], level: number, xs: number[], ys: number[]): [number, number, number, number][] {
  const segs: [number, number, number, number][] = [], lerp = (a: number, b: number, va: number, vb: number) => a + ((level - va) / (vb - va)) * (b - a);
  for (let j = 0; j < ys.length - 1; j++) for (let i = 0; i < xs.length - 1; i++) {
    const v = [grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]], p = [[xs[i], ys[j]], [xs[i + 1], ys[j]], [xs[i + 1], ys[j + 1]], [xs[i], ys[j + 1]]], pts: number[][] = [];
    for (let k = 0; k < 4; k++) { const a = v[k], c = v[(k + 1) % 4]; if ((a < level) !== (c < level)) { const pa = p[k], pc = p[(k + 1) % 4]; pts.push([lerp(pa[0], pc[0], a, c), lerp(pa[1], pc[1], a, c)]); } }
    if (pts.length >= 2) segs.push([pts[0][0], pts[0][1], pts[1][0], pts[1][1]]); if (pts.length === 4) segs.push([pts[2][0], pts[2][1], pts[3][0], pts[3][1]]);
  }
  return segs;
}
export function structureMap(s: StructureInput, evidenceId: string, subject: { lat: number; lng: number } | null): Panel {
  const title = `Structure map · ${s.formation} top`;
  const coeffs = s.quadratic?.betterThanPlane && s.surface.quadratic ? s.surface.quadratic : s.surface.plane;
  if (!coeffs || s.wells.length < 3) return unavailable(`structure-${s.formation}`, title, "Fewer than three wells with this top, so no surface could be fitted.");
  const z = (x: number, y: number) => coeffs.length === 6 ? coeffs[0] + coeffs[1] * x + coeffs[2] * y + coeffs[3] * x * x + coeffs[4] * x * y + coeffs[5] * y * y : coeffs[0] + coeffs[1] * x + coeffs[2] * y;
  const W = 700, H = 520, M = 40;
  const sxy = subject ? { x: (subject.lng - s.surface.lng0) * s.surface.miPerDegLng, y: (subject.lat - s.surface.lat0) * s.surface.miPerDegLat } : null;
  const xsW = [...s.wells.map(w => w.xMi), ...(sxy ? [sxy.x] : [])], ysW = [...s.wells.map(w => w.yMi), ...(sxy ? [sxy.y] : [])];
  const span = Math.max(Math.max(...xsW) - Math.min(...xsW), Math.max(...ysW) - Math.min(...ysW), 0.4), pad = Math.max(0.15, span * 0.15);
  const cx = (Math.max(...xsW) + Math.min(...xsW)) / 2, cy = (Math.max(...ysW) + Math.min(...ysW)) / 2, r = (W - 2 * M) / (H - 2 * M);
  const hx = Math.max(span / 2 + pad, ((span / 2 + pad) * r)), hy = hx / r, x0 = cx - hx, x1 = cx + hx, y0 = cy - hy, y1 = cy + hy;
  const sx = (x: number) => M + ((x - x0) / (x1 - x0)) * (W - 2 * M), sy = (y: number) => H - M - ((y - y0) / (y1 - y0)) * (H - 2 * M);
  const N = 48, gx = Array.from({ length: N + 1 }, (_, i) => x0 + (i / N) * (x1 - x0)), gy = Array.from({ length: N + 1 }, (_, j) => y0 + (j / N) * (y1 - y0)), grid = gy.map(y => gx.map(x => z(x, y)));
  const flat = grid.flat(), lo = Math.min(...flat), hi = Math.max(...flat), step = [5, 10, 20, 25, 50, 100, 200, 250, 500].find(n => (hi - lo) / n <= 10) ?? 1000;
  const shapes: Shape[] = [{ t: "rect", x: M, y: M, w: W - 2 * M, h: H - 2 * M, fill: "#FBFCFC", stroke: GRID }];
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) {
    const segs = contourSegs(grid, v, gx, gy);
    for (const g of segs) shapes.push({ t: "line", x1: sx(g[0]), y1: sy(g[1]), x2: sx(g[2]), y2: sy(g[3]), stroke: "#7C8C99", sw: v % (step * 2) === 0 ? 1.1 : 0.6 });
    const g = segs[Math.floor(segs.length / 2)]; if (g) shapes.push({ t: "text", x: sx((g[0] + g[2]) / 2), y: sy((g[1] + g[3]) / 2) - 3, s: String(v), size: 8.5, fill: MUTED, anchor: "middle" });
  }
  const maxAbs = Math.max(1, ...s.wells.map(w => Math.abs(w.residualFt ?? 0)));
  for (const w of s.wells) { const res = w.residualFt ?? 0, rad = 3.5 + (Math.abs(res) / maxAbs) * 5; shapes.push({ t: "circle", cx: sx(w.xMi), cy: sy(w.yMi), r: rad, fill: res >= 0 ? TEAL : "#D08A2E", stroke: "#FFFFFF", sw: 1 }, { t: "text", x: sx(w.xMi) + rad + 2, y: sy(w.yMi) + 3, s: short(w.api10), size: 8, fill: INK }); }
  if (sxy) shapes.push({ t: "circle", cx: sx(sxy.x), cy: sy(sxy.y), r: 7, fill: "none", stroke: INK, sw: 2 }, { t: "text", x: sx(sxy.x) + 10, y: sy(sxy.y) + 14, s: "Subject", size: 9, fill: INK, bold: true });
  if (s.plane) {
    const a = (s.plane.downDipAzimuthDeg * Math.PI) / 180, ox = W - M - 56, oy = M + 56, Lr = 44;
    if (s.plane.azimuthSeDeg !== null && s.plane.azimuthSeDeg < 90) { const d = (s.plane.azimuthSeDeg * Math.PI) / 180, steps = 16, arc: [number, number][] = [[ox, oy]]; for (let k = 0; k <= steps; k++) { const t = a - d + (2 * d * k) / steps; arc.push([ox + Math.sin(t) * Lr, oy - Math.cos(t) * Lr]); } shapes.push({ t: "poly", pts: arc, fill: "#D7ECEA", closed: true }); }
    shapes.push({ t: "line", x1: ox, y1: oy, x2: ox + Math.sin(a) * Lr, y2: oy - Math.cos(a) * Lr, stroke: INK, sw: 2 }, { t: "circle", cx: ox + Math.sin(a) * Lr, cy: oy - Math.cos(a) * Lr, r: 2.5, fill: INK }, { t: "text", x: ox, y: oy + 60, s: "down-dip", size: 8.5, fill: MUTED, anchor: "middle" });
  }
  if (s.quadratic?.betterThanPlane && s.quadratic.crest) { const c = { x: (s.quadratic.crest.lng - s.surface.lng0) * s.surface.miPerDegLng, y: (s.quadratic.crest.lat - s.surface.lat0) * s.surface.miPerDegLat }; shapes.push({ t: "line", x1: sx(c.x) - 6, y1: sy(c.y), x2: sx(c.x) + 6, y2: sy(c.y), stroke: OIL, sw: 2 }, { t: "line", x1: sx(c.x), y1: sy(c.y) - 6, x2: sx(c.x), y2: sy(c.y) + 6, stroke: OIL, sw: 2 }); }
  const sc = [0.25, 0.5, 1, 2, 5].find(m => m >= (x1 - x0) / 5) ?? 5;
  shapes.push({ t: "line", x1: M + 10, y1: H - M - 12, x2: M + 10 + (sc / (x1 - x0)) * (W - 2 * M), y2: H - M - 12, stroke: INK, sw: 2 }, { t: "text", x: M + 10, y: H - M - 18, s: `${sc} mi`, size: 8.5, fill: MUTED }, { t: "text", x: M + 14, y: M + 18, s: "N ↑", size: 10, fill: INK, bold: true });
  const p = s.plane;
  return { kind: "figure", id: `structure-${s.formation}`, title, w: W, h: H, shapes,
    legend: [{ label: "Top above the fitted surface", color: TEAL, shape: "dot" }, { label: "Top below the fitted surface", color: "#D08A2E", shape: "dot" }, { label: "Dip direction ± standard error", color: "#9CCFCA", shape: "bar" }],
    caption: `Contours every ${step} ft (subsea) of the ${coeffs.length === 6 ? "quadratic" : "least-squares planar"} surface fitted to ${s.wells.length} filed tops${s.datum?.applied ? ", ground-datum wells normalized" : ""}. ${p ? `Dip ${p.dipFtPerMile}${p.dipSeFtPerMile !== null ? ` ± ${p.dipSeFtPerMile}` : ""} ft/mile toward ${p.downDipAzimuthDeg}°; RMS misfit ${p.rmsMisfitFt} ft.` : ""} ${s.quadratic ? (s.quadratic.betterThanPlane ? "A curved surface fits significantly better than the plane." : "A curved surface does not fit significantly better than the plane, so no closure is mapped.") : "Too few wells to test for closure."} Circle size shows each well's misfit. The surface is a fit to these wells only and is not extended as a mapped trap. Source ${evidenceId}.` };
}

// ─── published regional structure (EIA and other agency maps) ─────────────
export interface RegionalMapInput {
  formation: string; basin: string; at: { lat: number; lng: number };
  mapContours: { layer: string; box: { latMin: number; latMax: number; lngMin: number; lngMax: number }; lines: { level: number; points: [number, number][] }[] } | null;
  top: { subseaFt: number | null; status: string; contourIntervalFt: number | null; source: { publisher: string; title: string; publishedOn: string }; validation: { wells: number; rmseFt: number; biasFt: number } | null } | null;
}
/**
 * The published contours of one formation top around the subject, drawn exactly as published (not refitted),
 * with the subject and the offsets the investigation located. A map, not a measurement at any well.
 */
export function regionalMap(g: RegionalMapInput, evidenceId: string, wells: WellPoint[], subjectApi: string | null): Panel {
  const title = `Published regional structure · ${g.formation} top (${g.basin})`;
  const id = `regional-${g.formation}`;
  if (!g.mapContours || !g.top) return unavailable(id, title, "No published structure map of this top covers the subject.");
  const lines = g.mapContours.lines.filter(l => l.points.length > 1);
  if (!lines.length) return unavailable(id, title, `The published ${g.formation} map has no contour within the map area around the subject; the value there is ${g.top.status}.`);
  const W = 700, H = 560, M = 40, b = g.mapContours.box;
  const miLat = 364_000 / 5280, miLng = miLat * Math.cos((g.at.lat * Math.PI) / 180), half = Math.max((b.latMax - b.latMin) * miLat, (b.lngMax - b.lngMin) * miLng) / 2;
  const s = Math.min(W - 2 * M, H - 2 * M) / (2 * half);
  const sx = (lng: number) => W / 2 + (lng - g.at.lng) * miLng * s, sy = (lat: number) => H / 2 - (lat - g.at.lat) * miLat * s;
  const inside = (x: number, y: number) => x >= M - 8 && x <= W - M + 8 && y >= M - 8 && y <= H - M + 8;
  const shapes: Shape[] = [{ t: "rect", x: M - 10, y: M - 10, w: W - 2 * M + 20, h: H - 2 * M + 20, fill: "#FBFCFC", stroke: GRID }];
  const levels = [...new Set(lines.map(l => l.level))].sort((a, c) => a - c), step = g.top.contourIntervalFt ?? (levels[1] - levels[0] || 1);
  const labelled = new Set<number>();
  for (const l of lines) {
    const pts = l.points.map(([x, y]) => [sx(x), sy(y)] as [number, number]).filter(([x, y]) => inside(x, y));
    if (pts.length < 2) continue;
    const major = Math.round(l.level / step) % 2 === 0;
    shapes.push({ t: "poly", pts, stroke: major ? "#5F7280" : "#9AA8B4", sw: major ? 1.1 : 0.7 });
    if (!labelled.has(l.level)) { const m = pts[Math.floor(pts.length / 2)]; shapes.push({ t: "rect", x: m[0] - 17, y: m[1] - 7, w: 34, h: 11, fill: "#FBFCFC" }, { t: "text", x: m[0], y: m[1] + 2, s: String(l.level), size: 8, fill: MUTED, anchor: "middle" }); labelled.add(l.level); }
  }
  for (const w of wells) { const x = sx(w.lng), y = sy(w.lat); if (w.api10 !== subjectApi && inside(x, y)) shapes.push(...wellSymbol(x, y, w.status, 3)); }
  shapes.push({ t: "circle", cx: W / 2, cy: H / 2, r: 8, fill: "none", stroke: TEAL, sw: 2 }, { t: "circle", cx: W / 2, cy: H / 2, r: 2.5, fill: TEAL },
    { t: "rect", x: W / 2 + 10, y: H / 2 + 6, w: 150, h: 14, fill: "#FFFFFF", opacity: 0.92 }, { t: "text", x: W / 2 + 12, y: H / 2 + 16, s: `${subjectApi ? "Subject" : "Location"} · ${g.top.subseaFt !== null ? `${g.top.subseaFt} ft (${g.top.status})` : g.top.status}`, size: 9.5, fill: TEAL, bold: true });
  const scale = [1, 2, 5].find(m => m * s >= 70) ?? 5;
  shapes.push({ t: "line", x1: M, y1: H - M + 4, x2: M + scale * s, y2: H - M + 4, stroke: INK, sw: 2 }, { t: "text", x: M, y: H - M - 4, s: `${scale} mi`, size: 9, fill: MUTED },
    { t: "poly", pts: [[W - M - 8, M + 22], [W - M, M + 2], [W - M + 8, M + 22]], fill: INK, closed: true }, { t: "text", x: W - M, y: M + 36, s: "N", size: 11, fill: INK, anchor: "middle", bold: true });
  const v = g.top.validation;
  return { kind: "figure", id, title, w: W, h: H, shapes, legend: [{ label: "Published contour (ft subsea)", color: "#5F7280", shape: "line" }, { label: "Subject", color: TEAL, shape: "dot" }],
    caption: `Contours of the ${g.formation} top as published by ${g.top.source.publisher} (${g.top.source.title}, ${g.top.source.publishedOn}), every ${step} ft relative to sea level, drawn as published within ${Math.round(half)} mi of the subject; not refitted to the wells. Offsets are TRRC map locations. ${v ? `Against ${v.wells} independently filed tops this map's error is ${v.rmseFt} ft RMS (bias ${v.biasFt} ft).` : "This map has not been validated against filed tops for this report."} A regional map value is an estimate for the location, not a measurement at the well. Source ${evidenceId}.` };
}

// ─── log evaluation panel (attached or digitized logs) ────────────────────
/** An evaluate_log_interval result: the PetroIntervalEvidence contract, with the fields older results lack left optional. */
export interface LogEvalInput {
  log: { file?: string; api10: string | null; id?: string; digitized?: boolean }; interval: { formation: string; topFt: number; baseFt: number };
  curve: { d: number; phi: number | null; sw: number | null; vsh: number | null; gr: number | null; rt: number | null; rhob: number | null; nphi?: number | null; lith?: string | null }[];
  parameters: Record<string, { value: number; unit: string; source: string }>;
  models?: { porosity: string | null; shale: string | null; saturation: string | null; lithology: string | null };
  hydrocarbonIntervals?: { topFt: number; baseFt: number; thicknessFt: number; meanPorosity: number; meanSw: number | null; fluidEvidence: string[] }[];
  porosity: { mean: number | null }; waterSaturation: { mean: number | null } | null; netPay: { netFt?: number; stopped?: string } | null; flags: string[];
}
type CurveKey = "gr" | "vsh" | "rhob" | "nphi" | "rt" | "phi" | "sw";
const LITH_PALETTE = ["#D9C38A", "#9FB0C7", "#C9A66B", "#A3B98B", "#B7A0B8", "#C4A0A0", "#8FB3A6"];
/**
 * Curves exactly as recorded (or as digitized and passed QC), and the engine's sample-by-sample porosity, saturation, shale
 * volume and lithology. Hydrocarbon-bearing intervals are drawn where the evaluation itself reported them; the figure computes nothing.
 * Display scales are the conventional track scales; values beyond a track are drawn at its edge.
 */
export function logPanel(g: LogEvalInput, evidenceId: string, id = "logs"): Panel {
  const title = `Log evaluation · ${g.interval.formation} ${fmt(g.interval.topFt)}–${fmt(g.interval.baseFt)} ft`;
  if (!g.curve.length) return unavailable(id, title, "The evaluation kept no samples to draw.");
  const has = (k: CurveKey) => g.curve.some(s => typeof s[k] === "number" && Number.isFinite(s[k] as number));
  type Curve = { k: CurveKey; lo: number; hi: number; log: boolean; color: string; dash?: string; label: string };
  const tracks: { label: string; curves: Curve[] }[] = [];
  if (has("gr")) tracks.push({ label: "GR (API)", curves: [{ k: "gr", lo: 0, hi: 150, log: false, color: "#3F7D3A", label: "GR" }] });
  if (has("vsh")) tracks.push({ label: "Vshale", curves: [{ k: "vsh", lo: 0, hi: 1, log: false, color: "#8E6D2F", label: "Vsh" }] });
  if (has("rhob") || has("nphi")) tracks.push({ label: has("nphi") ? "RHOB / NPHI" : "RHOB (g/cm3)", curves: [...(has("rhob") ? [{ k: "rhob" as const, lo: 1.95, hi: 2.95, log: false, color: GAS, label: "RHOB 1.95–2.95" }] : []), ...(has("nphi") ? [{ k: "nphi" as const, lo: 0.45, hi: -0.15, log: false, color: WATER, dash: "4 2", label: "NPHI 0.45–−0.15" }] : [])] });
  if (has("rt")) tracks.push({ label: "RT (ohm-m)", curves: [{ k: "rt", lo: 0.2, hi: 2000, log: true, color: INK, label: "RT" }] });
  if (has("phi")) tracks.push({ label: "Porosity", curves: [{ k: "phi", lo: 0.3, hi: 0, log: false, color: WATER, label: "PHI" }] });
  if (has("sw")) tracks.push({ label: "Sw", curves: [{ k: "sw", lo: 1, hi: 0, log: false, color: TEAL, label: "SW" }] });
  const liths = [...new Set(g.curve.map(s => s.lith).filter((x): x is string => !!x))];
  const nTracks = tracks.length + (liths.length ? 1 : 0);
  if (!nTracks) return unavailable(id, title, "The evaluation recorded no curve values to draw.");
  const W = 700, H = 620, T = 52, B = 24, L = 60;
  const tw = (W - L - 8) / nTracks, d0 = g.interval.topFt, d1 = g.interval.baseFt;
  const sy = (d: number) => T + ((d - d0) / (d1 - d0 || 1)) * (H - T - B);
  const shapes: Shape[] = [];
  const hc = g.hydrocarbonIntervals;
  if (hc) for (const h of hc) shapes.push({ t: "rect", x: L, y: sy(h.topFt), w: W - 8 - L, h: Math.max(1.5, sy(h.baseFt) - sy(h.topFt)), fill: h.fluidEvidence.length ? "#E5F0E6" : "#F1F4E6" }, { t: "rect", x: L - 16, y: sy(h.topFt), w: 8, h: Math.max(1.5, sy(h.baseFt) - sy(h.topFt)), fill: OIL, opacity: h.fluidEvidence.length ? 1 : 0.45 });
  else {
    // Older results carry no intervals: flag the samples meeting the engine's stated cutoffs.
    const phiMin = g.parameters.porosityCutoff?.value, swMax = g.parameters.swCutoff?.value;
    if (phiMin !== undefined) for (const s of g.curve) if (s.phi !== null && s.phi >= phiMin && (swMax === undefined || (s.sw !== null && s.sw <= swMax))) shapes.push({ t: "rect", x: L - 16, y: sy(s.d) - 1, w: 8, h: 2.5, fill: OIL });
  }
  for (const v of ticks(d0, d1, 8)) shapes.push({ t: "line", x1: L, y1: sy(v), x2: W - 8, y2: sy(v), stroke: GRID, sw: 0.6 }, { t: "text", x: L - 20, y: sy(v) + 3, s: fmt(v), size: 8.5, fill: MUTED, anchor: "end" });
  tracks.forEach((tr, j) => {
    const x0 = L + j * tw + 4, x1 = x0 + tw - 8;
    shapes.push({ t: "rect", x: x0, y: T, w: x1 - x0, h: H - T - B, fill: "none", stroke: GRID }, { t: "text", x: (x0 + x1) / 2, y: T - 32, s: tr.label, size: 8.5, fill: INK, anchor: "middle", bold: true });
    tr.curves.forEach((c, ci) => {
      const sx = (v: number) => c.log ? x0 + ((Math.log10(v) - Math.log10(c.lo)) / (Math.log10(c.hi) - Math.log10(c.lo))) * (x1 - x0) : x0 + ((v - c.lo) / (c.hi - c.lo)) * (x1 - x0);
      const yl = T - 18 + ci * 9;
      shapes.push({ t: "text", x: x0, y: yl, s: String(c.lo), size: 7.5, fill: c.color }, { t: "text", x: x1, y: yl, s: String(c.hi), size: 7.5, fill: c.color, anchor: "end" });
      let run: [number, number][] = [];
      const flush = () => { if (run.length > 1) shapes.push({ t: "poly", pts: run, stroke: c.color, sw: 1, dash: c.dash }); run = []; };
      for (const s of g.curve) { const v = s[c.k]; if (typeof v !== "number" || !Number.isFinite(v) || (c.log && v <= 0)) { flush(); continue; } run.push([Math.max(x0, Math.min(x1, sx(v))), sy(s.d)]); }
      flush();
    });
  });
  if (liths.length) {
    const x0 = L + tracks.length * tw + 4, x1 = x0 + tw - 8, col = new Map(liths.map((l, k) => [l, LITH_PALETTE[k % LITH_PALETTE.length]]));
    shapes.push({ t: "rect", x: x0, y: T, w: x1 - x0, h: H - T - B, fill: "none", stroke: GRID }, { t: "text", x: (x0 + x1) / 2, y: T - 32, s: "Lithology", size: 8.5, fill: INK, anchor: "middle", bold: true });
    const pts = g.curve.filter(s => s.lith);
    pts.forEach((s, k) => { const next = pts[k + 1]?.d ?? s.d + (pts.length > 1 ? pts[1].d - pts[0].d : 1); shapes.push({ t: "rect", x: x0, y: sy(s.d), w: x1 - x0, h: Math.max(0.8, sy(next) - sy(s.d)), fill: col.get(s.lith!)! }); });
  }
  shapes.push({ t: "text", x: 6, y: T - 32, s: "Depth (ft)", size: 8.5, fill: INK, bold: true });
  const p = g.parameters, src = (k: string) => (p[k] ? `${p[k].value} ${p[k].unit} (${p[k].source.replace(/\s*\[E\d+\]$/, "")})` : "not supplied");
  const well = g.log.api10 ? `API ${g.log.api10.replace(/^42(\d{3})(\d{5})$/, "42-$1-$2")}` : "Well not identified in the log header";
  const origin = g.log.digitized ? "Curves digitized from a scanned log image (passed the extractor's QC)" : "Curves as recorded in the attached digital log";
  const method = g.models
    ? `Porosity model ${g.models.porosity ?? "not computed"} (matrix density ${src("matrixDensity")}, fluid density ${src("fluidDensity")}); shale volume ${g.models.shale ?? "not computed"}; water saturation ${g.models.saturation ?? "not computed"}${p.rw ? ` (a ${p.a?.value ?? "—"}, m ${p.m?.value ?? "—"}, n ${p.n?.value ?? "—"}, Rw ${p.rw.value} ohm-m)` : ""}; lithology ${g.models.lithology ?? "not identified"}.`
    : `Porosity φD = (ρma − ρb)/(ρma − ρf) with matrix density ${src("matrixDensity")} and fluid density ${src("fluidDensity")}; water saturation by Archie${p.rw ? ` with a ${p.a?.value}, m ${p.m?.value}, n ${p.n?.value}, Rw ${p.rw.value} ohm-m` : " (not computed: parameters missing)"}.`;
  const legend: NonNullable<Figure["legend"]> = [
    ...(hc ? [{ label: "Hydrocarbon-bearing interval with fluid evidence", color: OIL, shape: "bar" as const }, ...(hc.some(h => !h.fluidEvidence.length) ? [{ label: "Log indication only (no fluid evidence)", color: "#9DBF9F", shape: "bar" as const }] : [])] : [{ label: "Meets the stated pay cutoffs", color: OIL, shape: "bar" as const }]),
    ...tracks.flatMap(t => t.curves.map(c => ({ label: c.label, color: c.color, shape: (c.dash ? "dash" : "line") as "dash" | "line" }))),
    ...liths.map((l, k) => ({ label: l, color: LITH_PALETTE[k % LITH_PALETTE.length], shape: "bar" as const })),
  ];
  return { kind: "figure", id, title, w: W, h: H, shapes, legend,
    caption: `${well}${g.log.id ? `, log ${g.log.id}` : ""}. ${origin}; porosity, saturation, shale volume and lithology are the engine's sample-by-sample results. ${method} Mean porosity ${g.porosity.mean ?? "—"}${g.waterSaturation?.mean != null ? `, mean Sw ${g.waterSaturation.mean}` : ""}${g.netPay?.netFt !== undefined ? `, net pay ${g.netPay.netFt} ft` : g.netPay?.stopped ? `; net pay not computed (${g.netPay.stopped})` : ""}. ${hc ? `Shaded: ${hc.length} interval${hc.length === 1 ? "" : "s"} the evaluation reported as meeting its pay cutoffs. ` : ""}${g.flags.join(" ")} Source ${evidenceId}.` };
}

// ─── digitized scanned-log curves ─────────────────────────────────────────
export interface DigitizedInput {
  scan: { id: string; page: number }; curves: { mnemonic: string; unit: string; track: number; scale: { left: number; right: number; log: boolean } }[];
  depthCalibration: { method: string; residualFt: number; tiePoints: number }; confidence: number; qc: { check: string; passed: boolean; detail: string }[]; usable: boolean; validation: string;
}
/** Curves traced from a scanned log, drawn on the scales the extractor read from the log, only when every blocking QC check passed. */
export function digitizedPanel(d: DigitizedInput, values: { depthFt: number[]; curves: Record<string, number[]> } | null, evidenceId: string, id: string): Panel {
  const title = `Digitized curves · scan ${d.scan.id}, page ${d.scan.page}`;
  if (!d.usable) { const failed = d.qc.filter(q => !q.passed); return unavailable(id, title, `Not drawn: the digitized curves did not pass quality control${failed.length ? ` (${failed.map(q => `${q.check}: ${q.detail}`).join("; ")})` : ""}. Curves from a scan are shown only when every blocking check passes. Source ${evidenceId}.`); }
  if (!values || values.depthFt.length < 2) return unavailable(id, title, `The extractor passed QC but stored no curve values to draw. Source ${evidenceId}.`);
  const byTrack = new Map<number, DigitizedInput["curves"]>(); for (const c of d.curves) if (values.curves[c.mnemonic.toUpperCase()]) byTrack.set(c.track, [...(byTrack.get(c.track) ?? []), c]);
  if (!byTrack.size) return unavailable(id, title, `None of the digitized curves (${d.curves.map(c => c.mnemonic).join(", ")}) is in the stored values. Source ${evidenceId}.`);
  const tracks = [...byTrack.entries()].sort((a, b) => a[0] - b[0]);
  const W = 700, H = 560, T = 52, B = 24, L = 60, tw = (W - L - 8) / tracks.length;
  const D = values.depthFt, d0 = Math.min(...D), d1 = Math.max(...D), sy = (v: number) => T + ((v - d0) / (d1 - d0 || 1)) * (H - T - B);
  const palette = [INK, GAS, WATER, "#3F7D3A", "#8E6D2F"], shapes: Shape[] = [];
  for (const v of ticks(d0, d1, 8)) shapes.push({ t: "line", x1: L, y1: sy(v), x2: W - 8, y2: sy(v), stroke: GRID, sw: 0.6 }, { t: "text", x: L - 8, y: sy(v) + 3, s: fmt(v), size: 8.5, fill: MUTED, anchor: "end" });
  const legend: NonNullable<Figure["legend"]> = [];
  tracks.forEach(([track, curves], j) => {
    const x0 = L + j * tw + 4, x1 = x0 + tw - 8;
    shapes.push({ t: "rect", x: x0, y: T, w: x1 - x0, h: H - T - B, fill: "none", stroke: GRID }, { t: "text", x: (x0 + x1) / 2, y: T - 32, s: `Track ${track}`, size: 8.5, fill: INK, anchor: "middle", bold: true });
    curves.forEach((c, ci) => {
      const color = palette[(j + ci) % palette.length], v = values.curves[c.mnemonic.toUpperCase()], { left, right, log } = c.scale;
      const sx = (x: number) => log ? x0 + ((Math.log10(x) - Math.log10(left)) / (Math.log10(right) - Math.log10(left))) * (x1 - x0) : x0 + ((x - left) / (right - left)) * (x1 - x0);
      shapes.push({ t: "text", x: x0, y: T - 18 + ci * 9, s: `${left}`, size: 7.5, fill: color }, { t: "text", x: x1, y: T - 18 + ci * 9, s: `${right}`, size: 7.5, fill: color, anchor: "end" });
      let run: [number, number][] = [];
      const flush = () => { if (run.length > 1) shapes.push({ t: "poly", pts: run, stroke: color, sw: 1 }); run = []; };
      D.forEach((dep, k) => { const x = v[k]; if (!Number.isFinite(x) || (log && x <= 0)) { flush(); return; } run.push([Math.max(x0, Math.min(x1, sx(x))), sy(dep)]); });
      flush();
      legend.push({ label: `${c.mnemonic} (${c.unit})`, color, shape: "line" });
    });
  });
  shapes.push({ t: "text", x: 6, y: T - 32, s: "Depth (ft)", size: 8.5, fill: INK, bold: true });
  return { kind: "figure", id, title, w: W, h: H, shapes, legend,
    caption: `Curves traced from a scanned raster log, drawn on the scales the extractor read from the log. Depth calibrated by ${d.depthCalibration.method} (${d.depthCalibration.tiePoints} tie points, residual ${d.depthCalibration.residualFt} ft); extraction confidence ${d.confidence}; every blocking QC check passed. Validation: ${d.validation} Digitized curves are readings of an image, not an interpretation. Source ${evidenceId}.` };
}

// ─── regional cross-section from published surfaces ───────────────────────
export interface RegionalProfileInput { from: { lat: number; lng: number }; to: { lat: number; lng: number }; surfaces: { layer: string; formation: string; basin: string; points: { km: number; subseaFt: number | null; status: string }[] }[] }
/** Published structure surfaces sampled along a line, drawn as read from the maps: solid where interpolated, dashed where extrapolated. */
export function regionalProfile(g: RegionalProfileInput, evidenceId: string, subjectKm: number | null, id: string): Panel {
  const title = "Regional profile from published structure maps";
  const surfaces = g.surfaces.filter(s => s.points.filter(p => p.subseaFt !== null).length > 1);
  if (!surfaces.length) return unavailable(id, title, `No published surface has two or more values along the line. Source ${evidenceId}.`);
  const W = 700, H = 400, L = 70, R = 120, T = 30, B = 44;
  const km = surfaces.flatMap(s => s.points.map(p => p.km)), k1 = Math.max(...km), zs = surfaces.flatMap(s => s.points.map(p => p.subseaFt).filter((z): z is number => z !== null));
  const pad = Math.max(50, (Math.max(...zs) - Math.min(...zs)) * 0.08), hi = Math.max(...zs) + pad, lo = Math.min(...zs) - pad;
  const X = (k: number) => L + (k / (k1 || 1)) * (W - L - R), Y = (z: number) => T + ((hi - z) / (hi - lo)) * (H - T - B);
  const shapes: Shape[] = [];
  for (const v of ticks(lo, hi, 7)) shapes.push({ t: "line", x1: L, y1: Y(v), x2: W - R, y2: Y(v), stroke: GRID, sw: 0.6 }, { t: "text", x: L - 6, y: Y(v) + 3, s: fmt(v), size: 8.5, fill: MUTED, anchor: "end" });
  for (const v of ticks(0, k1, 8)) shapes.push({ t: "text", x: X(v), y: H - B + 14, s: String(v), size: 8.5, fill: MUTED, anchor: "middle" });
  shapes.push({ t: "text", x: 14, y: (T + H - B) / 2, s: "Subsea (ft)", size: 9, fill: MUTED, anchor: "middle", rotate: -90 }, { t: "text", x: (L + W - R) / 2, y: H - 8, s: "Distance along the line (km)", size: 9, fill: MUTED, anchor: "middle" });
  const colors = formationColors(surfaces.map(s => s.formation)), labelY: number[] = [];
  for (const s of surfaces) {
    const color = colors.get(formationKey(s.formation)) ?? MUTED, stroke = color === FAINT ? MUTED : color;
    for (let k = 0; k + 1 < s.points.length; k++) {
      const a = s.points[k], b = s.points[k + 1];
      if (a.subseaFt === null || b.subseaFt === null) continue;
      shapes.push({ t: "line", x1: X(a.km), y1: Y(a.subseaFt), x2: X(b.km), y2: Y(b.subseaFt), stroke, sw: 1.8, dash: a.status === "extrapolated" || b.status === "extrapolated" ? "5 3" : undefined });
    }
    const last = [...s.points].reverse().find(p => p.subseaFt !== null)!;
    let ly = Y(last.subseaFt!) + 3; while (labelY.some(v => Math.abs(v - ly) < 11)) ly += 11; labelY.push(ly);
    shapes.push({ t: "text", x: X(last.km) + 6, y: ly, s: `${s.formation} top`, size: 8.5, fill: INK });
  }
  if (subjectKm !== null) shapes.push({ t: "line", x1: X(subjectKm), y1: T, x2: X(subjectKm), y2: H - B, stroke: TEAL, sw: 1.2, dash: "3 3" }, { t: "text", x: X(subjectKm), y: T - 8, s: "Subject", size: 9, fill: TEAL, anchor: "middle", bold: true });
  const ve = ((k1 * 3280.84) / (W - L - R)) / ((hi - lo) / (H - T - B));
  return { kind: "figure", id, title, w: W, h: H, shapes,
    legend: [...surfaces.map(s => ({ label: `${s.formation} (${s.basin})`, color: colors.get(formationKey(s.formation)) ?? MUTED, shape: "line" as const })), { label: "Extrapolated beyond the last contour", color: MUTED, shape: "dash" }],
    caption: `Published structure surfaces sampled along the line from ${g.from.lat.toFixed(4)}, ${g.from.lng.toFixed(4)} to ${g.to.lat.toFixed(4)}, ${g.to.lng.toFixed(4)} (${Math.round(k1 * 10) / 10} km), drawn as read from the maps and not refitted; dashed where a value lies beyond the last published contour. Vertical exaggeration about ${fmt(ve)}×. Regional estimates from published maps, not well data; a filed top outranks them. Source ${evidenceId}.` };
}

// ─── generic series chart (forecasts, field production) ───────────────────
/** One or more series that share a unit, drawn exactly as the evidence lists them. */
export function seriesChart(id: string, title: string, series: { name: string; unit: string; points: [string, number][] }[], caption: string, bars = false): Panel {
  const s = series.filter(x => x.points.length);
  if (!s.length) return unavailable(id, title, "The evidence lists no values to draw.");
  const unit = s[0].unit, use = s.filter(x => x.unit === unit);
  const labels = [...new Set(use.flatMap(x => x.points.map(p => p[0])))];
  if (labels.every(l => /^\d{4}(-\d{2})?(-\d{2})?$/.test(l))) labels.sort();
  const idx = new Map(labels.map((l, k) => [l, k])), vals = use.flatMap(x => x.points.map(p => p[1]));
  const W = 700, H = 340, L = 72, R = 14, T = 20, B = 44;
  const lo = Math.min(0, ...vals), hi = Math.max(...vals, lo + 1);
  const n = labels.length, step = (W - L - R) / Math.max(1, bars ? n : n - 1);
  const X = (k: number) => (bars ? L + step * (k + 0.5) : L + k * step), Y = (v: number) => T + ((hi - v) / (hi - lo)) * (H - T - B);
  const shapes: Shape[] = [];
  for (const v of ticks(lo, hi, 5)) shapes.push({ t: "line", x1: L, y1: Y(v), x2: W - R, y2: Y(v), stroke: GRID, sw: 0.6 }, { t: "text", x: L - 6, y: Y(v) + 3, s: fmt(v), size: 8.5, fill: MUTED, anchor: "end" });
  const every = Math.max(1, Math.ceil(n / 10));
  labels.forEach((l, k) => { if (k % every === 0) shapes.push({ t: "text", x: X(k), y: H - B + 14, s: l, size: 8, fill: MUTED, anchor: "middle" }); });
  const palette = [OIL, TEAL, "#8E6D2F", WATER, MUTED];
  use.forEach((x, j) => {
    const color = palette[j % palette.length];
    if (bars && use.length === 1) for (const [l, v] of x.points) { const k = idx.get(l)!; shapes.push({ t: "rect", x: X(k) - Math.min(14, step * 0.35), y: Math.min(Y(v), Y(0)), w: Math.min(28, step * 0.7), h: Math.abs(Y(0) - Y(v)), fill: color }); }
    else shapes.push({ t: "poly", pts: x.points.map(([l, v]) => [X(idx.get(l)!), Y(v)] as [number, number]), stroke: color, sw: 1.4 });
  });
  if (lo < 0) shapes.push({ t: "line", x1: L, y1: Y(0), x2: W - R, y2: Y(0), stroke: MUTED, sw: 0.8 });
  shapes.push({ t: "text", x: 14, y: (T + H - B) / 2, s: unit, size: 9, fill: MUTED, anchor: "middle", rotate: -90 });
  const dropped = s.filter(x => x.unit !== unit).map(x => x.name);
  return { kind: "figure", id, title, w: W, h: H, shapes, legend: use.map((x, j) => ({ label: x.name, color: palette[j % palette.length], shape: bars && use.length === 1 ? "bar" as const : "line" as const })),
    caption: `${caption}${dropped.length ? ` Not drawn on this axis (different unit): ${dropped.join(", ")}.` : ""}` };
}

// ─── charts ───────────────────────────────────────────────────────────────
export function offsetTestsChart(rows: { api10: string; distanceMiles: number | null; oil: number | null; water: number | null }[], sourceIds: string[]): Panel {
  const title = "Offset initial-potential tests";
  const r = rows.filter(x => x.oil !== null || x.water !== null).slice(0, 16);
  if (r.length < 2) return unavailable("tests", title, "Fewer than two offset completion filings carry initial-potential test rates.");
  const W = 700, H = 360, L = 56, B = 64, T = 20, max = Math.max(...r.map(x => Math.max(x.oil ?? 0, x.water ?? 0)), 1), step = (W - L - 16) / r.length, bw = Math.min(18, step / 2.6);
  const Y = (v: number) => H - B - (v / max) * (H - B - T), shapes: Shape[] = [];
  for (const v of ticks(0, max, 5)) shapes.push({ t: "line", x1: L, y1: Y(v), x2: W - 10, y2: Y(v), stroke: GRID, sw: 0.6 }, { t: "text", x: L - 6, y: Y(v) + 3, s: fmt(v), size: 8.5, fill: MUTED, anchor: "end" });
  r.forEach((x, k) => {
    const cx = L + step * (k + 0.5);
    if (x.oil !== null) shapes.push({ t: "rect", x: cx - bw - 1, y: Y(x.oil), w: bw, h: H - B - Y(x.oil), fill: OIL });
    if (x.water !== null) shapes.push({ t: "rect", x: cx + 1, y: Y(x.water), w: bw, h: H - B - Y(x.water), fill: WATER });
    shapes.push({ t: "text", x: cx, y: H - B + 14, s: short(x.api10), size: 8, fill: INK, anchor: "middle" }, { t: "text", x: cx, y: H - B + 26, s: x.distanceMiles !== null ? `${x.distanceMiles.toFixed(2)} mi` : "", size: 7.5, fill: MUTED, anchor: "middle" });
  });
  shapes.push({ t: "text", x: 14, y: (T + H - B) / 2, s: "bbl/d", size: 9, fill: MUTED, anchor: "middle", rotate: -90 });
  return { kind: "figure", id: "tests", title, w: W, h: H, shapes, legend: [{ label: "Oil (bbl/d)", color: OIL, shape: "bar" }, { label: "Water (bbl/d)", color: WATER, shape: "bar" }],
    caption: `Initial-potential tests as filed on each offset's completion report, nearest first. Tests were taken at different dates and most are commingled across several formations. Sources: ${sourceIds.join(", ")}.` };
}

export function productionChart(leases: { id: string; evidence: string; monthly: { month: string; oilBbl: number | null }[]; decline?: { qi: number; di: number; b: number; from: string; to: string; evidence: string } | null }[], failures: string[]): Panel {
  const title = "Historical lease production and decline";
  const data = leases.filter(l => l.monthly.some(m => (m.oilBbl ?? 0) > 0));
  if (!data.length) return unavailable("production", title, failures.length ? `TRRC's Production Data Query could not be read for ${failures.join(", ")}, so no production history is shown. This is a source failure, not evidence of no production.` : "No lease production history was retrieved for the subject's or offsets' leases.");
  const W = 700, H = 360, L = 64, B = 40, T = 20, R = 14;
  const months = [...new Set(data.flatMap(l => l.monthly.map(m => m.month)))].sort(), idx = new Map(months.map((m, k) => [m, k]));
  const max = Math.max(...data.flatMap(l => l.monthly.map(m => m.oilBbl ?? 0)), 1), X = (k: number) => L + (k / Math.max(1, months.length - 1)) * (W - L - R), Y = (v: number) => H - B - (v / max) * (H - B - T);
  const palette = [OIL, "#6D8F2E", "#8E6D2F", TEAL, "#5B6B7A"], shapes: Shape[] = [];
  for (const v of ticks(0, max, 5)) shapes.push({ t: "line", x1: L, y1: Y(v), x2: W - R, y2: Y(v), stroke: GRID, sw: 0.6 }, { t: "text", x: L - 6, y: Y(v) + 3, s: fmt(v), size: 8.5, fill: MUTED, anchor: "end" });
  for (const yr of [...new Set(months.map(m => m.slice(0, 4)))].filter((_, k, a) => a.length < 12 || k % 2 === 0)) { const k = idx.get(`${yr}-01`) ?? idx.get(months.find(m => m.startsWith(yr))!)!; shapes.push({ t: "text", x: X(k), y: H - B + 14, s: yr, size: 8, fill: MUTED, anchor: "middle" }); }
  data.forEach((l, n) => {
    const pts = l.monthly.filter(m => m.oilBbl !== null).map(m => [X(idx.get(m.month)!), Y(m.oilBbl!)] as [number, number]);
    shapes.push({ t: "poly", pts, stroke: palette[n % palette.length], sw: 1.3 });
    if (l.decline) { const d = l.decline, start = idx.get(d.from) ?? 0, end = idx.get(d.to) ?? months.length - 1, curve: [number, number][] = []; for (let k = start; k <= end; k++) { const t = k - start, q = d.b === 0 ? d.qi * Math.exp(-d.di * t) : d.qi / (1 + d.b * d.di * t) ** (1 / d.b); curve.push([X(k), Y(q)]); } shapes.push({ t: "poly", pts: curve, stroke: INK, sw: 1.4, dash: "5 3" }); }
  });
  shapes.push({ t: "text", x: 14, y: (T + H - B) / 2, s: "Oil (bbl/month)", size: 9, fill: MUTED, anchor: "middle", rotate: -90 });
  return { kind: "figure", id: "production", title, w: W, h: H, shapes, legend: [...data.map((l, n) => ({ label: `Lease ${l.id}`, color: palette[n % palette.length], shape: "line" as const })), ...(data.some(l => l.decline) ? [{ label: "Fitted Arps decline", color: INK, shape: "dash" as const }] : [])],
    caption: `Monthly lease oil from TRRC's Production Data Query (online from 1993; lease-level, never allocated to wells). ${data.some(l => l.decline) ? "Dashed: MineralFlow's Arps fit over its fitted window; a technical trend, not reserves. " : ""}${failures.length ? `Not shown because TRRC could not be read: ${failures.join(", ")}. ` : ""}Sources: ${data.map(l => [l.evidence, l.decline?.evidence].filter(Boolean).join(", ")).join("; ")}.` };
}
