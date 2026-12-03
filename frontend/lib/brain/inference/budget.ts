/**
 * A spending cap around any ReasoningModel. Each call is priced from the usage
 * the adapter reports; before a call, the investigation stops if the spend so
 * far plus the largest single call seen could exceed the cap. The loop records
 * the stop like any other model failure, so the audit shows why it ended.
 *
 * Prices are USD per million tokens. Self-hosted models bill GPU time, not
 * tokens, and run without a token price.
 */
import type { ModelReply, ReasoningModel } from "./types";

export interface TokenPrices { input: number; output: number; cachedInput: number; cacheWrite: number }

/** List prices for the hosted models MineralFlow may use for development or benchmarking (USD per million tokens). */
export const KNOWN_PRICES: Record<string, TokenPrices> = {
  "anthropic/claude-opus-5-5": { input: 4, output: 20, cachedInput: 0.2, cacheWrite: 5 },
};

export const costOf = (u: ModelReply["usage"], p: TokenPrices) =>
  (u.inputTokens * p.input + u.outputTokens * p.output + u.cachedInputTokens * p.cachedInput + (u.cacheWriteTokens ?? 0) * p.cacheWrite) / 1e6;

/**
 * An investigation's spending ledger. Every priced model call made for the investigation is charged to it — the
 * reasoning model's turns and the vision model's log-layout proposals (lib/geology/ingest/log-vision) alike — so one
 * cap covers both.
 */
export interface BudgetLedger { limitUsd: number; spentUsd: number; calls: { costUsd: number; kind?: string }[] }

export const newBudget = (limitUsd: number): BudgetLedger => ({ limitUsd, spentUsd: 0, calls: [] });

/** Why the next call may not be made — the spend so far plus the largest call seen could exceed the cap — or null when it may. */
export function overBudget(b: BudgetLedger): string | null {
  const largest = b.calls.reduce((m, c) => Math.max(m, c.costUsd), 0);
  return b.spentUsd + largest > b.limitUsd ? `Spending limit of $${b.limitUsd.toFixed(2)} reached: $${b.spentUsd.toFixed(2)} spent, and the next call could cost up to $${largest.toFixed(2)}.` : null;
}

/** Record a call's cost. */
export function charge(b: BudgetLedger, costUsd: number, kind?: string) { b.spentUsd += costUsd; b.calls.push(kind ? { costUsd, kind } : { costUsd }); }

export function withBudget(model: ReasoningModel, prices: TokenPrices, limitUsd: number, shared?: BudgetLedger): { model: ReasoningModel; budget: BudgetLedger } {
  const budget: BudgetLedger = shared ?? newBudget(limitUsd);
  return { budget, model: { provider: model.provider, id: model.id, async next(req) {
    const over = overBudget(budget);
    if (over) throw Error(`${over} The investigation stopped before calling the model again.`);
    const reply = await model.next(req);
    charge(budget, costOf(reply.usage, prices));
    return reply;
  } } };
}
