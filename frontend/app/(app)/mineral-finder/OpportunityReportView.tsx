"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useApiFetch } from "@/lib/trrc/use-api-fetch";
import { BASIS_LABEL, BASIS_NOTE, BASIS_ORDER, TOPIC_STATUS_LABEL, type OpportunityReport, type Statement } from "@/lib/brain/report/opportunity";
import { ReportSections } from "./ReportView";
import r from "./report.module.css";
import x from "./opportunity.module.css";

/**
 * The Opportunity Report of one campaign candidate on the website: Part I, the candidate's framing and the thirteen
 * opportunity topics with every statement's evidence class; Part II, its deep investigation's report, unchanged.
 * Built on the server from the stored rows (the same model as the PDF).
 */
const date = (iso: string) => new Date(iso).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });

export function Statements({ list, sources, empty }: { list: Statement[]; sources?: Set<string>; empty?: string }) {
  if (!list.length) return empty ? <p className={r.caption}>{empty}</p> : null;
  return <ul className={x.statements}>{list.map((s, k) => <li key={k}>
    <span>{s.text}{s.refs.length > 0 && <span className={x.refs}>[{s.refs.slice(0, 8).map((id, j) => <span key={id}>{j ? ", " : ""}{sources?.has(id) ? <a href={`#src-${id}`}>{id}</a> : id}</span>)}{s.refs.length > 8 ? " …" : ""}]</span>}</span>
    <span className={x.badges}>{s.basis.map(b => <span key={b} className={`${x.badge} ${x[`b_${b}`]}`} title={BASIS_NOTE[b]}>{BASIS_LABEL[b]}</span>)}</span>
  </li>)}</ul>;
}
export function EvidenceLegend() {
  return <dl className={x.legend}>{BASIS_ORDER.map(b => <div key={b} style={{ display: "contents" }}><dt><span className={`${x.badge} ${x[`b_${b}`]}`}>{BASIS_LABEL[b]}</span></dt><dd>{BASIS_NOTE[b]}</dd></div>)}</dl>;
}
const Sec = ({ id, n, title, children }: { id: string; n: string; title: string; children: React.ReactNode }) => <section className={r.section} id={id}><div className={r.num}>{n}</div><h2>{title}</h2>{children}</section>;

export default function OpportunityReportView({ campaignId, candidateId }: { campaignId: string; candidateId: string }) {
  const apiFetch = useApiFetch();
  const [o, setO] = useState<OpportunityReport | null>(null), [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let gone = false;
    apiFetch(`/api/discovery/campaigns/${campaignId}/candidates/${candidateId}/report?format=json&t=${Date.now()}`)
      .then(async res => { const j = await res.json(); if (!res.ok) throw Error(j.error ?? "Report unavailable"); if (!gone) setO(j.data); })
      .catch(e => { if (!gone) setError(e instanceof Error ? e.message : String(e)); });
    return () => { gone = true; };
  }, [apiFetch, campaignId, candidateId]);
  if (error) return <div className={r.shell}><div className={r.paper}><p className={r.error}>{error}</p></div></div>;
  if (!o) return <div className={r.shell}><div className={r.paper}><p style={{ padding: "2rem" }}>Loading the report…</p></div></div>;
  return <OpportunityReportBody o={o} />;
}

export function OpportunityReportBody({ o }: { o: OpportunityReport }) {
  const sources = new Set(o.base?.sources.map(s => s.id) ?? []);
  const S = o.standing;
  return <div className={r.shell}>
    <div className={r.toolbar}>
      <span className={x.links}><Link href={`/mineral-finder/campaigns/${o.campaignId}`}>← Campaign</Link><Link href={`/mineral-finder/campaigns/${o.campaignId}/report`}>Campaign report</Link></span>
      <a className={r.download} href={`/api/discovery/campaigns/${o.campaignId}/candidates/${o.id}/report`}>Download PDF</a>
    </div>
    <article className={r.paper}>
      <header className={r.cover}>
        <div className={r.brand}>MINERALFLOW AI</div>
        <div className={r.kicker}>OPPORTUNITY REPORT</div>
        <h1>{o.title}</h1>
        <p className={r.sub}>{o.subtitle}</p>
        <p className={r.prepared}>Prepared {date(o.preparedAt)} · Rank {o.candidate.rank} in the campaign · Standing: {S.label}</p>
      </header>
      <nav className={r.toc} aria-label="Contents">
        <a href="#oO1">O1 Standing</a><a href="#oO2">O2 Screening basis</a><a href="#oO3">O3 Formation profile</a>
        {o.topics.map(t => <a key={t.key} href={`#o${t.n}`}>{t.n} {t.title}</a>)}
        {o.base && o.base.sections.map(s => <a key={s.key} href={`#s${s.n}`}>{s.n} {s.title}</a>)}
      </nav>

      <div className={x.part}><span>PART I</span><strong>Opportunity assessment</strong></div>
      <Sec id="oO1" n="O1" title="Standing and rock-first assessment">
        <div className={`${x.standing} ${x[S.classification]}`}><strong>{S.label}</strong><p>{S.statement}</p>{S.adjusted && <small>{S.adjusted}</small>}</div>
        <p>{o.investigation ? <>Deep investigation <Link href={`/mineral-finder/investigations/${o.investigation.id}`}>{o.investigation.id.slice(0, 8)}</Link> ({o.investigation.title}) {o.investigation.statusText}.{o.investigation.recommendation && <> It recommends: {o.investigation.recommendation.label}.</>}</> : "No deep investigation was run on this candidate."}</p>
        {o.assessment.length ? <div className={r.scroll}><table className={r.table}><thead><tr><th>Factor (in ranking order)</th><th>Tier</th><th>Basis</th></tr></thead><tbody>{o.assessment.map(a => <tr key={a.factor}><td><strong>{a.factor}</strong></td><td>{a.tier}</td><td>{a.basis}</td></tr>)}</tbody></table></div>
          : <div className={r.unavailable}><strong>Rock-first assessment not recorded</strong><p>The candidate record holds no rock-first assessment.</p></div>}
        {o.assessment.filter(a => a.statements.length).map(a => <div key={a.factor}><h3>{a.factor}: evidence</h3><Statements list={a.statements} sources={sources} /></div>)}
      </Sec>
      <Sec id="oO2" n="O2" title="Screening basis">
        <p className={r.caption}>{o.candidate.opportunity}{o.candidate.formation ? ` in the ${o.candidate.formation}` : ""}, {o.candidate.subject}{o.candidate.activity ? `; development activity: ${o.candidate.activity}` : ""}. Why the screen found it: context to verify, not evidence.</p>
        <Statements list={o.screening.basis} empty="No screening basis was recorded." />
        {o.screening.cautions.length > 0 && <><h3>Cautions</h3><Statements list={o.screening.cautions} /></>}
        {o.screening.against.length > 0 && <><h3>Found against it</h3><Statements list={o.screening.against} /></>}
        <h3>Classification reasons</h3><Statements list={o.screening.reasons} empty="None recorded." />
      </Sec>
      <Sec id="oO3" n="O3" title="Stage-1 formation profile">
        {o.profile.source === null ? <div className={r.unavailable}><strong>Formation profile not established</strong><p>{o.profile.reason}</p></div> : <>
          <p className={r.caption}>{o.profile.source}</p>
          {[...o.profile.rows].sort((a, b) => Number(b.isCandidate) - Number(a.isCandidate)).map(row => <div key={row.formation} className={x.formation}>
            <h3>{row.formation}{row.isCandidate ? " · the candidate formation" : ""}</h3>
            <ul className={x.statements}>{row.cells.map(cell => <li key={cell.label}><span><strong>{cell.label}.</strong> {cell.text}</span><span className={x.badges}>{cell.basis.map(b => <span key={b} className={`${x.badge} ${x[`b_${b}`]}`} title={BASIS_NOTE[b]}>{BASIS_LABEL[b]}</span>)}</span></li>)}</ul>
          </div>)}
          {o.profile.gaps.length > 0 && <><h3>Profile gaps</h3><ul>{o.profile.gaps.map(g => <li key={g}>{g}</li>)}</ul></>}
        </>}
      </Sec>
      {o.topics.map(t => <Sec key={t.key} id={`o${t.n}`} n={t.n} title={t.title}>
        <span className={`${x.status} ${x[t.status]}`}>{TOPIC_STATUS_LABEL[t.status]}</span>
        <Statements list={t.statements} sources={sources} />
        {t.reason && <div className={r.unavailable}><strong>{t.status === "not_established" ? "Not established" : "What is not established"}</strong><p>{t.reason}</p></div>}
        {t.detail.length > 0 && <p className={x.detail}>Detail in Part II: {t.detail.map((d, k) => <span key={d.key}>{k ? "; " : ""}<a href={`#s${d.n}`}>section {d.n} {d.title}</a></span>)}.</p>}
        {t.key === "references" && <>
          <h3>Every evidence item, with its evidence class</h3>
          {o.references.length ? <div className={r.scroll}><table className={r.table}><thead><tr><th>Item</th><th>Evidence class</th><th>Kind</th><th>Source</th></tr></thead><tbody>
            {o.references.map(ref => <tr key={ref.id}><td className={r.mono}>{ref.id}</td><td><span className={`${x.badge} ${x[`b_${ref.basis}`]}`}>{BASIS_LABEL[ref.basis]}</span></td><td>{ref.kind}</td><td>{ref.url ? <a href={ref.url} target="_blank" rel="noreferrer">{ref.label}</a> : ref.label}{(ref.locator || ref.sha256) && <small>{[ref.locator, ref.sha256 ? `SHA-256 ${ref.sha256}` : null].filter(Boolean).join(" · ")}</small>}</td></tr>)}
          </tbody></table></div> : <p>No evidence is recorded for this candidate.</p>}
          <h3>Evidence classes</h3><EvidenceLegend />
        </>}
      </Sec>)}

      <div className={x.part}><span>PART II</span><strong>{o.base ? `Deep investigation report: ${o.base.title}` : "Deep investigation report"}</strong></div>
      {o.base ? <ReportSections m={o.base} /> : <section className={r.section}><div className={r.unavailable}><strong>No investigation report</strong><p>{o.investigation ? `The deep investigation ${o.investigation.statusText}.` : "No deep investigation was run on this candidate; Part I rests on the screening and the stage-1 assessment."}</p></div></section>}
      <footer className={r.provenance}>{o.provenance}</footer>
    </article>
  </div>;
}
