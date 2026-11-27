/**
 * Run the reasoning engine on one question against live independent sources.
 *
 *   npm run investigate -- "<question>" [--out <dir>] [--max-turns N] [--max-usd N]
 *   npm run investigate -- --well 42-165-00002 ["<extra question>"] [...]
 *   npm run investigate -- --field "TEX-MEX, SE. (WICHITA ALBANY)" --county GAINES [...]
 *
 * Results go to ~/mineralflow-investigations/<date-time>-<question words>/ unless --out is given.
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
import os from "node:os";
import path from "node:path";
import { auditMarkdown } from "../lib/brain/audit";
import { reasoningModelFromEnv } from "../lib/brain/inference/from-env";
import type { ReasoningModel } from "../lib/brain/inference/types";
import { costOf, KNOWN_PRICES, withBudget, type TokenPrices } from "../lib/brain/inference/budget";
import { investigate } from "../lib/brain/investigate";
import { normalizeApi, questionFor, type InvestigationRequest } from "../lib/brain/requests";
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

type CallRecord = { turn: number; started: string; seconds: number; inputTokens: number; outputTokens: number; cachedInputTokens: number; cacheWriteTokens?: number; costUsd: number | null; toolCalls: number; stop: string };

/** Time and price every model call, without touching the engine. */
function timed(model: ReasoningModel, log: CallRecord[], prices: TokenPrices | null): ReasoningModel {
  return { provider: model.provider, id: model.id, async next(req) {
    const t0 = Date.now(), started = new Date().toISOString();
    const r = await model.next(req);
    log.push({ turn: log.length + 1, started, seconds: (Date.now() - t0) / 1000, ...r.usage, costUsd: prices ? costOf(r.usage, prices) : null, toolCalls: r.toolCalls.length, stop: r.stop });
    return r;
  } };
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (n: string) => args.includes(n) ? args[args.indexOf(n) + 1] : undefined;
  const flag = (n: string) => opt(n) !== undefined ? Number(opt(n)) : undefined;
  const valued = new Set(["--out", "--max-turns", "--max-usd", "--well", "--field", "--county"]);
  const free = args.filter((a, k) => !a.startsWith("--") && !valued.has(args[k - 1] ?? "")).join(" ").trim();
  let request: InvestigationRequest | undefined;
  if (opt("--well")) { const api10 = normalizeApi(opt("--well")!); if (!api10) throw Error("--well needs a Texas API, e.g. 42-165-00002"); request = { kind: "well", api10, question: free || undefined }; }
  else if (opt("--field")) { if (!opt("--county")) throw Error("--field needs --county"); request = { kind: "field", field: opt("--field")!, county: opt("--county")!, question: free || undefined }; }
  const question = request ? questionFor(request) : free;
  const rest = args;
  if (!question) throw Error('usage: npm run investigate -- "<question>" | --well <API> | --field <name> --county <county>  [--out <dir>] [--max-turns N] [--max-usd N]');
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
  const slug = question.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48);
  const outDir = rest.includes("--out") ? path.resolve(rest[rest.indexOf("--out") + 1]) : path.join(os.homedir(), "mineralflow-investigations", `${stamp}-${slug}`);
  const maxTurns = flag("--max-turns") ?? 40, maxUsd = flag("--max-usd") ?? 20;
  const egress = recordEgress();
  const calls: CallRecord[] = [];
  const base = reasoningModelFromEnv();
  const prices: TokenPrices | null = process.env.MINERALFLOW_MODEL_PRICES ? JSON.parse(process.env.MINERALFLOW_MODEL_PRICES) : KNOWN_PRICES[`${base.provider}/${base.id}`] ?? null;
  if (!prices && base.provider !== "self-hosted") throw Error(`No token prices for ${base.provider}/${base.id}: set MINERALFLOW_MODEL_PRICES so the $${maxUsd} cap can be enforced.`);
  const capped = prices ? withBudget(base, prices, maxUsd) : null;
  const model = timed(capped?.model ?? base, calls, prices);
  mkdirSync(outDir, { recursive: true });
  const inferenceHost = process.env.MINERALFLOW_MODEL_BASE_URL ? new URL(process.env.MINERALFLOW_MODEL_BASE_URL).host : base.provider === "anthropic" ? "api.anthropic.com" : base.provider === "openai" ? "api.openai.com" : null;
  const db = serviceClient();
  const live = liveAdapters({ outDir, log: line => process.stdout.write(`    ${line}\n`) });
  const started = new Date().toISOString();
  console.log(`Reasoning model: ${model.provider}/${model.id}${inferenceHost ? ` at ${inferenceHost}` : ""}${capped ? `; spending cap $${maxUsd}` : ""}`);
  const spent = () => prices ? calls.reduce((t, c) => t + (c.costUsd ?? 0), 0) : null;
  const result = await investigate({
    question, request, maxTurns, model, budgetStatus: () => { const v = spent(); return v === null ? null : `$${v.toFixed(2)} of the $${maxUsd} limit spent`; },
    adapters: { ...live, wellIndex: county => countyWellAssociations(db, county) },
    onEvent: line => process.stdout.write(`${line}\n`),
    onTurn: s => writeFileSync(path.join(outDir, "state.json"), JSON.stringify({ question, model: `${model.provider}/${model.id}`, started, turn: s.turn, conversation: s.conversation, ...s.ledger.toJSON() }, null, 2)),
  });
  const finished = new Date().toISOString();
  writeFileSync(path.join(outDir, "ledger.json"), JSON.stringify({ question, started, finished, status: result.status, model: result.model, turns: result.turns, usage: result.usage, conversation: result.conversation, ...result.ledger.toJSON() }, null, 2));
  writeFileSync(path.join(outDir, "audit.md"), auditMarkdown(result));

  const seconds = calls.reduce((s, c) => s + c.seconds, 0);
  const totalCostUsd = prices ? calls.reduce((s, c) => s + (c.costUsd ?? 0), 0) : null;
  writeFileSync(path.join(outDir, "inference.json"), JSON.stringify({ model: result.model, endpointHost: inferenceHost, started, finished, wallSeconds: (Date.parse(finished) - Date.parse(started)) / 1000,
    modelSeconds: seconds, turns: calls.length, usage: result.usage, cacheWriteTokens: calls.reduce((s, c) => s + (c.cacheWriteTokens ?? 0), 0),
    outputTokensPerModelSecond: seconds ? result.usage.outputTokens / seconds : null, pricesUsdPerMillionTokens: prices, spendingCapUsd: capped ? maxUsd : null, totalCostUsd, calls }, null, 2));
  const destinations = [...egress].map(([host, v]) => ({ host, ...v,
    role: host === inferenceHost ? (model.provider === "self-hosted" ? "MineralFlow self-hosted inference" : `configured inference provider (${model.provider}, temporary)`)
      : AI_INFERENCE_HOSTS.some(a => host === a || host.endsWith(`.${a}`) || host.includes(a)) ? "UNEXPECTED AI INFERENCE PROVIDER" : "evidence source or MineralFlow data store" }));
  const unexpected = destinations.filter(d => d.role === "UNEXPECTED AI INFERENCE PROVIDER");
  writeFileSync(path.join(outDir, "egress.json"), JSON.stringify({ provider: model.provider, inferenceHost, anthropicKeyPresent: !!process.env.ANTHROPIC_API_KEY, openaiKeyPresent: !!process.env.OPENAI_API_KEY,
    unexpectedAiInferenceRequests: unexpected.reduce((s, d) => s + d.requests, 0), destinations }, null, 2));

  console.log(`\n${result.status} after ${result.turns} turns; ${result.ledger.evidence.size} evidence items. Audit: ${path.join(outDir, "audit.md")}`);
  console.log(`Inference: ${calls.length} calls, ${seconds.toFixed(0)} s, ${result.usage.inputTokens} input / ${result.usage.outputTokens} output tokens${totalCostUsd !== null ? `, $${totalCostUsd.toFixed(2)} of a $${maxUsd} cap` : ""}. Requests to any other AI provider: ${unexpected.reduce((s, d) => s + d.requests, 0)}.`);
  if (result.ledger.finding) console.log(`\nFinding: ${result.ledger.finding.finding}`);
}

main().catch(e => { console.error(`Investigation not started or not completed: ${e instanceof Error ? e.message : String(e)}`); process.exit(1); });
