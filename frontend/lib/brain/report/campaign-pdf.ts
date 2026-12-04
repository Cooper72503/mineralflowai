/**
 * The Discovery Campaign Report as a PDF, on the investigation report's stack and vocabulary (pdf.ts). Links to the
 * individual opportunity reports are absolute when the route passes its origin.
 */
import React from "react";
import { Document, Link, Page, Text, View, renderToBuffer } from "@react-pdf/renderer";
import { PDF, stampPageNumbers } from "./pdf";
import { BASIS_LABEL } from "./opportunity";
import { BASIS_COLOR, legend, section, STANDING_COLOR, statements } from "./opportunity-pdf";
import type { CampaignReport, CampaignSectionKey } from "./campaign";
import type { CandidateClass } from "../../intelligence/contracts";

const e = React.createElement;
const { colors: c, styles: s, table, date } = PDF;
const STAGE_COLOR: Record<string, string> = { complete: c.green, in_progress: c.teal, not_reached: c.faint, stopped: c.red };
const STAGE_LABEL: Record<string, string> = { complete: "Complete", in_progress: "In progress", not_reached: "Not reached", stopped: "Stopped" };

function Report({ m, origin }: { m: CampaignReport; origin: string }) {
  const abs = (href: string) => (origin ? `${origin.replace(/\/$/, "")}${href}` : href);
  const running = e(View, { style: s.running, fixed: true }, e(Text, {}, "MINERALFLOW AI · DISCOVERY CAMPAIGN REPORT"), e(Text, {}, m.request.area));
  const footer = e(View, { style: s.footer, fixed: true }, e(Text, {}, `Campaign ${m.id.slice(0, 8)} · Screening, not a reserves report · Professional review required`), e(Text, {}, " "));
  const N = (k: CampaignSectionKey) => m.sections.find(x => x.key === k)!;
  const sec = (k: CampaignSectionKey, ...children: React.ReactNode[]) => section(N(k).n, N(k).title, ...children);
  const h3 = (t: string, color?: string) => e(Text, { style: color ? [s.h3, { color }] : s.h3 }, t);
  const bullets = (list: string[], key: string) => list.map((l, k) => e(Text, { key: `${key}${k}`, style: s.p }, `• ${l}`));
  const note = (title: string, reason: string) => e(View, { style: s.unavailable, wrap: false }, e(Text, { style: { fontSize: 9, fontWeight: 700, color: c.amber, marginBottom: 3 } }, title), e(Text, { style: s.small }, reason));
  const link = (href: string | null, label: string) => (href ? e(Link, { src: abs(href), style: { fontSize: 7.5, color: c.teal } }, label) : null);
  const metrics: [string, string][] = [["Candidates", String(m.counts.kept)], ["Supported", String(m.counts.supported)], ["Research leads", String(m.counts.leads)], ["Rejected", String(m.counts.rejected)], ["Deep investigations", `${m.counts.deepDone} of ${m.counts.deepPlanned}`]];

  const cover = e(Page, { size: "LETTER", style: { fontFamily: "MFReport", color: c.ink } },
    e(View, { style: { backgroundColor: c.ink, paddingHorizontal: 48, paddingTop: 64, paddingBottom: 40, height: 360 } },
      e(Text, { style: { fontSize: 9, color: "#9FC7C4", letterSpacing: 3 } }, "MINERALFLOW AI"),
      e(Text, { style: { fontSize: 11, color: "#C9D6DE", marginTop: 70, letterSpacing: 1.5 } }, "DISCOVERY CAMPAIGN REPORT"),
      e(Text, { style: { fontSize: 26, color: "#FFFFFF", fontWeight: 700, marginTop: 10, lineHeight: 1.15 } }, m.request.area),
      e(Text, { style: { fontSize: 11, color: "#C9D6DE", marginTop: 10 } }, m.subtitle)),
    e(View, { style: { paddingHorizontal: 48, paddingTop: 26 } },
      e(View, { style: [s.box, { backgroundColor: m.status.complete ? c.greenDim : c.amberDim }] }, e(Text, { style: { fontSize: 8, color: m.status.complete ? c.green : c.amber, letterSpacing: 1.5 } }, m.status.label.toUpperCase()), e(Text, { style: [s.p, { marginTop: 3 }] }, m.status.statement)),
      e(View, { style: { flexDirection: "row", marginBottom: 16 } }, ...metrics.map(([l, v], k) => e(View, { key: k, style: { width: "20%", paddingRight: 8 } }, e(Text, { style: { fontSize: 7, color: c.muted } }, l.toUpperCase()), e(Text, { style: { fontSize: 14, fontWeight: 700, marginTop: 2 } }, v)))),
      e(Text, { style: { fontSize: 8.5, color: c.muted } }, `Request: “${m.request.query}”`),
      e(Text, { style: { fontSize: 8.5, color: c.muted, marginTop: 3 } }, `Prepared ${date(m.preparedAt)} · Campaign ${m.id}`),
      e(Text, { style: [s.small, { marginTop: 40 }] }, m.provenance)));

  const group = (k: "supported" | "leads" | "rejected", cls: CandidateClass) => { const g = m.groups[cls]; const [fg] = STANDING_COLOR[cls];
    return sec(k, e(Text, { style: s.small }, g.note), ...(g.items.length ? g.items.map(x => e(View, { key: x.id, style: { marginTop: 6 }, wrap: false },
      e(Text, { style: { fontSize: 9, fontWeight: 700, color: fg } }, `${x.rank}. ${x.title} · ${x.subject}`), ...bullets(x.reasons, `${x.id}-r`), link(x.reportHref, "Opportunity report"))) : [e(Text, { key: "none", style: s.p }, "None.")])); };

  const body = e(Page, { size: "LETTER", style: s.page, wrap: true }, running, footer, ...([
    sec("request", e(View, { style: s.box, wrap: false }, e(Text, { style: { fontSize: 7, color: c.muted, letterSpacing: 1 } }, "THE REQUEST AS WRITTEN"), e(Text, { style: [s.p, { fontSize: 10, marginTop: 3 }] }, `“${m.request.query}”`)),
      h3("As parsed"), table([{ label: "Term", w: "24%" }, { label: "Read as", w: "76%" }], m.request.rows.map(r => [r.label, r.value])),
      h3("Words not understood"), m.request.notUnderstood.length ? e(Text, { style: s.p }, `${m.request.notUnderstood.join(", ")}. These words were not used to define the campaign.`) : e(Text, { style: s.p }, "None: every word of the request was used.")),
    sec("stages", ...m.stages.map((x, k) => e(View, { key: `st${k}`, style: { marginBottom: 6 } }, e(View, { style: { flexDirection: "row", justifyContent: "space-between" }, wrap: false }, e(Text, { style: { fontSize: 9.5, fontWeight: 700 } }, x.title), e(Text, { style: { fontSize: 7.5, color: STAGE_COLOR[x.status], fontWeight: 700 } }, STAGE_LABEL[x.status].toUpperCase())), ...bullets(x.lines, `sl${k}`))),
      h3("Why candidates were rejected"),
      m.rejection.length ? table([{ label: "Reason", w: "78%" }, { label: "Candidates", w: "22%" }], m.rejection.map(r => [r.reason, String(r.candidates)])) : e(Text, { style: s.p }, m.counts.kept ? "No candidate was rejected." : "No candidates have been assessed.")),
    sec("ranking", e(Text, { style: s.small }, "Ranked strictly in order: class, then rock quality, then development cost, then economics, then upside. There is no weighted score. A candidate without measured rock is never more than a research lead."),
      ...(m.ranking.length ? [table([{ label: "#", w: "4%" }, { label: "Candidate", w: "22%" }, { label: "Standing", w: "11%" }, { label: "Rock", w: "14%" }, { label: "Cost", w: "14%" }, { label: "Econ.", w: "9%" }, { label: "Evidence classes", w: "15%" }, { label: "Deep investigation", w: "11%" }],
        m.ranking.map(r => [String(r.rank), `${r.subject}${r.formation ? ` · ${r.formation}` : ""} · ${r.opportunity}`, r.standing.label, r.rock, `${r.cost}${r.costEstimate ? `; ${r.costEstimate}` : ""}`, r.economics, r.evidence.map(x => BASIS_LABEL[x]).join(", ") || "—", r.deep])),
        ...m.ranking.filter(r => r.reportHref).map(r => e(View, { key: `l${r.id}`, style: { flexDirection: "row" } }, e(Text, { style: { fontSize: 7.5 } }, `Rank ${r.rank}: `), link(r.reportHref, "opportunity report (web)"), e(Text, { style: { fontSize: 7.5 } }, " · "), link(r.pdfHref, "PDF")))]
        : [note("No candidates", m.status.complete ? "The screen found no candidates in this area for the request; the stages and limitations say what it examined." : "No candidate has been assessed yet.")])),
    group("supported", "supported_opportunity"), group("leads", "research_lead"), group("rejected", "rejected"),
    sec("candidates", ...(m.candidates.length ? m.candidates.flatMap(x => { const [fg] = STANDING_COLOR[x.standing.classification];
      return [e(View, { key: `ch${x.id}`, wrap: false, minPresenceAhead: 80, style: { marginTop: 10, borderTopWidth: 0.8, borderColor: c.ink, paddingTop: 4 } } as never, e(Text, { style: { fontSize: 10, fontWeight: 700 } }, `${x.rank}. ${x.title} · ${x.subject}`), e(Text, { style: { fontSize: 8, color: fg, fontWeight: 700 } }, x.standing.label), x.standing.adjusted ? e(Text, { style: s.small }, x.standing.adjusted) : null,
          x.investigation ? e(Text, { style: s.small }, `Deep investigation ${x.investigation.id.slice(0, 8)}: ${x.investigation.status}${x.investigation.recommendation ? `; recommends ${x.investigation.recommendation.toLowerCase()}` : ""}.`) : e(Text, { style: s.small }, "Not investigated in depth."), link(x.reportHref, "Opportunity report")),
        h3("Discovered"), ...statements(x.discovered, `d${x.id}`, "Nothing recorded."), ...(x.rejected.length ? [h3("Rejected", c.red), ...statements(x.rejected, `r${x.id}`)] : []),
        h3("Calculated"), ...statements(x.calculated, `c${x.id}`, "Nothing was calculated for this candidate beyond the screen."), h3("Could not be established"), ...statements(x.notEstablished, `n${x.id}`, "Every topic is established.")]; }) : [e(Text, { key: "none", style: s.p }, "No candidates.")])),
    sec("methods", ...m.methods.map((x, k) => e(Text, { key: `m${k}`, style: s.p }, x)), legend("legend")),
    sec("gaps", ...(m.gaps.length ? [h3("Data gaps"), ...bullets(m.gaps, "g")] : []), h3("Limitations of the screen"), ...(m.limitations.length ? bullets(m.limitations, "l") : [e(Text, { key: "nl", style: s.p }, "None recorded.")]),
      ...(m.notes.length ? [h3("Campaign notes"), ...bullets(m.notes, "n")] : [])),
    sec("references", e(Text, { style: s.small }, "Datasets screened, the deep investigations (each opportunity report lists its evidence items one by one with their class), and the screening sources behind the rock-first assessments."),
      ...(m.references.length ? m.references.map((r, k) => e(View, { key: `rf${k}`, style: { flexDirection: "row", borderBottomWidth: 0.4, borderColor: c.line, paddingVertical: 2.5 }, wrap: false },
        e(View, { style: { width: "55%", paddingRight: 6 } }, r.href ? e(Link, { src: abs(r.href), style: { fontSize: 7.5, color: c.teal } }, r.label) : e(Text, { style: { fontSize: 7.5 } }, r.label)), e(Text, { style: { width: "45%", fontSize: 7.5, color: c.muted } }, r.detail))) : [e(Text, { key: "nr", style: s.p }, "No references recorded yet.")])),
  ] as React.ReactNode[][]).flat());
  return e(Document, { title: `Discovery Campaign Report · ${m.request.area}`, author: "MineralFlow AI", subject: m.subtitle }, cover, body);
}

export async function renderCampaignReport(m: CampaignReport, o: { origin?: string } = {}): Promise<Buffer> {
  return stampPageNumbers(await renderToBuffer(e(Report, { m, origin: o.origin ?? "" }) as never));
}
export { BASIS_COLOR };
