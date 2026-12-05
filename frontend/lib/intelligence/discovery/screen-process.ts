/**
 * Screening in a child process (the worker's default; ScreenRunner in screen-runner.ts). The worker's event loop only
 * sends a request and waits for the reply, so Brain turns, heartbeats, lease renewals and TRRC package jobs keep
 * their latency while a campaign profiles; the child runs at a lower CPU priority, so on one vCPU the scheduler serves
 * the worker first; and the child has its own heap, so running out of memory ends the screening step, not the worker.
 *
 *  DISCOVERY_SCREEN_ISOLATION  process (default) or inline (screen in the worker process, as before 2026-12-04)
 *  DISCOVERY_SCREEN_NICE       the child's niceness, 0–19 (default 10; higher yields the CPU more readily)
 *  DISCOVERY_SCREEN_HEAP_MB    the child's V8 old-space limit, MB (default: V8's own limit for the machine)
 * The child is started at the first request of a campaign step and stopped when the step ends. On Linux its
 * oom_score_adj is raised, so if memory runs out the kernel ends the child before the worker.
 */
import { fork, type ChildProcess } from "node:child_process";
import { writeFileSync } from "node:fs";
import os from "node:os";
import { fileURLToPath } from "node:url";
import type { ScreenRunner } from "./screen-runner";

export interface ProcessRunnerOptions { nice?: number; heapMb?: number | null; log?: (line: string) => void }

export function screenIsolation(): "process" | "inline" {
  return process.env.DISCOVERY_SCREEN_ISOLATION === "inline" ? "inline" : "process";
}
export function processRunnerOptions(): ProcessRunnerOptions {
  const nice = Number(process.env.DISCOVERY_SCREEN_NICE ?? 10), heap = Number(process.env.DISCOVERY_SCREEN_HEAP_MB);
  return { nice: Number.isFinite(nice) ? Math.min(19, Math.max(0, Math.round(nice))) : 10, heapMb: Number.isFinite(heap) && heap > 0 ? Math.round(heap) : null };
}

/** The child's entry: the TypeScript source under tsx (tests, scripts), the bundle beside the worker's engine. */
function childEntry(): { file: string; execArgv: string[] } {
  const here = import.meta.url;
  if (here.endsWith(".ts")) return { file: fileURLToPath(new URL("./screen-child.ts", here)), execArgv: ["--import", "tsx"] };
  return { file: fileURLToPath(new URL("./discovery-screen-child.mjs", here)), execArgv: [] };
}

export function processRunner(o: ProcessRunnerOptions = processRunnerOptions()): ScreenRunner {
  let child: ChildProcess | null = null, seq = 0, usage: { maxRssMB: number; cpuS: number } | null = null;
  const pending = new Map<number, { resolve: (v: never) => void; reject: (e: Error) => void }>();
  const start = (): ChildProcess => {
    const { file, execArgv } = childEntry();
    const c = fork(file, [], { execArgv: [...execArgv, ...(o.heapMb ? [`--max-old-space-size=${o.heapMb}`] : [])], serialization: "advanced", stdio: ["ignore", "inherit", "inherit", "ipc"] });
    if (c.pid) {
      try { os.setPriority(c.pid, o.nice ?? 10); } catch (e) { o.log?.(`Screening process priority not lowered: ${e instanceof Error ? e.message : e}`); }
      if (process.platform === "linux") try { writeFileSync(`/proc/${c.pid}/oom_score_adj`, "500"); } catch { /* best effort */ }
    }
    c.on("message", (m: { id?: number; value?: unknown; error?: string; usage?: { maxRssMB: number; cpuS: number } }) => {
      if (m.usage) usage = m.usage;
      if (m.id === undefined) return;
      const p = pending.get(m.id); if (!p) return;
      pending.delete(m.id);
      if (m.error !== undefined) p.reject(Error(m.error)); else p.resolve(m.value as never);
    });
    c.on("exit", (code, signal) => {
      if (child === c) child = null;
      const why = Error(`The screening process stopped (${signal ?? `exit code ${code}`}) before answering${signal === "SIGKILL" || code === 134 ? "; it may have run out of memory (DISCOVERY_SCREEN_HEAP_MB, MINERALFLOW_BULK_COUNTIES)" : ""}.`);
      for (const p of pending.values()) p.reject(why);
      pending.clear();
    });
    c.on("error", e => { for (const p of pending.values()) p.reject(e); pending.clear(); });
    return c;
  };
  const call = <T>(msg: Record<string, unknown>) => new Promise<T>((resolve, reject) => {
    child ??= start();
    const id = ++seq;
    pending.set(id, { resolve: resolve as (v: never) => void, reject });
    child.send({ ...msg, id }, e => { if (e) { pending.delete(id); reject(e); } });
  });
  return {
    stage0: (spec, store) => call({ op: "stage0", spec, store }),
    screen: (store, keys, subjects, radiusMiles, concurrency) => call({ op: "screen", store, keys, subjects, radiusMiles, concurrency }),
    close() {
      const c = child; child = null;
      if (c && c.exitCode === null && !c.killed) { c.disconnect?.(); c.kill(); }
      if (usage) o.log?.(`Screening process: peak RSS ${usage.maxRssMB} MB, CPU ${usage.cpuS} s`);
      usage = null;
    },
  };
}
