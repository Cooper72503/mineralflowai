/**
 * The reasoning loop. A model (Claude, through the Messages API) is given a
 * geological question and the investigator's tools; it decides what to
 * retrieve, what to calculate, which hypotheses to test and when it can
 * conclude. MineralFlow executes every tool, records every result as cited
 * evidence, and accepts a conclusion only when it passes the traceability and
 * assessment gates in `conclude`. Nothing the model writes becomes evidence.
 */
import Anthropic from "@anthropic-ai/sdk";
import type { BetaMessage, BetaMessageParam, BetaToolResultBlockParam, BetaToolUseBlock, MessageCreateParamsNonStreaming } from "@anthropic-ai/sdk/resources/beta/messages";
import { Ledger } from "./ledger";
import { runTool, toolSpecs, type BrainAdapters, type ToolContext } from "./tools";

export const MODEL = "claude-opus-5-5";
export type CreateMessage = (params: MessageCreateParamsNonStreaming) => Promise<BetaMessage>;

/** The live model: credentials from ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN or an `ant auth login` profile. */
export function claudeMessages(): CreateMessage {
  const client = new Anthropic();
  return params => client.beta.messages.create(params);
}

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
- Every number in the finding and its claims must appear in the evidence those claims cite; a derived number must come from a calculation tool.
- TRRC records are filed by operators. Electronic completion filings exist only for wells filed in roughly the last two decades, so sample recent wells and spread them across the field. Production is lease-level and online only from 1993.
- The budget is about ${maxTurns} turns. Make several tool calls in one turn when they do not depend on each other.`;

export interface InvestigationResult {
  status: "concluded" | "no_finding" | "refused" | "turn_limit" | "truncated";
  ledger: Ledger;
  model: string;
  turns: number;
  usage: { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number };
}

export interface InvestigateOptions {
  question: string;
  adapters: BrainAdapters;
  create: CreateMessage;
  model?: string;
  maxTurns?: number;
  onEvent?: (line: string) => void;
  now?: () => string;
}

export async function investigate(o: InvestigateOptions): Promise<InvestigationResult> {
  const model = o.model ?? MODEL, maxTurns = o.maxTurns ?? 40, say = o.onEvent ?? (() => {});
  const ledger = new Ledger(o.now);
  ledger.log({ type: "question", text: o.question });
  const ctx: ToolContext = { ledger, adapters: o.adapters, question: o.question, wells: new Map(), cache: {} };
  const messages: BetaMessageParam[] = [{ role: "user", content: o.question }];
  const usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
  const done = (status: InvestigationResult["status"], turns: number, reason?: string): InvestigationResult => {
    if (reason) ledger.log({ type: "stopped", reason });
    return { status, ledger, model, turns, usage };
  };
  let nudges = 0;

  for (let turn = 1; turn <= maxTurns; turn++) {
    const res = await o.create({
      model, max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
      thinking: { type: "adaptive", display: "summarized" },
      output_config: { effort: "high" },
      cache_control: { type: "ephemeral" },
      system: systemPrompt(maxTurns), tools: toolSpecs(), messages,
    });
    usage.inputTokens += res.usage.input_tokens; usage.outputTokens += res.usage.output_tokens;
    usage.cacheReadTokens += res.usage.cache_read_input_tokens ?? 0; usage.cacheWriteTokens += res.usage.cache_creation_input_tokens ?? 0;
    for (const b of res.content) {
      if (b.type === "thinking" && b.thinking.trim()) ledger.log({ type: "reasoning", text: b.thinking });
      if (b.type === "text" && b.text.trim()) { ledger.log({ type: "model_text", text: b.text }); say(b.text); }
    }
    if (res.stop_reason === "refusal") return done("refused", turn, `The model declined (${res.stop_details?.category ?? "no category"}).`);
    messages.push({ role: "assistant", content: res.content });
    const uses = res.content.filter((b): b is BetaToolUseBlock => b.type === "tool_use");
    if (res.stop_reason === "max_tokens") return done("truncated", turn, "The response reached max_tokens; no tool was run on a possibly truncated input.");

    if (!uses.length) {
      if (ledger.finding) return done("concluded", turn);
      if (nudges++ >= 2) return done("no_finding", turn, "The model stopped without submitting a finding.");
      messages.push({ role: "user", content: "Continue the investigation. Record gaps for evidence you cannot obtain, and finish by calling conclude." });
      continue;
    }

    const results: BetaToolResultBlockParam[] = [];
    let concluded = false;
    for (const u of uses) {
      say(`→ ${u.name} ${JSON.stringify(u.input).slice(0, 160)}`);
      ledger.log({ type: "tool_call", tool: u.name, input: u.input });
      const r = await runTool(u.name, u.input, ctx);
      ledger.log({ type: "tool_result", tool: u.name, ok: !r.isError, evidence: r.evidence, note: r.content.slice(0, 400) });
      say(`  ${r.isError ? "✗" : "✓"} ${r.evidence.join(", ") || r.content.slice(0, 120)}`);
      results.push({ type: "tool_result", tool_use_id: u.id, content: r.content, ...(r.isError ? { is_error: true } : {}) });
      concluded ||= !!r.concluded;
    }
    const content: BetaMessageParam["content"] = turn === maxTurns - 3 && !concluded
      ? [...results, { type: "text", text: "Three turns remain. Record any remaining gaps and submit your finding with conclude." }]
      : results;
    messages.push({ role: "user", content });
    if (concluded) return done("concluded", turn);
  }
  return done("turn_limit", maxTurns, `No accepted finding within ${maxTurns} turns.`);
}
