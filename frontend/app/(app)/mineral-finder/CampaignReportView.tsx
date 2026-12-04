"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useApiFetch } from "@/lib/trrc/use-api-fetch";
import type { CampaignReport, CampaignSectionKey } from "@/lib/brain/report/campaign";
import { BASIS_LABEL, BASIS_NOTE } from "@/lib/brain/report/opportunity";
import type { CandidateClass } from "@/lib/intelligence/contracts";
import { EvidenceLegend, Statements } from "./OpportunityReportView";
import r from "./report.module.css";
import x from "./opportunity.module.css";

/**
 * The Discovery Campaign Report on the website: the request as parsed, what each stage found and rejected, the
 * candidates ranked rock first, each candidate's findings, methods, gaps and references. The same model as the PDF,
 * built on the server from the campaign's stored rows for its owner.
 */
const date = (iso: string) => new Date(iso).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
const STAGE: Record<string, string> = { complete: "Complete", in_progress: "In progress", not_reached: "Not reached", stopped: "Stopped" };

export default function CampaignReportView({ id }: { id: string }) {
  const apiFetch = useApiFetch();
  const [m, setM] = useState<CampaignReport | null>(null), [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let gone = false;
    apiFetch(`/api/discovery/campaigns/${id}/report?format=json&t=${Date.now()}`)
      .then(async res => { const j = await res.json(); if (!res.ok) throw Error(j.error ?? "Report unavailable"); if (!gone) setM(j.data); })
      .catch(e => { if (!gone) setError(e instanceof Error ? e.message : String(e)); });
    return () => { gone = true; };
  }, [apiFetch, id]);
  if (error) return <div className={r.shell}><div className={r.paper}><p className={r.error}>{error}</p></div></div>;
  if (!m) return <div className={r.shell}><div className={r.paper}><p style={{ padding: "2rem" }}>Loading the report…</p></div></div>;
  return <CampaignReportBody m={m} />;
}

export function CampaignReportBody({ m }: { m: CampaignReport }) {
  const N = (k: CampaignSectionKey) => m.sections.find(s => s.key === k)!;
  const Sec = ({ k, children }: { k: CampaignSectionKey; children: React.ReactNode }) => <section className={r.section} id={`c${N(k).n}`}><div className={r.num}>{N(k).n}</div><h2>{N(k).title}</h2>{children}</section>;
  const Group = ({ k, cls }: { k: CampaignSectionKey; cls: CandidateClass }) => { const g = m.groups[cls];
    return <Sec k={k}><p className={r.caption}>{g.note}</p>
      {g.items.length ? g.items.map(i => <div key={i.id} className={x.formation}><h3>{i.rank}. {i.title} · {i.subject}</h3><ul>{i.reasons.map((t, j) => <li key={j}>{t}</li>)}</ul>{i.reportHref && <p className={x.actions}><Link href={i.reportHref}>Opportunity report</Link></p>}</div>) : <p>None.</p>}
    </Sec>; };
  return <div className={r.shell}>
    <div className={r.toolbar}><Link href={`/mineral-finder/campaigns/${m.id}`}>← Campaign</Link><a className={r.download} href={`/api/discovery/campaigns/${m.id}/report`}>Download PDF</a></div>
    <article className={r.paper}>
      <header className={r.cover}>
        <div className={r.brand}>MINERALFLOW AI</div>
        <div className={r.kicker}>DISCOVERY CAMPAIGN REPORT</div>
        <h1>{m.request.area}</h1>
        <p className={r.sub}>{m.subtitle}</p>
        <p className={r.prepared}>Prepared {date(m.preparedAt)} · Campaign {m.id.slice(0, 8)} · {m.status.label}</p>
      </header>
      <nav className={r.toc} aria-label="Contents">{m.sections.map(s => <a key={s.key} href={`#c${s.n}`}>{s.n} {s.title}</a>)}</nav>
      <section className={r.section}>
        <div className={`${r.assessment} ${m.status.complete ? r.complete : r.partial}`}><strong>{m.status.label}</strong><p>{m.status.statement}</p></div>
        <div className={r.metrics}>{([["Candidates", m.counts.kept], ["Supported", m.counts.supported], ["Research leads", m.counts.leads], ["Rejected", m.counts.rejected], ["Deep investigations", `${m.counts.deepDone} of ${m.counts.deepPlanned}`]] as [string, string | number][]).map(([l, v]) => <div key={l}><span>{l}</span><strong>{v}</strong></div>)}</div>
      </section>

      <Sec k="request">
        <div className={x.query}><span>THE REQUEST AS WRITTEN</span>“{m.request.query}”</div>
        <h3>As parsed</h3>
        <table className={r.table}><tbody>{m.request.rows.map(row => <tr key={row.label}><th>{row.label}</th><td>{row.value}</td></tr>)}</tbody></table>
        <h3>Words not understood</h3>
        {m.request.notUnderstood.length ? <p>{m.request.notUnderstood.map(w => <span key={w} className={x.unused}>{w}</span>)} These words were not used to define the campaign.</p> : <p>None: every word of the request was used.</p>}
      </Sec>
      <Sec k="stages">
        {m.stages.map(s => <div key={s.title} className={x.stage}><header><strong>{s.title}</strong><span className={x[`s_${s.status}`]}>{STAGE[s.status]}</span></header><ul>{s.lines.map((l, j) => <li key={j}>{l}</li>)}</ul></div>)}
        <h3>Why candidates were rejected</h3>
        {m.rejection.length ? <table className={r.table}><thead><tr><th>Reason</th><th>Candidates</th></tr></thead><tbody>{m.rejection.map(row => <tr key={row.reason}><td>{row.reason}</td><td>{row.candidates}</td></tr>)}</tbody></table> : <p>{m.counts.kept ? "No candidate was rejected." : "No candidates have been assessed."}</p>}
      </Sec>
      <Sec k="ranking">
        <p className={r.caption}>Ranked strictly in order: class, then rock quality, then development cost, then economics, then upside. There is no weighted score. A candidate without measured rock is never more than a research lead.</p>
        {m.ranking.length ? <div className={r.scroll}><table className={r.table}><thead><tr><th>#</th><th>Candidate</th><th>Standing</th><th>Rock</th><th>Cost</th><th>Economics</th><th>Evidence classes</th><th>Deep investigation</th></tr></thead><tbody>
          {m.ranking.map(row => <tr key={row.id}><td>{row.rank}</td><td><strong>{row.subject}</strong><small>{row.formation ? `${row.formation} · ` : ""}{row.opportunity}</small></td><td>{row.standing.label}</td><td>{row.rock}</td><td>{row.cost}{row.costEstimate && <small>{row.costEstimate}</small>}</td><td>{row.economics}</td>
            <td><span className={x.badges} style={{ justifyContent: "flex-start" }}>{row.evidence.map(b => <span key={b} className={`${x.badge} ${x[`b_${b}`]}`} title={BASIS_NOTE[b]}>{BASIS_LABEL[b]}</span>)}</span></td>
            <td>{row.deep}{row.reportHref && <small><Link href={row.reportHref}>Opportunity report</Link> · <a href={row.pdfHref!}>PDF</a></small>}</td></tr>)}
        </tbody></table></div> : <div className={r.unavailable}><strong>No candidates</strong><p>{m.status.complete ? "The screen found no candidates in this area for the request; the stages and limitations say what it examined." : "No candidate has been assessed yet."}</p></div>}
      </Sec>
      <Group k="supported" cls="supported_opportunity" />
      <Group k="leads" cls="research_lead" />
      <Group k="rejected" cls="rejected" />
      <Sec k="candidates">
        {m.candidates.length ? m.candidates.map(c => <div key={c.id} className={x.candidate}>
          <h3>{c.rank}. {c.title} · {c.subject}</h3>
          <div className={`${x.standing} ${x[c.standing.classification]}`}><strong>{c.standing.label}</strong><p>{c.standing.statement}</p>{c.standing.adjusted && <small>{c.standing.adjusted}</small>}</div>
          <p className={r.caption}>{c.investigation ? `Deep investigation ${c.investigation.id.slice(0, 8)}: ${c.investigation.status}${c.investigation.recommendation ? `; recommends ${c.investigation.recommendation.toLowerCase()}` : ""}.` : "Not investigated in depth."}</p>
          {c.reportHref && <p className={x.actions}><Link href={c.reportHref}>Opportunity report</Link><a href={c.pdfHref!}>PDF</a></p>}
          <h4>Discovered</h4><Statements list={c.discovered} empty="Nothing recorded." />
          {c.rejected.length > 0 && <><h4>Rejected</h4><Statements list={c.rejected} /></>}
          <h4>Calculated</h4><Statements list={c.calculated} empty="Nothing was calculated for this candidate beyond the screen." />
          <h4>Could not be established</h4><Statements list={c.notEstablished} empty="Every topic is established." />
        </div>) : <p>No candidates.</p>}
      </Sec>
      <Sec k="methods">{m.methods.map((t, k) => <p key={k}>{t}</p>)}<h3>Evidence classes</h3><EvidenceLegend /></Sec>
      <Sec k="gaps">
        {m.gaps.length > 0 && <><h3>Data gaps</h3><ul>{m.gaps.map(g => <li key={g}>{g}</li>)}</ul></>}
        <h3>Limitations of the screen</h3>{m.limitations.length ? <ul>{m.limitations.map(l => <li key={l}>{l}</li>)}</ul> : <p>None recorded.</p>}
        {m.notes.length > 0 && <><h3>Campaign notes</h3><ul>{m.notes.map(l => <li key={l}>{l}</li>)}</ul></>}
      </Sec>
      <Sec k="references">
        <p className={r.caption}>Datasets screened, the deep investigations (each opportunity report lists its evidence items one by one with their class), and the screening sources behind the rock-first assessments.</p>
        {m.references.length ? <table className={r.table}><tbody>{m.references.map((ref, k) => <tr key={k}><th>{ref.href ? <Link href={ref.href}>{ref.label}</Link> : ref.label}</th><td>{ref.detail}</td></tr>)}</tbody></table> : <p>No references recorded yet.</p>}
      </Sec>
      <footer className={r.provenance}>{m.provenance}</footer>
    </article>
  </div>;
}
