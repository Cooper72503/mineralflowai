import type { BetaMessage, MessageCreateParamsNonStreaming } from "@anthropic-ai/sdk/resources/beta/messages";
import { describe, expect, it } from "vitest";
import { anthropicModel } from "../inference/anthropic";
import { reasoningModelFromEnv } from "../inference/from-env";
import { openAICompatibleModel } from "../inference/openai-compatible";
import type { ModelRequest, ReasoningModel, Turn } from "../inference/types";
import { investigate } from "../investigate";
import { validateArgs } from "../schema";
import { toolSpecs } from "../tools";
import type { BrainAdapters } from "../tools";

const tools = toolSpecs();
const listWells = tools.find(t => t.name === "list_field_wells")!;
const conversation: Turn[] = [
  { role: "user", text: "Question?" },
  { role: "assistant", text: "Listing wells.", reasoning: ["need the well list"], toolCalls: [{ id: "c1", name: "list_field_wells", input: { county: "GAINES", field: "F", offset: 0, limit: 5 } }], provider: "self-hosted" },
  { role: "tool", results: [{ callId: "c1", name: "list_field_wells", content: "{\"totalWells\":3}", isError: false }], note: "Three turns remain." },
];
const req = (turns: Turn[]): ModelRequest => ({ system: "SYSTEM", tools, turns, maxOutputTokens: 4000 });

describe("MineralFlow's own tool contract", () => {
  it("validates arguments itself, without relying on any provider's strict mode", () => {
    expect(validateArgs(listWells.parameters, { county: "GAINES", field: "F", offset: 0, limit: 5 })).toEqual([]);
    expect(validateArgs(listWells.parameters, { county: "GAINES", offset: "0", limit: 5.5, extra: 1 })).toEqual([
      "arguments.field is required", "arguments.offset must be an integer", "arguments.limit must be an integer", "arguments.extra is not an allowed field"]);
    const conclude = tools.find(t => t.name === "conclude")!;
    expect(validateArgs(conclude.parameters, { finding: "f", claims: [{ statement: "s", basis: "reported", scope: "well", standing: "established", hypothesis: "", quantities: [], evidence: [1], reasoning: "" }], uncertainty: "u", limitations: [], further_research: [],
      recommendation: "not_applicable", recommendation_reasoning: "r", recommendation_claims: [], next_steps: [], assessment: [{ component: "geology", status: "partial", evidence: [], note: "n" }] })).toEqual(["arguments.claims[0].evidence[0] must be a string"]);
  });
  it("no tool definition or core module refers to a provider", () => {
    expect(JSON.stringify(tools)).not.toMatch(/input_schema|"strict"|anthropic|openai|claude/i);
  });
});

describe("Anthropic adapter (benchmark option)", () => {
  const response = { id: "m", type: "message", role: "assistant", model: "claude-opus-5-5", stop_reason: "tool_use", stop_details: null, stop_sequence: null,
    content: [{ type: "thinking", thinking: "plan: list wells", signature: "sig" }, { type: "text", text: "Listing.", citations: null }, { type: "tool_use", id: "tu_1", name: "find_fields", input: { county: "GAINES", name_contains: "" } }],
    usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 7, cache_creation_input_tokens: 0 } } as unknown as BetaMessage;
  it("maps a response to the neutral reply and echoes its own signed blocks verbatim", async () => {
    const sent: MessageCreateParamsNonStreaming[] = [];
    const m = anthropicModel({ create: async p => (sent.push(structuredClone(p)), response) });
    const reply = await m.next(req([{ role: "user", text: "Q" }]));
    expect(reply).toMatchObject({ text: "Listing.", reasoning: ["plan: list wells"], toolCalls: [{ id: "tu_1", name: "find_fields" }], stop: "tool_calls", usage: { inputTokens: 10, outputTokens: 5, cachedInputTokens: 7 } });
    await m.next(req([{ role: "user", text: "Q" }, { role: "assistant", text: reply.text, reasoning: reply.reasoning, toolCalls: reply.toolCalls, provider: m.provider, providerState: reply.providerState },
      { role: "tool", results: [{ callId: "tu_1", name: "find_fields", content: "boom", isError: true }] }]));
    expect(sent[1].messages[1].content).toEqual(response.content);
    expect(sent[1].messages[2].content).toEqual([{ type: "tool_result", tool_use_id: "tu_1", content: "boom", is_error: true }]);
    expect(sent[0].tools![0]).toEqual({ name: "find_fields", description: tools[0].description, input_schema: tools[0].parameters });
  });
  it("continues a conversation another provider started, rebuilding its turns from MineralFlow's record", async () => {
    const sent: MessageCreateParamsNonStreaming[] = [];
    await anthropicModel({ create: async p => (sent.push(p), response) }).next(req(conversation));
    expect(sent[0].messages[1].content).toEqual([{ type: "text", text: "Listing wells." }, { type: "tool_use", id: "c1", name: "list_field_wells", input: { county: "GAINES", field: "F", offset: 0, limit: 5 } }]);
    expect(sent[0].messages[2].content).toEqual([{ type: "tool_result", tool_use_id: "c1", content: "{\"totalWells\":3}" }, { type: "text", text: "Three turns remain." }]);
  });
});

describe("OpenAI-compatible adapter (OpenAI benchmark, or MineralFlow's own vLLM/SGLang servers)", () => {
  function server(responses: { status: number; body: unknown }[]) {
    const seen: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
    const fetcher = (async (url: string, init: RequestInit) => {
      seen.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
      const r = responses.shift()!;
      return new Response(JSON.stringify(r.body), { status: r.status });
    }) as unknown as typeof fetch;
    return { fetcher, seen };
  }
  const ok = { choices: [{ finish_reason: "tool_calls", message: { content: null, reasoning_content: "check the field list first",
    tool_calls: [{ id: "call_a", function: { name: "find_fields", arguments: "{\"county\":\"GAINES\",\"name_contains\":\"TEX\"}" } }, { id: "call_b", function: { name: "list_field_wells", arguments: "{\"county\": GAINES" } }] } }],
    usage: { prompt_tokens: 900, completion_tokens: 40, prompt_tokens_details: { cached_tokens: 512 } } };

  it("translates the conversation and tools to Chat Completions and returns malformed arguments as a recoverable error", async () => {
    const { fetcher, seen } = server([{ status: 200, body: ok }]);
    const m = openAICompatibleModel({ provider: "self-hosted", baseUrl: "http://gpu-1:8000/v1/", model: "open-model", extraBody: { chat_template_kwargs: { enable_thinking: true } }, fetcher });
    const reply = await m.next(req(conversation));
    expect(seen[0].url).toBe("http://gpu-1:8000/v1/chat/completions");
    expect(seen[0].headers.Authorization).toBeUndefined();
    expect(seen[0].body).toMatchObject({ model: "open-model", tool_choice: "auto", max_completion_tokens: 4000, chat_template_kwargs: { enable_thinking: true } });
    expect(seen[0].body.messages).toEqual([
      { role: "system", content: "SYSTEM" }, { role: "user", content: "Question?" },
      { role: "assistant", content: "Listing wells.", tool_calls: [{ id: "c1", type: "function", function: { name: "list_field_wells", arguments: "{\"county\":\"GAINES\",\"field\":\"F\",\"offset\":0,\"limit\":5}" } }] },
      { role: "tool", tool_call_id: "c1", content: "{\"totalWells\":3}" }, { role: "user", content: "Three turns remain." }]);
    expect((seen[0].body.tools as { function: { parameters: unknown; strict?: boolean } }[])[1].function).toEqual({ name: "list_field_wells", description: listWells.description, parameters: listWells.parameters });
    expect(reply).toMatchObject({ stop: "tool_calls", reasoning: ["check the field list first"], usage: { inputTokens: 900, outputTokens: 40, cachedInputTokens: 512 } });
    expect(reply.toolCalls[0]).toEqual({ id: "call_a", name: "find_fields", input: { county: "GAINES", name_contains: "TEX" } });
    expect(reply.toolCalls[1]).toMatchObject({ id: "call_b", name: "list_field_wells", input: null, inputError: expect.stringMatching(/not valid JSON/) });
  });
  it("retries a busy server, and reports a rejected request without retrying it", async () => {
    const busy = server([{ status: 503, body: { error: "loading" } }, { status: 200, body: ok }]);
    await openAICompatibleModel({ provider: "self-hosted", baseUrl: "http://gpu-1:8000/v1", model: "m", fetcher: busy.fetcher, retries: 1 }).next(req(conversation));
    expect(busy.seen).toHaveLength(2);
    const bad = server([{ status: 400, body: { error: "unknown field strict" } }]);
    await expect(openAICompatibleModel({ provider: "openai", baseUrl: "https://api.openai.com/v1", apiKey: "k", model: "m", strictTools: true, fetcher: bad.fetcher }).next(req(conversation)))
      .rejects.toThrow(/openai model m rejected the request \(HTTP 400\)/);
    expect(bad.seen[0].headers.Authorization).toBe("Bearer k");
  });
  it("maps a refusal and a truncated reply", async () => {
    const { fetcher } = server([{ status: 200, body: { choices: [{ finish_reason: "stop", message: { content: null, refusal: "cannot help" } }] } }, { status: 200, body: { choices: [{ finish_reason: "length", message: { content: "partial" } }] } }]);
    const m = openAICompatibleModel({ provider: "openai", baseUrl: "https://api.openai.com/v1", model: "m", fetcher });
    expect(await m.next(req(conversation))).toMatchObject({ stop: "refusal", stopDetail: "cannot help" });
    expect(await m.next(req(conversation))).toMatchObject({ stop: "length", text: "partial" });
  });
});

describe("the loop is independent of the model behind it", () => {
  const adapters = { wellIndex: async () => [], surveyCell: async () => null, completions: async (api10: string) => ({ api10, status: "none_on_file" as const, detail: "", filings: [] }),
    leaseProduction: async () => null, usgsIndex: async () => null, trrcLogIndex: async () => new Map(), begAllowed: false } as BrainAdapters;
  it("returns a malformed tool call to the model as an error and continues", async () => {
    let n = 0; const seen: ModelRequest[] = [];
    const model: ReasoningModel = { provider: "self-hosted", id: "open-model", async next(r) {
      seen.push(structuredClone(r));
      return n++ === 0 ? { text: "", reasoning: [], toolCalls: [{ id: "x", name: "find_fields", input: null, inputError: "The arguments were not valid JSON: {county" }], stop: "tool_calls", usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0 } }
        : { text: "stop", reasoning: [], toolCalls: [], stop: "end", usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0 } };
    } };
    const r = await investigate({ question: "q", adapters, model, maxTurns: 6 });
    const t = seen[1].turns.at(-1)!;
    expect(t.role === "tool" && t.results[0]).toMatchObject({ isError: true, content: expect.stringMatching(/not valid JSON.*Call find_fields again/) });
    expect(r.model).toBe("self-hosted/open-model");
  });
  it("records a failing model as a model error, not a crash", async () => {
    const model: ReasoningModel = { provider: "self-hosted", id: "down", next: async () => { throw Error("did not answer after retries"); } };
    const r = await investigate({ question: "q", adapters, model });
    expect(r.status).toBe("model_error");
    expect(r.ledger.entries.at(-1)).toMatchObject({ type: "stopped", reason: expect.stringMatching(/did not answer after retries/) });
  });
});

describe("spending cap", () => {
  it("prices every call, including cache writes, and stops the investigation before a call that could exceed the cap", async () => {
    const { costOf, withBudget, KNOWN_PRICES } = await import("../inference/budget");
    const p = KNOWN_PRICES["anthropic/claude-opus-5-5"];
    expect(costOf({ inputTokens: 1_000_000, outputTokens: 0, cachedInputTokens: 0 }, p)).toBe(4);
    expect(costOf({ inputTokens: 0, outputTokens: 100_000, cachedInputTokens: 1_000_000, cacheWriteTokens: 200_000 }, p)).toBeCloseTo(2 + 0.2 + 1, 10);
    // each call costs $3 (150k output tokens); a $10 cap allows three calls, then refuses the fourth (9 + 3 > 10)
    let calls = 0;
    const base: ReasoningModel = { provider: "anthropic", id: "claude-opus-5-5", async next() {
      calls++;
      return { text: "", reasoning: [], toolCalls: [{ id: `c${calls}`, name: "record_gap", input: { missing: "m", why_needed: "w", alternatives_tried: "a", effect_on_conclusion: "e" } }], stop: "tool_calls", usage: { inputTokens: 0, outputTokens: 150_000, cachedInputTokens: 0 } };
    } };
    const { model, budget } = withBudget(base, p, 10);
    const adapters = { wellIndex: async () => [], surveyCell: async () => null, completions: async (api10: string) => ({ api10, status: "none_on_file" as const, detail: "", filings: [] }),
      leaseProduction: async () => null, usgsIndex: async () => null, trrcLogIndex: async () => new Map(), begAllowed: false } as BrainAdapters;
    const r = await investigate({ question: "q", adapters, model, maxTurns: 10 });
    expect(calls).toBe(3);
    expect(budget.spentUsd).toBeCloseTo(9, 10);
    expect(r.status).toBe("model_error");
    expect(r.ledger.entries.at(-1)).toMatchObject({ type: "stopped", reason: expect.stringMatching(/Spending limit of \$10\.00 reached: \$9\.00 spent/) });
  });
});

describe("choosing the backend by configuration", () => {
  it("selects self-hosted, OpenAI or Anthropic without code changes, and refuses an incomplete configuration", () => {
    expect(reasoningModelFromEnv({ MINERALFLOW_MODEL_PROVIDER: "self-hosted", MINERALFLOW_MODEL: "open-model", MINERALFLOW_MODEL_BASE_URL: "http://gpu-1:8000/v1" })).toMatchObject({ provider: "self-hosted", id: "open-model" });
    expect(reasoningModelFromEnv({ MINERALFLOW_MODEL_PROVIDER: "openai", MINERALFLOW_MODEL: "gpt-x" })).toMatchObject({ provider: "openai", id: "gpt-x" });
    expect(reasoningModelFromEnv({ MINERALFLOW_MODEL_PROVIDER: "anthropic" })).toMatchObject({ provider: "anthropic", id: "claude-opus-5-5" });
    expect(() => reasoningModelFromEnv({ MINERALFLOW_MODEL_PROVIDER: "self-hosted", MINERALFLOW_MODEL: "m" })).toThrow(/MINERALFLOW_MODEL_BASE_URL/);
    expect(() => reasoningModelFromEnv({})).toThrow(/self-hosted, openai or anthropic/);
  });
});

describe("strict tool schemas for OpenAI-compatible servers", () => {
  it("makes optional arguments required-but-nullable, and drops the nulls from replies", async () => {
    const { strictSchema, dropNulls } = await import("../inference/openai-compatible");
    const s = strictSchema({ type: "object", properties: { a: { type: "string" }, b: { type: "number" }, c: { type: "object", properties: { d: { type: "string", enum: ["x", "y"] } }, required: [] } }, required: ["a"], additionalProperties: false }) as { required: string[]; properties: Record<string, { type: unknown; properties?: Record<string, { type: unknown; enum?: unknown[] }> }> };
    expect(s.required).toEqual(["a", "b", "c"]);
    expect(s.properties.a.type).toBe("string");
    expect(s.properties.b.type).toEqual(["number", "null"]);
    expect(s.properties.c.properties!.d).toMatchObject({ type: ["string", "null"], enum: ["x", "y", null] });
    expect(dropNulls({ a: "x", b: null, c: { d: null, e: [1, null] } })).toEqual({ a: "x", c: { e: [1, null] } });
  });
});
