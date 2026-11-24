/**
 * Choose the inference backend from configuration, not code. The engine is the
 * same whichever model runs it.
 *
 *   MINERALFLOW_MODEL_PROVIDER   self-hosted | openai | anthropic
 *   MINERALFLOW_MODEL            model id the server or API serves
 *   MINERALFLOW_MODEL_BASE_URL   self-hosted: http://<gpu-host>:<port>/v1
 *   MINERALFLOW_MODEL_API_KEY    key for the chosen endpoint (self-hosted servers may need none)
 *   MINERALFLOW_MODEL_EXTRA      optional JSON merged into each request (e.g. {"reasoning_effort":"high"})
 */
import { anthropicModel } from "./anthropic";
import { openAICompatibleModel } from "./openai-compatible";
import type { ReasoningModel } from "./types";

export function reasoningModelFromEnv(env: Record<string, string | undefined> = process.env): ReasoningModel {
  const provider = env.MINERALFLOW_MODEL_PROVIDER, model = env.MINERALFLOW_MODEL;
  const extraBody = env.MINERALFLOW_MODEL_EXTRA ? JSON.parse(env.MINERALFLOW_MODEL_EXTRA) as Record<string, unknown> : undefined;
  switch (provider) {
    case "self-hosted":
      if (!env.MINERALFLOW_MODEL_BASE_URL || !model) throw Error("self-hosted inference needs MINERALFLOW_MODEL_BASE_URL and MINERALFLOW_MODEL.");
      return openAICompatibleModel({ provider, baseUrl: env.MINERALFLOW_MODEL_BASE_URL, apiKey: env.MINERALFLOW_MODEL_API_KEY, model, extraBody });
    case "openai":
      if (!model) throw Error("openai inference needs MINERALFLOW_MODEL.");
      return openAICompatibleModel({ provider, baseUrl: env.MINERALFLOW_MODEL_BASE_URL ?? "https://api.openai.com/v1", apiKey: env.MINERALFLOW_MODEL_API_KEY ?? env.OPENAI_API_KEY, model, strictTools: true, extraBody });
    case "anthropic":
      return anthropicModel({ model });
    default:
      throw Error(`Set MINERALFLOW_MODEL_PROVIDER to self-hosted, openai or anthropic (got ${provider ?? "nothing"}).`);
  }
}
