/**
 * The investigation ledger: every question, tool call, retrieved fact,
 * calculation, hypothesis, assessment, gap, contradiction and conclusion, in
 * order. Evidence items carry an id (E1, E2 …) the reasoning must cite.
 *
 * Evidence enters the ledger only from tool results — never from the model —
 * so a finding is traceable when every number it states can be found in the
 * evidence it cites (see `traceClaims`).
 */
import type { DataRequest } from "./contracts";

/** What an evidence item applies to. "wells" is a sample of wells, which is not the field. */
export type Level = "well" | "wells" | "lease" | "field" | "regional";
export type Grade = "high" | "medium" | "low";
/**
 * Where a value comes from:
 *  - index: a catalog or listing (well index, log index)
 *  - record: an operator-filed regulatory record (completion filing, production report)
 *  - measurement: a direct instrument measurement (log curve, core analysis) read by MineralFlow
 *  - published: a verified published study
 *  - calculated: a MineralFlow calculation on other evidence
 */
export type EvidenceKind = "index" | "record" | "measurement" | "published" | "calculated";

export interface EvidenceItem {
  id: string;
  tool: string;
  at: string;
  kind: EvidenceKind;
  /** What the item says, in one line. */
  summary: string;
  source: { label: string; url?: string; sha256?: string; locator?: string };
  scope: { level: Level; subject: string };
  /** The retrieved or calculated content, as returned by the tool. */
  data: unknown;
  /** Unit of each numeric field, by path with array indexes written as [] (e.g. "wells[].subseaFt": "ft"). */
  units: Record<string, string>;
  /** For calculations: the evidence the inputs came from. */
  derivedFrom?: string[];
  /** Published values that may be shown only as comparisons, never used to support a claim or a calculation. */
  comparisonOnly?: boolean;
  assessment?: { relevance: Grade; reliability: Grade; reason: string };
}

/** How a claim is known. "assumption" is never accepted as support; assumptions belong in limitations. */
export type Basis = "measured" | "reported" | "published" | "calculated" | "inferred" | "assumption";
/** A number a claim states, bound to the exact evidence field it comes from. */
export interface Quantity { value: number; unit: string; evidence: string; path: string }
/**
 * standing: established (direct evidence), interpretation (inferred from evidence) or hypothesis (proposed, not
 * demonstrated). hypothesis names the recorded hypothesis the claim states or rests on.
 */
export interface Claim { statement: string; basis: Basis; scope: Level; quantities: Quantity[]; evidence: string[]; reasoning: string; standing?: "established" | "interpretation" | "hypothesis"; hypothesis?: string }
export type Recommendation = "pursue" | "investigate_further" | "reject" | "not_applicable";

/**
 * The parts of a reservoir assessment. A finding states, for each, whether it was completed, partly done or not
 * assessed; only an investigation that completed all of them is a complete reservoir assessment.
 */
export const ASSESSMENT_COMPONENTS = ["geology", "completions", "hydrocarbon_evidence", "rock_quality", "volumes", "recovery", "development_economics"] as const;
export type AssessmentComponent = (typeof ASSESSMENT_COMPONENTS)[number];
export const COMPONENT_LABEL: Record<AssessmentComponent, string> = {
  geology: "Geology: formations penetrated, tops, structure", completions: "Completion history: completed and uncompleted intervals",
  hydrocarbon_evidence: "Hydrocarbon evidence: tests, shows, production, logs", rock_quality: "Reservoir rock quality: logs, core, published calibrations",
  volumes: "In-place volumes", recovery: "Recovery: history, decline, recovery scenarios", development_economics: "Development potential and economic screening",
};
export type ComponentStatus = "completed" | "partial" | "not_assessed";
export interface ComponentAssessment { component: AssessmentComponent; status: ComponentStatus; evidence: string[]; note: string }
/** coverage is decided by the gate, never by the model: complete only when every component was completed. */
export interface Assessment { coverage: "complete" | "partial"; components: ComponentAssessment[] }

export interface Finding { question: string; finding: string; claims: Claim[]; uncertainty: string; limitations: string[]; furtherResearch: string[];
  recommendation?: Recommendation; recommendationReasoning?: string; recommendationClaims?: number[]; nextSteps?: string[];
  /** Which assessment components the investigation completed (absent on findings recorded before 2026-11-30). */
  assessment?: Assessment;
  /** Targeted requests for the evidence the investigation could not obtain (from its recorded gaps). */
  dataRequests?: DataRequest[] }

export type Entry =
  | { seq: number; at: string; type: "question"; text: string }
  | { seq: number; at: string; type: "reasoning"; text: string }
  | { seq: number; at: string; type: "model_text"; text: string }
  | { seq: number; at: string; type: "tool_call"; tool: string; input: unknown }
  | { seq: number; at: string; type: "tool_result"; tool: string; ok: boolean; evidence: string[]; note: string }
  | { seq: number; at: string; type: "hypothesis"; id: string; statement: string; test: string }
  | { seq: number; at: string; type: "hypothesis_update"; id: string; status: "supported" | "refuted" | "unresolved"; evidence: string[]; reason: string }
  | { seq: number; at: string; type: "assessment"; evidence: string; relevance: Grade; reliability: Grade; reason: string }
  | { seq: number; at: string; type: "gap"; missing: string; why: string; alternatives: string; effect: string; toolsTried?: string[]; request?: DataRequest }
  | { seq: number; at: string; type: "step_declined"; step: string; reason: string }
  | { seq: number; at: string; type: "contradiction"; evidence: string[]; description: string; resolution: string }
  | { seq: number; at: string; type: "conclusion_rejected"; problems: string[] }
  | { seq: number; at: string; type: "finding"; finding: Finding }
  | { seq: number; at: string; type: "stopped"; reason: string };

type Draft<T> = T extends unknown ? Omit<T, "seq" | "at"> : never;

export class Ledger {
  readonly entries: Entry[] = [];
  readonly evidence = new Map<string, EvidenceItem>();
  private nextEvidence = 1;
  private nextHypothesis = 1;
  constructor(private readonly now: () => string = () => new Date().toISOString()) {}

  log(e: Draft<Entry>): Entry {
    const entry = { ...e, seq: this.entries.length + 1, at: this.now() } as Entry;
    this.entries.push(entry);
    return entry;
  }

  addEvidence(e: Omit<EvidenceItem, "id" | "at">): EvidenceItem {
    const item: EvidenceItem = { ...e, id: `E${this.nextEvidence++}`, at: this.now() };
    this.evidence.set(item.id, item);
    return item;
  }

  hypothesis(statement: string, test: string): string {
    const id = `H${this.nextHypothesis++}`;
    this.log({ type: "hypothesis", id, statement, test });
    return id;
  }

  hasHypothesis(id: string): boolean { return this.entries.some(e => e.type === "hypothesis" && e.id === id); }

  get finding(): Finding | null {
    const f = [...this.entries].reverse().find(e => e.type === "finding");
    return f && f.type === "finding" ? f.finding : null;
  }

  /** The data requests of every recorded gap, in order. */
  get dataRequests(): DataRequest[] {
    return this.entries.flatMap(e => (e.type === "gap" && e.request ? [e.request] : []));
  }

  toJSON() { return { entries: this.entries, evidence: [...this.evidence.values()] }; }
}

/** Every number in a value, including digits inside strings ("CLEAR FORK 7100", "1956-06-07"). */
export function numbersIn(value: unknown, out: number[] = []): number[] {
  if (typeof value === "number") { if (Number.isFinite(value)) out.push(value); }
  else if (typeof value === "string") { for (const m of value.matchAll(/-?\d[\d,]*(?:\.\d+)?/g)) { const n = Number(m[0].replace(/,/g, "")); if (Number.isFinite(n)) out.push(n); } }
  else if (Array.isArray(value)) for (const v of value) numbersIn(v, out);
  else if (value && typeof value === "object") for (const v of Object.values(value)) numbersIn(v, out);
  return out;
}

const COUNT_NOUN = /^\s*(?:of\s+(?:the\s+)?\d+\s+)?(?:[a-z-]+\s+)?(?:wells?|wellbores?|filings?|leases?|months?|records?|logs?|scans?|sections?|years?|tops?|picks?|samples?|completions?|fields?|packets?|attempts?|points?)\b/i;
const SCALE: [RegExp, number][] = [[/^\s*(?:billion\b|B(?:bbl|cf)\b)/i, 1e9], [/^\s*(?:million\b|MM(?:bbl|stb|cf|scf)?\b)/i, 1e6], [/^\s*(?:thousand\b|M(?:bbl|stb|cf)\b|k\b)/, 1e3]];

export interface NumberUse { text: string; value: number; tolerance: number; exempt: boolean }

/** The numbers a sentence states, with the tolerance its written precision allows. Small counts ("7 wells") are exempt. */
export function statedNumbers(sentence: string): NumberUse[] {
  const out: NumberUse[] = [];
  for (const m of sentence.matchAll(/(?<![A-Za-z\d.-])-?\d[\d,]*(?:\.\d+)?/g)) {
    const raw = m[0].replace(/,$/, ""), after = sentence.slice((m.index ?? 0) + raw.length);
    if (/^[A-Za-z]-?\d/.test(after) || /^-\d/.test(after)) continue; // part of an identifier such as 42-165-37711 or 8A-60509
    if (/^\d{8,}$/.test(raw)) continue; // an API (4216538158), API8 or TRRC field number, not a quantity
    const decimals = raw.split(".")[1]?.length ?? 0;
    const scale = SCALE.find(([re]) => re.test(after))?.[1] ?? 1;
    const value = Number(raw.replace(/,/g, "")) * scale;
    const exempt = scale === 1 && decimals === 0 && Math.abs(value) < 100 && COUNT_NOUN.test(after);
    out.push({ text: raw, value, tolerance: 0.5 * 10 ** -decimals * scale, exempt });
  }
  return out;
}

/** The value at a path such as "wells[2].subseaFt" or "plane.dipFtPerMile". */
export function valueAt(data: unknown, path: string): unknown {
  let cur: unknown = data;
  for (const part of path.match(/[^.[\]]+|\[\d+\]/g) ?? []) {
    if (cur === null || cur === undefined) return undefined;
    if (part.startsWith("[")) { if (!Array.isArray(cur)) return undefined; cur = cur[Number(part.slice(1, -1))]; }
    else cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

const UNIT_ALIASES: Record<string, string> = { feet: "ft", foot: "ft", "ft/mi": "ft/mile", "feet/mile": "ft/mile", degrees: "deg", degree: "deg", "°": "deg", barrels: "bbl", "bbl/mo": "bbl/month",
  "percent": "%", "pct": "%", "%/yr": "%/year", "%/y": "%/year", "fraction": "fraction", "v/v": "fraction", "miles": "mi", "mile": "mi", "acre": "acres", "mcf/d": "mcf/day", "bopd": "bbl/day", "bbl/d": "bbl/day",
  wells: "count", well: "count", wellbores: "count", tests: "count", filings: "count", records: "count", picks: "count", months: "count", number: "count", "#": "count" };
export const normUnit = (u: string) => { const s = u.trim().toLowerCase().replace(/\s+/g, ""); return UNIT_ALIASES[s] ?? s; };
export const unitOf = (e: EvidenceItem, path: string) => e.units[path.replace(/\[\d+\]/g, "[]")];

const SPECIFICITY: Record<Exclude<Level, "regional">, number> = { well: 0, wells: 1, lease: 1, field: 2 };
const BASIS_KINDS: Record<Exclude<Basis, "inferred" | "assumption">, EvidenceKind[]> = { measured: ["measurement"], reported: ["record", "index"], published: ["published"], calculated: ["calculated"] };

/**
 * Problems with a set of claims. Beyond citation, every stated number must be
 * bound to an evidence field whose value and unit it matches; the claim's basis
 * must be the kind of evidence its numbers come from; a claim may not speak for
 * a wider scope than its evidence (one well, or a sample of wells, is not the
 * field) unless it is marked inferred and says why; and assumptions or
 * comparison-only published values never support a claim.
 */
export function traceClaims(claims: Claim[], ledger: Ledger): string[] {
  const problems: string[] = [];
  if (!claims.length) problems.push("A finding needs at least one claim citing evidence.");
  claims.forEach((c, i) => {
    const label = `Claim ${i + 1} ("${c.statement.slice(0, 80)}${c.statement.length > 80 ? "…" : ""}")`;
    if (c.basis === "assumption") { problems.push(`${label} is an assumption. Assumptions cannot support a finding; move it to limitations or find evidence for it.`); return; }
    if (!c.evidence.length) { problems.push(`${label} cites no evidence.`); return; }
    const unknown = c.evidence.filter(id => !ledger.evidence.has(id));
    if (unknown.length) { problems.push(`${label} cites ${unknown.join(", ")}, which ${unknown.length > 1 ? "are" : "is"} not in the ledger.`); return; }
    if (c.basis === "inferred" && c.reasoning.trim().length < 20) problems.push(`${label} is inferred, so it must state the reasoning that connects the evidence to the claim.`);

    // Every quantity is bound to an evidence field with the same value and unit.
    for (const q of c.quantities) {
      const e = ledger.evidence.get(q.evidence);
      if (!e) { problems.push(`${label}: quantity ${q.value} ${q.unit} cites ${q.evidence}, which is not in the ledger.`); continue; }
      if (!c.evidence.includes(q.evidence)) problems.push(`${label}: quantity ${q.value} ${q.unit} comes from ${q.evidence}, which the claim does not cite.`);
      const v = valueAt(e.data, q.path);
      if (typeof v !== "number") { problems.push(`${label}: ${q.evidence} has no numeric field at "${q.path}".`); continue; }
      const decimals = String(q.value).split(".")[1]?.length ?? 0;
      if (Math.abs(Math.abs(v) - Math.abs(q.value)) > Math.max(0.5 * 10 ** -decimals, Math.abs(v) * 1e-9)) problems.push(`${label}: ${q.evidence} "${q.path}" is ${v}, not ${q.value}.`);
      const u = unitOf(e, q.path);
      if (!u) problems.push(`${label}: ${q.evidence} declares no unit for "${q.path}", so the value's meaning cannot be checked.`);
      else if (normUnit(u) !== normUnit(q.unit)) problems.push(`${label}: ${q.evidence} "${q.path}" is in ${u}, not ${q.unit}.`);
      if (e.comparisonOnly) problems.push(`${label}: ${q.evidence} is a comparison-only published value and cannot support a claim.`);
      if (c.basis !== "inferred" && !BASIS_KINDS[c.basis].includes(e.kind)) problems.push(`${label} is marked ${c.basis}, but ${q.evidence} is ${e.kind} evidence. Use the basis that matches the evidence (${Object.entries(BASIS_KINDS).filter(([, k]) => k.includes(e.kind)).map(([b]) => b).join(" or ") || "inferred"}), or mark the claim inferred and explain.`);
    }

    // Scope: evidence may not be stretched to a wider scope than it covers unless the claim is an explicit inference.
    if (c.basis !== "inferred") {
      for (const id of c.evidence) {
        const e = ledger.evidence.get(id)!;
        const ev = e.scope.level, cl = c.scope;
        if (ev === "regional" && cl !== "regional") problems.push(`${label} speaks for the ${cl} but cites regional evidence ${id}. A regional value is an analog: mark the claim inferred and say so, or scope it as regional.`);
        else if (ev !== "regional" && cl !== "regional" && SPECIFICITY[cl] > SPECIFICITY[ev]) problems.push(`${label} speaks for the ${cl} but ${id} covers only ${ev === "wells" ? "a sample of wells" : `a ${ev}`} (${e.scope.subject}). Scope the claim to what the evidence covers, or mark it inferred and explain why it extends.`);
      }
    }

    // Every number the sentence states is one of the bound quantities.
    for (const n of statedNumbers(c.statement)) {
      if (n.exempt) continue;
      if (!c.quantities.some(q => Math.abs(Math.abs(q.value) - Math.abs(n.value)) <= Math.max(n.tolerance, Math.abs(q.value) * 1e-9)))
        problems.push(`${label} states ${n.text} without binding it to an evidence field. Add it to the claim's quantities with its evidence, path and unit, or derive it with a calculation tool.`);
    }
  });
  return problems;
}
