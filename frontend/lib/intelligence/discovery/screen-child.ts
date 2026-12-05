/**
 * The screening child process (screen-process.ts forks it; the worker ships it as dist/discovery-screen-child.mjs).
 * It answers { id, op: "stage0" | "screen", … } messages with { id, value } or { id, error }, running the same
 * functions the worker would run inline, wired as the worker wires them (discoveryWiring) but on the store each
 * request names. Its profile caches live as long as it does: one campaign step.
 */
import { bulkStore } from "../../geology/bulk/store";
import { formationProfiler } from "../formation/profile";
import type { StoreRef } from "./area";
import { campaignConfig } from "./config";
import { inlineRunner, type ScreenRunner } from "./screen-runner";
import type { Stage0Candidate } from "./stage0";
import { basinOf, developmentCost } from "./wiring";

type Request = { id: number; store: StoreRef } & ({ op: "stage0"; spec: Parameters<ScreenRunner["stage0"]>[0] }
  | { op: "screen"; keys: string[]; subjects: [string, Stage0Candidate[]][]; radiusMiles: number; concurrency: number });

// Wired as the worker wires stage 1 (discoveryWiring), on the store the campaign step names.
const runners = new Map<string, ScreenRunner>();
const runnerFor = (store: StoreRef) => {
  let r = runners.get(store.dir);
  if (!r) {
    const profile = formationProfiler(bulkStore(store.dir));
    if (!profile) throw Error(`The screening process found no bulk store at ${store.dir}.`);
    runners.set(store.dir, (r = inlineRunner({ profile, cost: developmentCost, basinOf, heapBudgetBytes: campaignConfig().heapBudgetBytes })));
  }
  return r;
};

// One request at a time, in order (the parent sends one and waits).
let queue = Promise.resolve();
process.on("message", (m: Request) => {
  queue = queue.then(async () => {
    try {
      const r = runnerFor(m.store);
      const value = m.op === "stage0" ? await r.stage0(m.spec, m.store) : await r.screen(m.store, m.keys, m.subjects, m.radiusMiles, m.concurrency);
      const u = process.resourceUsage();
      process.send!({ id: m.id, value, usage: { maxRssMB: Math.round(u.maxRSS / 1024), cpuS: Math.round((u.userCPUTime + u.systemCPUTime) / 1e5) / 10 } });
    } catch (e) {
      process.send!({ id: m.id, error: e instanceof Error ? e.message : String(e) });
    }
  });
});
// The parent went away (worker restart): nothing is left to answer.
process.on("disconnect", () => process.exit(0));
