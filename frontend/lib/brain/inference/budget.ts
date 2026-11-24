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

export interface BudgetLedger { limitUsd: number; spentUsd: number; calls: { costUsd: number }[] }

export function withBudget(model: ReasoningModel, prices: TokenPrices, limitUsd: number): { model: ReasoningModel; budget: BudgetLedger } {
  const budget: BudgetLedger = { limitUsd, spentUsd: 0, calls: [] };
  return { budget, model: { provider: model.provider, id: model.id, async next(req) {
    const largest = budget.calls.reduce((m, c) => Math.max(m, c.costUsd), 0);
    if (budget.spentUsd + largest > limitUsd) throw Error(`Spending limit of $${limitUsd.toFixed(2)} reached: $${budget.spentUsd.toFixed(2)} spent, and the next call could cost up to $${largest.toFixed(2)}. The investigation stopped before calling the model again.`);
    const reply = await model.next(req);
    const costUsd = costOf(reply.usage, prices);
    budget.spentUsd += costUsd;
    budget.calls.push({ costUsd });
    return reply;
  } } };
}
