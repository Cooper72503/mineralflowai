/**
 * Run the reasoning engine on one question against live independent sources.
 *
 *   tsx --env-file=.env.local scripts/investigate.ts <outDir> "<question>" [--max-turns N]
 *
 * The reasoning model is chosen by configuration (see lib/brain/inference/from-env.ts):
 * MINERALFLOW_MODEL_PROVIDER = self-hosted | openai | anthropic, MINERALFLOW_MODEL,
 * and for self-hosted MINERALFLOW_MODEL_BASE_URL. The Supabase service credentials
 * are needed for the TRRC well index.
 *
 * Writes, and rewrites after every turn: state.json (conversation in MineralFlow's
 * own form plus the ledger). At the end: ledger.json, audit.md, inference.json
 * (per-turn latency and tokens) and egress.json (every network destination the
 * run contacted, classified, with a check against commercial AI inference APIs).
 * Every retrieved document is kept in outDir/documents, named by SHA-256.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { auditMarkdown } from "../lib/brain/audit";
import { reasoningModelFromEnv } from "../lib/brain/inference/from-env";
import type { ReasoningModel } from "../lib/brain/inference/types";
import { investigate } from "../lib/brain/investigate";
import { countyWellAssociations, liveAdapters, serviceClient } from "../lib/geology/discovery/live-adapters";

/** Commercial AI inference APIs; the self-hosted run must contact none of them. */
const AI_INFERENCE_HOSTS = ["api.anthropic.com", "api.openai.com", "generativelanguage.googleapis.com", "aiplatform.googleapis.com", "api.mistral.ai", "api.cohere.com", "api.cohere.ai",
  "api.together.xyz", "api.fireworks.ai", "openrouter.ai", "api.deepseek.com", "api.moonshot.ai", "api.moonshot.cn", "open.bigmodel.cn", "api.z.ai", "api.x.ai", "api.groq.com", "api.perplexity.ai",
  "api.deepinfra.com", "inference.ai.azure.com", "openai.azure.com", "bedrock-runtime", "api.runpod.ai"];

/** Record every request the process makes; installed before any client captures fetch. */
function recordEgress() {
  const hosts = new Map<string, { requests: number; bytesSent: number; first: string; last: string }>();
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const body = init?.body;
    const bytes = typeof body === "string" ? Buffer.byteLength(body) : body instanceof Uint8Array ? body.byteLength : 0;
    const now = new Date().toISOString(), h = hosts.get(url.host);
    hosts.set(url.host, { requests: (h?.requests ?? 0) + 1, bytesSent: (h?.bytesSent ?? 0) + bytes, first: h?.first ?? now, last: now });
    return original(input, init);
  }) as typeof fetch;
  return hosts;
}

/** Time every model call and keep its token counts, without touching the engine. */
function timed(model: ReasoningModel, log: { turn: number; started: string; seconds: number; inputTokens: number; outputTokens: number; cachedInputTokens: number; toolCalls: number; stop: string }[]): ReasoningModel {
  return { provider: model.provider, id: model.id, async next(req) {
    const t0 = Date.now(), started = new Date().toISOString();
    const r = await model.next(req);
    log.push({ turn: log.length + 1, started, seconds: (Date.now() - t0) / 1000, ...r.usage, toolCalls: r.toolCalls.length, stop: r.stop });
    return r;
  } };
}

async function main() {
  const [outDir, question, ...rest] = process.argv.slice(2);
  if (!outDir || !question) throw Error('usage: investigate.ts <outDir> "<question>" [--max-turns N]');
  const maxTurns = rest.includes("--max-turns") ? Number(rest[rest.indexOf("--max-turns") + 1]) : 40;
  mkdirSync(outDir, { recursive: true });
  const egress = recordEgress();
  const calls: Parameters<typeof timed>[1] = [];
  const base = reasoningModelFromEnv();
  const model = timed(base, calls);
  const inferenceHost = process.env.MINERALFLOW_MODEL_BASE_URL ? new URL(process.env.MINERALFLOW_MODEL_BASE_URL).host : null;
  const db = serviceClient();
  const live = liveAdapters({ outDir, log: line => process.stdout.write(`    ${line}\n`) });
  const started = new Date().toISOString();
  console.log(`Reasoning model: ${model.provider}/${model.id}${inferenceHost ? ` at ${inferenceHost}` : ""}`);
  const result = await investigate({
    question, maxTurns, model,
    adapters: { ...live, wellIndex: county => countyWellAssociations(db, county) },
    onEvent: line => process.stdout.write(`${line}\n`),
    onTurn: s => writeFileSync(path.join(outDir, "state.json"), JSON.stringify({ question, model: `${model.provider}/${model.id}`, started, turn: s.turn, conversation: s.conversation, ...s.ledger.toJSON() }, null, 2)),
  });
  const finished = new Date().toISOString();
  writeFileSync(path.join(outDir, "ledger.json"), JSON.stringify({ question, started, finished, status: result.status, model: result.model, turns: result.turns, usage: result.usage, conversation: result.conversation, ...result.ledger.toJSON() }, null, 2));
  writeFileSync(path.join(outDir, "audit.md"), auditMarkdown(result));

  const seconds = calls.reduce((s, c) => s + c.seconds, 0);
  writeFileSync(path.join(outDir, "inference.json"), JSON.stringify({ model: result.model, endpointHost: inferenceHost, started, finished, wallSeconds: (Date.parse(finished) - Date.parse(started)) / 1000,
    modelSeconds: seconds, turns: calls.length, usage: result.usage, outputTokensPerModelSecond: seconds ? result.usage.outputTokens / seconds : null, calls }, null, 2));
  const destinations = [...egress].map(([host, v]) => ({ host, ...v, role: host === inferenceHost ? "MineralFlow self-hosted inference (own model on rented GPU)" : AI_INFERENCE_HOSTS.some(a => host === a || host.endsWith(`.${a}`) || host.includes(a)) ? "COMMERCIAL AI INFERENCE" : "evidence source or MineralFlow data store" }));
  const aiCalls = destinations.filter(d => d.role === "COMMERCIAL AI INFERENCE");
  writeFileSync(path.join(outDir, "egress.json"), JSON.stringify({ provider: model.provider, anthropicKeyPresent: !!process.env.ANTHROPIC_API_KEY, openaiKeyPresent: !!process.env.OPENAI_API_KEY,
    commercialAiInferenceRequests: aiCalls.reduce((s, d) => s + d.requests, 0), destinations }, null, 2));

  console.log(`\n${result.status} after ${result.turns} turns; ${result.ledger.evidence.size} evidence items. Audit: ${path.join(outDir, "audit.md")}`);
  console.log(`Inference: ${calls.length} calls, ${seconds.toFixed(0)} s, ${result.usage.inputTokens} input / ${result.usage.outputTokens} output tokens. Commercial AI inference requests: ${aiCalls.reduce((s, d) => s + d.requests, 0)}.`);
  if (result.ledger.finding) console.log(`\nFinding: ${result.ledger.finding.finding}`);
}

main().catch(e => { console.error(e); process.exit(1); });
