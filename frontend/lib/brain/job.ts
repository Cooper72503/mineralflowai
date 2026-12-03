/**
 * One Brain investigation as a background job: the configured reasoning model
 * behind the spending meter, the live evidence sources, progress reported after
 * every turn, and everything the product shows afterwards — finding, ledger,
 * conversation, audit, per-call cost and the retrieved documents.
 *
 * Bundled into the worker (worker/scripts/build-report-engine.mjs). Inference
 * credentials are read from the worker's environment and never leave it.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { auditMarkdown } from "./audit";
import { costOf, KNOWN_PRICES, newBudget, withBudget, type TokenPrices } from "./inference/budget";
import { visionModelFromEnv, visionPrices } from "../geology/ingest/log-vision/from-env";
import type { VisionService } from "../geology/ingest/log-vision/hybrid";
import { reasoningModelFromEnv } from "./inference/from-env";
import type { ReasoningModel } from "./inference/types";
import { investigate } from "./investigate";
import type { Entry } from "./ledger";
import type { InvestigationRequest } from "./requests";
import { countyWellAssociations, liveAdapters } from "../geology/discovery/live-adapters";
import { catalogSource, logLibrary } from "../geology/welllogs/sources";

export interface ProgressEvent { seq: number; at: string; turn: number; type: "reasoning" | "stated" | "call" | "result" | "gate" | "stopped"; tool?: string; ok?: boolean; evidence?: string[]; text: string }
export interface Progress { stage: string; turn: number; maxTurns: number; costUsd: number; evidenceItems: number; events: ProgressEvent[] }
export interface BrainDocument { name: string; sha256: string; bytes: number; contentType: string; label: string; evidence: string[]; url: string | null }
export interface BrainJobOutput {
  outcome: "concluded" | "no_finding" | "refused" | "turn_limit" | "truncated" | "model_error";
  model: string; turns: number; costUsd: number; audit: string; documents: BrainDocument[]; documentsDir: string;
  result: Record<string, unknown>;
}

const clip = (s: string, n = 400) => (s.length > n ? `${s.slice(0, n)}…` : s);
function eventOf(e: Entry, turn: number): ProgressEvent | null {
  const base = { seq: e.seq, at: e.at, turn };
  switch (e.type) {
    case "reasoning": return { ...base, type: "reasoning", text: clip(e.text) };
    case "model_text": return { ...base, type: "stated", text: clip(e.text) };
    case "tool_call": return { ...base, type: "call", tool: e.tool, text: clip(JSON.stringify(e.input), 240) };
    case "tool_result": return { ...base, type: "result", tool: e.tool, ok: e.ok, evidence: e.evidence, text: e.ok ? (e.evidence.length ? `${e.evidence.length} evidence item${e.evidence.length > 1 ? "s" : ""}` : "recorded") : clip(e.note, 300) };
    case "conclusion_rejected": return { ...base, type: "gate", text: clip(`Conclusion rejected: ${e.problems.join(" ")}`, 600) };
    case "finding": return { ...base, type: "gate", text: "Conclusion accepted by the evidence gates." };
    case "stopped": return { ...base, type: "stopped", text: e.reason };
    default: return null;
  }
}

export interface BrainJobOptions {
  request: InvestigationRequest;
  db: SupabaseClient;
  outDir: string;
  /** Dollars this run may spend (the investigation's cap less what earlier attempts spent). */
  maxUsd: number;
  /** Spent by earlier attempts of the same investigation, for the progress line. */
  priorCostUsd?: number;
  maxTurns?: number;
  onProgress?: (p: Progress) => Promise<void> | void;
  signal?: AbortSignal;
  log?: (line: string) => void;
  /** The requesting user: the log library shows public files and this user's own private files. */
  ownerId?: string | null;
  /** Override for tests. */
  model?: ReasoningModel;
}

export async function runBrainJob(o: BrainJobOptions): Promise<BrainJobOutput> {
  const maxTurns = o.maxTurns ?? 40;
  mkdirSync(o.outDir, { recursive: true });
  const base = o.model ?? reasoningModelFromEnv();
  const prices: TokenPrices | null = process.env.MINERALFLOW_MODEL_PRICES ? JSON.parse(process.env.MINERALFLOW_MODEL_PRICES) : KNOWN_PRICES[`${base.provider}/${base.id}`] ?? null;
  if (!prices && base.provider !== "self-hosted") throw Error(`No token prices for ${base.provider}/${base.id}; the spending cap cannot be enforced, so the investigation was not started.`);
  if (!(o.maxUsd > 0)) throw Error("No budget remains for this investigation.");
  // One ledger for every model call of this run (reasoning and log vision), so the cap covers both.
  const budget = newBudget(o.maxUsd);
  const capped = prices ? withBudget(base, prices, o.maxUsd, budget).model : base;
  const calls: { turn: number; started: string; seconds: number; inputTokens: number; outputTokens: number; cachedInputTokens: number; cacheWriteTokens?: number; costUsd: number | null; toolCalls: number; stop: string }[] = [];
  const model: ReasoningModel = { provider: capped.provider, id: capped.id, async next(req) {
    const t0 = Date.now(), started = new Date().toISOString();
    const r = await capped.next(req);
    calls.push({ turn: calls.length + 1, started, seconds: (Date.now() - t0) / 1000, ...r.usage, costUsd: prices ? costOf(r.usage, prices) : null, toolCalls: r.toolCalls.length, stop: r.stop });
    return r;
  } };
  // Log vision (digitize_scanned_log): on only when MINERALFLOW_VISION_PROVIDER names a provider (it never follows the
  // reasoning provider here: no curve family is validated through the hybrid, so its calls could not yet change a
  // result), with a known price; its calls are charged to the same ledger and stop at the same cap.
  const visionCalls: { at: string; model: string; costUsd: number; inputTokens: number; outputTokens: number; cachedInputTokens: number; cacheWriteTokens?: number }[] = [];
  let logVision: VisionService | undefined;
  try {
    const vm = process.env.MINERALFLOW_VISION_PROVIDER ? visionModelFromEnv() : null, vp = vm ? visionPrices(vm) : null;
    if (vm && vp) logVision = { model: vm, prices: vp, budget, onCall: c => { visionCalls.push({ at: new Date().toISOString(), model: c.model, costUsd: c.costUsd, ...c.usage }); } };
    else o.log?.(vm ? `Log vision off: no token prices for ${vm.provider}/${vm.id}, so its spend cannot be capped.` : "Log vision off: MINERALFLOW_VISION_PROVIDER is not set (no curve family is validated through the hybrid reader yet).");
  } catch (e) { o.log?.(`Log vision off: ${e instanceof Error ? e.message : String(e)}`); }
  const spent = () => calls.reduce((t, c) => t + (c.costUsd ?? 0), 0) + visionCalls.reduce((t, c) => t + c.costUsd, 0);
  const prior = o.priorCostUsd ?? 0;
  const adapters = { ...liveAdapters({ outDir: o.outDir, log: o.log }), wellIndex: (county: string) => countyWellAssociations(o.db, county),
    // Attached digital logs, fetched from private storage and checked against the hash recorded at upload.
    uploadedLogs: async () => Promise.all((o.request.logs ?? []).map(async l => {
      const { data, error } = await o.db.storage.from("brain-uploads").download(l.path);
      if (error || !data) throw Error(`Attached log ${l.name} could not be read from storage: ${error?.message ?? "no data"}`);
      const bytes = Buffer.from(await data.arrayBuffer());
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      if (sha256 !== l.sha256) throw Error(`Attached log ${l.name} does not match the file uploaded (hash differs).`);
      return { name: l.name, sha256, bytes: bytes.length, text: bytes.toString("latin1") };
    })),
    // TRRC's statewide well-log catalog and MineralFlow's library of acquired log files.
    wellLogCatalog: catalogSource(o.db), logLibrary: logLibrary(o.db, o.ownerId ?? null), ...(logVision ? { logVision } : {}) };
  const events: ProgressEvent[] = [];
  let lastSeq = 0;
  const started = new Date().toISOString();
  const result = await investigate({
    request: o.request, model, adapters, maxTurns, signal: o.signal,
    budgetStatus: () => prices ? `$${(prior + spent()).toFixed(2)} of the $${(prior + o.maxUsd).toFixed(2)} limit spent` : null,
    onTurn: async ({ ledger, turn }) => {
      for (const e of ledger.entries) if (e.seq > lastSeq) { const ev = eventOf(e, turn); if (ev) events.push(ev); }
      lastSeq = ledger.entries.at(-1)?.seq ?? lastSeq;
      await o.onProgress?.({ stage: `Turn ${turn} of ${maxTurns} · ${ledger.evidence.size} evidence items · $${(prior + spent()).toFixed(2)} spent`, turn, maxTurns, costUsd: prior + spent(), evidenceItems: ledger.evidence.size, events: events.slice(-200) });
    },
  });
  for (const e of result.ledger.entries) if (e.seq > lastSeq) { const ev = eventOf(e, result.turns); if (ev) events.push(ev); }
  const finished = new Date().toISOString();

  // Documents the sources kept, labelled by the evidence that cites them.
  const docsDir = path.join(o.outDir, "documents");
  const evidence = [...result.ledger.evidence.values()];
  const documents: BrainDocument[] = [];
  for (const name of (() => { try { return readdirSync(docsDir); } catch { return []; } })()) {
    const sha256 = name.replace(/\.[a-z]+$/, "");
    const cites = evidence.filter(e => e.source.sha256 === sha256 || (e.data as { headerImageSha256?: string } | null)?.headerImageSha256 === sha256);
    documents.push({ name, sha256, bytes: statSync(path.join(docsDir, name)).size, contentType: name.endsWith(".png") ? "image/png" : "application/pdf",
      label: cites[0] ? (name.endsWith(".png") ? `${cites[0].source.label} (header image)` : cites[0].source.label) : "Retrieved document", evidence: cites.map(e => e.id), url: cites[0]?.source.url ?? null });
  }
  const costUsd = prior + spent();
  const audit = auditMarkdown(result);
  return {
    outcome: result.status, model: result.model, turns: result.turns, costUsd, audit, documents, documentsDir: docsDir,
    result: { version: "brain-investigation-v1", request: o.request, outcome: result.status, model: result.model, turns: result.turns, maxTurns, usage: result.usage, costUsd, maxUsd: prior + o.maxUsd, startedAt: started, finishedAt: finished,
      calls, visionCalls, finding: result.ledger.finding, ledger: result.ledger.toJSON(), conversation: result.conversation, events },
  };
}

/** Read a document the job kept, for upload. */
export const readDocument = (dir: string, name: string) => readFileSync(path.join(dir, name));
