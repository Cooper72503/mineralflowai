/**
 * Vision adapter: the OpenAI-compatible Chat Completions protocol (OpenAI's API, or a self-hosted vision model behind
 * vLLM, SGLang or similar), images sent as data URLs and the proposal schema as a strict JSON-schema response format.
 * The key is sent only in the Authorization header and never logged.
 */
import type { LogVisionModel, VisionImage, VisionReply } from "./types";

export interface OpenAIVisionOptions {
  provider: string;
  baseUrl: string;
  apiKey?: string;
  model: string;
  maxTokensField?: "max_completion_tokens" | "max_tokens";
  maxTokens?: number;
  extraBody?: Record<string, unknown>;
  fetcher?: typeof fetch;
  retries?: number;
  timeoutMs?: number;
}

export function openAICompatibleVision(o: OpenAIVisionOptions): LogVisionModel {
  const f = o.fetcher ?? fetch, url = `${o.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  return {
    provider: o.provider, id: o.model,
    async propose(images: VisionImage[], prompt: string, schema: Record<string, unknown>): Promise<VisionReply> {
      const body = {
        model: o.model,
        messages: [{ role: "user", content: [
          ...images.flatMap(im => [
            { type: "text", text: `Image "${im.id}" (${im.width} × ${im.height} px): ${im.description}.` },
            { type: "image_url", image_url: { url: `data:image/png;base64,${im.png.toString("base64")}` } },
          ]),
          { type: "text", text: prompt },
        ] }],
        response_format: { type: "json_schema", json_schema: { name: "log_layout", schema, strict: true } },
        [o.maxTokensField ?? "max_completion_tokens"]: o.maxTokens ?? 16000,
        ...o.extraBody,
      };
      let last = "";
      for (let attempt = 0; attempt <= (o.retries ?? 2); attempt++) {
        if (attempt) await new Promise(r => setTimeout(r, 1000 * 3 ** (attempt - 1)));
        let res: Response;
        try { res = await f(url, { method: "POST", headers: { "Content-Type": "application/json", ...(o.apiKey ? { Authorization: `Bearer ${o.apiKey}` } : {}) }, body: JSON.stringify(body), signal: AbortSignal.timeout(o.timeoutMs ?? 600_000) }); }
        catch (e) { last = `network error: ${e instanceof Error ? e.message : String(e)}`; continue; }
        const text = await res.text();
        if (res.status === 429 || res.status >= 500) { last = `HTTP ${res.status}: ${text.slice(0, 300)}`; continue; }
        if (!res.ok) throw Error(`${o.provider} model ${o.model} rejected the request (HTTP ${res.status}): ${text.slice(0, 300)}`);
        const j = JSON.parse(text) as { model?: string; choices?: { finish_reason?: string; message?: { content?: string | null; refusal?: string | null } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } } };
        const ch = j.choices?.[0], content = ch?.message?.content ?? "";
        let json: unknown = null;
        try { json = content ? JSON.parse(content) : null; } catch { json = null; }
        const refused = !!ch?.message?.refusal || ch?.finish_reason === "content_filter";
        const cached = j.usage?.prompt_tokens_details?.cached_tokens ?? 0;
        return { json, model: j.model ?? o.model, stop: refused ? "refusal" : ch?.finish_reason === "length" ? "length" : "end", detail: refused ? (ch?.message?.refusal ?? "content filter") : undefined,
          usage: { inputTokens: (j.usage?.prompt_tokens ?? 0) - cached, outputTokens: j.usage?.completion_tokens ?? 0, cachedInputTokens: cached } };
      }
      throw Error(`${o.provider} model ${o.model} did not answer after retries (${last}).`);
    },
  };
}
