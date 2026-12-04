/**
 * The Opportunity Report as a PDF: a cover and Part I (the candidate's standing, rock-first assessment, screening
 * basis, formation profile and the thirteen opportunity topics, every statement with its evidence class), followed by
 * Part II, the deep investigation's Geological Investigation Report rendered by pdf.ts unchanged.
 */
import React from "react";
import { Document, Link, Page, Text, View, renderToBuffer } from "@react-pdf/renderer";
import { PDF, renderInvestigationReport, stampPageNumbers } from "./pdf";
import { BASIS_LABEL, BASIS_NOTE, BASIS_ORDER, TOPIC_STATUS_LABEL, type OpportunityReport, type Statement, type StatementBasis, type Topic } from "./opportunity";
import type { CandidateClass } from "../../intelligence/contracts";

const e = React.createElement;
const { colors: c, styles: s, table, date } = PDF;
/** A numbered section with room after it. */
export const section = (n: string, title: string, ...children: React.ReactNode[]) => [...PDF.section(n, title, ...children), e(View, { key: `${n}-end`, style: { height: 12 } })];
export const BASIS_COLOR: Record<StatementBasis, string> = { measured: c.green, calculated: c.teal, published_regional: c.amber, offset_analog: c.ink, hypothesis: c.muted, screening: c.faint, record: c.muted };
export const STANDING_COLOR: Record<CandidateClass, [string, string]> = { supported_opportunity: [c.green, c.greenDim], research_lead: [c.amber, c.amberDim], rejected: [c.red, c.redDim] };
const STATUS_COLOR: Record<Topic["status"], string> = { established: c.green, partial: c.amber, not_established: c.red };

/** One statement with its evidence classes on the right. */
export function statementRow(x: Statement, key: string | number) {
  return e(View, { key, style: { flexDirection: "row", borderBottomWidth: 0.4, borderColor: c.line, paddingVertical: 2.5 }, wrap: false },
    e(Text, { style: { flex: 1, fontSize: 8, paddingRight: 8 } }, x.text, x.refs.length ? e(Text, { style: { color: c.teal, fontSize: 6.8 } }, `  [${x.refs.slice(0, 8).join(", ")}${x.refs.length > 8 ? " …" : ""}]`) : ""),
    e(View, { style: { width: 92 } }, ...x.basis.map((b, k) => e(Text, { key: k, style: { fontSize: 6.8, color: BASIS_COLOR[b], textAlign: "right" } }, BASIS_LABEL[b].toUpperCase()))));
}
export const statements = (list: Statement[], key: string, empty?: string) => (list.length ? list.map((x, k) => statementRow(x, `${key}${k}`)) : empty ? [e(Text, { key: `${key}-none`, style: s.small }, empty)] : []);
export function legend(key: string) {
  return e(View, { key, style: { marginTop: 6 }, wrap: false }, e(Text, { style: [s.h3, { marginTop: 4 }] }, "Evidence classes"),
    ...BASIS_ORDER.map(b => e(View, { key: b, style: { flexDirection: "row", marginBottom: 1.5 } }, e(Text, { style: { width: 92, fontSize: 7, color: BASIS_COLOR[b], fontWeight: 700 } }, BASIS_LABEL[b]), e(Text, { style: { flex: 1, fontSize: 7, color: c.muted } }, BASIS_NOTE[b]))));
}
const unavailable = (title: string, reason: string) => e(View, { style: s.unavailable, wrap: false }, e(Text, { style: { fontSize: 9, fontWeight: 700, color: c.amber, marginBottom: 3 } }, title), e(Text, { style: s.small }, reason));

function cover(o: OpportunityReport) {
  const [fg, bg] = STANDING_COLOR[o.standing.classification];
  const a = (f: string) => o.assessment.find(x => x.factor === f)?.tier ?? "Not assessed";
  const metrics: [string, string][] = [["Rank in campaign", String(o.candidate.rank)], ["Rock", a("Rock quality")], ["Cost", a("Development cost")], ["Economics", a("Economics")]];
  return e(Page, { size: "LETTER", style: { fontFamily: "MFReport", color: c.ink } },
    e(View, { style: { backgroundColor: c.ink, paddingHorizontal: 48, paddingTop: 64, paddingBottom: 40, height: 360 } },
      e(Text, { style: { fontSize: 9, color: "#9FC7C4", letterSpacing: 3 } }, "MINERALFLOW AI"),
      e(Text, { style: { fontSize: 11, color: "#C9D6DE", marginTop: 70, letterSpacing: 1.5 } }, "OPPORTUNITY REPORT"),
      e(Text, { style: { fontSize: 28, color: "#FFFFFF", fontWeight: 700, marginTop: 10, lineHeight: 1.15 } }, o.title),
      e(Text, { style: { fontSize: 11, color: "#C9D6DE", marginTop: 10 } }, o.subtitle)),
    e(View, { style: { paddingHorizontal: 48, paddingTop: 26 } },
      e(View, { style: { backgroundColor: bg, padding: 14, marginBottom: 16 } }, e(Text, { style: { fontSize: 8, color: fg, letterSpacing: 1.5 } }, "STANDING"), e(Text, { style: { fontSize: 18, fontWeight: 700, color: fg, marginTop: 4 } }, o.standing.label),
        e(Text, { style: [s.p, { marginTop: 4 }] }, o.standing.statement), o.standing.adjusted ? e(Text, { style: s.small }, o.standing.adjusted) : null),
      e(View, { style: { flexDirection: "row", marginBottom: 16 } }, ...metrics.map(([l, v], k) => e(View, { key: k, style: { width: "25%", paddingRight: 10 } }, e(Text, { style: { fontSize: 7.5, color: c.muted } }, l.toUpperCase()), e(Text, { style: { fontSize: 10, fontWeight: 700, marginTop: 2 } }, v)))),
      e(Text, { style: { fontSize: 8.5, color: c.muted } }, `Campaign request: “${o.campaign.query}”`),
      e(Text, { style: { fontSize: 8.5, color: c.muted, marginTop: 3 } }, `Prepared ${date(o.preparedAt)} · Campaign ${o.campaignId.slice(0, 8)} · Candidate ${o.id.slice(0, 8)}${o.investigation ? ` · Investigation ${o.investigation.id.slice(0, 8)}` : ""}`),
      e(Text, { style: [s.small, { marginTop: 40 }] }, o.provenance)));
}

function partOne(o: OpportunityReport) {
  const running = e(View, { style: s.running, fixed: true }, e(Text, {}, "MINERALFLOW AI · OPPORTUNITY REPORT"), e(Text, {}, o.title));
  const footer = e(View, { style: s.footer, fixed: true }, e(Text, {}, `Campaign ${o.campaignId.slice(0, 8)} · Rank ${o.candidate.rank} · Screening, not a reserves report · Professional review required`), e(Text, {}, " "));
  const [fg, bg] = STANDING_COLOR[o.standing.classification];
  const h3 = (t: string) => e(Text, { style: s.h3 }, t);
  const topic = (t: Topic) => section(t.n, t.title,
    e(Text, { style: { fontSize: 8, fontWeight: 700, color: STATUS_COLOR[t.status], marginBottom: 4 } }, TOPIC_STATUS_LABEL[t.status].toUpperCase()),
    ...statements(t.statements, t.key),
    t.reason ? unavailable(t.status === "not_established" ? "Not established" : "What is not established", t.reason) : null,
    t.detail.length ? e(Text, { style: [s.small, { marginTop: 3 }] }, `Detail in Part II: ${t.detail.map(d => `section ${d.n} ${d.title}`).join("; ")}.`) : null,
    ...(t.key === "references" ? [
      h3("Every evidence item, with its evidence class"),
      ...o.references.map(r => e(View, { key: `ref-${r.id}`, style: { flexDirection: "row", borderBottomWidth: 0.4, borderColor: c.line, paddingVertical: 2.5 }, wrap: false },
        e(Text, { style: { width: "7%", fontSize: 7 } }, r.id), e(Text, { style: { width: "15%", fontSize: 7, color: BASIS_COLOR[r.basis] } }, BASIS_LABEL[r.basis]), e(Text, { style: { width: "9%", fontSize: 7, color: c.muted } }, r.kind),
        e(View, { style: { width: "69%" } }, r.url ? e(Link, { src: r.url, style: { fontSize: 7, color: c.teal } }, r.label) : e(Text, { style: { fontSize: 7 } }, r.label), r.locator || r.sha256 ? e(Text, { style: { fontSize: 6.3, color: c.muted } }, [r.locator, r.sha256 ? `SHA-256 ${r.sha256}` : null].filter(Boolean).join(" · ")) : null))),
      legend("legend"),
    ] : []));
  const profile = o.profile.source === null
    ? [unavailable("Formation profile not established", o.profile.reason)]
    : [e(Text, { key: "src", style: s.small }, o.profile.source),
      ...[...o.profile.rows].sort((x, y) => Number(y.isCandidate) - Number(x.isCandidate)).map((r, k) => e(View, { key: `pf${k}`, style: { marginTop: 6 } },
        e(Text, { style: { fontSize: 9, fontWeight: 700, marginBottom: 2 } }, `${r.formation}${r.isCandidate ? " · the candidate formation" : ""}`),
        ...r.cells.map((x, j) => e(View, { key: j, style: { flexDirection: "row", borderBottomWidth: 0.4, borderColor: c.line, paddingVertical: 2 }, wrap: false },
          e(Text, { style: { width: "18%", fontSize: 7, color: c.muted } }, x.label), e(Text, { style: { flex: 1, fontSize: 7.5, paddingRight: 6 } }, x.text),
          e(Text, { style: { width: 80, fontSize: 6.8, textAlign: "right", color: x.basis[0] ? BASIS_COLOR[x.basis[0]] : c.faint } }, x.basis.length ? x.basis.map(b => BASIS_LABEL[b]).join(", ").toUpperCase() : "—"))))),
      ...(o.profile.gaps.length ? [h3("Profile gaps"), ...o.profile.gaps.map((g, k) => e(Text, { key: `g${k}`, style: s.p }, `• ${g}`))] : [])];
  return e(Page, { size: "LETTER", style: s.page, wrap: true }, running, footer,
    e(View, { style: { marginBottom: 14, borderBottomWidth: 0.8, borderColor: c.ink, paddingBottom: 6 } }, e(Text, { style: { fontSize: 8, color: c.teal, letterSpacing: 1.5 } }, "PART I"), e(Text, { style: { fontSize: 13, fontWeight: 700 } }, "Opportunity assessment")),
    ...section("O1", "Standing and rock-first assessment",
      e(View, { style: [s.box, { backgroundColor: bg }], wrap: false }, e(Text, { style: { fontSize: 11, fontWeight: 700, color: fg } }, o.standing.label), e(Text, { style: [s.p, { marginTop: 3 }] }, o.standing.statement), o.standing.adjusted ? e(Text, { style: s.small }, o.standing.adjusted) : null),
      o.investigation ? e(Text, { style: s.p }, `Deep investigation ${o.investigation.id.slice(0, 8)} (${o.investigation.title}) ${o.investigation.statusText}.${o.investigation.recommendation ? ` It recommends: ${o.investigation.recommendation.label}.` : ""}`) : e(Text, { style: s.p }, "No deep investigation was run on this candidate."),
      o.assessment.length ? table([{ label: "Factor (in ranking order)", w: "20%" }, { label: "Tier", w: "24%" }, { label: "Basis", w: "56%" }], o.assessment.map(x => [x.factor, x.tier, x.basis])) : unavailable("Rock-first assessment not recorded", "The candidate record holds no rock-first assessment."),
      ...o.assessment.flatMap(x => (x.statements.length ? [h3(`${x.factor}: evidence`), ...statements(x.statements, `as-${x.factor}`)] : []))),
    ...section("O2", "Screening basis",
      e(Text, { style: s.small }, `${o.candidate.opportunity}${o.candidate.formation ? ` in the ${o.candidate.formation}` : ""}, ${o.candidate.subject}${o.candidate.activity ? `; development activity: ${o.candidate.activity}` : ""}. Why the screen found it — context to verify, not evidence.`),
      ...statements(o.screening.basis, "sb", "No screening basis was recorded."),
      ...(o.screening.cautions.length ? [h3("Cautions"), ...statements(o.screening.cautions, "sc")] : []),
      ...(o.screening.against.length ? [h3("Found against it"), ...statements(o.screening.against, "sa")] : []),
      h3("Classification reasons"), ...statements(o.screening.reasons, "sr", "None recorded.")),
    ...section("O3", "Stage-1 formation profile", ...profile),
    ...o.topics.flatMap(topic));
}

/** The Opportunity Report PDF: Part I, then the investigation report when the deep investigation has an accepted result. */
export async function renderOpportunityReport(o: OpportunityReport): Promise<Buffer> {
  if (o.base) return renderInvestigationReport(o.base, { cover: cover(o), before: [partOne(o)], running: "MINERALFLOW AI · OPPORTUNITY REPORT · PART II", documentTitle: `Opportunity Report · ${o.title}`, partTitle: `Deep investigation report: ${o.base.title}` });
  const raw = await renderToBuffer(e(Document, { title: `Opportunity Report · ${o.title}`, author: "MineralFlow AI", subject: o.subtitle }, cover(o), partOne(o)) as never);
  return stampPageNumbers(raw);
}
