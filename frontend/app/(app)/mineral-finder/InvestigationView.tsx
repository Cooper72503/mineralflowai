"use client";
import { Fragment, useEffect, useState } from "react";
import Link from "next/link";
import { useApiFetch } from "@/lib/trrc/use-api-fetch";
import StructureMap, { TestRatesChart, type StructureData } from "./StructureMap";
import { RECOMMENDATION, STATUS } from "./BrainEntry";
import { COMPONENT_LABEL, type AssessmentComponent } from "@/lib/brain/ledger";
import styles from "./finder.module.css";
import b from "./brain.module.css";

/**
 * One deep geological investigation: live progress while the Brain works, then
 * the recommendation, the finding with confirmed findings separated from
 * interpretations and untested hypotheses, the well's formation column and
 * intervals, the structural interpretation, the calculations, every retrieved
 * document and evidence item, and the full audit.
 */
type Ev = { id: string; tool: string; kind: string; summary: string; source: { label: string; url?: string; sha256?: string; locator?: string }; scope: { level: string; subject: string }; data: unknown; derivedFrom?: string[]; comparisonOnly?: boolean; assessment?: { relevance: string; reliability: string; reason: string } };
type Claim = { statement: string; basis: string; scope: string; standing?: "established" | "interpretation" | "hypothesis"; hypothesis?: string; quantities: { value: number; unit: string; evidence: string; path: string }[]; evidence: string[]; reasoning: string };
type DataRequest = { item: string; from: string; why: string; wouldChange: string };
type Finding = { finding: string; claims: Claim[]; uncertainty: string; limitations: string[]; furtherResearch: string[]; recommendation?: string; recommendationReasoning?: string; recommendationClaims?: number[]; nextSteps?: string[];
  assessment?: { coverage: "complete" | "partial"; components: { component: AssessmentComponent; status: "completed" | "partial" | "not_assessed"; evidence: string[]; note: string }[] }; dataRequests?: DataRequest[] };
type Entry = { seq: number; type: string; [k: string]: unknown };
type ProgressEvent = { seq: number; turn: number; type: string; tool?: string; ok?: boolean; evidence?: string[]; text: string };
type Doc = { name: string; label: string; contentType: string; bytes: number; evidence: string[]; url: string | null; storagePath: string | null };
type Row = { id: string; kind: string; title: string; status: string; stage: string; turns: number; cost_usd: number; max_usd: number; model: string | null; outcome: string | null; request_json: { api10?: string; objective?: string }; progress_json: ProgressEvent[]; documents_json: Doc[]; error_summary: string | null; started_at: string | null; finished_at: string | null; created_at: string;
  result_json?: { finding: Finding | null; maxTurns: number; ledger: { entries: Entry[]; evidence: Ev[] }; calls: { turn: number; seconds: number; outputTokens: number; costUsd: number | null; toolCalls: number }[]; events: ProgressEvent[] } | null; audit_md?: string | null };

const TOOL: Record<string, string> = { lookup_well: "Looked up the well", find_nearby_wells: "Searched offsets, dry holes and nearby fields", find_fields: "Searched TRRC fields", list_field_wells: "Listed the field's wells", find_wells_around_field: "Examined the field's edges", find_candidate_wells: "Screened candidate wells",
  get_completion_records: "Read completion filings", get_lease_production: "Read lease production", find_scanned_logs: "Searched scanned logs", retrieve_log_header: "Read a log header", check_trrc_well_logs: "Checked TRRC log index", search_published_studies: "Searched published studies",
  structure_from_tops: "Mapped structure", reconcile_formation_picks: "Reconciled formation picks", analyze_test_rates: "Analyzed test rates against structure", interval_inventory: "Inventoried completed and uncompleted intervals", classify_edge_wells: "Placed edge wells on structure",
  fit_production_decline: "Fitted a production decline", oil_in_place: "Calculated oil in place", record_hypothesis: "Recorded a hypothesis", update_hypothesis: "Tested a hypothesis", assess_evidence: "Assessed evidence", record_gap: "Recorded an evidence gap", decline_step: "Declined a step", record_contradiction: "Recorded a contradiction", conclude: "Submitted a conclusion" };
const STANDING: [NonNullable<Claim["standing"]>, string, string, string][] = [["established", "Confirmed by evidence", b.green, "Stated directly by a cited record, study or MineralFlow calculation."], ["interpretation", "Interpretations", b.blue, "Inferred from the evidence; the reasoning is shown."], ["hypothesis", "Untested hypotheses", b.yellow, "Proposed but not demonstrated; they need the evidence listed in next steps."]];
const fmtApi = (a?: string | null) => a ? a.replace(/^42(\d{3})(\d{5})$/, "42-$1-$2") : "";
const when = (iso: string | null) => iso ? new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "—";
const minutes = (a: string | null, z: string | null) => a ? Math.max(0, Math.round(((z ? Date.parse(z) : Date.now()) - Date.parse(a)) / 60000)) : null;
const EvRef = ({ id }: { id: string }) => <a href={`#ev-${id}`} className={b.mono}>[{id}]</a>;

export default function InvestigationView({ id }: { id: string }) {
  const apiFetch = useApiFetch();
  const [row, setRow] = useState<Row | null>(null), [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let gone = false, timer: ReturnType<typeof setTimeout> | null = null;
    const load = async (full: boolean) => {
      try {
        const r = await apiFetch(`/api/brain/investigations/${id}?${full ? "full=1&" : ""}t=${Date.now()}`); const j = await r.json();
        if (!r.ok) throw Error(j.error ?? "Investigation unavailable");
        if (gone) return;
        const done = j.data.status === "complete" || j.data.status === "failed";
        if (done && !full) return load(true);
        setRow(j.data); setError(null);
        if (!done) timer = setTimeout(() => load(false), 4000);
      } catch (e) { if (!gone) { setError(e instanceof Error ? e.message : String(e)); timer = setTimeout(() => load(false), 8000); } }
    };
    void load(false);
    return () => { gone = true; if (timer) clearTimeout(timer); };
  }, [apiFetch, id]);

  if (!row) return <div className={styles.page}><div className={styles.root}>{error ? <div role="alert" className={styles.error}>{error}</div> : <p>Loading the investigation…</p>}</div></div>;
  const active = row.status === "queued" || row.status === "running";
  const res = row.result_json ?? null, f = res?.finding ?? null;
  const evidence = res?.ledger.evidence ?? [], entries = res?.ledger.entries ?? [];
  const byId = new Map(evidence.map(e => [e.id, e]));
  const [statusLabel, statusCls] = STATUS[row.status] ?? [row.status, b.grey];
  const rec = f?.recommendation ? RECOMMENDATION[f.recommendation] : null;
  const maxTurns = res?.maxTurns ?? 40, mins = minutes(row.started_at, row.finished_at);
  const events = (res?.events ?? row.progress_json ?? []).slice().reverse();
  return <div className={styles.page}><div className={styles.root}>
    <div className={styles.heading}><div><h1>{row.title}</h1><p>Deep geological investigation by the MineralFlow Brain. Every statement below traces to a retrieved record, a published study or a MineralFlow calculation.</p>{row.request_json.objective && <p><strong>Objective.</strong> {row.request_json.objective}</p>}</div>
      <div className={styles.actions}><Link href="/mineral-finder" className={styles.button}>Mineral Finder</Link>{f && <Link className={styles.primary} href={`/mineral-finder/investigations/${id}/report`}>Geological report</Link>}{f && <a className={styles.button} href={`/api/brain/investigations/${id}/report`}>Report PDF</a>}{row.audit_md && <a className={styles.button} href={`/api/brain/investigations/${id}/audit`}>Download audit</a>}</div></div>
    {error && <div role="alert" className={styles.error}>{error}</div>}

    <div className={styles.card}>
      <div className={b.claimHead}><span className={`${b.pill} ${rec && !active ? rec[1] : statusCls}`}>{rec && !active ? rec[0] : statusLabel}</span>{row.outcome && row.outcome !== "concluded" && <span className={`${b.pill} ${b.red}`}>{row.outcome.replace(/_/g, " ")}</span>}</div>
      <div className={styles.stage}>{row.stage}</div>
      <div className={b.meta}><span>Started {when(row.started_at ?? row.created_at)}</span>{mins !== null && <span>{mins} min{active ? " so far" : ""}</span>}<span>Turn {row.turns} of {maxTurns}</span><span>${Number(row.cost_usd).toFixed(2)} of ${Number(row.max_usd).toFixed(2)} limit</span>{row.model && <span>{row.model}</span>}</div>
      {active && <><div className={b.bar} role="progressbar" aria-valuemin={0} aria-valuemax={maxTurns} aria-valuenow={row.turns}><div style={{ width: `${Math.min(100, (row.turns / maxTurns) * 100)}%` }} /></div>
        <p className={styles.note}>The work continues on the server if you close this page; this page refreshes itself. The Brain usually finishes well before its turn budget.</p></>}
      {row.error_summary && <p className={styles.error}>{row.error_summary}</p>}
    </div>

    {(active || !f) && events.length > 0 && <div className={styles.card}><h2>{active ? "Live activity" : "Activity"}</h2><ul className={b.feed}>{events.slice(0, active ? 40 : 200).map(e => <li key={e.seq}>
      <span>Turn {e.turn}</span><span aria-hidden>{e.type === "result" ? (e.ok ? "✓" : "✗") : e.type === "gate" ? "§" : e.type === "call" ? "→" : "·"}</span>
      <span><span className={b.what}>{e.type === "call" ? TOOL[e.tool ?? ""] ?? e.tool : e.type === "result" ? `${TOOL[e.tool ?? ""] ?? e.tool}: ${e.text}` : e.type === "reasoning" ? "Reasoning" : e.type === "stated" ? "Stated" : e.type === "gate" ? "Evidence gates" : "Stopped"}</span>{e.evidence?.length ? <> {e.evidence.map(x => <span key={x} className={b.mono}> {x}</span>)}</> : null}
        {(e.type === "reasoning" || e.type === "stated" || e.type === "gate" || e.type === "stopped" || (e.type === "call" && e.tool !== "assess_evidence")) && <div className={b.detail}>{e.text}</div>}</span>
    </li>)}</ul></div>}

    {f && <>
      {rec && <div className={`${b.recommend} ${b[f.recommendation ?? "not_applicable"]}`}><h2>Recommendation</h2><div className={b.recommendLabel}>{rec[0]}</div><p>{f.recommendationReasoning}</p>
        {!!f.recommendationClaims?.length && <small>Rests on claims {f.recommendationClaims.join(", ")}.</small>}
        {!!f.nextSteps?.length && <><h3>Next steps</h3><ul>{f.nextSteps.map((x, i) => <li key={i}><p>{x}</p></li>)}</ul></>}</div>}
      <div className={styles.card}><h2>Finding</h2><p className={b.finding}>{f.finding}</p><p><strong>Uncertainty.</strong> {f.uncertainty}</p></div>
      {f.assessment && <div className={styles.card}><h2>Assessment coverage <span className={`${b.pill} ${f.assessment.coverage === "complete" ? b.green : b.yellow}`}>{f.assessment.coverage === "complete" ? "Complete reservoir assessment" : "Partial assessment"}</span></h2>
        <small>{f.assessment.coverage === "complete" ? "Every component was completed on cited evidence." : "Not every component was completed; the finding covers only what is marked completed."}</small>
        <div className={styles.table}><table><thead><tr><th>Component</th><th>Status</th><th>Evidence</th><th>Note</th></tr></thead><tbody>{f.assessment.components.map(c => <tr key={c.component}><td>{COMPONENT_LABEL[c.component] ?? c.component}</td><td><span className={`${b.pill} ${c.status === "completed" ? b.green : c.status === "partial" ? b.yellow : b.grey}`}>{c.status.replace(/_/g, " ")}</span></td><td>{c.evidence.map(x => <EvRef key={x} id={x} />)}</td><td>{c.note}</td></tr>)}</tbody></table></div></div>}
      {!!f.dataRequests?.length && <div className={styles.card}><h2>Data requests</h2><small>Evidence the investigation could not obtain after trying, and what it would change.</small>
        <div className={styles.table}><table><thead><tr><th>Item</th><th>From</th><th>Why</th><th>Would change</th></tr></thead><tbody>{f.dataRequests.map((d, k) => <tr key={k}><td>{d.item}</td><td>{d.from}</td><td>{d.why}</td><td>{d.wouldChange}</td></tr>)}</tbody></table></div></div>}
      {STANDING.map(([st, label, cls, note]) => { const list = f.claims.map((c, i) => ({ c, n: i + 1 })).filter(x => (x.c.standing ?? "established") === st); return list.length ? <div className={styles.card} key={st}>
        <h2><span className={`${b.pill} ${cls}`}>{label}</span></h2><small>{note}</small>
        {list.map(({ c, n }) => <div className={b.claim} key={n}><div className={b.claimHead}><span className={b.mono}>{n}.</span><span className={`${b.pill} ${b.grey}`}>{c.basis}</span><span className={`${b.pill} ${b.grey}`}>{c.scope}</span>{c.hypothesis && <span className={`${b.pill} ${b.yellow}`}>{c.hypothesis}</span>}</div>
          <p style={{ color: "var(--text)" }}>{c.statement}</p>
          {c.reasoning && <p><em>Reasoning:</em> {c.reasoning}</p>}
          {!!c.quantities.length && <div className={b.bound}>{c.quantities.map((q, k) => <span key={k}>{q.evidence} {q.path} = {q.value} {q.unit}{k < c.quantities.length - 1 ? " · " : ""}</span>)}</div>}
          <small>Evidence {c.evidence.map(x => <EvRef key={x} id={x} />)}</small>
        </div>)}</div> : null; })}

      <WellProfile evidence={evidence} subject={row.request_json.api10 ?? null} />
      <Structure evidence={evidence} />
      <Calculations evidence={evidence} />

      <div className={styles.card}><h2>Hypotheses tested</h2>{entries.filter(e => e.type === "hypothesis").map(h => { const u = [...entries].reverse().find(x => x.type === "hypothesis_update" && x.id === h.id) as (Entry & { status: string; evidence: string[]; reason: string }) | undefined; const cls = u?.status === "supported" ? b.green : u?.status === "refuted" ? b.red : b.yellow; return <div className={b.claim} key={h.seq}>
        <div className={b.claimHead}><span className={b.mono}>{String(h.id)}</span><span className={`${b.pill} ${cls}`}>{u?.status ?? "untested"}</span></div><p style={{ color: "var(--text)" }}>{String(h.statement)}</p><p><em>Test:</em> {String(h.test)}</p>{u && <p><em>Result:</em> {u.reason} {u.evidence.map(x => <EvRef key={x} id={x} />)}</p>}</div>; })}
        {!entries.some(e => e.type === "hypothesis") && <p>No hypotheses were recorded.</p>}</div>

      <div className={b.grid2}>
        <div className={styles.card}><h2>Contradictions</h2>{entries.filter(e => e.type === "contradiction").map(c => <div className={b.claim} key={c.seq}><p>{String(c.description)} {(c.evidence as string[]).map(x => <EvRef key={x} id={x} />)}</p><p><em>Resolution:</em> {String(c.resolution)}</p></div>)}{!entries.some(e => e.type === "contradiction") && <p>None recorded.</p>}</div>
        <div className={styles.card}><h2>Evidence gaps</h2>{entries.filter(e => e.type === "gap").map(g => <div className={b.claim} key={g.seq}><p style={{ color: "var(--text)" }}>{String(g.missing)}</p><p><em>Needed for:</em> {String(g.why)}</p>{Array.isArray(g.toolsTried) && <p><em>Tools tried:</em> {(g.toolsTried as string[]).join(", ")}</p>}<p><em>Effect:</em> {String(g.effect)}</p></div>)}{!entries.some(e => e.type === "gap") && <p>None recorded.</p>}
          {entries.some(e => e.type === "step_declined") && <><h3>Steps declined</h3>{entries.filter(e => e.type === "step_declined").map(d => <p key={d.seq}><strong>{String(d.step)}</strong>: {String(d.reason)}</p>)}</>}</div>
      </div>
      <div className={b.grid2}>
        <div className={styles.card}><h2>Limitations</h2><ul>{f.limitations.map((x, i) => <li key={i}><p>{x}</p></li>)}</ul></div>
        <div className={styles.card}><h2>Further research</h2><ul>{f.furtherResearch.map((x, i) => <li key={i}><p>{x}</p></li>)}</ul></div>
      </div>
    </>}

    {!!row.documents_json?.length && <div className={`${styles.card}`}><h2>Retrieved documents ({row.documents_json.length})</h2><div className={styles.table}><table><thead><tr><th>Document</th><th>Cited as</th><th>Copy</th><th>Source</th></tr></thead><tbody>
      {row.documents_json.map(d => <tr key={d.name}><td>{d.label}<small className={b.mono}>{d.name.slice(0, 12)}… · {(d.bytes / 1e6).toFixed(2)} MB</small></td><td>{d.evidence.map(x => <EvRef key={x} id={x} />)}</td><td>{d.storagePath ? <a href={`/api/brain/investigations/${id}/documents/${d.name}`} target="_blank" rel="noreferrer">Open</a> : "—"}</td><td>{d.url ? <a href={d.url} target="_blank" rel="noreferrer">TRRC ↗</a> : "—"}</td></tr>)}
    </tbody></table></div></div>}

    {!!evidence.length && <div className={styles.card}><h2>Evidence register ({evidence.length})</h2><small>Evidence enters only from MineralFlow&apos;s tools. Assessment is the Brain&apos;s judgement of relevance and reliability.</small>
      <div className={styles.table} style={{ maxHeight: 560, overflowY: "auto" }}><table><thead><tr><th>Id</th><th>Kind</th><th>Summary</th><th>Source</th><th>Assessment</th></tr></thead><tbody>
        {evidence.map(e => <tr key={e.id} id={`ev-${e.id}`}><td className={b.mono}>{e.id}</td><td>{e.kind}{e.comparisonOnly ? " (comparison only)" : ""}<small>{e.scope.level}</small></td><td>{e.summary}{e.derivedFrom?.length ? <small>from {e.derivedFrom.join(", ")}</small> : null}</td>
          <td>{e.source.url ? <a href={e.source.url} target="_blank" rel="noreferrer">{e.source.label}</a> : e.source.label}{e.source.locator && <small>{e.source.locator}</small>}</td>
          <td>{e.assessment ? <><span className={b.mono}>{e.assessment.relevance}/{e.assessment.reliability}</span><small>{e.assessment.reason}</small></> : <small>not assessed</small>}</td></tr>)}
      </tbody></table></div>
      <details className={b.details}><summary>Raw evidence data<span>every field the tools returned</span></summary>{evidence.map(e => <details className={b.details} key={e.id}><summary>{e.id} · {e.tool}</summary><pre>{JSON.stringify(e.data, null, 2).slice(0, 20000)}</pre></details>)}</details>
    </div>}

    {!!entries.length && <div className={styles.card}><h2>Full sequence</h2><small>Every reasoning step, tool call, result and gate decision, in order.</small>
      <details className={b.details}><summary>Show {entries.length} steps</summary><ol style={{ fontSize: "0.76rem", color: "var(--muted)" }}>{entries.map(e => <li key={e.seq}>{e.type === "tool_call" ? <>Called <span className={b.mono}>{String(e.tool)}</span> <span className={b.mono} style={{ color: "var(--faint)" }}>{JSON.stringify(e.input).slice(0, 300)}</span></> : e.type === "tool_result" ? <>{e.ok ? "Result" : "Error"} from <span className={b.mono}>{String(e.tool)}</span> {(e.evidence as string[]).join(", ")}{!e.ok && `: ${String(e.note)}`}</> : e.type === "reasoning" || e.type === "model_text" ? <>{e.type === "reasoning" ? "Reasoning" : "Stated"}: {String(e.text)}</> : e.type === "conclusion_rejected" ? <>Conclusion rejected: {(e.problems as string[]).join(" ")}</> : e.type === "stopped" ? <>Stopped: {String(e.reason)}</> : <>Recorded {e.type.replace(/_/g, " ")}</>}</li>)}</ol></details>
      {res?.calls?.length ? <details className={b.details}><summary>Inference cost per turn<span>${Number(row.cost_usd).toFixed(2)} total</span></summary><div className={styles.table}><table><thead><tr><th>Turn</th><th>Seconds</th><th>Output tokens</th><th>Tool calls</th><th>Cost</th></tr></thead><tbody>{res.calls.map(c => <tr key={c.turn}><td>{c.turn}</td><td>{c.seconds.toFixed(0)}</td><td>{c.outputTokens.toLocaleString()}</td><td>{c.toolCalls}</td><td>{c.costUsd === null ? "—" : `$${c.costUsd.toFixed(3)}`}</td></tr>)}</tbody></table></div></details> : null}
    </div>}
    {byId.size === 0 && !active && !f && <p className={styles.note}>No evidence was recorded.</p>}
  </div></div>;
}

/** The subject well: identity, formation column, completed and uncompleted intervals, and candidate targets. */
export function WellProfile({ evidence, subject }: { evidence: Ev[]; subject: string | null }) {
  if (!subject) return null;
  const look = evidence.find(e => e.tool === "lookup_well" && e.scope.subject === subject);
  const inv = [...evidence].reverse().find(e => e.tool === "interval_inventory" && (e.data as { subject?: { api10: string } | null }).subject?.api10 === subject);
  const L = look?.data as { mapSymbol: string | null; location: { lat: number; lng: number; source: string | null } | null; associations: { district: string; lease: string | null; wellNumber: string | null; field: string; operator: string | null; county: string | null; apiDepthFt: number | null }[] } | undefined;
  type Col = { name: string; depthFt: number; depthBasis: string; penetrated: boolean | null; perforated: boolean };
  const S = (inv?.data as { subject?: { hasFilings: boolean; depthReachedFt: number | null; depthSource: string | null; topsBasis: string; column: Col[]; behindPipeCandidates: { formation: string; subjectTopFt: number; wellsWithOilOnTest: number; wellsWithIsolatedOilTest?: number; topBasis: string }[]; unconfirmedCandidates: string[]; deeperUndevelopedCandidates: string[]; note: string } } | undefined)?.subject;
  const offsets = (inv?.data as { offsetFormations?: { formation: string; wellsPerforated: number; wellsWithOilOnTest: number; wellsWithIsolatedOilTest?: number; perforatedFromFt: number; perforatedToFt: number }[] } | undefined)?.offsetFormations ?? [];
  const subjWell = (inv?.data as { perWell?: { api10: string; completions: { fromFt: number; toFt: number; formations: string[]; testOilBopd: number | null; testWaterBwpd: number | null; filed: string | null; evidence: string }[] }[] } | undefined)?.perWell?.find(w => w.api10 === subject);
  const filings = evidence.filter(e => e.tool === "get_completion_records" && e.scope.subject === subject);
  return <div className={styles.card}><h2>Well profile · {fmtApi(subject)}</h2>
    {L ? <dl className={b.kv}><dt>TRRC map status</dt><dd>{L.mapSymbol ?? "Not mapped"} <EvRef id={look!.id} /></dd>{L.associations.map((a, i) => <Fragment key={i}><dt>{i === 0 ? "Field and lease" : ""}</dt><dd>{a.field} · {a.district}-{a.lease ?? "?"} #{a.wellNumber ?? "?"} · {a.operator ?? "operator unknown"}{a.apiDepthFt ? ` · API depth ${a.apiDepthFt.toLocaleString()} ft` : ""}</dd></Fragment>)}
      {L.location && <><dt>Location</dt><dd>{L.location.lat.toFixed(5)}, {L.location.lng.toFixed(5)}{L.location.source ? ` · ${L.location.source}` : ""}</dd></>}
      <dt>Completion filings</dt><dd>{filings.filter(x => x.kind === "record").length ? filings.filter(x => x.kind === "record").map(x => <EvRef key={x.id} id={x.id} />) : "None on file electronically; paper records are TRRC imaged records (browser only)."}</dd></dl>
      : <p>The well was not looked up in this investigation.</p>}
    {S ? <>
      <h3>Formations penetrated</h3><p>{S.depthReachedFt ? `Depth reached ${S.depthReachedFt.toLocaleString()} ft (${S.depthSource}).` : "The depth the well reached is not on record."} Tops: {S.topsBasis}.</p>
      {S.column.length ? <div className={styles.table}><table><thead><tr><th>Formation</th><th>Top (ft)</th><th>Basis</th><th>Penetrated</th><th>Completed</th></tr></thead><tbody>{S.column.map(c => <tr key={c.name}><td>{c.name}</td><td>{c.depthFt.toLocaleString()}</td><td><small>{c.depthBasis}</small></td><td>{c.penetrated === null ? <span className={`${b.pill} ${b.grey}`}>unknown</span> : c.penetrated ? "Yes" : "No"}</td><td>{c.perforated ? <span className={`${b.pill} ${b.green}`}>perforated</span> : c.penetrated ? <span className={`${b.pill} ${b.yellow}`}>uncompleted</span> : "—"}</td></tr>)}</tbody></table></div> : <p>No formation tops are identifiable for this well or a well within 1.5 mi.</p>}
      <h3>Completed intervals</h3>{subjWell?.completions.length ? <div className={styles.table}><table><thead><tr><th>Interval (ft)</th><th>Formation</th><th>Test (oil / water, bbl/d)</th><th>Filed</th></tr></thead><tbody>{subjWell.completions.map((c, i) => <tr key={i}><td>{c.fromFt.toLocaleString()}–{c.toFt.toLocaleString()}</td><td>{c.formations.join(", ")}</td><td>{c.testOilBopd ?? "—"} / {c.testWaterBwpd ?? "—"}</td><td>{c.filed ?? "—"} <EvRef id={c.evidence} /></td></tr>)}</tbody></table></div> : <p>No completed interval is on record electronically.</p>}
      <h3>Uncompleted intervals</h3>{S.column.filter(c => c.penetrated && !c.perforated).length ? <p>{S.column.filter(c => c.penetrated && !c.perforated).map(c => `${c.name} (${c.depthFt.toLocaleString()} ft)`).join("; ")}.</p> : <p>{S.depthReachedFt === null ? "Not identifiable: without the well's depth or records, which formations it penetrated but did not complete is unknown." : "None identified."}</p>}
      <h3>Potential redevelopment targets <span className={`${b.pill} ${b.yellow}`}>candidates, not proven pay</span></h3>
      {S.behindPipeCandidates.length > 0 && <p><strong>Behind pipe:</strong> {S.behindPipeCandidates.map(c => `${c.formation} at ${c.subjectTopFt.toLocaleString()} ft (${c.topBasis}; oil on test in ${c.wellsWithOilOnTest} offsets, ${c.wellsWithIsolatedOilTest ?? 0} isolated)`).join("; ")}.</p>}
      {S.deeperUndevelopedCandidates.length > 0 && <p><strong>Deeper, undeveloped here:</strong> {S.deeperUndevelopedCandidates.join(", ")}.</p>}
      {S.unconfirmedCandidates.length > 0 && <p><strong>Unconfirmed (penetration unknown):</strong> {S.unconfirmedCandidates.join(", ")}.</p>}
      {!S.behindPipeCandidates.length && !S.deeperUndevelopedCandidates.length && !S.unconfirmedCandidates.length && <p>No candidate interval was identified from the offsets.</p>}
      <small>{S.note} Source <EvRef id={inv!.id} />.</small>
      {offsets.length > 0 && <><h3>What the offsets completed</h3><div className={styles.table}><table><thead><tr><th>Formation</th><th>Offsets perforated</th><th>Oil on test</th><th>Isolated oil tests</th><th>Perforated depths (ft)</th></tr></thead><tbody>{offsets.map(o => <tr key={o.formation}><td>{o.formation}</td><td>{o.wellsPerforated}</td><td>{o.wellsWithOilOnTest}</td><td>{o.wellsWithIsolatedOilTest ?? "—"}</td><td>{o.perforatedFromFt.toLocaleString()}–{o.perforatedToFt.toLocaleString()}</td></tr>)}</tbody></table></div>
        <small>Oil on a commingled test cannot be assigned to one formation; isolated tests perforated only that formation.</small></>}
    </> : <p>No interval inventory was made for this well.</p>}
  </div>;
}

/** The structural interpretation: the latest structure map per formation, and pick and edge analyses. */
export function Structure({ evidence }: { evidence: Ev[] }) {
  const maps = new Map<string, Ev>();
  for (const e of evidence) if (e.tool === "structure_from_tops" && (e.data as StructureData).plane) maps.set((e.data as StructureData).formation.toUpperCase(), e);
  const picks = evidence.filter(e => e.tool === "reconcile_formation_picks"), edges = evidence.filter(e => e.tool === "classify_edge_wells");
  if (!maps.size && !picks.length && !edges.length) return null;
  return <div className={styles.card}><h2>Structural interpretation</h2>
    {[...maps.values()].map(e => <div key={e.id} style={{ marginBottom: "1.2rem" }}><StructureMap s={e.data as StructureData} evidenceId={e.id} /></div>)}
    {picks.map(e => <p key={e.id}><strong>Pick reconciliation.</strong> {e.summary}. <EvRef id={e.id} /></p>)}
    {edges.map(e => <p key={e.id}><strong>Field edges.</strong> {e.summary}. <EvRef id={e.id} /></p>)}
    <small>Maps fit operator-filed tops; the residual of each well is its distance above or below the fitted surface. A plane cannot show closure; closure is tested only where seven or more wells allow a quadratic surface.</small>
  </div>;
}

/** Calculations other than structure: test rates, declines, volumes. */
export function Calculations({ evidence }: { evidence: Ev[] }) {
  const tests = [...evidence].reverse().find(e => e.tool === "analyze_test_rates");
  const others = evidence.filter(e => e.kind === "calculated" && !["structure_from_tops", "reconcile_formation_picks", "classify_edge_wells", "interval_inventory"].includes(e.tool));
  if (!tests && !others.length) return null;
  const t = tests?.data as { rows: { api10: string; waterCut: number | null; structuralElevationFt: number | null; oilBopd: number | null }[]; stats: Record<string, { n: number; rho: number | null; significantAt95: boolean | null }> } | undefined;
  return <div className={styles.card}><h2>Calculations</h2>
    {t && <><TestRatesChart rows={t.rows} rho={t.stats.waterCutVsStructuralElevation?.rho ?? null} n={t.stats.waterCutVsStructuralElevation?.n ?? 0} evidenceId={tests!.id} />
      <dl className={b.kv}>{Object.entries(t.stats).map(([k, v]) => <Fragment key={k}><dt>{k.replace(/([A-Z])/g, " $1").toLowerCase()}</dt><dd>rho {v.rho ?? "n/a"} (n {v.n}){v.significantAt95 ? " · significant at 95%" : v.rho !== null ? " · not significant" : ""}</dd></Fragment>)}</dl></>}
    {others.map(e => <p key={e.id}><strong>{TOOL[e.tool] ?? e.tool}.</strong> {e.summary}. <EvRef id={e.id} /></p>)}
  </div>;
}
