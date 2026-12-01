/**
 * Adapter: the OpenAI-compatible Chat Completions protocol over plain HTTP.
 *
 * One adapter serves two purposes:
 *  - OpenAI's API, for optional benchmarking (baseUrl https://api.openai.com/v1);
 *  - MineralFlow's own inference servers — vLLM, SGLang, llama.cpp server, TGI —
 *    hosting a commercially licensed open-weight model or a fine-tuned
 *    MineralFlow model (baseUrl http://<gpu-host>:<port>/v1).
 *
 * Open-weight models are less dependable than frontier APIs at emitting
 * well-formed tool calls, so unparseable arguments are returned to the loop as
 * a recoverable error rather than thrown, and the engine validates every
 * argument set against the tool schema before running anything.
 */
import type { ModelReply, ModelRequest, ReasoningModel, ToolCall, Turn } from "./types";
import type { JsonSchema } from "../schema";

/**
 * OpenAI strict mode needs every property listed as required and no additional properties. MineralFlow's tool
 * schemas may leave arguments optional, so for strict servers each optional property becomes required but
 * nullable; the nulls are dropped again when the reply is read (dropNulls), before MineralFlow validates it.
 */
export function strictSchema(s: JsonSchema): Record<string, unknown> {
  if (s.type === "object" && s.properties) {
    const req = new Set(s.required ?? []);
    return { ...s, additionalProperties: false, required: Object.keys(s.properties),
      properties: Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, req.has(k) ? strictSchema(v) : nullable(strictSchema(v))])) };
  }
  if (s.type === "array" && s.items) return { ...s, items: strictSchema(s.items) };
  return { ...s };
}
const nullable = (v: Record<string, unknown>) => (typeof v.type === "string" ? { ...v, type: [v.type, "null"], ...(Array.isArray(v.enum) ? { enum: [...v.enum, null] } : {}) } : { anyOf: [v, { type: "null" }] });
/** Remove null-valued properties (what strict mode sends for an omitted optional argument). */
export function dropNulls(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(dropNulls);
  if (x && typeof x === "object") return Object.fromEntries(Object.entries(x as Record<string, unknown>).filter(([, v]) => v !== null).map(([k, v]) => [k, dropNulls(v)]));
  return x;
}

export interface OpenAICompatibleOptions {
  /** Recorded in the audit, e.g. "openai" or "self-hosted". */
  provider: string;
  /** API root ending in /v1. */
  baseUrl: string;
  apiKey?: string;
  model: string;
  /** Ask the server to enforce tool schemas (OpenAI supports it; many self-hosted servers ignore or reject it). */
  strictTools?: boolean;
  /** OpenAI's current models take max_completion_tokens; some servers only accept max_tokens. */
  maxTokensField?: "max_completion_tokens" | "max_tokens";
  /** Provider- or model-specific request fields, e.g. { reasoning_effort: "high" } or { chat_template_kwargs: { enable_thinking: true } }. */
  extraBody?: Record<string, unknown>;
  fetcher?: typeof fetch;
  retries?: number;
  timeoutMs?: number;
}

type ChatMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[] }
  | { role: "tool"; tool_call_id: string; content: string };

export function toChatMessages(system: string, turns: Turn[]): ChatMessage[] {
  const out: ChatMessage[] = [{ role: "system", content: system }];
  for (const t of turns) {
    if (t.role === "user") out.push({ role: "user", content: t.text });
    else if (t.role === "assistant") out.push({ role: "assistant", content: t.text || null,
      ...(t.toolCalls.length ? { tool_calls: t.toolCalls.map(c => ({ id: c.id, type: "function" as const, function: { name: c.name, arguments: c.inputError ? "{}" : JSON.stringify(c.input ?? {}) } })) } : {}) });
    else { for (const r of t.results) out.push({ role: "tool", tool_call_id: r.callId, content: r.isError ? `ERROR: ${r.content}` : r.content }); if (t.note) out.push({ role: "user", content: t.note }); }
  }
  return out;
}

interface ChatChoice {
  finish_reason?: string | null;
  message?: { content?: string | null; refusal?: string | null; reasoning_content?: string | null; reasoning?: string | null;
    tool_calls?: { id?: string; function?: { name?: string; arguments?: string | Record<string, unknown> } }[] | null };
}

export function fromChatChoice(choice: ChatChoice, usage: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } } | undefined): ModelReply {
  const m = choice.message ?? {};
  const toolCalls: ToolCall[] = (m.tool_calls ?? []).map((c, i) => {
    const name = c.function?.name ?? "", raw = c.function?.arguments, id = c.id || `call_${i + 1}`;
    if (raw && typeof raw === "object") return { id, name, input: dropNulls(raw) };
    try { return { id, name, input: dropNulls(JSON.parse(raw || "{}")) }; }
    catch { return { id, name, input: null, inputError: `The arguments were not valid JSON: ${String(raw).slice(0, 200)}` }; }
  });
  const reasoning = [m.reasoning_content, m.reasoning].filter((r): r is string => typeof r === "string" && !!r.trim());
  const refused = !!m.refusal || choice.finish_reason === "content_filter";
  return {
    text: (m.content ?? "").trim(), reasoning, toolCalls,
    stop: refused ? "refusal" : choice.finish_reason === "length" ? "length" : toolCalls.length ? "tool_calls" : "end",
    stopDetail: refused ? (m.refusal ?? "content filter") : undefined,
    usage: { inputTokens: usage?.prompt_tokens ?? 0, outputTokens: usage?.completion_tokens ?? 0, cachedInputTokens: usage?.prompt_tokens_details?.cached_tokens ?? 0 },
  };
}

export function openAICompatibleModel(o: OpenAICompatibleOptions): ReasoningModel {
  const f = o.fetcher ?? fetch, url = `${o.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  return {
    provider: o.provider, id: o.model,
    async next(req: ModelRequest): Promise<ModelReply> {
      const body = {
        model: o.model,
        messages: toChatMessages(req.system, req.turns),
        tools: req.tools.map(t => ({ type: "function", function: { name: t.name, description: t.description, parameters: o.strictTools ? strictSchema(t.parameters) : t.parameters, ...(o.strictTools ? { strict: true } : {}) } })),
        tool_choice: "auto",
        [o.maxTokensField ?? "max_completion_tokens"]: req.maxOutputTokens,
        ...o.extraBody,
      };
      let last = "";
      for (let attempt = 0; attempt <= (o.retries ?? 2); attempt++) {
        if (attempt) await new Promise(r => setTimeout(r, 1000 * 3 ** (attempt - 1)));
        let res: Response;
        try {
          res = await f(url, { method: "POST", headers: { "Content-Type": "application/json", ...(o.apiKey ? { Authorization: `Bearer ${o.apiKey}` } : {}) }, body: JSON.stringify(body), signal: AbortSignal.timeout(o.timeoutMs ?? 600_000) });
        } catch (e) { last = `network error: ${e instanceof Error ? e.message : String(e)}`; continue; }
        const text = await res.text();
        if (res.status === 429 || res.status >= 500) { last = `HTTP ${res.status}: ${text.slice(0, 300)}`; continue; }
        if (!res.ok) throw Error(`${o.provider} model ${o.model} rejected the request (HTTP ${res.status}): ${text.slice(0, 500)}`);
        const json = JSON.parse(text) as { choices?: ChatChoice[]; usage?: Parameters<typeof fromChatChoice>[1] };
        if (!json.choices?.length) throw Error(`${o.provider} model ${o.model} returned no choices.`);
        return fromChatChoice(json.choices[0], json.usage);
      }
      throw Error(`${o.provider} model ${o.model} did not answer after retries (${last}).`);
    },
  };
}
