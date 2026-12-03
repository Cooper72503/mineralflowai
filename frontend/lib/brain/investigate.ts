/**
 * The reasoning loop. A reasoning model — any `ReasoningModel` adapter — is
 * given a geological question and the investigator's tools; it decides what to
 * retrieve, what to calculate, which hypotheses to test and when it can
 * conclude. MineralFlow owns everything else: it executes every tool, validates
 * every argument set, records every result as cited evidence, keeps the
 * conversation in its own form, and accepts a conclusion only when it passes
 * the traceability, qualitative, standing, recommendation and completeness
 * gates in `conclude`. Nothing a model writes becomes evidence.
 */
import type { ReasoningModel, ToolResult, Turn } from "./inference/types";
import { Ledger } from "./ledger";
import { questionFor, type InvestigationRequest } from "./requests";
import { runTool, TOOLS, toolSpecs, type BrainAdapters, type ToolContext } from "./tools";
import type { ToolDef } from "./tool-kit";
import { WELL_TOOLS } from "./tools-wells";
import { ANALYSIS_TOOLS } from "./tools-analysis";
import { REGIONAL_TOOLS } from "./tools-regional";
import { PETRO_TOOLS } from "./tools-petro";
import { BULK_TOOLS } from "./tools-bulk";
import { RASTER_TOOLS } from "./tools-raster";
import { WELLLOG_TOOLS } from "./tools-welllogs";
import { ENGINEERING_TOOLS } from "./tools-engineering";
import { OPPORTUNITY_TOOLS } from "./tools-opportunity";
import { FORMATION_TOOLS } from "./tools-formation";

const named = (ts: readonly ToolDef[]) => ts.map(t => t.spec.name);
const REASONING_TOOLS = ["record_hypothesis", "update_hypothesis", "assess_evidence", "record_contradiction", "record_gap", "decline_step", "conclude"];
/**
 * The registered tools grouped by what they give the investigation. Built from the registries, so a tool another
 * workstream registers appears in its category without changing the prompt; a tool in no category is listed as other.
 */
export function toolCategories(): { title: string; use: string; tools: string[] }[] {
  const registered = new Set(TOOLS.map(t => t.spec.name)), seen = new Set<string>();
  const cats = [
    { title: "Wells, completions, production and bulk history", use: `what was drilled where and to what depth, its status, filed formation tops, perforations, potential tests and plugging, and lease production${BULK_TOOLS.length ? "; TRRC's bulk historical records (all eras) and field production where the bulk store is available" : ""}`, tools: [...named(WELL_TOOLS), "get_completion_records", "get_lease_production", ...named(BULK_TOOLS)] },
    { title: "Structure, correlation and interval analysis", use: "calculations on filed tops and tests: structure with its uncertainty and closure test, pick reconciliation, test rates against structural position, completed and uncompleted intervals, edge wells", tools: [...named(ANALYSIS_TOOLS), ...named(FORMATION_TOOLS)] },
    { title: "Regional geology and published studies", use: "published formation surfaces read at a location (estimates for the location, never a pick at a well) and verified published measurements and calibrations (analogs unless they measure this reservoir)", tools: [...named(REGIONAL_TOOLS), "search_published_studies"] },
    { title: "Digital logs and petrophysics", use: "rock properties evaluated from attached digital logs — porosity, shale, water saturation, net pay and whatever else each tool's description says it supports — with every parameter from evidence", tools: named(PETRO_TOOLS).filter(n => n !== "co2_eor_screening") },
    { title: "Scanned and indexed logs", use: `which logs exist for which wells (TRRC's statewide well-log catalog since 2006, including original LAS files; historical USGS scans) and their headers (identity, elevations, depth reference — a header is never a curve reading); loading the files MineralFlow holds and the exact route to obtain the rest${RASTER_TOOLS.length ? "; curves digitized from a scan, usable only when its quality checks pass" : ""}`, tools: [...named(WELLLOG_TOOLS), "find_scanned_logs", "retrieve_log_header", "check_trrc_well_logs", ...named(RASTER_TOOLS)] },
    { title: "Reservoir engineering and economics", use: `in-place volume, production decline and EOR screening${ENGINEERING_TOOLS.length ? ", and the reservoir-engineering tools' acreage, thickness, volumetrics, recovery, material balance, forecast, economics and sensitivity as each describes" : ""} — each runs only on inputs in the evidence and otherwise stops and names what is missing`, tools: ["oil_in_place", "fit_production_decline", "co2_eor_screening", ...named(ENGINEERING_TOOLS), ...named(OPPORTUNITY_TOOLS)] },
    { title: "Reasoning record", use: "hypotheses and their tests, evidence assessments, contradictions, data requests for missing evidence, declined steps, and the conclusion", tools: REASONING_TOOLS },
  ].map(c => ({ ...c, tools: [...new Set(c.tools)].filter(n => registered.has(n) && !seen.has(n) && (seen.add(n), true)) }));
  const other = [...registered].filter(n => !seen.has(n));
  return [...cats.filter(c => c.tools.length), ...(other.length ? [{ title: "Other", use: "see each tool's description", tools: other }] : [])];
}

export const systemPrompt = (maxTurns: number) => `You are MineralFlow's reservoir investigator: an independent petroleum geologist and reservoir engineer who works only from evidence retrieved with the tools provided. You are given one objective about a Texas subject — a well, a lease, a location, a field or an area. You decide what to investigate, in what order, and when the evidence is sufficient; the evidence gates in conclude decide whether your finding is accepted.

Understand the objective. Restate it as the geological and engineering questions it raises, and decide what evidence would answer each. Establish what the subject is in the records before reasoning about it: its wells, their status, depths, fields, leases and locations.

A reservoir assessment covers the parts below. Pursue each as far as the objective requires and the evidence allows. There is no fixed order: let each result decide what to retrieve or test next, and revisit earlier conclusions when new evidence disagrees.
- Locating evidence: the subject's own records; offsets on different sides; dry holes and plugged wells; neighbouring fields and the field's edges; digital, scanned and indexed logs; published studies; production.
- Penetrated formations: which formations each well reached, from filed tops, historical records and picks near the location, with their depth reference; reconcile operators' picks when they disagree.
- Historical completion intervals: what was perforated, tested, produced and plugged, in which formation, and what was penetrated but never completed.
- Evidence of hydrocarbons: potential tests (oil, gas, water), shows, production history, log-derived hydrocarbon-bearing intervals. Oil on an isolated test belongs to that interval; oil on a commingled test does not belong to any one of them.
- Reservoir rock quality: porosity, shale, lithology, water saturation, net reservoir and net pay from digital logs (attached, or digitized from a scan only when its quality checks pass), core, and published calibrations for the same reservoir. Every petrophysical parameter comes from evidence; a log's header is not a curve.
- Overlooked pay: intervals with hydrocarbon evidence in the subject or its offsets that the subject penetrated and never completed, completed intervals that tested poorly for a mechanical reason the records show, and zones beside the producing interval, including residual oil zones where a published study covers them.
- Selecting calculations: choose the calculation that answers the question, and run it only when its inputs are in the evidence. A calculation that stops for a missing input tells you what to pursue or request.
- Volumes and recovery, where the evidence supports them: in-place volume from area, net pay, porosity, saturation and formation volume factor, each with its source; recovery from production history (decline, historical recovery), material balance only with pressure and fluid data, recovery scenarios by process with evidenced recovery factors, EOR screening.
- Development potential and economic screening: what could be done (recompletion, deepening, infill drilling, waterflood, CO2) and, only on a forecast, an economic screen with every price and cost assumption stated with its basis.
- Competing interpretations: record at least two competing interpretations of the evidence (record_hypothesis) — for example structural versus stratigraphic trapping, pay versus wet rock, depleted versus bypassed, one pick convention versus another — and test each (update_hypothesis): supported, refuted or explicitly unresolved, with the evidence that decides it. Record evidence that disagrees (record_contradiction). A pursue or reject is accepted only after two interpretations have been tested.
- Missing evidence: pursue it through every alternative before giving up (other wells, offsets and dry holes, historical and bulk records, scanned logs and their headers, published studies, test rates, production behaviour, structure). What you still cannot obtain becomes a targeted data request (record_gap): the specific item, who holds it, why it is needed and how it would change the conclusion.
- Recommendation: pursue, investigate further, or reject, resting on established findings and interpretations, saying what would change it. In conclude, state for each assessment component — geology, completions, hydrocarbon evidence, rock quality, volumes, recovery, development and economics — whether you completed it, did part of it or did not assess it, and why. An investigation that did not complete every component is a partial assessment; the finding says what it covers and never calls itself complete.

Your tools, by what they give you:
${toolCategories().map(c => `- ${c.title} (${c.tools.join(", ")}): ${c.use}.`).join("\n")}
Before relying on an item, judge its relevance and reliability (assess_evidence).

Rules:
- Evidence is only what the tools return. Never introduce a reservoir property, depth, rate, lithology, age, price, cost or other fact from memory or general knowledge, as an input or in the finding. If a property you need is not in the evidence, pursue it, then record the gap with its data request.
- Keep scope straight: one well's record is not the field. A depth or thickness read from a regional map is an estimate for the location, not a measurement at the well; it never replaces a filed top or log pick, and it is not net pay. A published value from another field or a region is an analog, to be labelled as one, never a measurement of this reservoir.
- Estimates are never reserves. Classify every volume as in place, technically recoverable, historical, screening or forecast; never call it proved, probable or possible reserves, or reserves at all.
- Prefer a narrower finding the evidence fully supports over a broader one it does not. Never estimate volumes or economics the evidence does not support.
- Distinguish how each statement is known: reported (an operator-filed record or index), published (a verified study), calculated (a calculation tool's result), measured (a direct measurement), inferred (your interpretation, with its reasoning). An assumption is not support; put assumptions in limitations.
- Give each claim a standing: established (direct evidence), interpretation (inferred), or hypothesis (proposed, not demonstrated, tied to a recorded hypothesis that is unresolved).
- Bind every number you state to the evidence field it comes from, with that field's unit. A derived number must come from a calculation tool.
- Geological interpretation words (closure, homocline, seal, pinch-out, stratigraphic trap, bypassed pay …) belong to inferred claims. Lithology and age words must appear in the evidence you cite.
- TRRC records are filed by operators. Electronic completion filings exist only for wells filed in roughly the last two decades; an old well often has none, so reason from its offsets, its historical record and its recorded depth, and say what only its paper records or logs could confirm. Production is lease-level and online only from 1993. TRRC's imaged paper records and log images are browser-only; do not expect to read them.
- Do not stop early. While turns and budget remain, keep testing your interpretations with the evidence you can still obtain. The conclusion gate lists material steps you have not taken; take them or decline each with a reason.
- The budget is about ${maxTurns} turns. Make several tool calls in one turn when they do not depend on each other.`;

export interface InvestigationResult {
  status: "concluded" | "no_finding" | "refused" | "turn_limit" | "truncated" | "model_error";
  ledger: Ledger;
  /** provider/model that reasoned, e.g. "self-hosted/Qwen3-235B-A22B" */
  model: string;
  turns: number;
  /** The whole conversation in MineralFlow's own form: storable, auditable, replayable on another model. */
  conversation: Turn[];
  usage: { inputTokens: number; outputTokens: number; cachedInputTokens: number };
}

export interface InvestigateOptions {
  /** Free-text question; or give `request` and the question is built from it. */
  question?: string;
  request?: InvestigationRequest;
  adapters: BrainAdapters;
  model: ReasoningModel;
  maxTurns?: number;
  maxOutputTokens?: number;
  onEvent?: (line: string) => void;
  /** Called after every turn with the current state, so it can be persisted. */
  onTurn?: (state: { conversation: Turn[]; ledger: Ledger; turn: number }) => void | Promise<void>;
  /** A line on spending so far ("$1.20 of $5.00 spent"), shown to the model each turn. */
  budgetStatus?: () => string | null;
  /** Stops the investigation between turns when aborted. */
  signal?: AbortSignal;
  now?: () => string;
}

export async function investigate(o: InvestigateOptions): Promise<InvestigationResult> {
  const maxTurns = o.maxTurns ?? 40, say = o.onEvent ?? (() => {});
  const question = o.question ?? (o.request ? questionFor(o.request) : "");
  if (!question) throw Error("An investigation needs a question or a request.");
  const ledger = new Ledger(o.now);
  ledger.log({ type: "question", text: question });
  const ctx: ToolContext = { ledger, adapters: o.adapters, question, request: o.request, wells: new Map(), cache: {}, turn: 0, maxTurns };
  const conversation: Turn[] = [{ role: "user", text: question }];
  const usage = { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 };
  const done = (status: InvestigationResult["status"], turns: number, reason?: string): InvestigationResult => {
    if (reason) ledger.log({ type: "stopped", reason });
    return { status, ledger, model: `${o.model.provider}/${o.model.id}`, turns, conversation, usage };
  };
  let nudges = 0;

  for (let turn = 1; turn <= maxTurns; turn++) {
    if (o.signal?.aborted) return done("model_error", turn - 1, "The investigation was stopped before it concluded.");
    ctx.turn = turn;
    let reply;
    try { reply = await o.model.next({ system: systemPrompt(maxTurns), tools: toolSpecs(), turns: conversation, maxOutputTokens: o.maxOutputTokens ?? 16000 }); }
    catch (e) { return done("model_error", turn, `The reasoning model failed: ${e instanceof Error ? e.message : String(e)}`); }
    usage.inputTokens += reply.usage.inputTokens; usage.outputTokens += reply.usage.outputTokens; usage.cachedInputTokens += reply.usage.cachedInputTokens;
    for (const r of reply.reasoning) ledger.log({ type: "reasoning", text: r });
    if (reply.text) { ledger.log({ type: "model_text", text: reply.text }); say(reply.text); }
    if (reply.stop === "refusal") return done("refused", turn, `The model ${reply.stopDetail ?? "declined"}.`);
    conversation.push({ role: "assistant", text: reply.text, reasoning: reply.reasoning, toolCalls: reply.toolCalls, provider: o.model.provider, providerState: reply.providerState });
    if (reply.stop === "length") return done("truncated", turn, "The response reached its output limit; no tool was run on a possibly truncated call.");

    if (!reply.toolCalls.length) {
      if (ledger.finding) return done("concluded", turn);
      if (nudges++ >= 2) return done("no_finding", turn, "The model stopped without submitting a finding.");
      conversation.push({ role: "user", text: "Continue the investigation. Pursue the evidence you still can, record gaps for what you cannot obtain after trying, and finish by calling conclude." });
      await o.onTurn?.({ conversation, ledger, turn });
      continue;
    }

    const results: ToolResult[] = [];
    let concluded = false;
    for (const c of reply.toolCalls) {
      say(`→ ${c.name} ${JSON.stringify(c.input).slice(0, 160)}`);
      ledger.log({ type: "tool_call", tool: c.name, input: c.inputError ? { unparsed: c.inputError } : c.input });
      const r = c.inputError ? { content: `${c.inputError} Call ${c.name} again with valid JSON arguments.`, evidence: [], isError: true } : await runTool(c.name, c.input, ctx);
      ledger.log({ type: "tool_result", tool: c.name, ok: !r.isError, evidence: r.evidence, note: r.content.slice(0, 400) });
      say(`  ${r.isError ? "✗" : "✓"} ${r.evidence.join(", ") || r.content.slice(0, 120)}`);
      results.push({ callId: c.id, name: c.name, content: r.content, isError: !!r.isError });
      concluded ||= "concluded" in r && !!r.concluded;
    }
    const spend = o.budgetStatus?.() ?? null;
    const notes = [`Turn ${turn} of ${maxTurns}${spend ? `; ${spend}` : ""}.`];
    if (turn === maxTurns - 3 && !concluded) notes.push("Three turns remain. Record any remaining gaps as data requests and submit your finding with conclude, stating which assessment components you completed.");
    conversation.push({ role: "tool", results, note: notes.join(" ") });
    await o.onTurn?.({ conversation, ledger, turn });
    if (concluded) return done("concluded", turn);
  }
  return done("turn_limit", maxTurns, `No accepted finding within ${maxTurns} turns.`);
}
