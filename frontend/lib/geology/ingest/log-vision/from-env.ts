/**
 * Choose the vision model from configuration. Defaults follow the reasoning model's configuration
 * (lib/brain/inference/from-env.ts):
 *
 *   MINERALFLOW_VISION_PROVIDER   anthropic | openai | self-hosted | off   (default: MINERALFLOW_MODEL_PROVIDER)
 *   MINERALFLOW_VISION_MODEL      model id   (default: claude-opus-5-5 for anthropic, else MINERALFLOW_MODEL)
 *   MINERALFLOW_VISION_BASE_URL   openai / self-hosted endpoint ending in /v1   (default: MINERALFLOW_MODEL_BASE_URL)
 *   MINERALFLOW_VISION_API_KEY    key for that endpoint   (default: MINERALFLOW_MODEL_API_KEY, then OPENAI_API_KEY for openai)
 *   MINERALFLOW_VISION_PRICES     optional JSON token prices (USD per million: input, output, cachedInput, cacheWrite)
 *
 * Returns null when no provider is configured (or "off"): the digitizer then reads logs without visual metadata.
 */
import { KNOWN_PRICES, type TokenPrices } from "../../../brain/inference/budget";
import { anthropicVision } from "./anthropic";
import { openAICompatibleVision } from "./openai-compatible";
import type { LogVisionModel } from "./types";

export function visionModelFromEnv(env: Record<string, string | undefined> = process.env): LogVisionModel | null {
  const provider = env.MINERALFLOW_VISION_PROVIDER || env.MINERALFLOW_MODEL_PROVIDER;
  switch (provider) {
    case undefined: case "": case "off": return null;
    case "anthropic": return anthropicVision({ model: env.MINERALFLOW_VISION_MODEL || "claude-opus-5-5" });
    case "openai": case "self-hosted": {
      const model = env.MINERALFLOW_VISION_MODEL || env.MINERALFLOW_MODEL, baseUrl = env.MINERALFLOW_VISION_BASE_URL || env.MINERALFLOW_MODEL_BASE_URL || (provider === "openai" ? "https://api.openai.com/v1" : undefined);
      if (!model || !baseUrl) throw Error(`${provider} vision needs MINERALFLOW_VISION_MODEL (or MINERALFLOW_MODEL) and, self-hosted, MINERALFLOW_VISION_BASE_URL.`);
      return openAICompatibleVision({ provider, baseUrl, model, apiKey: env.MINERALFLOW_VISION_API_KEY || env.MINERALFLOW_MODEL_API_KEY || (provider === "openai" ? env.OPENAI_API_KEY : undefined) });
    }
    default: throw Error(`Set MINERALFLOW_VISION_PROVIDER to anthropic, openai, self-hosted or off (got ${provider}).`);
  }
}

/** Token prices for the vision model: MINERALFLOW_VISION_PRICES, else the known list price; null when unknown. */
export function visionPrices(m: LogVisionModel, env: Record<string, string | undefined> = process.env): TokenPrices | null {
  if (env.MINERALFLOW_VISION_PRICES) return JSON.parse(env.MINERALFLOW_VISION_PRICES) as TokenPrices;
  return KNOWN_PRICES[`${m.provider}/${m.id}`] ?? null;
}
