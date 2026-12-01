/**
 * The Geological Investigation Report as a PDF, on the same @react-pdf stack and
 * fonts as MineralFlow's other reports. Figures are the same shape lists the
 * website draws (figures.ts), rendered as native PDF vector graphics.
 */
import React from "react";
import path from "node:path";
import { Circle, Document, Font, Line, Link, Page, Polygon, Polyline, Rect, StyleSheet, Svg, Text, View, renderToBuffer } from "@react-pdf/renderer";
import type { Panel, Shape } from "./figures";
import type { ReportModel } from "./model";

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

function Report({ m }: { m: ReportModel }) {
  const running = e(View, { style: s.running, fixed: true }, e(Text, {}, "MINERALFLOW AI · GEOLOGICAL INVESTIGATION REPORT"), e(Text, {}, m.title));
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
  const body = e(Page, { size: "LETTER", style: s.page, wrap: true }, running, footer, ...([
    section("01", "Executive assessment",
      m.recommendation ? e(View, { style: [s.box, { backgroundColor: recBg }] }, e(Text, { style: { fontSize: 11, fontWeight: 700, color: recColor } }, m.recommendation.label), e(Text, { style: [s.p, { marginTop: 4 }] }, m.recommendation.reasoning)) : e(Text, { style: s.p }, "No recommendation was accepted."),
      f ? e(Text, { style: [s.p, { fontSize: 10 }] }, f.finding) : e(Text, { style: s.p }, "The investigation did not reach an accepted finding."),
      e(View, { style: { flexDirection: "row", marginTop: 4 } }, ...m.metrics.map((x, k) => e(View, { key: k, style: s.metric }, e(Text, { style: { fontSize: 7, color: c.muted } }, x.label), e(Text, { style: { fontSize: 12, fontWeight: 700 } }, x.value), x.note ? e(Text, { style: { fontSize: 6.5, color: c.muted } }, x.note) : null)))),
    m.subject ? section("02", "Subject well overview", table([{ label: "Item", w: "28%" }, { label: "Record", w: "62%" }, { label: "Source", w: "10%" }], m.subject.rows.map(r => [r.label, r.value, r.ref ?? ""])), panel(m.panels.location)) : figureSection("02", "Location", m.panels.location),
    figureSection("03", "Stratigraphic column and formations", m.panels.strat,
      m.formations.length ? table([{ label: "Formation", w: "17%" }, { label: "At the subject", w: "20%" }, { label: "Offset tops (ft)", w: "13%" }, { label: "Offset wells", w: "15%" }, { label: "Structure", w: "18%" }, { label: "Assessment", w: "17%" }],
        m.formations.map(r => [r.name, `${r.subjectStatus}${r.subjectDepthFt ? ` · ${Math.round(r.subjectDepthFt).toLocaleString()} ft${r.subjectDepthBasis && r.subjectDepthBasis !== "filed" ? " (composite)" : ""}` : ""}`, r.offsetDepthFt ? `${Math.round(r.offsetDepthFt[0]).toLocaleString()}–${Math.round(r.offsetDepthFt[1]).toLocaleString()}` : "—", `${r.offsetsPerforated} perforated · ${r.offsetsOilOnTest} oil on test · ${r.offsetsIsolatedOil} isolated`, r.structure ?? "—", [r.target, ...r.claims.map(x => `claim ${x.n} (${x.standing})`)].filter(Boolean).join("; ") || "—"])) : e(Text, { style: s.p }, "No formation tops were retrieved."),
      e(Text, { style: s.small }, "Offset wells: offsets that perforated the formation, those whose initial test recovered oil, and those whose test isolated this formation. Commingled tests cannot be assigned to one formation.")),
    figureSection("04", "Geological cross-section", m.panels.xsec),
    ...(() => { const maps: Panel[] = m.panels.structures.length ? m.panels.structures : [{ kind: "unavailable", id: "structure", title: "Structure map", reason: "No formation had filed tops in three or more located wells, so no structure was mapped." }];
      const g = m.regional;
      const regionalBlock = g ? [e(Text, { style: s.h3 }, "Published regional surfaces at the subject"), ...(g.setting ? [e(Text, { style: s.p }, g.setting)] : []),
        table([{ label: "Formation (map)", w: "20%" }, { label: "Mapped top", w: "15%" }, { label: "Est. depth", w: "11%" }, { label: "Filed top", w: "14%" }, { label: "Map − filed", w: "10%" }, { label: "Map error", w: "18%" }, { label: "Published", w: "12%" }],
          g.rows.map(x => [`${x.formation} (${x.basin})`, x.mappedTopSubseaFt !== null ? `${x.mappedTopSubseaFt} ft subsea, ${x.status}` : "—", x.depthBelowGroundFt !== null ? `${x.depthBelowGroundFt} ft` : "—",
            x.filedTvdFt !== null ? `${Math.round(x.filedTvdFt)} ft TVD${x.match === "interpretive" ? " (name by usage)" : ""}` : "—", x.differenceFt !== null ? `${x.differenceFt > 0 ? "+" : ""}${x.differenceFt} ft` : "—", x.validated, `${x.published} · ${x.ref}`])),
        e(Text, { style: s.small }, "Read from published contour maps at the subject's surface location. Interpolated values lie between two published contours; extrapolated values lie beyond the last contour. Depth is the USGS ground elevation minus the mapped top; drilling depths are measured from the rig floor, normally 15–35 ft higher. Regional estimates, not measurements at the well; a filed top outranks them."),
        ...(g.checks.length ? [e(Text, { style: s.h3 }, "Consistency between published maps"), ...g.checks.map((c, k) => e(Text, { key: `c${k}`, style: s.p }, `• ${c}`))] : []),
        ...m.panels.regional.map(p => panel(p))] : [];
      return figureSection("05", "Structural interpretation", maps[0], ...maps.slice(1).map(p => panel(p)), ...regionalBlock); })(),
    figureSection("06", "Completions and perforations", m.panels.completions),
    figureSection("07", "Petrophysical logs", m.panels.logs[0], ...m.panels.logs.slice(1).map(p => panel(p))),
    figureSection("08", "Offset production comparison", m.panels.tests),
    figureSection("09", "Historical production", m.panels.production),
    section("10", "Reservoir calculations", ...m.calculations.map((x, k) => e(View, { key: k, style: s.box, wrap: false }, e(Text, { style: { fontSize: 9, fontWeight: 700 } }, x.title), ...x.lines.map((l, i) => e(Text, { key: i, style: s.p }, l)), e(Text, { style: s.ref }, `Source ${x.ref}`)))),
    section("11", "Bypassed pay and undeveloped intervals", ...(m.targets.length ? m.targets.map((t, k) => e(View, { key: k, style: { marginBottom: 6 } }, e(Text, { style: s.h3 }, t.label), e(Text, { style: s.p }, t.items.length ? t.items.join("; ") + "." : "None identified."), e(Text, { style: s.small }, t.note))) : [e(Text, { style: s.p }, "No interval inventory was made for a subject well.")]),
      ...claimsBy("hypothesis").map(x => e(Text, { key: x.n, style: [s.p, { color: c.amber }] }, `Hypothesis (claim ${x.n}): ${x.cl.statement}`))),
    section("12", "Geological interpretation", ...STANDING.map(([st, label, col]) => { const list = claimsBy(st); return list.length ? e(View, { key: st }, e(Text, { style: [s.h3, { color: col }] }, label), ...list.map(x => e(View, { key: x.n, style: { marginBottom: 5 }, wrap: false }, e(Text, { style: s.p }, `${x.n}. ${x.cl.statement}`), x.cl.reasoning ? e(Text, { style: s.small }, `Reasoning: ${x.cl.reasoning}`) : null, e(Text, { style: s.ref }, `${x.cl.basis}, ${x.cl.scope} · evidence ${x.cl.evidence.join(", ")}`)))) : null; })),
    section("13", "Geological risks and uncertainties", e(Text, { style: s.p }, m.risks.uncertainty), e(Text, { style: s.h3 }, "Limitations"), ...m.risks.limitations.map((l, k) => e(Text, { key: k, style: s.p }, `• ${l}`)),
      ...(m.risks.gaps.length ? [e(Text, { style: s.h3 }, "Evidence that could not be obtained"), ...m.risks.gaps.map((l, k) => e(Text, { key: `g${k}`, style: s.p }, `• ${l}`))] : []),
      ...(m.risks.contradictions.length ? [e(Text, { style: s.h3 }, "Contradictions"), ...m.risks.contradictions.map((l, k) => e(Text, { key: `c${k}`, style: s.p }, `• ${l}`))] : []),
      ...(m.risks.openHypotheses.length ? [e(Text, { style: s.h3 }, "Unresolved hypotheses"), ...m.risks.openHypotheses.map((l, k) => e(Text, { key: `h${k}`, style: s.p }, `• ${l}`))] : [])),
    section("14", "Redevelopment recommendation", m.recommendation ? e(View, {}, e(Text, { style: { fontSize: 11, fontWeight: 700, color: recColor, marginBottom: 4 } }, m.recommendation.label), e(Text, { style: s.p }, m.recommendation.reasoning), m.recommendation.restsOn.length ? e(Text, { style: s.small }, `Rests on claims ${m.recommendation.restsOn.join(", ")}.`) : null,
      e(Text, { style: s.h3 }, "Next steps"), ...m.recommendation.nextSteps.map((x, k) => e(Text, { key: k, style: s.p }, `• ${x}`))) : e(Text, { style: s.p }, "No recommendation was accepted.")),
    section("15", "Source references", e(Text, { style: s.small }, "Every evidence item the investigation retrieved or calculated. Filings link to the Railroad Commission of Texas record; SHA-256 identifies the exact document retained."),
      ...m.sources.map(x => e(View, { key: x.id, style: { flexDirection: "row", borderBottomWidth: 0.4, borderColor: c.line, paddingVertical: 2.5 }, wrap: false }, e(Text, { style: { width: "7%", fontSize: 7 } }, x.id), e(Text, { style: { width: "10%", fontSize: 7, color: c.muted } }, x.kind),
        e(View, { style: { width: "83%" } }, x.url ? e(Link, { src: x.url, style: { fontSize: 7, color: c.teal } }, x.label) : e(Text, { style: { fontSize: 7 } }, x.label), x.locator || x.sha256 ? e(Text, { style: { fontSize: 6.3, color: c.muted } }, [x.locator, x.sha256 ? `SHA-256 ${x.sha256}` : null].filter(Boolean).join(" · ")) : null)))),
  ] as React.ReactNode[][]).flat());
  return e(Document, { title: `Geological Investigation Report · ${m.title}`, author: "MineralFlow AI", subject: m.subtitle }, cover, body);
}

/**
 * Page numbers are stamped after layout: @react-pdf's dynamic `render` text breaks layout on long reports
 * (live 2026-11-29: "unsupported number" once the report ran past roughly a dozen pages).
 */
export async function renderInvestigationReport(m: ReportModel): Promise<Buffer> {
  const raw = await renderToBuffer(e(Report, { m }) as never);
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const doc = await PDFDocument.load(raw);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pages = doc.getPages();
  pages.forEach((p, i) => { if (i === 0) return; const label = `Page ${i + 1} of ${pages.length}`; p.drawText(label, { x: p.getWidth() - 40 - font.widthOfTextAtSize(label, 7), y: 22, size: 7, font, color: rgb(0.357, 0.42, 0.478) }); });
  return Buffer.from(await doc.save());
}
export const _fmtApi = fmtApi;
