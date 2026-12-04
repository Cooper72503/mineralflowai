"use client";
import { Fragment, useEffect, useState } from "react";
import Link from "next/link";
import { useApiFetch } from "@/lib/trrc/use-api-fetch";
import type { CampaignSpec, CostTier, EvidenceClass, OpportunityType, RockTier } from "@/lib/intelligence/contracts";
import type { ScreenedCandidate } from "@/lib/intelligence/discovery/stage1";
import { describeArea } from "@/lib/intelligence/discovery/parse";
import { OPPORTUNITY_LABEL } from "@/lib/intelligence/discovery/vocab";
import { CAMPAIGN_STATUS } from "./CampaignEntry";
import { RECOMMENDATION, STATUS } from "./BrainEntry";
import styles from "./finder.module.css";
import b from "./brain.module.css";
import c from "./campaign.module.css";

/**
 * One discovery campaign: its stages, what each found, and the candidates ranked rock first — classification, rock
 * tier and its basis, cost tier, economics status, upside, and the evidence classes the assessment rests on — with
 * links to the deep investigations, the campaign report and each investigated candidate's opportunity report.
 */
type Inv = { id: string; title: string; status: string; stage: string; cost_usd: number; recommendation: string | null };
type Cand = { id: string; rank: number; opportunity_type: OpportunityType; formation: string | null; classification: string; rock_tier: RockTier; cost_tier: CostTier; economics_status: string; candidate_json: ScreenedCandidate; investigation_id: string | null; deep_status: string };
type Stage0 = { area: string; hits: Record<OpportunityType, number>; profiled: number; beyondCeiling: number; examined: Record<string, number>; limitations: string[]; datasets: { name: string; asOf: string | null }[]; runtimeMs: number; radiusMiles: number };
type Stage1 = { counts: Record<string, number>; assessed: number; kept: number; limitations: string[]; runtimeMs: number };
type Row = { id: string; query: string; spec_json: CampaignSpec; status: string; phase: string; stage: string; stage0_json: Stage0 | null; stage1_json: Stage1 | null; deep_planned: number; deep_done: number; budget_usd: number; spent_usd: number; notes_json: string[]; error_summary: string | null; created_at: string; candidates: Cand[]; investigations: Inv[] };

export const CLASS: Record<string, [string, string]> = { supported_opportunity: ["Supported opportunity", b.green], research_lead: ["Research lead", b.yellow], rejected: ["Rejected", b.red] };
const ROCK: Record<RockTier, string> = { R1_measured_subject: "R1 · measured on the subject", R2_measured_offsets: "R2 · measured on offsets", R3_hydrocarbons_no_rock: "R3 · hydrocarbons, rock not measured", R4_regional_only: "R4 · regional or analog only", R5_none: "R5 · no evidence" };
const COST: Record<CostTier, string> = { C1_recomplete_open_wellbore: "C1 · recomplete open wellbore", C2_reenter_plugged_wellbore: "C2 · re-enter plugged wellbore", C3_new_vertical: "C3 · new vertical well", C4_new_horizontal: "C4 · new horizontal well", C_unknown: "Not set" };
const EV: Record<EvidenceClass, string> = { measured: "Measured", calculated: "Calculated", published_regional: "Published regional", offset_analog: "Offset analog", hypothesis: "Hypothesis" };
const fmtApi = (a: string) => a.replace(/^42(\d{3})(\d{5})$/, "42-$1-$2");
const usd = (n: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: n >= 1e5 ? 0 : 2 }).format(n);
const PHASES = ["screen", "deep", "rank", "done"];

function subjectOf(x: ScreenedCandidate) {
  const s = x.subject;
  return s.kind === "well" ? <>Well {fmtApi(s.api10)}</> : s.kind === "field" ? <>{s.fieldName} field</> : s.kind === "location" ? <>Location {s.lat}, {s.lng}</> : <>Lease {s.district}-{s.lease}</>;
}

export default function CampaignView({ id }: { id: string }) {
  const apiFetch = useApiFetch();
  const [row, setRow] = useState<Row | null>(null), [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let gone = false, timer: ReturnType<typeof setTimeout> | null = null;
    const load = async () => {
      try {
        const r = await apiFetch(`/api/discovery/campaigns/${id}?t=${Date.now()}`); const j = await r.json();
        if (!r.ok) throw Error(j.error ?? "Campaign unavailable");
        if (gone) return;
        setRow(j.data); setError(null);
        if (j.data.status !== "complete" && j.data.status !== "failed") timer = setTimeout(load, 5000);
      } catch (e) { if (!gone) { setError(e instanceof Error ? e.message : String(e)); timer = setTimeout(load, 10000); } }
    };
    void load();
    return () => { gone = true; if (timer) clearTimeout(timer); };
  }, [apiFetch, id]);

  if (!row) return <div className={styles.page}><div className={styles.root}>{error ? <div role="alert" className={styles.error}>{error}</div> : <p>Loading the campaign…</p>}</div></div>;
  return <CampaignBody row={row} error={error} />;
}

export type CampaignRowView = Row;
/** The campaign as loaded: progress, stage summaries and the ranked candidates. */
export function CampaignBody({ row, error }: { row: Row; error?: string | null }) {
  const [label, cls] = CAMPAIGN_STATUS[row.status] ?? [row.status, b.grey];
  const at = PHASES.indexOf(row.phase), finished = row.status === "complete";
  const step = (i: number) => finished || at > i ? c.done : at === i && row.status !== "failed" ? c.active : "";
  const s0 = row.stage0_json, s1 = row.stage1_json;
  const invs = new Map(row.investigations.map(i => [i.id, i]));
  const hitTypes = s0 ? (Object.entries(s0.hits) as [OpportunityType, number][]).filter(([t]) => row.spec_json.opportunityTypes.includes(t)) : [];
  return <div className={styles.page}><div className={styles.root}>
    <p><Link href="/mineral-finder">Mineral Finder</Link></p>
    <div className={styles.heading}><div>
      <h1>Discovery campaign</h1>
      <p>{row.query}</p>
      <div className={b.meta}><span className={`${b.pill} ${cls}`}>{label}</span><span>{describeArea(row.spec_json.area)}</span><span>{row.spec_json.opportunityTypes.map(t => OPPORTUNITY_LABEL[t]).join(", ")}</span>{row.spec_json.formations.length > 0 && <span>{row.spec_json.formations.join(", ")}</span>}</div>
      <p className={c.reports}><Link href={`/mineral-finder/campaigns/${row.id}/report`}>Campaign report</Link><a href={`/api/discovery/campaigns/${row.id}/report`}>Download PDF</a>{!finished && <span>The report states what has been established so far.</span>}</p>
    </div></div>
    {error && <div role="alert" className={styles.error}>{error}</div>}

    <div className={styles.card}>
      <h2>Progress</h2>
      <p className={styles.stage}>{row.stage}</p>
      {row.error_summary && <p role="alert" className={styles.error}>{row.error_summary}</p>}
      <ol className={c.steps}>
        <li className={step(0)}><strong>Stage 0 · Candidates</strong>{s0 ? `${s0.profiled + s0.beyondCeiling} hits in ${(s0.runtimeMs / 1000).toFixed(1)} s` : "TRRC bulk records"}</li>
        <li className={step(0)}><strong>Stage 1 · Rock-first screen</strong>{s1 ? `${s1.assessed} assessed; ${s1.kept} kept` : "Formation profiles"}</li>
        <li className={step(1)}><strong>Stage 2 · Deep investigations</strong>{row.deep_planned ? `${row.deep_done} of ${row.deep_planned}; ${usd(Number(row.spent_usd))} of ${usd(Number(row.budget_usd))}` : "None planned"}</li>
        <li className={step(2)}><strong>Stage 3 · Ranking</strong>{finished ? "Final" : "After stage 2"}</li>
      </ol>
      {row.notes_json.length > 0 && <ul className={c.notes}>{row.notes_json.map(n => <li key={n}>{n}</li>)}</ul>}
    </div>

    {s0 && <div className={styles.card}>
      <h2>Stage 0 · What the screen found</h2>
      <div className={styles.table}><table><thead><tr><th>Opportunity</th><th>Hits</th></tr></thead><tbody>
        {hitTypes.map(([t, n]) => <tr key={t}><td>{OPPORTUNITY_LABEL[t]}</td><td>{n.toLocaleString("en-US")}</td></tr>)}
      </tbody></table></div>
      <details className={b.details}><summary>What was examined<span>{Object.keys(s0.examined).length} counts</span></summary>
        <dl className={b.kv}>{Object.entries(s0.examined).map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd>{v.toLocaleString("en-US")}</dd></Fragment>)}</dl>
      </details>
      <details className={b.details}><summary>Limitations and sources<span>{s0.limitations.length + (s1?.limitations.length ?? 0)} limitations</span></summary>
        <ul className={c.notes}>{[...s0.limitations, ...(s1?.limitations ?? [])].map(l => <li key={l}>{l}</li>)}</ul>
        <ul className={c.notes}>{s0.datasets.map(d => <li key={d.name}>{d.name}{d.asOf ? `, as of ${d.asOf}` : ""}</li>)}</ul>
      </details>
    </div>}

    {row.candidates.length > 0 && <div className={`${styles.card} ${styles.flush}`}>
      <h2>Candidates, ranked rock first</h2>
      <p className={`${styles.note} ${c.principle}`} style={{ margin: "0 1rem 0.6rem" }}>Ranked strictly in order: class, then rock quality, then development cost, then economics, then upside. There is no weighted score. Age, wellbore status and distance to offsets found these candidates; they do not rank them.</p>
      {row.candidates.map(k => {
        const x = k.candidate_json, a = x.assessment!, [clabel, ccls] = CLASS[k.classification] ?? [k.classification, b.grey];
        const inv = k.investigation_id ? invs.get(k.investigation_id) : null;
        const est = a.cost.estimateUsd;
        return <div key={k.id} className={c.candidate}>
          <div className={c.head}>
            <span className={c.rank}>{k.rank}</span>
            <span className={c.subject}>{subjectOf(x)}{x.formation ? <span> · {x.formation}</span> : null} <span>· {OPPORTUNITY_LABEL[k.opportunity_type]}</span></span>
            <span className={`${b.pill} ${ccls}`}>{clabel}</span>
          </div>
          <dl className={c.tiers}>
            <div><dt>Rock</dt><dd>{ROCK[a.rock.tier]}</dd></div>
            <div><dt>Cost</dt><dd>{COST[a.cost.tier]}{est.value ? <small>{usd(est.value.low)}{est.value.high !== est.value.low ? `–${usd(est.value.high)}` : ""} ({est.provenance.note})</small> : null}</dd></div>
            <div><dt>Economics</dt><dd>{a.economics.status === "assessed" ? "Assessed" : "Not assessable yet"}</dd></div>
            <div><dt>Upside</dt><dd>{a.upside.notes.length ? `${a.upside.notes.length} note${a.upside.notes.length > 1 ? "s" : ""}` : "None noted"}</dd></div>
          </dl>
          <div className={c.evidence}>{x.evidenceClasses.map(e => <span key={e} className={`${c.ev} ${c[`ev_${e}`]}`} title={`Evidence class: ${EV[e]}`}>{EV[e]}</span>)}
            {k.investigation_id && <Link href={`/mineral-finder/campaigns/${row.id}/candidates/${k.id}`} className={c.reportLink}>Opportunity report</Link>}
            {inv && <Link href={`/mineral-finder/investigations/${inv.id}`} className={b.inline}><span className={`${b.pill} ${inv.recommendation ? RECOMMENDATION[inv.recommendation]?.[1] ?? b.grey : (STATUS[inv.status] ?? ["", b.grey])[1]}`}>{inv.recommendation ? RECOMMENDATION[inv.recommendation]?.[0] ?? inv.recommendation : (STATUS[inv.status] ?? [inv.status])[0]}</span> Deep investigation</Link>}
          </div>
          <details className={`${b.details} ${c.more}`}><summary>Basis<span>rock, cost, economics, screening</span></summary>
            <h4>Classification</h4><ul>{x.reasons.map(r => <li key={r}>{r}</li>)}</ul>
            <h4>Rock</h4><ul><li>{a.rock.basis}</li></ul>
            <h4>Cost</h4><ul><li>{a.cost.basis}</li>{!est.value && <li>{est.reason}</li>}</ul>
            <h4>Economics</h4><ul><li>{a.economics.basis}</li>{a.economics.summary && <li>{a.economics.summary}</li>}</ul>
            {a.upside.notes.length > 0 && <><h4>Upside</h4><ul>{a.upside.notes.map(u => <li key={u}>{u}</li>)}</ul></>}
            {x.cautions.length > 0 && <><h4>Cautions</h4><ul>{x.cautions.map(u => <li key={u}>{u}</li>)}</ul></>}
            <h4>Why the screen found it</h4><ul>{x.screeningBasis.map(u => <li key={u}>{u}</li>)}</ul>
          </details>
        </div>;
      })}
    </div>}
    {finished && row.candidates.length === 0 && <div className={styles.card}><p>The screen found no candidates in this area for the request. The limitations above say what it could not examine.</p></div>}
  </div></div>;
}
