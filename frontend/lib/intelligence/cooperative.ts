/**
 * Cooperative scheduling for long deterministic computations (discovery stages 0 and 1, formation profiles) that run
 * inside the worker process beside Brain investigations, Playwright jobs and the campaign's own lease heartbeat.
 *
 * Their loops await only already-settled promises, which never let timers or I/O run: before this, a campaign's
 * screening held the event loop for its whole duration (5.5 minutes for Fisher County on a fast laptop), starving
 * every other job and the heartbeat that keeps the campaign's claim. Calling yieldToEventLoop() in such loops gives
 * the loop a turn whenever the computation has held it for DISCOVERY_YIELD_MS (default 25 ms). It changes when work
 * runs, never what it computes.
 */
const envMs = () => { const v = Number(process.env.DISCOVERY_YIELD_MS); return Number.isFinite(v) && v >= 0 ? v : 25; };
let lastYield = performance.now();
let yieldMs = envMs();
/** Re-read DISCOVERY_YIELD_MS (tests, or a worker whose environment changed). */
export function resetYieldInterval() { yieldMs = envMs(); lastYield = performance.now(); }

export async function yieldToEventLoop(force = false): Promise<void> {
  const now = performance.now();
  if (!force && now - lastYield < yieldMs) return;
  await new Promise<void>(r => setImmediate(r));
  lastYield = performance.now();
}
