"use client";
import { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useApiFetch } from "@/lib/trrc/use-api-fetch";
import { describeArea, LIMITS, parseCampaignRequest, QUERY_MAX, type MapArea } from "@/lib/intelligence/discovery/parse";
import { OPPORTUNITY_LABEL } from "@/lib/intelligence/discovery/vocab";
import styles from "./finder.module.css";
import b from "./brain.module.css";
import c from "./campaign.module.css";

const AreaMap = dynamic(() => import("./AreaMap"), { ssr: false, loading: () => <p>Loading map…</p> });
const EXAMPLE = "Find overlooked conventional oil opportunities in Fisher County.";
type Item = { id: string; query: string; status: string; phase: string; stage: string; deep_planned: number; deep_done: number; created_at: string };
export const CAMPAIGN_STATUS: Record<string, [string, string]> = { queued: ["Queued", b.blue], running: ["In progress", b.blue], waiting: ["In progress", b.blue], complete: ["Complete", b.green], failed: ["Needs attention", b.red] };
const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const STATUS_LABEL: Record<string, string> = { plugged: "plugged", shut_in: "shut-in", inactive: "inactive", producing: "producing", dry: "dry hole", permitted: "permitted" };

/**
 * A discovery campaign: the request in plain language, the parsed campaign shown back (with every word the parser did
 * not use), an area drawn on the map when the request needs one, and the campaign's limits. Nothing runs until the
 * requester confirms.
 */
export default function CampaignEntry() {
  const apiFetch = useApiFetch();
  const [query, setQuery] = useState(EXAMPLE);
  const [mapArea, setMapArea] = useState<MapArea | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [candidates, setCandidates] = useState<number | null>(null), [deep, setDeep] = useState<number | null>(null);
  const [state, setState] = useState<{ enabled: boolean; operator: boolean; data: Item[] } | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  useEffect(() => { let gone = false; apiFetch("/api/discovery/campaigns").then(r => r.json()).then(j => { if (!gone) setState(j); }).catch(() => { if (!gone) setState({ enabled: false, operator: false, data: [] }); }); return () => { gone = true; }; }, [apiFetch]);

  const limits = { ...(candidates !== null ? { candidates } : {}), ...(deep !== null ? { deepInvestigations: deep } : {}) };
  const parsed = useMemo(() => parseCampaignRequest(query, { mapArea: drawing ? mapArea : null, limits }), [query, mapArea, drawing, candidates, deep]); // eslint-disable-line react-hooks/exhaustive-deps
  const spec = parsed.ok ? parsed.spec : parsed.draft;
  const needsArea = !parsed.ok && parsed.reason === "needs_area";
  const showMap = drawing || needsArea;
  const available = state?.enabled && state.operator;
  const gate = !state ? null : !state.enabled ? "Discovery campaigns are not enabled on this deployment." : !state.operator ? "Discovery campaigns are not enabled for this account." : null;

  async function confirm() {
    if (!parsed.ok) return;
    setBusy(true); setError(null);
    try {
      const r = await apiFetch("/api/discovery/campaigns", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ requestKey: crypto.randomUUID(), query, mapArea: drawing ? mapArea : null, limits }) });
      const j = await r.json();
      if (!r.ok) throw Error(j.error ?? "The campaign could not be started.");
      window.location.assign(`/mineral-finder/campaigns/${j.id}`);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false); }
  }

  return <>
    <form className={styles.card} onSubmit={e => { e.preventDefault(); void confirm(); }}>
      <h2>Discovery campaign</h2>
      <p>Describe what to look for and where. MineralFlow screens TRRC&apos;s records for candidates, profiles each formation, ranks them rock first (rock quality, then development cost, then economics, then upside), and investigates the strongest in depth.</p>
      <label htmlFor="c-query">Request</label>
      <textarea id="c-query" value={query} maxLength={QUERY_MAX} onChange={e => setQuery(e.target.value)} />

      <h3>How the request was read</h3>
      <dl className={b.kv}>
        <dt>Area</dt><dd>{spec.area ? describeArea(spec.area) : <span className={c.missing}>not given</span>}</dd>
        <dt>Opportunities</dt><dd>{spec.opportunityTypes.map(t => OPPORTUNITY_LABEL[t]).join(", ") || "none"}</dd>
        <dt>Formations</dt><dd>{spec.formations.length ? spec.formations.join(", ") : "any"}</dd>
        <dt>Hydrocarbon</dt><dd>{spec.hydrocarbon === "either" ? "oil or gas" : spec.hydrocarbon}{spec.conventional ? " · conventional (vertical wellbores only)" : ""}</dd>
        {spec.wellStatuses.length > 0 && <><dt>Well status</dt><dd>{spec.wellStatuses.map(s => STATUS_LABEL[s] ?? s).join(", ")}</dd></>}
        {spec.radiusMiles !== undefined && <><dt>Offset radius</dt><dd>{spec.radiusMiles} mi</dd></>}
        <dt>Not understood</dt><dd>{spec.notUnderstood.length ? <span className={c.chips}>{spec.notUnderstood.map(w => <span key={w} className={c.unused}>{w}</span>)}</span> : "every word was used"}</dd>
      </dl>
      {parsed.notes.length > 0 && <ul className={c.notes}>{parsed.notes.map(n => <li key={n}>{n}</li>)}</ul>}
      {spec.notUnderstood.length > 0 && <p className={styles.note}>Words not understood are not used. Rephrase them if they matter.</p>}

      {needsArea && <p role="status" className={c.ask}>{parsed.message}</p>}
      {!needsArea && !drawing && <p><button type="button" className={b.linkButton} onClick={() => setDrawing(true)}>Draw an area on the map instead</button></p>}
      {showMap && <>
        <h3>Area</h3>
        <AreaMap value={mapArea} onChange={a => { setMapArea(a); setDrawing(true); }} />
        {drawing && !needsArea && <p><button type="button" className={b.linkButton} onClick={() => { setDrawing(false); setMapArea(null); }}>Use the area named in the request</button></p>}
      </>}

      <h3>Limits</h3>
      <div className={b.row}>
        <label className={b.field} htmlFor="c-cands">Candidates reported (up to {LIMITS.candidates.max})<input id="c-cands" type="text" className={b.mono} inputMode="numeric" value={String(spec.limits.candidates)} onChange={e => setCandidates(Math.max(1, Math.min(LIMITS.candidates.max, Number(e.target.value.replace(/\D/g, "")) || 1)))} /></label>
        <label className={b.field} htmlFor="c-deep">Deep investigations (up to {LIMITS.deepInvestigations.max})<select id="c-deep" value={spec.limits.deepInvestigations} onChange={e => setDeep(Number(e.target.value))}>{Array.from({ length: LIMITS.deepInvestigations.max + 1 }, (_, i) => <option key={i} value={i}>{i}</option>)}</select></label>
      </div>
      <div className={styles.submitRow}>
        <p className={styles.note}>Screening and ranking use TRRC&apos;s bulk records on MineralFlow&apos;s server and call no model. Each deep investigation is an ordinary Brain investigation on your account: one runs at a time, at most ten a day, up to ${LIMITS.usdPerInvestigation} of inference each (this campaign: up to ${spec.limits.budgetUsd}). Age, wellbore status and distance find candidates; they never rank them.</p>
        <button className={styles.primary} disabled={busy || !parsed.ok || !available}>{busy ? "Starting…" : "Confirm and start"}</button>
      </div>
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {gate && <p className={styles.note}>{gate}</p>}
    </form>
    {!!state?.data?.length && <div className={`${styles.card} ${styles.flush}`}><h2>Campaigns</h2>{state.data.map(h => { const [label, cls] = CAMPAIGN_STATUS[h.status] ?? [h.status, b.grey]; return <Link className={styles.history} href={`/mineral-finder/campaigns/${h.id}`} key={h.id}>
      <span>{when(h.created_at)}</span><span><span className={`${b.pill} ${cls}`}>{label}</span></span><strong>{h.query}</strong><span>{h.stage}</span>
    </Link>; })}</div>}
  </>;
}
