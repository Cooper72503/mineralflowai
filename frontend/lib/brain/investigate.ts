/**
 * The reasoning loop. A reasoning model — any `ReasoningModel` adapter — is
 * given a geological question and the investigator's tools; it decides what to
 * retrieve, what to calculate, which hypotheses to test and when it can
 * conclude. MineralFlow owns everything else: it executes every tool, validates
 * every argument set, records every result as cited evidence, keeps the
 * conversation in its own form, and accepts a conclusion only when it passes
 * the traceability, qualitative, standing, recommendation and completeness
 * gates in `conclude`. Nothing a model writes becomes evidence.
 */
import type { ReasoningModel, ToolResult, Turn } from "./inference/types";
import { Ledger } from "./ledger";
import { questionFor, type InvestigationRequest } from "./requests";
import { runTool, toolSpecs, type BrainAdapters, type ToolContext } from "./tools";

export const systemPrompt = (maxTurns: number) => `You are MineralFlow's reservoir investigator: an independent petroleum geologist who works only from evidence retrieved with the tools provided. You are given one question about a Texas well, field or area. Work as a professional geologist would:

1. Restate the geological question and decide what evidence would answer it.
2. Search the available sources. Before relying on an item, judge its relevance and reliability (assess_evidence).
3. When the preferred evidence is unavailable, pursue it through every alternative before recording a gap: other wells in the field, offset wells and dry holes, wells around the field's edges, neighbouring fields, scanned logs and their headers, published studies, test rates, production behaviour, structure. record_gap requires the tools you tried.
4. Form hypotheses (record_hypothesis) and test them against the evidence (update_hypothesis). Consider more than one explanation, including structural, stratigraphic, diagenetic and combination traps, and faults.
5. Calculate only through the calculation tools, on evidence already retrieved: structure (with its uncertainty and closure test), pick reconciliation when operators' tops disagree, test rates against structure, interval inventories, edge-well positions, decline and volumes.
6. Interpret results in geological context, and record evidence that disagrees (record_contradiction).
7. Do not stop early. While turns and budget remain, keep testing your hypotheses with the evidence you can still obtain. The conclusion gate lists material steps you have not taken; take them or decline them with a reason.
8. Conclude with the finding the evidence supports, separating established findings, interpretations and unproven hypotheses, and give a recommendation (conclude).

Method for a single well or prospect: look the well up (lookup_well); retrieve its filings; find its offsets, dry holes and neighbouring fields (find_nearby_wells, with fields for the nearest); retrieve filings for several offsets on different sides; inventory completed and uncompleted intervals (interval_inventory); map the structure of the candidate formations from offset tops; analyze offset test rates; check logs and published studies, including residual-oil-zone context; look at lease production; read the published regional surfaces at the well (regional_geology) and compare them with the filed tops. An old well often has no electronic filing: reason from its offsets and its recorded depth, and say what only its paper records or logs could confirm.

Method for a field: list its wells; sample recent wells spread across it; map structure; reconcile picks; analyze test rates; examine its edges (find_wells_around_field, classify_edge_wells) before deciding the trapping mechanism.

Method for opportunity discovery: screen the field for candidate wells (find_candidate_wells), investigate the strongest few in depth, and rank them.

Rules:
- Evidence is only what the tools return. Never introduce a reservoir property, depth, rate, lithology, age or other fact from memory or general knowledge, as an input or in the finding. If a property you need is not in the evidence, pursue it, then record the gap.
- Keep scope straight: one well's record is not the field, and a regional or other-field value is an analog, to be labelled as one. A depth or thickness read from a regional map is an estimate for the location, not a measurement at the well; it never replaces a filed top or log pick, and it is not net pay.
- Prefer a narrower finding the evidence fully supports over a broader one it does not. Never estimate reserves or economics the evidence does not support.
- Distinguish how each statement is known: reported (an operator-filed record or index), published (a verified study), calculated (a calculation tool's result), measured (a direct measurement), inferred (your interpretation, with its reasoning). An assumption is not support; put assumptions in limitations.
- Give each claim a standing: established (direct evidence), interpretation (inferred), or hypothesis (proposed, not demonstrated, tied to a recorded hypothesis that is unresolved).
- Bind every number you state to the evidence field it comes from, with that field's unit. A derived number must come from a calculation tool.
- Geological interpretation words (closure, homocline, seal, pinch-out, stratigraphic trap, bypassed pay …) belong to inferred claims. Lithology and age words must appear in the evidence you cite.
- TRRC records are filed by operators. Electronic completion filings exist only for wells filed in roughly the last two decades. Production is lease-level and online only from 1993. TRRC's imaged paper records and log images are browser-only; do not expect to read them.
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
  /** Free-text question; or give `request` and the question is built from it. */
  question?: string;
  request?: InvestigationRequest;
  adapters: BrainAdapters;
  model: ReasoningModel;
  maxTurns?: number;
  maxOutputTokens?: number;
  onEvent?: (line: string) => void;
  /** Called after every turn with the current state, so it can be persisted. */
  onTurn?: (state: { conversation: Turn[]; ledger: Ledger; turn: number }) => void | Promise<void>;
  /** A line on spending so far ("$1.20 of $5.00 spent"), shown to the model each turn. */
  budgetStatus?: () => string | null;
  /** Stops the investigation between turns when aborted. */
  signal?: AbortSignal;
  now?: () => string;
}

export async function investigate(o: InvestigateOptions): Promise<InvestigationResult> {
  const maxTurns = o.maxTurns ?? 40, say = o.onEvent ?? (() => {});
  const question = o.question ?? (o.request ? questionFor(o.request) : "");
  if (!question) throw Error("An investigation needs a question or a request.");
  const ledger = new Ledger(o.now);
  ledger.log({ type: "question", text: question });
  const ctx: ToolContext = { ledger, adapters: o.adapters, question, request: o.request, wells: new Map(), cache: {}, turn: 0, maxTurns };
  const conversation: Turn[] = [{ role: "user", text: question }];
  const usage = { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 };
  const done = (status: InvestigationResult["status"], turns: number, reason?: string): InvestigationResult => {
    if (reason) ledger.log({ type: "stopped", reason });
    return { status, ledger, model: `${o.model.provider}/${o.model.id}`, turns, conversation, usage };
  };
  let nudges = 0;

  for (let turn = 1; turn <= maxTurns; turn++) {
    if (o.signal?.aborted) return done("model_error", turn - 1, "The investigation was stopped before it concluded.");
    ctx.turn = turn;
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
      conversation.push({ role: "user", text: "Continue the investigation. Pursue the evidence you still can, record gaps for what you cannot obtain after trying, and finish by calling conclude." });
      await o.onTurn?.({ conversation, ledger, turn });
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
    const spend = o.budgetStatus?.() ?? null;
    const notes = [`Turn ${turn} of ${maxTurns}${spend ? `; ${spend}` : ""}.`];
    if (turn === maxTurns - 3 && !concluded) notes.push("Three turns remain. Record any remaining gaps and submit your finding with conclude.");
    conversation.push({ role: "tool", results, note: notes.join(" ") });
    await o.onTurn?.({ conversation, ledger, turn });
    if (concluded) return done("concluded", turn);
  }
  return done("turn_limit", maxTurns, `No accepted finding within ${maxTurns} turns.`);
}
