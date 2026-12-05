/**
 * The Geological Investigation Report as a PDF, on the same @react-pdf stack and
 * fonts as MineralFlow's other reports. Figures are the same shape lists the
 * website draws (figures.ts), rendered as native PDF vector graphics.
 */
import React from "react";
import path from "node:path";
import { Circle, Document, Font, Line, Link, Page, Polygon, Polyline, Rect, StyleSheet, Svg, Text, View, renderToBuffer } from "@react-pdf/renderer";
import type { Panel, Shape } from "./figures";
import { SECTION_GROUPS, sectionNumber, type ReportModel, type SectionKey } from "./model";
import { fmtNum, sentence as humanQuantity, STATUS_LABEL, type EngineeringItem, type PetroInterval } from "./science";

const e = React.createElement;
const FONT_DIR = path.join(process.cwd(), "lib", "trrc", "gold", "fonts");
Font.register({ family: "MFReport", fonts: [{ src: path.join(FONT_DIR, "NimbusSans-Regular.otf"), fontWeight: 400 }, { src: path.join(FONT_DIR, "NimbusSans-Bold.otf"), fontWeight: 700 }] });
Font.registerHyphenationCallback(w => [w]);

const c = { ink: "#142D3E", muted: "#5B6B7A", faint: "#9AA8B4", line: "#DCE3E8", paper: "#F4F7F8", teal: "#087F7A", tealDim: "#E3F1EF", amber: "#9A6408", amberDim: "#FBF1DE", red: "#A3271E", redDim: "#F8E4E2", green: "#2E6B34", greenDim: "#E5F0E6" };
const REC_STYLE: Record<string, [string, string]> = { pursue: [c.green, c.greenDim], investigate_further: [c.amber, c.amberDim], reject: [c.red, c.redDim], not_applicable: [c.ink, c.paper] };
const STANDING: [string, string, string][] = [["established", "Confirmed by evidence", c.green], ["interpretation", "Interpretations", c.teal], ["hypothesis", "Untested hypotheses", c.amber]];
const s = StyleSheet.create({
  page: { paddingTop: 46, paddingBottom: 52, paddingHorizontal: 40, fontFamily: "MFReport", fontSize: 9, color: c.ink, lineHeight: 1.45 },
  running: { position: "absolute", top: 18, left: 40, right: 40, flexDirection: "row", justifyContent: "space-between", fontSize: 7, color: c.muted, borderBottomWidth: 0.6, borderColor: c.line, paddingBottom: 5 },
  footer: { position: "absolute", bottom: 22, left: 40, right: 40, flexDirection: "row", justifyContent: "space-between", fontSize: 7, color: c.muted },
  h1: { fontSize: 15, fontWeight: 700, marginBottom: 8, marginTop: 4 },
  num: { fontSize: 8, color: c.teal, letterSpacing: 1.5, marginBottom: 2 },
  h3: { fontSize: 10, fontWeight: 700, marginTop: 10, marginBottom: 4 },
  p: { fontSize: 9, marginBottom: 5 },
  small: { fontSize: 7.5, color: c.muted, lineHeight: 1.35 },
  ref: { fontSize: 7, color: c.teal },
  box: { backgroundColor: c.paper, padding: 9, marginBottom: 8 },
  tr: { flexDirection: "row", borderBottomWidth: 0.6, borderColor: c.line, paddingVertical: 4 },
  th: { fontSize: 7, color: c.muted, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.4 },
  td: { fontSize: 8, paddingRight: 6 },
  metric: { width: "24%", borderWidth: 0.6, borderColor: c.line, padding: 7, marginRight: "1%" },
  unavailable: { backgroundColor: c.amberDim, padding: 10, marginVertical: 6 },
});
const fmtApi = (a: string) => a.replace(/^42(\d{3})(\d{5})$/, "42-$1-$2");
const date = (iso: string) => new Date(iso).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });

function shape(x: Shape, k: number) {
  switch (x.t) {
    case "rect": return e(Rect, { key: k, x: x.x, y: x.y, width: x.w, height: x.h, fill: x.fill ?? "none", stroke: x.stroke, strokeWidth: x.sw ?? (x.stroke ? 1 : 0), strokeDasharray: x.dash, fillOpacity: x.opacity });
    case "line": return e(Line, { key: k, x1: x.x1, y1: x.y1, x2: x.x2, y2: x.y2, stroke: x.stroke, strokeWidth: x.sw ?? 1, strokeDasharray: x.dash });
    case "poly": return e(x.closed ? Polygon : Polyline, { key: k, points: x.pts.map(p => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" "), fill: x.fill ?? "none", stroke: x.stroke, strokeWidth: x.sw ?? 1, strokeDasharray: x.dash });
    case "circle": return e(Circle, { key: k, cx: x.cx, cy: x.cy, r: x.r, fill: x.fill ?? "none", stroke: x.stroke, strokeWidth: x.sw ?? 1 });
    case "text": return e(Text, { key: k, x: x.x, y: x.y, fill: x.fill ?? c.ink, textAnchor: x.anchor ?? "start", transform: x.rotate ? `rotate(${x.rotate} ${x.x} ${x.y})` : undefined, style: { fontSize: x.size ?? 9, fontFamily: "MFReport", fontWeight: x.bold ? 700 : 400 } } as never, x.s);
  }
}
function panel(p: Panel, width = 515) {
  if (p.kind === "unavailable") return e(View, { style: s.unavailable, wrap: false }, e(Text, { style: { fontSize: 9, fontWeight: 700, color: c.amber, marginBottom: 3 } }, `${p.title} · unavailable`), e(Text, { style: s.small }, p.reason));
  const h = (p.h * width) / p.w;
  return e(View, { wrap: false, style: { marginVertical: 6 } },
    e(Text, { style: { fontSize: 9.5, fontWeight: 700, marginBottom: 4 } }, p.title),
    e(Svg, { width, height: h, viewBox: `0 0 ${p.w} ${p.h}` }, ...p.shapes.map(shape)),
    p.legend?.length ? e(View, { style: { flexDirection: "row", flexWrap: "wrap", marginTop: 4 } }, ...p.legend.map((l, k) => e(View, { key: k, style: { flexDirection: "row", alignItems: "center", marginRight: 10, marginBottom: 2 } },
      e(View, { style: { width: l.shape === "dot" ? 7 : 12, height: l.shape === "line" || l.shape === "dash" ? 2 : 7, borderRadius: l.shape === "dot" ? 4 : 0, backgroundColor: l.color, marginRight: 4 } }), e(Text, { style: { fontSize: 7, color: c.muted } }, l.label)))) : null,
    e(Text, { style: [s.small, { marginTop: 3 }] }, p.caption));
}
/** A numbered section whose content flows across pages as page-level children. */
const section = (n: string, title: string, ...children: React.ReactNode[]): React.ReactNode[] => [e(View, { key: `h${n}`, wrap: false, minPresenceAhead: 120 } as never, e(Text, { style: s.num }, n), e(Text, { style: s.h1 }, title)), ...keyed(n, children)];
/** A section that opens with a figure: the heading and the figure stay on one page. */
const figureSection = (n: string, title: string, first: Panel, ...rest: React.ReactNode[]): React.ReactNode[] => [e(View, { key: `h${n}`, wrap: false }, e(Text, { style: s.num }, n), e(Text, { style: s.h1 }, title), panel(first)), ...keyed(n, rest)];
const keyed = (n: string, children: React.ReactNode[]) => children.flat().filter(Boolean).map((c2, k) => React.isValidElement(c2) ? React.cloneElement(c2, { key: `${n}-${k}` }) : c2);
const table = (cols: { label: string; w: string }[], rows: string[][]) => e(View, { style: { marginVertical: 4 } }, e(View, { style: s.tr }, ...cols.map((col, k) => e(Text, { key: k, style: [s.th, { width: col.w }] }, col.label))), ...rows.map((r, i) => e(View, { key: i, style: s.tr, wrap: false }, ...r.map((v, k) => e(Text, { key: k, style: [s.td, { width: cols[k].w }] }, v)))));

/**
 * Front matter another report places around the investigation report (the opportunity report, report/opportunity-pdf.ts):
 * its own cover and pages before the numbered sections, and its own running header. Absent, the report is unchanged.
 */
export interface ReportFrontMatter { cover: React.ReactElement; before: React.ReactElement[]; running: string; documentTitle: string; partTitle?: string }

function Report({ m, front }: { m: ReportModel; front?: ReportFrontMatter }) {
  const running = e(View, { style: s.running, fixed: true }, e(Text, {}, front?.running ?? "MINERALFLOW AI · GEOLOGICAL INVESTIGATION REPORT"), e(Text, {}, m.title));
  const footer = e(View, { style: s.footer, fixed: true }, e(Text, {}, `Investigation ${m.id.slice(0, 8)} · Geological screening, not a reserves report · Professional review required`), e(Text, {}, " "));
  const [recColor, recBg] = REC_STYLE[m.recommendation?.code ?? "not_applicable"] ?? REC_STYLE.not_applicable;
  const f = m.finding;
  const cover = e(Page, { size: "LETTER", style: { fontFamily: "MFReport", color: c.ink } },
    e(View, { style: { backgroundColor: c.ink, paddingHorizontal: 48, paddingTop: 64, paddingBottom: 40, height: 380 } },
      e(Text, { style: { fontSize: 9, color: "#9FC7C4", letterSpacing: 3 } }, "MINERALFLOW AI"),
      e(Text, { style: { fontSize: 11, color: "#C9D6DE", marginTop: 70, letterSpacing: 1.5 } }, "GEOLOGICAL INVESTIGATION REPORT"),
      e(Text, { style: { fontSize: 30, color: "#FFFFFF", fontWeight: 700, marginTop: 10, lineHeight: 1.15 } }, m.title),
      e(Text, { style: { fontSize: 11, color: "#C9D6DE", marginTop: 10 } }, m.subtitle)),
    e(View, { style: { paddingHorizontal: 48, paddingTop: 28 } },
      m.recommendation ? e(View, { style: { backgroundColor: recBg, borderLeftWidth: 0, padding: 14, marginBottom: 18 } }, e(Text, { style: { fontSize: 8, color: recColor, letterSpacing: 1.5 } }, "RECOMMENDATION"), e(Text, { style: { fontSize: 18, fontWeight: 700, color: recColor, marginTop: 4 } }, m.recommendation.label)) : null,
      e(View, { style: { flexDirection: "row", marginBottom: 18 } }, ...m.metrics.slice(1).map((x, k) => e(View, { key: k, style: { marginRight: 28 } }, e(Text, { style: { fontSize: 7.5, color: c.muted } }, x.label.toUpperCase()), e(Text, { style: { fontSize: 15, fontWeight: 700, marginTop: 2 } }, x.value), x.note ? e(Text, { style: { fontSize: 7, color: c.muted } }, x.note) : null))),
      e(Text, { style: { fontSize: 8.5, color: c.muted } }, `Prepared ${date(m.preparedAt)} · Investigation ${m.id}`),
      e(Text, { style: [s.small, { marginTop: 70 }] }, m.provenance)));

  const claimsBy = (st: string) => (f?.claims ?? []).map((cl, i) => ({ cl, n: i + 1 })).filter(x => (x.cl.standing ?? "established") === st);
  const N = (k: SectionKey) => sectionNumber(m, k), TITLE = (k: SectionKey) => m.sections.find(x => x.key === k)?.title ?? k;
  const sec = (k: SectionKey, ...children: React.ReactNode[]) => section(N(k), TITLE(k), ...children);
  const figSec = (k: SectionKey, first: Panel, ...rest: React.ReactNode[]) => figureSection(N(k), TITLE(k), first, ...rest);
  const note = (title: string, reason: string) => panel({ kind: "unavailable", id: title, title, reason });
  const bullets = (list: string[], key: string) => list.map((l, k) => e(Text, { key: `${key}${k}`, style: s.p }, `• ${l}`));
  const h3 = (t: string, color?: string) => e(Text, { style: color ? [s.h3, { color }] : s.h3 }, t);
  const engCard = (x: EngineeringItem) => e(View, { key: x.ref, style: [s.box, { borderLeftWidth: 2, borderColor: x.status === "stopped" ? c.amber : c.teal }] },
    e(View, { wrap: false },
      e(Text, { style: { fontSize: 9.5, fontWeight: 700 } }, x.title),
      e(Text, { style: [s.small, { marginBottom: 3 }] }, `${x.classificationLabel} · ${x.groupLabel} · ${x.subject} · ${x.status === "stopped" ? "stopped" : "calculated"} · source ${x.ref}`),
      x.result ? e(Text, { style: [s.p, { fontWeight: 700 }] }, `${humanQuantity(x.quantity)}: ${x.result}`) : e(Text, { style: [s.p, { color: c.amber }] }, `${humanQuantity(x.quantity)} not calculated: ${x.stop?.reason ?? "no reason recorded"}`),
      e(Text, { style: s.p }, `Equation: ${x.equation}${x.method ? ` · Method: ${x.method}` : ""}`)),
    x.inputs.length ? table([{ label: "Input", w: "24%" }, { label: "Symbol", w: "9%" }, { label: "Value", w: "17%" }, { label: "Source", w: "50%" }], x.inputs.map(i => [i.name, i.symbol, i.value, [i.source, i.basis].filter(Boolean).join(" · ")])) : null,
    x.stop && (x.stop.missing.length || x.stop.invalid.length) ? e(Text, { style: s.p }, [x.stop.missing.length ? `Missing: ${x.stop.missing.join("; ")}.` : "", x.stop.invalid.length ? `Invalid: ${x.stop.invalid.join("; ")}.` : ""].filter(Boolean).join(" ")) : null,
    x.assumptions.length ? table([{ label: "Assumption", w: "24%" }, { label: "Value", w: "16%" }, { label: "Basis", w: "16%" }, { label: "Source", w: "44%" }], x.assumptions.map(a => [a.name, a.value, a.basis, `${a.source}${a.ref ? ` [${a.ref}]` : ""}`])) : null,
    x.table ? table(x.table.columns.map(col => ({ label: col, w: `${Math.floor(100 / x.table!.columns.length)}%` })), x.table.rows) : null,
    ...(m.panels.series[x.ref] ?? []).map(p => panel(p)),
    x.applicability.length ? e(Text, { style: s.small }, `Limits of use: ${x.applicability.join(" ")}`) : null,
    x.flags.length ? e(Text, { style: s.small }, `Flags: ${x.flags.join(" ")}`) : null);
  const cards = (k: keyof typeof SECTION_GROUPS) => m.engineering.filter(x => SECTION_GROUPS[k].includes(x.group)).map(engCard);
  const petroBlock = (p: PetroInterval) => e(View, { key: p.ref, style: { marginBottom: 8 } },
    e(View, { wrap: false, minPresenceAhead: 80 } as never, h3(`${p.title} · ${p.well}${p.digitized ? " · digitized curves" : ""}`), e(Text, { style: s.small }, `Log ${p.logId}; gross ${fmtNum(p.grossFt)} ft; ${p.samples}. Source ${p.ref}.`)),
    p.models.length ? table([{ label: "Model", w: "30%" }, { label: "Used", w: "70%" }], p.models.map(x => [x.label, x.value])) : e(Text, { style: s.small }, "The evaluation does not state its models."),
    p.parameters.length ? table([{ label: "Parameter", w: "28%" }, { label: "Value", w: "16%" }, { label: "Source", w: "48%" }, { label: "Evidence", w: "8%" }], p.parameters.map(x => [x.name, x.value, x.source, x.ref])) : null,
    p.stats.length ? table([{ label: "Property", w: "32%" }, { label: "Mean", w: "17%" }, { label: "P10", w: "17%" }, { label: "P50", w: "17%" }, { label: "P90", w: "17%" }], p.stats.map(x => [x.property, x.mean, x.p10, x.p50, x.p90])) : null,
    e(Text, { style: s.p }, `Lithology: ${p.lithology ?? "not identified"}. Net reservoir: ${p.netReservoir}. Net pay: ${p.netPay}`),
    p.flags.length ? e(Text, { style: s.small }, `Flags: ${p.flags.join(" ")}`) : null,
    e(Text, { style: s.small }, `Validation: ${p.validation}`));
  const A = m.assessment;
  const part = front?.partTitle ? [e(View, { key: "part", style: { marginBottom: 14, borderBottomWidth: 0.8, borderColor: c.ink, paddingBottom: 6 } }, e(Text, { style: { fontSize: 8, color: c.teal, letterSpacing: 1.5 } }, "PART II"), e(Text, { style: { fontSize: 13, fontWeight: 700 } }, front.partTitle))] : [];
  const body = e(Page, { size: "LETTER", style: s.page, wrap: true }, running, footer, ...part, ...([
    sec("executive",
      m.recommendation ? e(View, { style: [s.box, { backgroundColor: recBg }] }, e(Text, { style: { fontSize: 11, fontWeight: 700, color: recColor } }, m.recommendation.label), e(Text, { style: [s.p, { marginTop: 4 }] }, m.recommendation.reasoning)) : e(Text, { style: s.p }, "No recommendation was accepted."),
      f ? e(Text, { style: [s.p, { fontSize: 10 }] }, f.finding) : e(Text, { style: s.p }, "The investigation did not reach an accepted finding."),
      e(View, { style: [s.box, { backgroundColor: A.partial ? c.amberDim : c.greenDim }], wrap: false }, e(Text, { style: { fontSize: 10, fontWeight: 700, color: A.partial ? c.amber : c.green } }, `${A.label} · ${A.completed} of ${A.total} components`), e(Text, { style: [s.p, { marginTop: 3 }] }, A.statement)),
      table([{ label: "Assessment component", w: "27%" }, { label: "Status", w: "13%" }, { label: "Basis in the evidence", w: "45%" }, { label: "Evidence", w: "15%" }], A.components.map(x => [x.name, STATUS_LABEL[x.status], x.detail, x.refs.slice(0, 4).join(", ") + (x.refs.length > 4 ? " …" : "")])),
      A.declared.length ? e(Text, { style: s.small }, `Components as the conclusion declares them: ${A.declared.map(x => `${x.name} (${x.status}${x.note ? `: ${x.note}` : ""})`).join("; ")}.`) : null,
      e(View, { style: { flexDirection: "row", marginTop: 6 } }, ...m.metrics.map((x, k) => e(View, { key: k, style: s.metric }, e(Text, { style: { fontSize: 7, color: c.muted } }, x.label), e(Text, { style: { fontSize: 12, fontWeight: 700 } }, x.value), x.note ? e(Text, { style: { fontSize: 6.5, color: c.muted } }, x.note) : null)))),
    m.subject ? sec("subject", table([{ label: "Item", w: "28%" }, { label: "Record", w: "62%" }, { label: "Source", w: "10%" }], m.subject.rows.map(r => [r.label, r.value, r.ref ?? ""])), panel(m.panels.location)) : figSec("subject", m.panels.location),
    (() => { const g = m.regional;
      if (!g) return sec("setting", note("Geological setting", "No published regional surface or setting record was retrieved for this location, so the regional setting (sub-basin, mapped surfaces, faults) is not described."));
      return sec("setting", ...(g.setting ? [e(Text, { style: s.p }, g.setting)] : []), h3("Published regional surfaces at the subject"),
        table([{ label: "Formation (map)", w: "20%" }, { label: "Mapped top", w: "15%" }, { label: "Est. depth", w: "11%" }, { label: "Filed top", w: "14%" }, { label: "Map − filed", w: "10%" }, { label: "Map error", w: "18%" }, { label: "Published", w: "12%" }],
          g.rows.map(x => [`${x.formation} (${x.basin})${x.thicknessFt !== null ? ` · ${x.thicknessFt} ft thick` : ""}`, x.mappedTopSubseaFt !== null ? `${x.mappedTopSubseaFt} ft subsea, ${x.status}` : "—", x.depthBelowGroundFt !== null ? `${x.depthBelowGroundFt} ft` : "—",
            x.filedTvdFt !== null ? `${Math.round(x.filedTvdFt)} ft TVD${x.filedMember ? ` (${x.filedMember.label})` : x.match === "interpretive" ? " (name by usage)" : ""}` : "—", x.differenceFt !== null ? `${x.differenceFt > 0 ? "+" : ""}${x.differenceFt} ft` : "—", x.validated, `${x.published} · ${x.ref}`])),
        ...g.rows.filter(x => x.filedMember).map((x, k) => e(Text, { key: `member-${k}`, style: s.small }, `${x.formation}: ${x.filedMember!.note}`)),
        e(Text, { style: s.small }, "Read from published contour maps at the subject's surface location. Interpolated values lie between two published contours; extrapolated values lie beyond the last contour. Depth is the USGS ground elevation minus the mapped top; drilling depths are measured from the rig floor, normally 15–35 ft higher. Regional estimates, not measurements at the well; a filed top outranks them."),
        ...(g.checks.length ? [h3("Consistency between published maps"), ...bullets(g.checks, "c")] : [])); })(),
    figSec("strat", m.panels.strat),
    (() => { const maps: Panel[] = m.panels.structures.length ? m.panels.structures : [{ kind: "unavailable", id: "structure", title: "Structure map from filed tops", reason: "No formation had filed tops in three or more located wells, so no surface was fitted." }];
      const structCalcs = m.calculations.filter(x => x.title.startsWith("Structure"));
      return figSec("structure", maps[0], ...maps.slice(1).map(p => panel(p)), ...structCalcs.map((x, k) => e(View, { key: `sc${k}`, style: s.box, wrap: false }, e(Text, { style: { fontSize: 9, fontWeight: 700 } }, x.title), ...x.lines.map((l, i) => e(Text, { key: i, style: s.p }, l)), e(Text, { style: s.ref }, `Source ${x.ref}`))),
        ...(m.panels.regional.length ? [h3("Published regional structure contours"), ...m.panels.regional.map(p => panel(p))] : [note("Published regional structure contours", "No published structure map with contours near the subject was retrieved.")])); })(),
    figSec("xsec", m.panels.xsec, ...(m.panels.regionalProfiles.length ? m.panels.regionalProfiles.map(p => panel(p)) : [note("Regional profile from published maps", "No regional cross-section was sampled from published structure maps for this investigation.")])),
    figSec("completions", m.panels.completions, panel(m.panels.tests)),
    figSec("logs", m.panels.logs[0], ...m.panels.logs.slice(1).map(p => panel(p)),
      ...(m.digitized.length ? [h3("Digitized scanned logs"), table([{ label: "Scan", w: "14%" }, { label: "Curves", w: "26%" }, { label: "Depth calibration", w: "24%" }, { label: "Conf.", w: "6%" }, { label: "Usable", w: "8%" }, { label: "QC", w: "22%" }], m.digitized.map(x => [`${x.scan} [${x.ref}]`, x.curves, x.calibration, x.confidence, x.usable ? "Yes" : "No", x.qc])), ...m.panels.digitized.map(p => panel(p))] : []),
      e(Text, { style: s.small }, m.logs.lines.join(" "))),
    sec("formations",
      m.formations.length ? table([{ label: "Formation", w: "17%" }, { label: "At the subject", w: "20%" }, { label: "Offset tops (ft)", w: "13%" }, { label: "Offset wells", w: "15%" }, { label: "Structure", w: "18%" }, { label: "Assessment", w: "17%" }],
        m.formations.map(r => [r.name, `${r.subjectStatus}${r.subjectDepthFt ? ` · ${Math.round(r.subjectDepthFt).toLocaleString()} ft${r.subjectDepthBasis && r.subjectDepthBasis !== "filed" ? " (composite)" : ""}` : ""}`, r.offsetDepthFt ? `${Math.round(r.offsetDepthFt[0]).toLocaleString()}–${Math.round(r.offsetDepthFt[1]).toLocaleString()}` : "—", `${r.offsetsPerforated} perforated · ${r.offsetsOilOnTest} oil on test · ${r.offsetsIsolatedOil} isolated`, r.structure ?? "—", [r.target, ...r.claims.map(x => `claim ${x.n} (${x.standing})`)].filter(Boolean).join("; ") || "—"])) : e(Text, { style: s.p }, "No formation tops were retrieved."),
      e(Text, { style: s.small }, "Offset wells: offsets that perforated the formation, those whose initial test recovered oil, and those whose test isolated this formation. Commingled tests cannot be assigned to one formation."),
      h3("Bypassed pay and undeveloped intervals"),
      ...(m.targets.length ? m.targets.map((t, k) => e(View, { key: `t${k}`, style: { marginBottom: 4 }, wrap: false }, e(Text, { style: [s.p, { fontWeight: 700 }] }, t.label), e(Text, { style: s.p }, t.items.length ? t.items.join("; ") + "." : "None identified."), e(Text, { style: s.small }, t.note))) : [e(Text, { style: s.p }, "No interval inventory was made for a subject well.")]),
      ...claimsBy("hypothesis").map(x => e(Text, { key: `hy${x.n}`, style: [s.p, { color: c.amber }] }, `Hypothesis (claim ${x.n}): ${x.cl.statement}`))),
    sec("petro", ...(m.petro.length ? [e(Text, { style: s.small }, "Log-derived estimates for the evaluated wells, not core measurements. Every parameter is listed with its source; none is assumed."), ...m.petro.map(petroBlock)]
      : [note("Petrophysical interpretation", "No log interval was evaluated: no digital log was attached, and no scanned log was digitized with usable curves. Porosity, saturation, shale volume, lithology and net pay are therefore not stated.")])),
    sec("hc", ...(m.hcIntervals.length ? [table([{ label: "Formation", w: "13%" }, { label: "Well", w: "12%" }, { label: "Interval (ft)", w: "13%" }, { label: "Thick (ft)", w: "8%" }, { label: "Mean φ", w: "8%" }, { label: "Mean Sw", w: "9%" }, { label: "Fluid evidence", w: "31%" }, { label: "Source", w: "6%" }],
      m.hcIntervals.map(h => [h.formation, h.well, `${fmtNum(h.topFt)}–${fmtNum(h.baseFt)}`, fmtNum(h.thicknessFt), h.meanPorosity, h.meanSw, h.fluidEvidence, h.ref])), e(Text, { style: s.small }, "Contiguous intervals meeting the evaluation's stated pay cutoffs. An interval is hydrocarbon-bearing on the evidence only where fluid evidence (a test, show or production) is cited; otherwise it is a log indication.")]
      : [note("Hydrocarbon-bearing intervals", m.petro.length ? "The log evaluations reported no interval meeting their pay cutoffs, or none had cutoffs to apply." : "No log interval was evaluated, so no hydrocarbon-bearing interval is identified from logs.")])),
    sec("calcs", ...cards("calcs"), ...(m.volumesNote ? [note("Volumes in place", m.volumesNote)] : []),
      ...(m.calculations.filter(x => !x.title.startsWith("Structure")).length ? [h3("Geological calculations"), ...m.calculations.filter(x => !x.title.startsWith("Structure")).map((x, k) => e(View, { key: `gc${k}`, style: s.box, wrap: false }, e(Text, { style: { fontSize: 9, fontWeight: 700 } }, x.title), ...x.lines.map((l, i) => e(Text, { key: i, style: s.p }, l)), e(Text, { style: s.ref }, `Source ${x.ref}`)))] : [])),
    figSec("production", m.panels.production,
      ...(m.production.leases.length ? [table([{ label: "Lease", w: "20%" }, { label: "Reported", w: "30%" }, { label: "Months", w: "15%" }, { label: "Cumulative oil (online)", w: "25%" }, { label: "Source", w: "10%" }], m.production.leases.map(x => [x.lease, x.span, String(x.months), x.cumulativeOil, x.ref]))] : []),
      ...(m.production.declines.length ? [h3("Decline fits"), table([{ label: "Lease", w: "13%" }, { label: "Window", w: "20%" }, { label: "b", w: "7%" }, { label: "Decline", w: "11%" }, { label: "R²", w: "7%" }, { label: "Remaining to limit", w: "34%" }, { label: "Source", w: "8%" }], m.production.declines.map(x => [x.lease, x.window, x.b, x.currentDecline, x.rSquared, x.remaining, x.ref]))] : []),
      ...(m.production.fields.length ? [h3("Field production"), table([{ label: "Field", w: "24%" }, { label: "Number", w: "12%" }, { label: "Discovered", w: "13%" }, { label: "Depth", w: "10%" }, { label: "Cumulative oil", w: "18%" }, { label: "As of", w: "13%" }, { label: "Source", w: "10%" }], m.production.fields.map(x => [x.name, x.number, x.discovery, x.depth, x.cumulativeOil, x.asOf, x.ref])), ...m.panels.fieldProduction.map(p => panel(p))] : []),
      ...(cards("production").length ? [h3("Production forecasts"), ...cards("production")] : [])),
    (() => { const items = m.engineering.filter(x => SECTION_GROUPS.recovery.includes(x.group));
      return sec("recovery", ...(items.length ? [table([{ label: "Scenario", w: "30%" }, { label: "Classification", w: "18%" }, { label: "Result", w: "44%" }, { label: "Source", w: "8%" }], items.map(x => [x.title, x.classificationLabel, x.result ?? `Stopped: ${x.stop?.reason ?? ""}`, x.ref])), ...cards("recovery")]
        : [note("Recovery scenarios", m.engineering.some(x => x.group === "volumetrics" || x.group === "legacy_oip") ? "No recovery or EOR calculation is in the evidence." : "No recovery scenario was calculated: recovery needs oil in place, which was not calculated from evidence.")])); })(),
    sec("economics", ...(cards("economics").length ? [e(View, { style: [s.box, { backgroundColor: c.amberDim }], wrap: false }, e(Text, { style: { fontSize: 9, fontWeight: 700, color: c.amber } }, "Screening, not an appraisal"), e(Text, { style: s.p }, "Economic screening tests whether a development case could be worth further work under the stated assumptions. It is not a valuation, a fair-market appraisal or a reserves report; every assumption and its basis is listed.")), ...cards("economics")]
      : [note("Economic screening", "No economic screening was run in this investigation.")])),
    sec("interpretation", ...STANDING.map(([st, label, col]) => { const list = claimsBy(st); return list.length ? e(View, { key: st }, e(Text, { style: [s.h3, { color: col }] }, label), ...list.map(x => e(View, { key: x.n, style: { marginBottom: 5 }, wrap: false }, e(Text, { style: s.p }, `${x.n}. ${x.cl.statement}`), x.cl.reasoning ? e(Text, { style: s.small }, `Reasoning: ${x.cl.reasoning}`) : null, e(Text, { style: s.ref }, `${x.cl.basis}, ${x.cl.scope} · evidence ${x.cl.evidence.join(", ")}`)))) : null; }),
      ...(f?.claims.length ? [] : [e(Text, { style: s.p }, "No claims were accepted.")])),
    sec("development", m.recommendation ? e(View, {}, e(Text, { style: { fontSize: 11, fontWeight: 700, color: recColor, marginBottom: 4 } }, m.recommendation.label), e(Text, { style: s.p }, m.recommendation.reasoning), m.recommendation.restsOn.length ? e(Text, { style: s.small }, `Rests on claims ${m.recommendation.restsOn.join(", ")}.`) : null) : e(Text, { style: s.p }, "No recommendation was accepted."),
      h3("Next steps"), ...(m.recommendation?.nextSteps.length ? bullets(m.recommendation.nextSteps, "n") : [e(Text, { style: s.p }, "None stated.")]),
      ...(m.development.furtherResearch.length ? [h3("Further research"), ...bullets(m.development.furtherResearch, "r")] : []),
      e(Text, { style: s.small }, `Candidate intervals are in section ${N("formations")}; data that would change this recommendation are in section ${N("requests")}.`)),
    sec("requests", ...(m.dataRequests.length ? [table([{ label: "Item", w: "24%" }, { label: "From", w: "18%" }, { label: "Why", w: "27%" }, { label: "Would change", w: "31%" }], m.dataRequests.map(r => [r.item, r.from, r.why, r.wouldChange]))] : [e(Text, { style: s.p }, "The investigation recorded no targeted data request.")]),
      ...(m.stoppedCalculations.length ? [h3("Calculations stopped for missing inputs"), table([{ label: "Calculation", w: "35%" }, { label: "Missing or invalid", w: "55%" }, { label: "Source", w: "10%" }], m.stoppedCalculations.map(x => [x.title, x.missing, x.ref]))] : [])),
    sec("uncertainty", e(Text, { style: s.p }, m.risks.uncertainty || "No statement of uncertainty was accepted."), h3("Limitations"), ...bullets(m.risks.limitations, "l"),
      ...(m.risks.gaps.length ? [h3("Evidence that could not be obtained"), ...bullets(m.risks.gaps, "g")] : []),
      ...(m.risks.contradictions.length ? [h3("Contradictions"), ...bullets(m.risks.contradictions, "c")] : []),
      ...(m.risks.openHypotheses.length ? [h3("Unresolved hypotheses"), ...bullets(m.risks.openHypotheses, "h")] : [])),
    sec("sources", e(Text, { style: s.small }, "Every evidence item the investigation retrieved or calculated. Filings link to the Railroad Commission of Texas record; SHA-256 identifies the exact document retained."),
      ...m.sources.map(x => e(View, { key: x.id, style: { flexDirection: "row", borderBottomWidth: 0.4, borderColor: c.line, paddingVertical: 2.5 }, wrap: false }, e(Text, { style: { width: "7%", fontSize: 7 } }, x.id), e(Text, { style: { width: "10%", fontSize: 7, color: c.muted } }, x.kind),
        e(View, { style: { width: "83%" } }, x.url ? e(Link, { src: x.url, style: { fontSize: 7, color: c.teal } }, x.label) : e(Text, { style: { fontSize: 7 } }, x.label), x.locator || x.sha256 ? e(Text, { style: { fontSize: 6.3, color: c.muted } }, [x.locator, x.sha256 ? `SHA-256 ${x.sha256}` : null].filter(Boolean).join(" · ")) : null)))),
  ] as React.ReactNode[][]).flat());
  if (front) return e(Document, { title: front.documentTitle, author: "MineralFlow AI", subject: m.subtitle }, front.cover, ...front.before, body);
  return e(Document, { title: `Geological Investigation Report · ${m.title}`, author: "MineralFlow AI", subject: m.subtitle }, cover, body);
}

/**
 * Page numbers are stamped after layout: @react-pdf's dynamic `render` text breaks layout on long reports
 * (live 2026-11-29: "unsupported number" once the report ran past roughly a dozen pages).
 */
export async function stampPageNumbers(raw: Buffer): Promise<Buffer> {
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const doc = await PDFDocument.load(raw);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pages = doc.getPages();
  pages.forEach((p, i) => { if (i === 0) return; const label = `Page ${i + 1} of ${pages.length}`; p.drawText(label, { x: p.getWidth() - 40 - font.widthOfTextAtSize(label, 7), y: 22, size: 7, font, color: rgb(0.357, 0.42, 0.478) }); });
  return Buffer.from(await doc.save());
}
export async function renderInvestigationReport(m: ReportModel, front?: ReportFrontMatter): Promise<Buffer> {
  return stampPageNumbers(await renderToBuffer(e(Report, { m, front }) as never));
}
export const _fmtApi = fmtApi;
/** The report's PDF vocabulary, shared by the opportunity and campaign reports so every MineralFlow report reads alike. */
export const PDF = { colors: c, styles: s, panel, section, table, keyed, date };
