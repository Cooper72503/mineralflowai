"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useApiFetch } from "@/lib/trrc/use-api-fetch";
import { MAX_RADIUS_MILES, OBJECTIVE_MAX, RRC_DISTRICTS, subjectRequest, type SubjectInput } from "@/lib/brain/requests";
import CampaignEntry from "./CampaignEntry";
import styles from "./finder.module.css";
import b from "./brain.module.css";

/**
 * The Mineral Finder's entry points: screen for opportunities (the existing
 * screening engine, unchanged), or start a deep geological investigation by the
 * MineralFlow Brain: of a subject named by what the user has (an API number, an
 * RRC lease or a location) with their objective, of a field, or of a field's
 * overlooked opportunities.
 */
type Tab = "campaign" | "discover" | "subject" | "field";
type Subject = "api" | "lease" | "location";
const SUBJECTS: [Subject, string][] = [["api", "API number"], ["lease", "RRC lease"], ["location", "Location"]];
type Item = { id: string; kind: string; title: string; status: string; stage: string; turns: number; cost_usd: number; outcome: string | null; created_at: string; recommendation: string | null };
export const RECOMMENDATION: Record<string, [string, string]> = { pursue: ["Pursue", b.green], investigate_further: ["Investigate further", b.yellow], reject: ["Reject", b.red], not_applicable: ["Research finding", b.grey] };
export const STATUS: Record<string, [string, string]> = { queued: ["Queued", b.blue], running: ["In progress", b.blue], complete: ["Complete", b.green], failed: ["Ended without a finding", b.red] };
const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export function useStartInvestigation() {
  const apiFetch = useApiFetch();
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  async function start(body: Record<string, unknown>) {
    setBusy(true); setError(null);
    try {
      const r = await apiFetch("/api/brain/investigations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ requestKey: crypto.randomUUID(), ...body }) });
      const j = await r.json();
      if (!r.ok) throw Error(j.error ?? "The investigation could not be started.");
      window.location.assign(`/mineral-finder/investigations/${j.id}`);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false); }
  }
  return { start, busy, error };
}

type Attached = { sha256: string; name: string; well: string | null; api10: string | null; depthFt: [number, number] | null; curves: string[]; warnings: string[] };
/** Attach digital logs (LAS): each file is read and stored on upload; one that cannot be read is refused with the reasons. */
function LogAttach({ logs, setLogs, idPrefix }: { logs: Attached[]; setLogs: (f: (l: Attached[]) => Attached[]) => void; idPrefix: string }) {
  const apiFetch = useApiFetch();
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  async function add(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true); setProblem(null);
    for (const f of Array.from(files).slice(0, 10)) {
      const body = new FormData(); body.append("file", f);
      try {
        const r = await apiFetch("/api/brain/uploads", { method: "POST", body });
        const j = await r.json();
        if (!r.ok) { setProblem(`${f.name}: ${j.error}${j.problems?.length ? ` (${j.problems.slice(0, 2).join("; ")})` : ""}`); continue; }
        setLogs(l => [...l.filter(x => x.sha256 !== j.sha256), { sha256: j.sha256, name: j.name, well: j.well, api10: j.api10, depthFt: j.depthFt, curves: j.curves, warnings: j.warnings }].slice(0, 10));
      } catch (e) { setProblem(`${f.name}: ${e instanceof Error ? e.message : String(e)}`); }
    }
    setBusy(false);
  }
  return <div className={b.logs}>
    <label htmlFor={`${idPrefix}-logs`}>Digital logs, LAS (optional)</label>
    <input id={`${idPrefix}-logs`} type="file" accept=".las,.LAS" multiple disabled={busy} onChange={e => { void add(e.target.files); e.target.value = ""; }} />
    <p className={styles.note}>With a log attached, the Brain evaluates porosity, water saturation and net pay of the intervals it investigates, using only parameters it can cite. Without one, rock quality stays a gap.</p>
    {busy && <p className={styles.note}>Reading…</p>}
    {problem && <p role="alert" className={styles.error}>{problem}</p>}
    {logs.map(l => <div key={l.sha256} className={b.logItem}><strong>{l.name}</strong><span>{[l.well, l.api10 && `API ${l.api10}`, l.depthFt && `${l.depthFt[0].toLocaleString()}–${l.depthFt[1].toLocaleString()} ft`].filter(Boolean).join(" · ")}</span><span>{l.curves.join(", ")}</span>{l.warnings.length > 0 && <span className={b.warn}>{l.warnings[0]}</span>}<button type="button" className={styles.button} onClick={() => setLogs(x => x.filter(y => y.sha256 !== l.sha256))}>Remove</button></div>)}
  </div>;
}

export default function BrainEntry({ screening }: { screening: React.ReactNode }) {
  const apiFetch = useApiFetch();
  const [tab, setTab] = useState<Tab>("discover");
  // Campaigns appear (and open first) only where they are enabled for this account; elsewhere the page is unchanged.
  const [campaigns, setCampaigns] = useState(false), [touched, setTouched] = useState(false);
  useEffect(() => { let gone = false; apiFetch("/api/discovery/campaigns").then(r => r.json()).then(j => { if (!gone && j?.enabled && j?.operator) setCampaigns(true); }).catch(() => {}); return () => { gone = true; }; }, [apiFetch]);
  useEffect(() => { if (campaigns && !touched) setTab("campaign"); }, [campaigns, touched]);
  const [state, setState] = useState<{ enabled: boolean; operator: boolean; data: Item[] } | null>(null);
  const [api, setApi] = useState(""), [question, setQuestion] = useState("");
  const [field, setField] = useState(""), [county, setCounty] = useState(""), [formation, setFormation] = useState("");
  const [subject, setSubject] = useState<Subject>("api"), [objective, setObjective] = useState(""), [invalid, setInvalid] = useState<string | null>(null);
  const [district, setDistrict] = useState("8A"), [lease, setLease] = useState(""), [leaseType, setLeaseType] = useState<"oil" | "gas">("oil");
  const [lat, setLat] = useState(""), [lng, setLng] = useState(""), [radius, setRadius] = useState("1");
  const [logs, setLogs] = useState<Attached[]>([]);
  const logsBody = logs.length ? { logs: logs.map(l => ({ sha256: l.sha256, name: l.name })) } : {};
  const { start, busy, error } = useStartInvestigation();
  useEffect(() => { let gone = false; apiFetch("/api/brain/investigations").then(r => r.json()).then(j => { if (!gone) setState(j); }).catch(() => { if (!gone) setState({ enabled: false, operator: false, data: [] }); }); return () => { gone = true; }; }, [apiFetch]);
  const available = state?.enabled && state.operator;
  const gate = !state ? null : !state.enabled ? "Deep geological investigation is not enabled on this deployment." : !state.operator ? "Deep geological investigation is not enabled for this account." : null;
  const tabs: [Tab, string][] = [...(campaigns ? [["campaign", "Discovery campaign"] as [Tab, string]] : []), ["discover", "Discover opportunities"], ["subject", "Investigate a well, lease or location"], ["field", "Investigate a field"]];
  const decimal = (v: string) => (v.trim() === "" ? NaN : Number(v));
  function startSubject() {
    const input: SubjectInput = subject === "api" ? { kind: "api", api, objective } : subject === "lease" ? { kind: "lease", district, lease, leaseType, objective } : { kind: "location", lat: decimal(lat), lng: decimal(lng), radiusMiles: decimal(radius), objective };
    const v = subjectRequest(input);
    if (!v.ok) { setInvalid(v.error); return; }
    setInvalid(null);
    void start({ ...input, ...logsBody });
  }
  const note = <p className={styles.note}>The investigation runs on MineralFlow&apos;s server and usually takes 5 to 15 minutes, up to $5 of inference. You can close this page; results and the full audit are kept. It establishes what public evidence supports and says which parts of the assessment it completed. It never states reserves, and it does not establish rights.</p>;
  return <>
    <div className={b.tabs} role="tablist" aria-label="Mineral Finder">
      {tabs.map(([id, label]) => <button key={id} role="tab" id={`tab-${id}`} aria-selected={tab === id} aria-controls={`panel-${id}`} className={b.tab} onClick={() => { setTouched(true); setTab(id); }}>{label}</button>)}
    </div>
    {(invalid ?? error) && <div role="alert" className={styles.error}>{invalid ?? error}</div>}
    <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
      {tab === "campaign" && <CampaignEntry />}
      {tab === "discover" && <>
        {screening}
        <form className={styles.card} onSubmit={e => { e.preventDefault(); void start({ kind: "discover", county, field: field || undefined, formation: formation || undefined, question: question || undefined }); }}>
          <h2>Deep opportunity search</h2>
          <p>The Brain screens a field for inactive wells with productive offsets and intervals that produce nearby but were never completed, then investigates the strongest candidates in depth and ranks them.</p>
          <div className={b.row}>
            <label className={b.field} htmlFor="d-county">County<input id="d-county" type="text" value={county} onChange={e => setCounty(e.target.value)} placeholder="Gaines" required /></label>
            <label className={b.field} htmlFor="d-field">Field<input id="d-field" type="text" value={field} onChange={e => setField(e.target.value)} placeholder="SEMINOLE, EAST (SAN ANDRES)" required /></label>
            <label className={b.field} htmlFor="d-formation">Formation (optional)<input id="d-formation" type="text" value={formation} onChange={e => setFormation(e.target.value)} placeholder="San Andres" /></label>
          </div>
          <label htmlFor="d-question">Anything specific to look for (optional)</label>
          <textarea id="d-question" value={question} maxLength={1500} onChange={e => setQuestion(e.target.value)} placeholder="For example: plugged wells near the field's edge with untested Clearfork." />
          <div className={styles.submitRow}>{note}<button className={styles.primary} disabled={busy || !available}>{busy ? "Starting…" : "Start opportunity search"}</button></div>
          {gate && <p className={styles.note}>{gate}</p>}
        </form>
      </>}
      {tab === "subject" && <form className={styles.card} noValidate onSubmit={e => { e.preventDefault(); startSubject(); }}>
        <h2>Investigate a well, lease or location</h2>
        <p>Start from what you have and say what you want answered. The Brain finds the records, offsets, logs and published studies, decides what to examine, tests competing interpretations, and recommends whether to pursue, with every statement traced to evidence and every missing item named as a data request.</p>
        <fieldset className={b.choice}><legend>What you have</legend>
          {SUBJECTS.map(([id, label]) => <label key={id}><input type="radio" name="subject" value={id} checked={subject === id} onChange={() => { setSubject(id); setInvalid(null); }} />{label}</label>)}
        </fieldset>
        {subject === "api" && <div className={b.row}><label className={b.field} htmlFor="s-api">API number<input id="s-api" type="text" className={b.mono} value={api} onChange={e => setApi(e.target.value)} placeholder="42-165-00002" inputMode="numeric" autoComplete="off" /></label></div>}
        {subject === "lease" && <div className={b.row}>
          <label className={b.field} htmlFor="s-district">RRC district<select id="s-district" value={district} onChange={e => setDistrict(e.target.value)}>{RRC_DISTRICTS.map(d => <option key={d} value={d}>{d}</option>)}</select></label>
          <label className={b.field} htmlFor="s-lease">{leaseType === "oil" ? "Lease number" : "Gas well ID"}<input id="s-lease" type="text" className={b.mono} value={lease} onChange={e => setLease(e.target.value)} placeholder="60509" inputMode="numeric" autoComplete="off" /></label>
          <label className={b.field} htmlFor="s-type">Type<select id="s-type" value={leaseType} onChange={e => setLeaseType(e.target.value as "oil" | "gas")}><option value="oil">Oil lease</option><option value="gas">Gas well ID</option></select></label>
        </div>}
        {subject === "location" && <div className={b.row}>
          <label className={b.field} htmlFor="s-lat">Latitude<input id="s-lat" type="text" className={b.mono} value={lat} onChange={e => setLat(e.target.value)} placeholder="32.7123" inputMode="decimal" autoComplete="off" /></label>
          <label className={b.field} htmlFor="s-lng">Longitude<input id="s-lng" type="text" className={b.mono} value={lng} onChange={e => setLng(e.target.value)} placeholder="-102.6543" inputMode="decimal" autoComplete="off" /></label>
          <label className={b.field} htmlFor="s-radius">Radius, miles (up to {MAX_RADIUS_MILES})<input id="s-radius" type="text" className={b.mono} value={radius} onChange={e => setRadius(e.target.value)} inputMode="decimal" autoComplete="off" /></label>
        </div>}
        <label htmlFor="s-objective">Objective</label>
        <textarea id="s-objective" value={objective} maxLength={OBJECTIVE_MAX} onChange={e => setObjective(e.target.value)} placeholder="For example: is there pay behind pipe or below the current completion, and what would it take to confirm it?" />
        {available && <LogAttach logs={logs} setLogs={setLogs} idPrefix="s" />}
        <div className={styles.submitRow}>{note}<button className={styles.primary} disabled={busy || !available}>{busy ? "Starting…" : "Start investigation"}</button></div>
        {gate && <p className={styles.note}>{gate}</p>}
      </form>}
      {tab === "field" && <form className={styles.card} onSubmit={e => { e.preventDefault(); void start({ kind: "field", field, county, question: question || undefined, ...logsBody }); }}>
        <h2>Investigate a field</h2>
        <p>Any Texas field by its TRRC name and county. The Brain identifies the producing reservoir, depth, structure and trapping mechanism, examines the field&apos;s edges, and looks for overlooked opportunities.</p>
        <div className={b.row}>
          <label className={b.field} htmlFor="f-field">Field name<input id="f-field" type="text" value={field} onChange={e => setField(e.target.value)} placeholder="TEX-MEX, SE. (WICHITA ALBANY)" required /></label>
          <label className={b.field} htmlFor="f-county">County<input id="f-county" type="text" value={county} onChange={e => setCounty(e.target.value)} placeholder="Gaines" required /></label>
        </div>
        <label htmlFor="f-question">Your geological question (optional)</label>
        <textarea id="f-question" value={question} maxLength={1500} onChange={e => setQuestion(e.target.value)} placeholder="For example: what traps the oil, and where does production stop?" />
        {available && <LogAttach logs={logs} setLogs={setLogs} idPrefix="f" />}
        <div className={styles.submitRow}>{note}<button className={styles.primary} disabled={busy || !available}>{busy ? "Starting…" : "Start investigation"}</button></div>
        {gate && <p className={styles.note}>{gate}</p>}
      </form>}
    </div>
    {!!state?.data?.length && <div className={`${styles.card} ${styles.flush}`}><h2>Deep investigations</h2>{state.data.map(h => { const [label, cls] = STATUS[h.status] ?? [h.status, b.grey]; const rec = h.recommendation ? RECOMMENDATION[h.recommendation] : null; return <Link className={styles.history} href={`/mineral-finder/investigations/${h.id}`} key={h.id}>
      <span>{when(h.created_at)}</span><span><span className={`${b.pill} ${rec ? rec[1] : cls}`}>{rec ? rec[0] : label}</span></span><strong>{h.title}</strong><span>{h.status === "running" || h.status === "queued" ? h.stage : `$${Number(h.cost_usd).toFixed(2)} · ${h.turns} turns`}</span>
    </Link>; })}</div>}
  </>;
}

export function DeepInvestigationButton({ api, finderRunId, compact }: { api: string; finderRunId: string; compact?: boolean }) {
  const { start, busy, error } = useStartInvestigation();
  return <span className={b.inline}>
    <button type="button" className={`${compact ? styles.button : styles.primary} ${compact ? b.small : ""}`} disabled={busy} onClick={() => void start({ kind: "prospect", api, finderRunId })}>{busy ? "Starting…" : "Deep Geological Investigation"}</button>
    {error && <span role="alert" style={{ color: "var(--red)", fontSize: "0.75rem" }}>{error}</span>}
  </span>;
}
