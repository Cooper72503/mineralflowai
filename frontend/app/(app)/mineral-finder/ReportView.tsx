"use client";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useApiFetch } from "@/lib/trrc/use-api-fetch";
import { buildReport, type InvestigationInput, type ReportModel } from "@/lib/brain/report/model";
import type { Panel, Shape } from "@/lib/brain/report/figures";
import r from "./report.module.css";

/**
 * The Geological Investigation Report on the website: the same model and the same
 * evidence-built figures as the PDF. The technical audit stays on the
 * investigation page.
 */
const STANDING: [string, string, string][] = [["established", "Confirmed by evidence", r.green], ["interpretation", "Interpretations", r.teal], ["hypothesis", "Untested hypotheses", r.amber]];

function ShapeEl({ s }: { s: Shape }) {
  switch (s.t) {
    case "rect": return <rect x={s.x} y={s.y} width={s.w} height={s.h} fill={s.fill ?? "none"} stroke={s.stroke} strokeWidth={s.sw ?? (s.stroke ? 1 : 0)} strokeDasharray={s.dash} fillOpacity={s.opacity} />;
    case "line": return <line x1={s.x1} y1={s.y1} x2={s.x2} y2={s.y2} stroke={s.stroke} strokeWidth={s.sw ?? 1} strokeDasharray={s.dash} />;
    case "poly": { const pts = s.pts.map(p => `${p[0]},${p[1]}`).join(" "); return s.closed ? <polygon points={pts} fill={s.fill ?? "none"} stroke={s.stroke} strokeWidth={s.sw ?? 1} strokeDasharray={s.dash} /> : <polyline points={pts} fill={s.fill ?? "none"} stroke={s.stroke} strokeWidth={s.sw ?? 1} strokeDasharray={s.dash} />; }
    case "circle": return <circle cx={s.cx} cy={s.cy} r={s.r} fill={s.fill ?? "none"} stroke={s.stroke} strokeWidth={s.sw ?? 1} />;
    case "text": return <text x={s.x} y={s.y} fontSize={s.size ?? 9} fill={s.fill} textAnchor={s.anchor ?? "start"} fontWeight={s.bold ? 700 : 400} transform={s.rotate ? `rotate(${s.rotate} ${s.x} ${s.y})` : undefined}>{s.s}</text>;
  }
}
export function FigurePanel({ p, hideTitle }: { p: Panel; hideTitle?: boolean }) {
  if (p.kind === "unavailable") return <div className={r.unavailable}><strong>{p.title} · unavailable</strong><p>{p.reason}</p></div>;
  return <figure className={r.figure}>
    {!hideTitle && <figcaption className={r.figTitle}>{p.title}</figcaption>}
    <svg viewBox={`0 0 ${p.w} ${p.h}`} role="img" aria-label={`${p.title}. ${p.caption}`} style={{ fontFamily: "inherit" }}>{p.shapes.map((s, k) => <ShapeEl key={k} s={s} />)}</svg>
    {!!p.legend?.length && <div className={r.legend}>{p.legend.map(l => <span key={l.label}><i style={{ background: l.color, borderRadius: l.shape === "dot" ? "50%" : 0, height: l.shape === "line" || l.shape === "dash" ? 2 : 9 }} />{l.label}</span>)}</div>}
    <p className={r.caption}>{p.caption}</p>
  </figure>;
}

const Sec = ({ n, title, children }: { n: string; title: string; children: React.ReactNode }) => <section className={r.section} id={`s${n}`}><div className={r.num}>{n}</div><h2>{title}</h2>{children}</section>;

export default function ReportView({ id }: { id: string }) {
  const apiFetch = useApiFetch();
  const [row, setRow] = useState<Record<string, unknown> | null>(null), [error, setError] = useState<string | null>(null);
  useEffect(() => { let gone = false; apiFetch(`/api/brain/investigations/${id}?full=1&t=${Date.now()}`).then(async res => { const j = await res.json(); if (!res.ok) throw Error(j.error ?? "Investigation unavailable"); if (!gone) setRow(j.data); }).catch(e => { if (!gone) setError(e instanceof Error ? e.message : String(e)); }); return () => { gone = true; }; }, [apiFetch, id]);
  const m: ReportModel | null = useMemo(() => {
    if (!row?.result_json) return null;
    const d = row as { id: string; kind: string; title: string; request_json: InvestigationInput["request"]; model: string | null; cost_usd: number; turns: number; started_at: string | null; finished_at: string | null; outcome: string | null; result_json: InvestigationInput["result"] };
    return buildReport({ id: d.id, title: d.title, kind: d.kind, request: d.request_json, model: d.model, costUsd: Number(d.cost_usd), turns: d.turns, startedAt: d.started_at, finishedAt: d.finished_at, outcome: d.outcome, result: d.result_json });
  }, [row]);
  if (error) return <div className={r.shell}><div className={r.paper}><p className={r.error}>{error}</p></div></div>;
  if (!row) return <div className={r.shell}><div className={r.paper}><p>Loading the report…</p></div></div>;
  if (!m) return <div className={r.shell}><div className={r.paper}><p>The report is available once the investigation finishes. <Link href={`/mineral-finder/investigations/${id}`}>Follow its progress</Link>.</p></div></div>;
  const f = m.finding, rec = m.recommendation;
  const claimsBy = (st: string) => (f?.claims ?? []).map((c, i) => ({ c, n: i + 1 })).filter(x => (x.c.standing ?? "established") === st);
  return <div className={r.shell}>
    <div className={r.toolbar}><Link href={`/mineral-finder/investigations/${id}`}>← Technical audit</Link><a className={r.download} href={`/api/brain/investigations/${id}/report`}>Download PDF</a></div>
    <article className={r.paper}>
      <header className={r.cover}>
        <div className={r.brand}>MINERALFLOW AI</div>
        <div className={r.kicker}>GEOLOGICAL INVESTIGATION REPORT</div>
        <h1>{m.title}</h1>
        <p className={r.sub}>{m.subtitle}</p>
        <p className={r.prepared}>Prepared {new Date(m.preparedAt).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })} · Investigation {m.id.slice(0, 8)}</p>
      </header>
      <nav className={r.toc} aria-label="Contents">{["Executive assessment", "Subject well", "Stratigraphy", "Cross-section", "Structure", "Completions", "Logs", "Offset tests", "Production", "Calculations", "Bypassed pay", "Interpretation", "Risks", "Recommendation", "Sources"].map((t, k) => <a key={t} href={`#s${String(k + 1).padStart(2, "0")}`}>{t}</a>)}</nav>

      <Sec n="01" title="Executive assessment">
        {rec && <div className={`${r.rec} ${r[rec.code] ?? ""}`}><div className={r.recLabel}>{rec.label}</div><p>{rec.reasoning}</p></div>}
        <p className={r.lead}>{f?.finding ?? "The investigation did not reach an accepted finding."}</p>
        <div className={r.metrics}>{m.metrics.map(x => <div key={x.label}><span>{x.label}</span><strong>{x.value}</strong>{x.note && <small>{x.note}</small>}</div>)}</div>
      </Sec>
      <Sec n="02" title={m.subject ? "Subject well overview" : "Location"}>
        {m.subject && <table className={r.table}><tbody>{m.subject.rows.map((x, k) => <tr key={k}><th>{x.label}</th><td>{x.value}{x.ref && <span className={r.ref}> [{x.ref}]</span>}</td></tr>)}</tbody></table>}
        <FigurePanel p={m.panels.location} />
      </Sec>
      <Sec n="03" title="Stratigraphic column and formations">
        <FigurePanel p={m.panels.strat} hideTitle />
        {m.formations.length > 0 && <div className={r.scroll}><table className={r.table}><thead><tr><th>Formation</th><th>At the subject</th><th>Offset tops (ft)</th><th>Offset wells</th><th>Structure</th><th>Assessment</th></tr></thead><tbody>
          {m.formations.map(x => <tr key={x.name}><td><strong>{x.name}</strong></td><td>{x.subjectStatus}{x.subjectDepthFt !== null && <small>{Math.round(x.subjectDepthFt).toLocaleString()} ft · {x.subjectDepthBasis}</small>}</td><td>{x.offsetDepthFt ? `${Math.round(x.offsetDepthFt[0]).toLocaleString()}–${Math.round(x.offsetDepthFt[1]).toLocaleString()}` : "—"}</td><td>{x.offsetsPerforated} perforated · {x.offsetsOilOnTest} oil on test · {x.offsetsIsolatedOil} isolated</td><td>{x.structure ?? "—"}</td><td>{[x.target, ...x.claims.map(c => `claim ${c.n} (${c.standing})`)].filter(Boolean).join("; ") || "—"}</td></tr>)}
        </tbody></table></div>}
        <p className={r.caption}>Offset wells: offsets that perforated the formation, those whose initial test recovered oil, and those whose test isolated this formation. Commingled tests cannot be assigned to one formation.</p>
      </Sec>
      <Sec n="04" title="Geological cross-section"><FigurePanel p={m.panels.xsec} /></Sec>
      <Sec n="05" title="Structural interpretation">
        {m.panels.structures.length ? m.panels.structures.map(p => <FigurePanel key={p.id} p={p} />) : <FigurePanel p={{ kind: "unavailable", id: "structure", title: "Structure map", reason: "No formation had filed tops in three or more located wells, so no structure was mapped." }} />}
        {m.regional ? <>
          <h3>Published regional surfaces at the subject</h3>
          {m.regional.setting && <p>{m.regional.setting}</p>}
          <div className={r.scroll}><table className={r.table}><thead><tr><th>Formation (map)</th><th>Mapped top</th><th>Est. depth below ground</th><th>Filed top at the subject</th><th>Map − filed</th><th>Map error (validated)</th><th>Published</th></tr></thead><tbody>
            {m.regional.rows.map(x => <tr key={x.ref}><td><strong>{x.formation}</strong><small>{x.basin}{x.thicknessFt !== null ? ` · ${x.thicknessFt} ft thick` : ""}{x.dip ? ` · dip ${x.dip}` : ""}</small></td><td>{x.mappedTopSubseaFt !== null ? `${x.mappedTopSubseaFt.toLocaleString()} ft subsea` : "—"}<small>{x.status}</small></td><td>{x.depthBelowGroundFt !== null ? `${x.depthBelowGroundFt.toLocaleString()} ft` : "—"}</td><td>{x.filedTvdFt !== null ? `${Math.round(x.filedTvdFt).toLocaleString()} ft TVD` : "—"}{x.filedSubseaFt !== null && <small>{Math.round(x.filedSubseaFt).toLocaleString()} ft subsea{x.match === "interpretive" ? " · name matched by common usage" : ""}</small>}</td><td>{x.differenceFt !== null ? `${x.differenceFt > 0 ? "+" : ""}${x.differenceFt} ft` : "—"}</td><td>{x.validated}</td><td>{x.published}<span className={r.ref}> [{x.ref}]</span></td></tr>)}
          </tbody></table></div>
          <p className={r.caption}>Read from published contour maps at the subject&apos;s surface location. Interpolated values lie between two published contours; extrapolated values lie beyond the last contour. Depth below ground is the USGS ground elevation minus the mapped top; drilling depths are measured from the rig floor, normally 15–35 ft higher. These are regional estimates, not measurements at the well; a filed top outranks them.</p>
          {m.regional.checks.length > 0 && <><h3>Consistency between published maps</h3><ul>{m.regional.checks.map((c, k) => <li key={k}>{c}</li>)}</ul></>}
          {m.panels.regional.map(p => <FigurePanel key={p.id} p={p} />)}
        </> : null}
      </Sec>
      <Sec n="06" title="Completions and perforations"><FigurePanel p={m.panels.completions} /></Sec>
      <Sec n="07" title="Petrophysical logs">{m.panels.logs.map(p => <FigurePanel key={p.id} p={p} />)}</Sec>
      <Sec n="08" title="Offset production comparison"><FigurePanel p={m.panels.tests} /></Sec>
      <Sec n="09" title="Historical production"><FigurePanel p={m.panels.production} /></Sec>
      <Sec n="10" title="Reservoir calculations"><div className={r.calcs}>{m.calculations.map((x, k) => <div key={k} className={r.calc}><strong>{x.title}</strong>{x.lines.map((l, i) => <p key={i}>{l}</p>)}<span className={r.ref}>Source {x.ref}</span></div>)}</div></Sec>
      <Sec n="11" title="Bypassed pay and undeveloped intervals">
        {m.targets.length ? m.targets.map(t => <div key={t.label} className={r.target}><h3>{t.label}</h3><p>{t.items.length ? t.items.join("; ") + "." : "None identified."}</p><small>{t.note}</small></div>) : <p>No interval inventory was made for a subject well.</p>}
        {claimsBy("hypothesis").map(x => <p key={x.n} className={r.hyp}>Hypothesis (claim {x.n}): {x.c.statement}</p>)}
      </Sec>
      <Sec n="12" title="Geological interpretation">{STANDING.map(([st, label, cls]) => { const list = claimsBy(st); return list.length ? <div key={st}><h3 className={cls}>{label}</h3>{list.map(x => <div key={x.n} className={r.claim}><p><span className={r.claimNo}>{x.n}</span>{x.c.statement}</p>{x.c.reasoning && <small>Reasoning: {x.c.reasoning}</small>}<span className={r.ref}>{x.c.basis}, {x.c.scope} · evidence {x.c.evidence.join(", ")}</span></div>)}</div> : null; })}</Sec>
      <Sec n="13" title="Geological risks and uncertainties">
        <p>{m.risks.uncertainty}</p>
        <h3>Limitations</h3><ul>{m.risks.limitations.map((l, k) => <li key={k}>{l}</li>)}</ul>
        {m.risks.gaps.length > 0 && <><h3>Evidence that could not be obtained</h3><ul>{m.risks.gaps.map((l, k) => <li key={k}>{l}</li>)}</ul></>}
        {m.risks.contradictions.length > 0 && <><h3>Contradictions</h3><ul>{m.risks.contradictions.map((l, k) => <li key={k}>{l}</li>)}</ul></>}
        {m.risks.openHypotheses.length > 0 && <><h3>Unresolved hypotheses</h3><ul>{m.risks.openHypotheses.map((l, k) => <li key={k}>{l}</li>)}</ul></>}
      </Sec>
      <Sec n="14" title="Redevelopment recommendation">{rec ? <><div className={`${r.rec} ${r[rec.code] ?? ""}`}><div className={r.recLabel}>{rec.label}</div><p>{rec.reasoning}</p>{rec.restsOn.length > 0 && <small>Rests on claims {rec.restsOn.join(", ")}.</small>}</div><h3>Next steps</h3><ul>{rec.nextSteps.map((x, k) => <li key={k}>{x}</li>)}</ul></> : <p>No recommendation was accepted.</p>}</Sec>
      <Sec n="15" title="Source references">
        <p className={r.caption}>Every evidence item the investigation retrieved or calculated. Filings link to the Railroad Commission of Texas record; SHA-256 identifies the exact document retained.</p>
        <div className={r.scroll}><table className={r.table}><tbody>{m.sources.map(x => <tr key={x.id} id={`src-${x.id}`}><td className={r.mono}>{x.id}</td><td>{x.kind}</td><td>{x.url ? <a href={x.url} target="_blank" rel="noreferrer">{x.label}</a> : x.label}{(x.locator || x.sha256) && <small>{[x.locator, x.sha256 ? `SHA-256 ${x.sha256}` : null].filter(Boolean).join(" · ")}</small>}</td></tr>)}</tbody></table></div>
      </Sec>
      <footer className={r.provenance}>{m.provenance}</footer>
    </article>
  </div>;
}
