/**
 * Vision adapter: Anthropic Messages API. Credentials come from the environment as for the reasoning model
 * (ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN or an `ant auth login` profile); they are never logged.
 *
 * No server-side model fallback: the metadata is validated for one model id, so a reply from another model would be
 * metadata the validation does not cover. A declined request is reported as such and the digitizer proceeds without it.
 */
import Anthropic from "@anthropic-ai/sdk";
import type { Message, MessageCreateParamsNonStreaming } from "@anthropic-ai/sdk/resources/messages/messages";
import type { LogVisionModel, VisionImage, VisionReply } from "./types";

export type AnthropicVisionCreate = (params: MessageCreateParamsNonStreaming) => Promise<Message>;
export interface AnthropicVisionOptions {
  model?: string;
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
  maxTokens?: number;
  /** Injected for tests; defaults to the SDK client. */
  create?: AnthropicVisionCreate;
}

export function anthropicVision(o: AnthropicVisionOptions = {}): LogVisionModel {
  const id = o.model ?? "claude-opus-5-5";
  let create = o.create;
  return {
    provider: "anthropic", id,
    async propose(images: VisionImage[], prompt: string, schema: Record<string, unknown>): Promise<VisionReply> {
      if (!create) { const client = new Anthropic(); create = params => client.messages.create(params); }
      const res = await create({
        model: id, max_tokens: o.maxTokens ?? 16000,
        thinking: { type: "adaptive" },
        output_config: { effort: o.effort ?? "high", format: { type: "json_schema", schema } },
        messages: [{ role: "user", content: [
          ...images.flatMap(im => [
            { type: "text" as const, text: `Image "${im.id}" (${im.width} × ${im.height} px): ${im.description}.` },
            { type: "image" as const, source: { type: "base64" as const, media_type: "image/png" as const, data: im.png.toString("base64") } },
          ]),
          { type: "text" as const, text: prompt },
        ] }],
      });
      const text = res.content.flatMap(b => (b.type === "text" ? [b.text] : [])).join("").trim();
      let json: unknown = null;
      try { json = text ? JSON.parse(text) : null; } catch { json = null; }
      return {
        json, model: res.model,
        stop: res.stop_reason === "refusal" ? "refusal" : res.stop_reason === "max_tokens" ? "length" : "end",
        detail: res.stop_reason === "refusal" ? `declined (${res.stop_details?.category ?? "no category"})` : undefined,
        usage: { inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens, cachedInputTokens: res.usage.cache_read_input_tokens ?? 0, cacheWriteTokens: res.usage.cache_creation_input_tokens ?? 0 },
      };
    },
  };
}
