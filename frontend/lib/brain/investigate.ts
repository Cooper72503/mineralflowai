/**
 * The reasoning loop. A reasoning model — any `ReasoningModel` adapter — is
 * given a geological question and the investigator's tools; it decides what to
 * retrieve, what to calculate, which hypotheses to test and when it can
 * conclude. MineralFlow owns everything else: it executes every tool, validates
 * every argument set, records every result as cited evidence, keeps the
 * conversation in its own form, and accepts a conclusion only when it passes
 * the traceability and assessment gates in `conclude`. Nothing a model writes
 * becomes evidence.
 */
import type { ReasoningModel, ToolResult, Turn } from "./inference/types";
import { Ledger } from "./ledger";
import { runTool, toolSpecs, type BrainAdapters, type ToolContext } from "./tools";

export const systemPrompt = (maxTurns: number) => `You are MineralFlow's reservoir investigator: an independent petroleum geologist who works only from evidence retrieved with the tools provided. You are given one question about an oil field. Work as a professional geologist would:

1. Restate the geological question and decide what evidence would answer it.
2. Search the available sources. Before relying on an item, judge its relevance and reliability (assess_evidence).
3. When the preferred evidence is unavailable, record the gap (record_gap) and pursue alternatives: other wells in the field, comparable offset wells, published studies, production behaviour, structure.
4. Form hypotheses (record_hypothesis) and test them against the evidence (update_hypothesis).
5. Calculate only through the calculation tools, on evidence already retrieved.
6. Interpret results in geological context, and record evidence that disagrees (record_contradiction).
7. Decide whether more research would change the answer; if it would and the budget allows, do it.
8. Conclude with one finding the evidence fully supports (conclude).

Rules:
- Evidence is only what the tools return. Never introduce a reservoir property, depth, rate or other number from memory or general knowledge, as an input or in the finding. If a value you need is not in the evidence, record the gap instead.
- Keep scope straight: one well's record is not the field, and a regional or other-field value is an analog, to be labelled as one.
- Prefer a narrower finding the evidence fully supports over a broader one it does not.
- Distinguish how each statement is known: reported (an operator-filed record or index), published (a verified study), calculated (a calculation tool's result), measured (a direct measurement), inferred (your interpretation, with its reasoning). An assumption is not support; put assumptions in limitations.
- Bind every number you state to the evidence field it comes from, with that field's unit. A derived number must come from a calculation tool.
- State each claim for the scope its evidence covers (a well, a sample of wells, a lease, the field, or a region). Extending a well or sample to the whole field is an inference and must be argued.
- TRRC records are filed by operators. Electronic completion filings exist only for wells filed in roughly the last two decades, so sample recent wells and spread them across the field. Production is lease-level and online only from 1993.
- The budget is about ${maxTurns} turns. Make several tool calls in one turn when they do not depend on each other.`;

export interface InvestigationResult {
  status: "concluded" | "no_finding" | "refused" | "turn_limit" | "truncated" | "model_error";
  ledger: Ledger;
  /** provider/model that reasoned, e.g. "self-hosted/Qwen3-235B-A22B" */
  model: string;
  turns: number;
  /** The whole conversation in MineralFlow's own form: storable, auditable, replayable on another model. */
  conversation: Turn[];
  usage: { inputTokens: number; outputTokens: number; cachedInputTokens: number };
}

export interface InvestigateOptions {
  question: string;
  adapters: BrainAdapters;
  model: ReasoningModel;
  maxTurns?: number;
  maxOutputTokens?: number;
  onEvent?: (line: string) => void;
  /** Called after every turn with the current state, so it can be persisted. */
  onTurn?: (state: { conversation: Turn[]; ledger: Ledger; turn: number }) => void;
  now?: () => string;
}

export async function investigate(o: InvestigateOptions): Promise<InvestigationResult> {
  const maxTurns = o.maxTurns ?? 40, say = o.onEvent ?? (() => {});
  const ledger = new Ledger(o.now);
  ledger.log({ type: "question", text: o.question });
  const ctx: ToolContext = { ledger, adapters: o.adapters, question: o.question, wells: new Map(), cache: {} };
  const conversation: Turn[] = [{ role: "user", text: o.question }];
  const usage = { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 };
  const done = (status: InvestigationResult["status"], turns: number, reason?: string): InvestigationResult => {
    if (reason) ledger.log({ type: "stopped", reason });
    return { status, ledger, model: `${o.model.provider}/${o.model.id}`, turns, conversation, usage };
  };
  let nudges = 0;

  for (let turn = 1; turn <= maxTurns; turn++) {
    let reply;
    try { reply = await o.model.next({ system: systemPrompt(maxTurns), tools: toolSpecs(), turns: conversation, maxOutputTokens: o.maxOutputTokens ?? 16000 }); }
    catch (e) { return done("model_error", turn, `The reasoning model failed: ${e instanceof Error ? e.message : String(e)}`); }
    usage.inputTokens += reply.usage.inputTokens; usage.outputTokens += reply.usage.outputTokens; usage.cachedInputTokens += reply.usage.cachedInputTokens;
    for (const r of reply.reasoning) ledger.log({ type: "reasoning", text: r });
    if (reply.text) { ledger.log({ type: "model_text", text: reply.text }); say(reply.text); }
    if (reply.stop === "refusal") return done("refused", turn, `The model ${reply.stopDetail ?? "declined"}.`);
    conversation.push({ role: "assistant", text: reply.text, reasoning: reply.reasoning, toolCalls: reply.toolCalls, provider: o.model.provider, providerState: reply.providerState });
    if (reply.stop === "length") return done("truncated", turn, "The response reached its output limit; no tool was run on a possibly truncated call.");

    if (!reply.toolCalls.length) {
      if (ledger.finding) return done("concluded", turn);
      if (nudges++ >= 2) return done("no_finding", turn, "The model stopped without submitting a finding.");
      conversation.push({ role: "user", text: "Continue the investigation. Record gaps for evidence you cannot obtain, and finish by calling conclude." });
      o.onTurn?.({ conversation, ledger, turn });
      continue;
    }

    const results: ToolResult[] = [];
    let concluded = false;
    for (const c of reply.toolCalls) {
      say(`→ ${c.name} ${JSON.stringify(c.input).slice(0, 160)}`);
      ledger.log({ type: "tool_call", tool: c.name, input: c.inputError ? { unparsed: c.inputError } : c.input });
      const r = c.inputError ? { content: `${c.inputError} Call ${c.name} again with valid JSON arguments.`, evidence: [], isError: true } : await runTool(c.name, c.input, ctx);
      ledger.log({ type: "tool_result", tool: c.name, ok: !r.isError, evidence: r.evidence, note: r.content.slice(0, 400) });
      say(`  ${r.isError ? "✗" : "✓"} ${r.evidence.join(", ") || r.content.slice(0, 120)}`);
      results.push({ callId: c.id, name: c.name, content: r.content, isError: !!r.isError });
      concluded ||= "concluded" in r && !!r.concluded;
    }
    conversation.push({ role: "tool", results, ...(turn === maxTurns - 3 && !concluded ? { note: "Three turns remain. Record any remaining gaps and submit your finding with conclude." } : {}) });
    o.onTurn?.({ conversation, ledger, turn });
    if (concluded) return done("concluded", turn);
  }
  return done("turn_limit", maxTurns, `No accepted finding within ${maxTurns} turns.`);
}
