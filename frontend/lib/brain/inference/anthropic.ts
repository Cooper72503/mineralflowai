/**
 * Adapter: Anthropic Messages API (optional, for benchmarking). Everything
 * Anthropic-specific lives here — the SDK client, the server-side refusal
 * fallback, adaptive thinking with summarized reasoning, effort, prompt caching
 * and verbatim replay of signed reasoning blocks — and nowhere in the core.
 */
import Anthropic from "@anthropic-ai/sdk";
import type { BetaContentBlockParam, BetaMessage, BetaMessageParam, BetaTool, MessageCreateParamsNonStreaming } from "@anthropic-ai/sdk/resources/beta/messages";
import type { ModelReply, ModelRequest, ReasoningModel, Turn } from "./types";

export type AnthropicCreate = (params: MessageCreateParamsNonStreaming) => Promise<BetaMessage>;
export interface AnthropicOptions {
  model?: string;
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
  /** Injected for tests; defaults to the SDK client (credentials from ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN or an `ant auth login` profile). */
  create?: AnthropicCreate;
}

const PROVIDER = "anthropic";

function toMessages(turns: Turn[]): BetaMessageParam[] {
  return turns.map((t): BetaMessageParam => {
    if (t.role === "user") return { role: "user", content: t.text };
    if (t.role === "tool") return { role: "user", content: [
      ...t.results.map(r => ({ type: "tool_result" as const, tool_use_id: r.callId, content: r.content, ...(r.isError ? { is_error: true } : {}) })),
      ...(t.note ? [{ type: "text" as const, text: t.note }] : []),
    ] };
    // Echo this provider's own blocks verbatim (signed thinking must not be altered); rebuild from the neutral turn otherwise.
    if (t.provider === PROVIDER && Array.isArray(t.providerState)) return { role: "assistant", content: t.providerState as BetaContentBlockParam[] };
    return { role: "assistant", content: [
      ...(t.text ? [{ type: "text" as const, text: t.text }] : []),
      ...t.toolCalls.map(c => ({ type: "tool_use" as const, id: c.id, name: c.name, input: (c.input ?? {}) as Record<string, unknown> })),
    ] };
  });
}

export function anthropicModel(o: AnthropicOptions = {}): ReasoningModel {
  const id = o.model ?? "claude-opus-5-5";
  let create = o.create;
  return {
    provider: PROVIDER, id,
    async next(req: ModelRequest): Promise<ModelReply> {
      if (!create) { const client = new Anthropic(); create = params => client.beta.messages.create(params); }
      // Not strict: the API refuses a grammar compiled from all the investigator's tools, and
      // MineralFlow validates every argument set itself (schema.ts), so strict mode adds nothing.
      const tools: BetaTool[] = req.tools.map(t => ({ name: t.name, description: t.description, input_schema: t.parameters as BetaTool["input_schema"] }));
      const res = await create({
        model: id, max_tokens: req.maxOutputTokens,
        betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
        thinking: { type: "adaptive", display: "summarized" },
        output_config: { effort: o.effort ?? "high" },
        cache_control: { type: "ephemeral" },
        system: req.system, tools, messages: toMessages(req.turns),
      });
      const toolCalls = res.content.flatMap(b => b.type === "tool_use" ? [{ id: b.id, name: b.name, input: b.input }] : []);
      return {
        text: res.content.flatMap(b => b.type === "text" ? [b.text] : []).join("\n").trim(),
        reasoning: res.content.flatMap(b => b.type === "thinking" && b.thinking.trim() ? [b.thinking] : []),
        toolCalls,
        stop: res.stop_reason === "refusal" ? "refusal" : res.stop_reason === "max_tokens" ? "length" : toolCalls.length ? "tool_calls" : "end",
        stopDetail: res.stop_reason === "refusal" ? `declined (${res.stop_details?.category ?? "no category"})` : undefined,
        usage: { inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens, cachedInputTokens: res.usage.cache_read_input_tokens ?? 0, cacheWriteTokens: res.usage.cache_creation_input_tokens ?? 0 },
        providerState: res.content,
      };
    },
  };
}
