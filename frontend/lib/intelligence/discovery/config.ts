/**
 * Discovery-campaign resource limits, read from the environment (worker/.env) at each campaign step. The defaults are
 * sized for the current worker: 1 vCPU and about 1.6 GB of memory, shared with Brain investigations and TRRC package
 * jobs (whose Playwright Chromium runs beside it). Screening runs in a child process (screen-process.ts), so these
 * limits apply there. A limit only trades time for memory
 * or CPU share: a smaller value makes a campaign take longer, never do less geology. Benchmarks and the sizing behind
 * these defaults: docs/infrastructure/discovery-capacity-2026-12-03.md.
 *
 *  DISCOVERY_PROFILE_CONCURRENCY  formation profiles in flight at once (default 1). They run on one thread, so more
 *                                 than one only overlaps file reads; each holds its own working set.
 *  DISCOVERY_SCREEN_BATCH         subjects per stage-1 batch saved to the database (default 20). A restarted worker
 *                                 resumes after the last saved batch (migration 060).
 *  DISCOVERY_HEAP_BUDGET_MB       heap in use above which the shared profile caches are emptied between batches
 *                                 (default: 60% of the process's heap limit). Emptying costs rebuild time only.
 *  DISCOVERY_YIELD_MS             longest stretch a campaign holds the event loop (default 25; lib/intelligence/cooperative.ts)
 *  DISCOVERY_WELL_CACHE, DISCOVERY_CONTROL_CACHE, DISCOVERY_SURFACE_CACHE   profile cache sizes (formation/profile.ts)
 *  MINERALFLOW_BULK_COUNTIES, MINERALFLOW_BULK_INDEX_COUNTIES               bulk-store county files and indexes held (geology/bulk/store.ts)
 *  MINERALFLOW_FORMATION_NAME_CACHE                                         normalised formation names held (geology/formations.ts)
 *  DISCOVERY_LEASE_MINUTES        the campaign claim's lease, renewed every minute (default 5; worker/src/campaign-jobs.ts)
 *  DISCOVERY_SCREEN_ISOLATION, DISCOVERY_SCREEN_NICE, DISCOVERY_SCREEN_HEAP_MB   stages 0 and 1 in a child process at lower
 *                                 priority with its own heap (default process, nice 10, V8's heap limit; screen-process.ts)
 */
import { getHeapStatistics } from "node:v8";

const int = (k: string, d: number, min = 0) => { const v = Number(process.env[k]); return Number.isFinite(v) && v >= min ? Math.floor(v) : d; };

export interface CampaignConfig { profileConcurrency: number; screenBatch: number; heapBudgetBytes: number }
export function campaignConfig(): CampaignConfig {
  const limit = getHeapStatistics().heap_size_limit;
  const budgetMb = int("DISCOVERY_HEAP_BUDGET_MB", 0);
  return {
    profileConcurrency: int("DISCOVERY_PROFILE_CONCURRENCY", 1, 1),
    screenBatch: int("DISCOVERY_SCREEN_BATCH", 20, 1),
    heapBudgetBytes: budgetMb > 0 ? budgetMb * 2 ** 20 : Math.floor(limit * 0.6),
  };
}
