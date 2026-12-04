"use client";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useApiFetch } from "@/lib/trrc/use-api-fetch";
import { buildReport, SECTION_GROUPS, sectionNumber, type EngineeringItem, type InvestigationInput, type ReportModel, type SectionKey } from "@/lib/brain/report/model";
import { fmtNum, sentence, STATUS_LABEL } from "@/lib/brain/report/science";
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
      <nav className={r.toc} aria-label="Contents">{m.sections.map(x => <a key={x.key} href={`#s${x.n}`}>{x.n} {x.title}</a>)}</nav>

      <ReportSections m={m} />
    </article>
  </div>;
}

/** The report's numbered sections and its provenance: the investigation report's body, and Part II of the opportunity report. */
export function ReportSections({ m }: { m: ReportModel }) {
  const f = m.finding, rec = m.recommendation, A = m.assessment;
  const claimsBy = (st: string) => (f?.claims ?? []).map((c, i) => ({ c, n: i + 1 })).filter(x => (x.c.standing ?? "established") === st);
  const S = ({ k, children }: { k: SectionKey; children: React.ReactNode }) => { const x = m.sections.find(y => y.key === k)!; return <Sec n={x.n} title={x.title}>{children}</Sec>; };
  const Note = ({ title, reason }: { title: string; reason: string }) => <FigurePanel p={{ kind: "unavailable", id: title, title, reason }} />;
  const Table = ({ head, rows }: { head: string[]; rows: (string | React.ReactNode)[][] }) => <div className={r.scroll}><table className={r.table}><thead><tr>{head.map(h => <th key={h}>{h}</th>)}</tr></thead><tbody>{rows.map((row, i) => <tr key={i}>{row.map((v, k) => <td key={k}>{v}</td>)}</tr>)}</tbody></table></div>;
  const Card = ({ x }: { x: EngineeringItem }) => <div className={`${r.calc} ${x.status === "stopped" ? r.calcStopped : ""}`}>
    <strong>{x.title}</strong><small>{x.classificationLabel} · {x.groupLabel} · {x.subject} · {x.status} · source <span className={r.ref}>{x.ref}</span></small>
    {x.result ? <p className={r.result}>{sentence(x.quantity)}: {x.result}</p> : <p className={r.amber}>{sentence(x.quantity)} not calculated: {x.stop?.reason}</p>}
    <p>Equation: {x.equation}{x.method && <> · Method: {x.method}</>}</p>
    {x.inputs.length > 0 && <Table head={["Input", "Symbol", "Value", "Source"]} rows={x.inputs.map(i => [i.name, i.symbol, i.value, [i.source, i.basis].filter(Boolean).join(" · ")])} />}
    {x.stop && (x.stop.missing.length > 0 || x.stop.invalid.length > 0) && <p>{x.stop.missing.length > 0 && `Missing: ${x.stop.missing.join("; ")}. `}{x.stop.invalid.length > 0 && `Invalid: ${x.stop.invalid.join("; ")}.`}</p>}
    {x.assumptions.length > 0 && <Table head={["Assumption", "Value", "Basis", "Source"]} rows={x.assumptions.map(a => [a.name, a.value, a.basis, `${a.source}${a.ref ? ` [${a.ref}]` : ""}`])} />}
    {x.table && <Table head={x.table.columns} rows={x.table.rows} />}
    {(m.panels.series[x.ref] ?? []).map(p => <FigurePanel key={p.id} p={p} />)}
    {x.applicability.length > 0 && <small>Limits of use: {x.applicability.join(" ")}</small>}
    {x.flags.length > 0 && <small>Flags: {x.flags.join(" ")}</small>}
  </div>;
  const cards = (k: keyof typeof SECTION_GROUPS) => m.engineering.filter(x => SECTION_GROUPS[k].includes(x.group)).map(x => <Card key={x.ref} x={x} />);
  const recovery = m.engineering.filter(x => SECTION_GROUPS.recovery.includes(x.group)), econ = cards("economics"), forecasts = cards("production");
  const geoCalcs = m.calculations.filter(x => !x.title.startsWith("Structure")), structCalcs = m.calculations.filter(x => x.title.startsWith("Structure"));
  const CalcBox = ({ x }: { x: ReportModel["calculations"][number] }) => <div className={r.calc}><strong>{x.title}</strong>{x.lines.map((l, i) => <p key={i}>{l}</p>)}<span className={r.ref}>Source {x.ref}</span></div>;
  return <>
      <S k="executive">
        {rec && <div className={`${r.rec} ${r[rec.code] ?? ""}`}><div className={r.recLabel}>{rec.label}</div><p>{rec.reasoning}</p></div>}
        <p className={r.lead}>{f?.finding ?? "The investigation did not reach an accepted finding."}</p>
        <div className={`${r.assessment} ${A.partial ? r.partial : r.complete}`}><strong>{A.label} · {A.completed} of {A.total} components</strong><p>{A.statement}</p></div>
        <Table head={["Assessment component", "Status", "Basis in the evidence", "Evidence"]} rows={A.components.map(x => [<strong key="n">{x.name}</strong>, <span key="s" className={x.status === "completed" ? r.green : r.amber}>{STATUS_LABEL[x.status]}</span>, x.detail, <span key="r" className={r.ref}>{x.refs.slice(0, 4).join(", ")}{x.refs.length > 4 ? " …" : ""}</span>])} />
        {A.declared.length > 0 && <p className={r.caption}>Components as the conclusion declares them: {A.declared.map(x => `${x.name} (${x.status}${x.note ? `: ${x.note}` : ""})`).join("; ")}.</p>}
        <div className={r.metrics}>{m.metrics.map(x => <div key={x.label}><span>{x.label}</span><strong>{x.value}</strong>{x.note && <small>{x.note}</small>}</div>)}</div>
      </S>
      <S k="subject">
        {m.subject && <table className={r.table}><tbody>{m.subject.rows.map((x, k) => <tr key={k}><th>{x.label}</th><td>{x.value}{x.ref && <span className={r.ref}> [{x.ref}]</span>}</td></tr>)}</tbody></table>}
        <FigurePanel p={m.panels.location} />
      </S>
      <S k="setting">
        {m.regional ? <>
          {m.regional.setting && <p>{m.regional.setting}</p>}
          <h3>Published regional surfaces at the subject</h3>
          <div className={r.scroll}><table className={r.table}><thead><tr><th>Formation (map)</th><th>Mapped top</th><th>Est. depth below ground</th><th>Filed top at the subject</th><th>Map − filed</th><th>Map error (validated)</th><th>Published</th></tr></thead><tbody>
            {m.regional.rows.map(x => <tr key={x.ref}><td><strong>{x.formation}</strong><small>{x.basin}{x.thicknessFt !== null ? ` · ${x.thicknessFt} ft thick` : ""}{x.dip ? ` · dip ${x.dip}` : ""}</small></td><td>{x.mappedTopSubseaFt !== null ? `${x.mappedTopSubseaFt.toLocaleString()} ft subsea` : "—"}<small>{x.status}</small></td><td>{x.depthBelowGroundFt !== null ? `${x.depthBelowGroundFt.toLocaleString()} ft` : "—"}</td><td>{x.filedTvdFt !== null ? `${Math.round(x.filedTvdFt).toLocaleString()} ft TVD` : "—"}{x.filedSubseaFt !== null && <small>{Math.round(x.filedSubseaFt).toLocaleString()} ft subsea{x.filedMember ? ` · ${x.filedMember.label}` : x.match === "interpretive" ? " · name matched by common usage" : ""}</small>}</td><td>{x.differenceFt !== null ? `${x.differenceFt > 0 ? "+" : ""}${x.differenceFt} ft` : "—"}</td><td>{x.validated}</td><td>{x.published}<span className={r.ref}> [{x.ref}]</span></td></tr>)}
          </tbody></table></div>
          {m.regional.rows.filter(x => x.filedMember).map(x => <p key={`member-${x.ref}`} className={r.caption}>{x.formation}: {x.filedMember!.note}</p>)}
          <p className={r.caption}>Read from published contour maps at the subject&apos;s surface location. Interpolated values lie between two published contours; extrapolated values lie beyond the last contour. Depth below ground is the USGS ground elevation minus the mapped top; drilling depths are measured from the rig floor, normally 15–35 ft higher. These are regional estimates, not measurements at the well; a filed top outranks them.</p>
          {m.regional.checks.length > 0 && <><h3>Consistency between published maps</h3><ul>{m.regional.checks.map((c, k) => <li key={k}>{c}</li>)}</ul></>}
        </> : <Note title="Geological setting" reason="No published regional surface or setting record was retrieved for this location, so the regional setting (sub-basin, mapped surfaces, faults) is not described." />}
      </S>
      <S k="strat"><FigurePanel p={m.panels.strat} hideTitle /></S>
      <S k="structure">
        {m.panels.structures.length ? m.panels.structures.map(p => <FigurePanel key={p.id} p={p} />) : <Note title="Structure map from filed tops" reason="No formation had filed tops in three or more located wells, so no surface was fitted." />}
        {structCalcs.length > 0 && <div className={r.calcs}>{structCalcs.map((x, k) => <CalcBox key={k} x={x} />)}</div>}
        <h3>Published regional structure contours</h3>
        {m.panels.regional.length ? m.panels.regional.map(p => <FigurePanel key={p.id} p={p} />) : <Note title="Published regional structure contours" reason="No published structure map with contours near the subject was retrieved." />}
      </S>
      <S k="xsec">
        <FigurePanel p={m.panels.xsec} />
        {m.panels.regionalProfiles.length ? m.panels.regionalProfiles.map(p => <FigurePanel key={p.id} p={p} />) : <Note title="Regional profile from published maps" reason="No regional cross-section was sampled from published structure maps for this investigation." />}
      </S>
      <S k="completions"><FigurePanel p={m.panels.completions} /><FigurePanel p={m.panels.tests} /></S>
      <S k="logs">
        {m.panels.logs.map(p => <FigurePanel key={p.id} p={p} />)}
        {m.digitized.length > 0 && <><h3>Digitized scanned logs</h3><Table head={["Scan", "Curves", "Depth calibration", "Confidence", "Usable", "Quality control"]} rows={m.digitized.map(x => [<>{x.scan} <span className={r.ref}>[{x.ref}]</span></>, x.curves, x.calibration, x.confidence, x.usable ? "Yes" : "No", x.qc])} />{m.panels.digitized.map(p => <FigurePanel key={p.id} p={p} />)}</>}
        <p className={r.caption}>{m.logs.lines.join(" ")}</p>
      </S>
      <S k="formations">
        {m.formations.length > 0 && <div className={r.scroll}><table className={r.table}><thead><tr><th>Formation</th><th>At the subject</th><th>Offset tops (ft)</th><th>Offset wells</th><th>Structure</th><th>Assessment</th></tr></thead><tbody>
          {m.formations.map(x => <tr key={x.name}><td><strong>{x.name}</strong></td><td>{x.subjectStatus}{x.subjectDepthFt !== null && <small>{Math.round(x.subjectDepthFt).toLocaleString()} ft · {x.subjectDepthBasis}</small>}</td><td>{x.offsetDepthFt ? `${Math.round(x.offsetDepthFt[0]).toLocaleString()}–${Math.round(x.offsetDepthFt[1]).toLocaleString()}` : "—"}</td><td>{x.offsetsPerforated} perforated · {x.offsetsOilOnTest} oil on test · {x.offsetsIsolatedOil} isolated</td><td>{x.structure ?? "—"}</td><td>{[x.target, ...x.claims.map(c => `claim ${c.n} (${c.standing})`)].filter(Boolean).join("; ") || "—"}</td></tr>)}
        </tbody></table></div>}
        <p className={r.caption}>Offset wells: offsets that perforated the formation, those whose initial test recovered oil, and those whose test isolated this formation. Commingled tests cannot be assigned to one formation.</p>
        <h3>Bypassed pay and undeveloped intervals</h3>
        {m.targets.length ? m.targets.map(t => <div key={t.label} className={r.target}><strong>{t.label}</strong><p>{t.items.length ? t.items.join("; ") + "." : "None identified."}</p><small>{t.note}</small></div>) : <p>No interval inventory was made for a subject well.</p>}
        {claimsBy("hypothesis").map(x => <p key={x.n} className={r.hyp}>Hypothesis (claim {x.n}): {x.c.statement}</p>)}
      </S>
      <S k="petro">
        {m.petro.length ? <><p className={r.caption}>Log-derived estimates for the evaluated wells, not core measurements. Every parameter is listed with its source; none is assumed.</p>
          {m.petro.map(p => <div key={p.ref} className={r.petro}>
            <h3>{p.title} · {p.well}{p.digitized ? " · digitized curves" : ""}</h3>
            <small>Log {p.logId}; gross {fmtNum(p.grossFt)} ft; {p.samples}. Source <span className={r.ref}>{p.ref}</span>.</small>
            {p.models.length ? <Table head={["Model", "Used"]} rows={p.models.map(x => [x.label, x.value])} /> : <small>The evaluation does not state its models.</small>}
            {p.parameters.length > 0 && <Table head={["Parameter", "Value", "Source", "Evidence"]} rows={p.parameters.map(x => [x.name, x.value, x.source, <span key="r" className={r.ref}>{x.ref}</span>])} />}
            {p.stats.length > 0 && <Table head={["Property", "Mean", "P10", "P50", "P90"]} rows={p.stats.map(x => [x.property, x.mean, x.p10, x.p50, x.p90])} />}
            <p>Lithology: {p.lithology ?? "not identified"}. Net reservoir: {p.netReservoir}. Net pay: {p.netPay}</p>
            {p.flags.length > 0 && <small>Flags: {p.flags.join(" ")}</small>}
            <small>Validation: {p.validation}</small>
          </div>)}</> : <Note title="Petrophysical interpretation" reason="No log interval was evaluated: no digital log was attached, and no scanned log was digitized with usable curves. Porosity, saturation, shale volume, lithology and net pay are therefore not stated." />}
      </S>
      <S k="hc">
        {m.hcIntervals.length ? <><Table head={["Formation", "Well", "Interval (ft)", "Thickness (ft)", "Mean φ", "Mean Sw", "Fluid evidence", "Source"]} rows={m.hcIntervals.map(h => [h.formation, h.well, `${fmtNum(h.topFt)}–${fmtNum(h.baseFt)}`, fmtNum(h.thicknessFt), h.meanPorosity, h.meanSw, h.fluidEvidence, <span key="r" className={r.ref}>{h.ref}</span>])} />
          <p className={r.caption}>Contiguous intervals meeting the evaluation&apos;s stated pay cutoffs. An interval is hydrocarbon-bearing on the evidence only where fluid evidence (a test, show or production) is cited; otherwise it is a log indication.</p></>
          : <Note title="Hydrocarbon-bearing intervals" reason={m.petro.length ? "The log evaluations reported no interval meeting their pay cutoffs, or none had cutoffs to apply." : "No log interval was evaluated, so no hydrocarbon-bearing interval is identified from logs."} />}
      </S>
      <S k="calcs">
        <div className={r.calcs}>{cards("calcs")}</div>
        {m.volumesNote && <Note title="Volumes in place" reason={m.volumesNote} />}
        {geoCalcs.length > 0 && <><h3>Geological calculations</h3><div className={r.calcs}>{geoCalcs.map((x, k) => <CalcBox key={k} x={x} />)}</div></>}
      </S>
      <S k="production">
        <FigurePanel p={m.panels.production} />
        {m.production.leases.length > 0 && <Table head={["Lease", "Reported", "Months", "Cumulative oil (online)", "Source"]} rows={m.production.leases.map(x => [x.lease, x.span, String(x.months), x.cumulativeOil, x.ref])} />}
        {m.production.declines.length > 0 && <><h3>Decline fits</h3><Table head={["Lease", "Window", "b", "Current decline", "R²", "Remaining to limit", "Source"]} rows={m.production.declines.map(x => [x.lease, x.window, x.b, x.currentDecline, x.rSquared, x.remaining, x.ref])} /></>}
        {m.production.fields.length > 0 && <><h3>Field production</h3><Table head={["Field", "Number", "Discovered", "Depth", "Cumulative oil", "As of", "Source"]} rows={m.production.fields.map(x => [x.name, x.number, x.discovery, x.depth, x.cumulativeOil, x.asOf, x.ref])} />{m.panels.fieldProduction.map(p => <FigurePanel key={p.id} p={p} />)}</>}
        {forecasts.length > 0 && <><h3>Production forecasts</h3><div className={r.calcs}>{forecasts}</div></>}
      </S>
      <S k="recovery">
        {recovery.length ? <><Table head={["Scenario", "Classification", "Result", "Source"]} rows={recovery.map(x => [x.title, x.classificationLabel, x.result ?? `Stopped: ${x.stop?.reason ?? ""}`, x.ref])} /><div className={r.calcs}>{cards("recovery")}</div></>
          : <Note title="Recovery scenarios" reason={m.engineering.some(x => x.group === "volumetrics" || x.group === "legacy_oip") ? "No recovery or EOR calculation is in the evidence." : "No recovery scenario was calculated: recovery needs oil in place, which was not calculated from evidence."} />}
      </S>
      <S k="economics">
        {econ.length ? <><div className={`${r.assessment} ${r.partial}`}><strong>Screening, not an appraisal</strong><p>Economic screening tests whether a development case could be worth further work under the stated assumptions. It is not a valuation, a fair-market appraisal or a reserves report; every assumption and its basis is listed.</p></div><div className={r.calcs}>{econ}</div></>
          : <Note title="Economic screening" reason="No economic screening was run in this investigation." />}
      </S>
      <S k="interpretation">{STANDING.map(([st, label, cls]) => { const list = claimsBy(st); return list.length ? <div key={st}><h3 className={cls}>{label}</h3>{list.map(x => <div key={x.n} className={r.claim}><p><span className={r.claimNo}>{x.n}</span>{x.c.statement}</p>{x.c.reasoning && <small>Reasoning: {x.c.reasoning}</small>}<span className={r.ref}>{x.c.basis}, {x.c.scope} · evidence {x.c.evidence.join(", ")}</span></div>)}</div> : null; })}{!f?.claims.length && <p>No claims were accepted.</p>}</S>
      <S k="development">
        {rec ? <div className={`${r.rec} ${r[rec.code] ?? ""}`}><div className={r.recLabel}>{rec.label}</div><p>{rec.reasoning}</p>{rec.restsOn.length > 0 && <small>Rests on claims {rec.restsOn.join(", ")}.</small>}</div> : <p>No recommendation was accepted.</p>}
        <h3>Next steps</h3>{rec?.nextSteps.length ? <ul>{rec.nextSteps.map((x, k) => <li key={k}>{x}</li>)}</ul> : <p>None stated.</p>}
        {m.development.furtherResearch.length > 0 && <><h3>Further research</h3><ul>{m.development.furtherResearch.map((x, k) => <li key={k}>{x}</li>)}</ul></>}
        <p className={r.caption}>Candidate intervals are in section {sectionNumber(m, "formations")}; data that would change this recommendation are in section {sectionNumber(m, "requests")}.</p>
      </S>
      <S k="requests">
        {m.dataRequests.length ? <Table head={["Item", "From", "Why", "Would change"]} rows={m.dataRequests.map(x => [<strong key="i">{x.item}</strong>, x.from, x.why, x.wouldChange])} /> : <p>The investigation recorded no targeted data request.</p>}
        {m.stoppedCalculations.length > 0 && <><h3>Calculations stopped for missing inputs</h3><Table head={["Calculation", "Missing or invalid", "Source"]} rows={m.stoppedCalculations.map(x => [x.title, x.missing, x.ref])} /></>}
      </S>
      <S k="uncertainty">
        <p>{m.risks.uncertainty || "No statement of uncertainty was accepted."}</p>
        <h3>Limitations</h3><ul>{m.risks.limitations.map((l, k) => <li key={k}>{l}</li>)}</ul>
        {m.risks.gaps.length > 0 && <><h3>Evidence that could not be obtained</h3><ul>{m.risks.gaps.map((l, k) => <li key={k}>{l}</li>)}</ul></>}
        {m.risks.contradictions.length > 0 && <><h3>Contradictions</h3><ul>{m.risks.contradictions.map((l, k) => <li key={k}>{l}</li>)}</ul></>}
        {m.risks.openHypotheses.length > 0 && <><h3>Unresolved hypotheses</h3><ul>{m.risks.openHypotheses.map((l, k) => <li key={k}>{l}</li>)}</ul></>}
      </S>
      <S k="sources">
        <p className={r.caption}>Every evidence item the investigation retrieved or calculated. Filings link to the Railroad Commission of Texas record; SHA-256 identifies the exact document retained.</p>
        <div className={r.scroll}><table className={r.table}><tbody>{m.sources.map(x => <tr key={x.id} id={`src-${x.id}`}><td className={r.mono}>{x.id}</td><td>{x.kind}</td><td>{x.url ? <a href={x.url} target="_blank" rel="noreferrer">{x.label}</a> : x.label}{(x.locator || x.sha256) && <small>{[x.locator, x.sha256 ? `SHA-256 ${x.sha256}` : null].filter(Boolean).join(" · ")}</small>}</td></tr>)}</tbody></table></div>
      </S>
      <footer className={r.provenance}>{m.provenance}</footer>
  </>;
}
