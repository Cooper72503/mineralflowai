/**
 * The investigation ledger: every question, tool call, retrieved fact,
 * calculation, hypothesis, assessment, gap, contradiction and conclusion, in
 * order. Evidence items carry an id (E1, E2 …) the reasoning must cite.
 *
 * Evidence enters the ledger only from tool results — never from the model —
 * so a finding is traceable when every number it states can be found in the
 * evidence it cites (see `traceClaims`).
 */

export type Level = "well" | "lease" | "field" | "regional" | "calculation";
export type Grade = "high" | "medium" | "low";

export interface EvidenceItem {
  id: string;
  tool: string;
  at: string;
  /** What the item says, in one line. */
  summary: string;
  source: { label: string; url?: string; sha256?: string; locator?: string };
  scope: { level: Level; subject: string };
  /** The retrieved or calculated content, as returned by the tool. */
  data: unknown;
  /** For calculations: the evidence the inputs came from. */
  derivedFrom?: string[];
  assessment?: { relevance: Grade; reliability: Grade; reason: string };
}

export interface Claim { statement: string; evidence: string[] }
export interface Finding { question: string; finding: string; claims: Claim[]; uncertainty: string; limitations: string[]; furtherResearch: string[] }

export type Entry =
  | { seq: number; at: string; type: "question"; text: string }
  | { seq: number; at: string; type: "reasoning"; text: string }
  | { seq: number; at: string; type: "model_text"; text: string }
  | { seq: number; at: string; type: "tool_call"; tool: string; input: unknown }
  | { seq: number; at: string; type: "tool_result"; tool: string; ok: boolean; evidence: string[]; note: string }
  | { seq: number; at: string; type: "hypothesis"; id: string; statement: string; test: string }
  | { seq: number; at: string; type: "hypothesis_update"; id: string; status: "supported" | "refuted" | "unresolved"; evidence: string[]; reason: string }
  | { seq: number; at: string; type: "assessment"; evidence: string; relevance: Grade; reliability: Grade; reason: string }
  | { seq: number; at: string; type: "gap"; missing: string; why: string; alternatives: string; effect: string }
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
    const decimals = raw.split(".")[1]?.length ?? 0;
    const scale = SCALE.find(([re]) => re.test(after))?.[1] ?? 1;
    const value = Number(raw.replace(/,/g, "")) * scale;
    const exempt = scale === 1 && decimals === 0 && Math.abs(value) < 100 && COUNT_NOUN.test(after);
    out.push({ text: raw, value, tolerance: 0.5 * 10 ** -decimals * scale, exempt });
  }
  return out;
}

/** Problems with a set of claims: missing citations, unknown evidence ids, and stated numbers absent from the cited evidence. */
export function traceClaims(claims: Claim[], ledger: Ledger): string[] {
  const problems: string[] = [];
  if (!claims.length) problems.push("A finding needs at least one claim citing evidence.");
  claims.forEach((c, i) => {
    const label = `Claim ${i + 1} ("${c.statement.slice(0, 80)}${c.statement.length > 80 ? "…" : ""}")`;
    if (!c.evidence.length) { problems.push(`${label} cites no evidence.`); return; }
    const unknown = c.evidence.filter(id => !ledger.evidence.has(id));
    if (unknown.length) problems.push(`${label} cites ${unknown.join(", ")}, which ${unknown.length > 1 ? "are" : "is"} not in the ledger.`);
    const pool = c.evidence.flatMap(id => { const e = ledger.evidence.get(id); return e ? numbersIn([e.data, e.summary]) : []; });
    for (const n of statedNumbers(c.statement)) {
      if (n.exempt) continue;
      const hit = pool.some(v => Math.abs(Math.abs(v) - Math.abs(n.value)) <= Math.max(n.tolerance, Math.abs(v) * 1e-9));
      if (!hit) problems.push(`${label} states ${n.text}, which appears in none of ${c.evidence.join(", ")}. Cite the evidence that contains it, or derive it with a calculation tool and cite that result.`);
    }
  });
  return problems;
}
