/**
 * MineralFlow's inference contract. The reasoning loop talks only to a
 * `ReasoningModel`; every provider — a commercial API used for benchmarking, an
 * open-weight model on MineralFlow's own GPUs, or a future fine-tuned
 * MineralFlow model — is an adapter behind this interface.
 *
 * The conversation is held in MineralFlow's own form (`Turn[]`), so an
 * investigation's state can be stored, audited, resumed or replayed on a
 * different model. `providerState` is an opaque copy of what a provider needs
 * echoed back verbatim (for example signed reasoning blocks); only the adapter
 * that wrote it reads it, and only when the next request goes to that provider.
 */
import type { ToolSpec } from "../schema";

export interface ToolCall {
  id: string;
  name: string;
  input: unknown;
  /** Set when the model's arguments could not be parsed; the loop returns this to the model instead of running the tool. */
  inputError?: string;
}

export interface ToolResult { callId: string; name: string; content: string; isError: boolean }

export type Turn =
  | { role: "user"; text: string }
  | { role: "assistant"; text: string; reasoning: string[]; toolCalls: ToolCall[]; provider: string; providerState?: unknown }
  | { role: "tool"; results: ToolResult[]; note?: string };

export interface ModelRequest { system: string; tools: ToolSpec[]; turns: Turn[]; maxOutputTokens: number }

export interface ModelReply {
  text: string;
  /** Reasoning the model exposes (summaries or full traces, depending on the model); recorded in the audit, never treated as evidence. */
  reasoning: string[];
  toolCalls: ToolCall[];
  stop: "tool_calls" | "end" | "length" | "refusal";
  stopDetail?: string;
  /** inputTokens excludes cached and cache-written tokens; cacheWriteTokens is set only by providers that bill writing to a cache. */
  usage: { inputTokens: number; outputTokens: number; cachedInputTokens: number; cacheWriteTokens?: number };
  providerState?: unknown;
}

export interface ReasoningModel {
  /** e.g. "anthropic", "openai", "self-hosted". */
  readonly provider: string;
  /** The model identifier the provider serves. */
  readonly id: string;
  next(request: ModelRequest): Promise<ModelReply>;
}
