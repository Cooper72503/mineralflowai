/**
 * Which well logs exist for a set of wells, which MineralFlow holds, how the rest are obtained, and
 * what can be interpreted — run through the same Brain tools an investigation uses
 * (find_well_logs, then acquire_well_logs for every log found).
 *
 *   npx tsx --env-file=.env.local scripts/well-log-availability.ts [--owner <user id>] [--out report.json] <api10> ...
 *
 * Reads TRRC's well-log catalog and MineralFlow's log library (database), and TRRC's public GIS
 * Well Logs layer for the per-well count cross-check. Retrieves nothing from TRRC's imaged records.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Ledger } from "../lib/brain/ledger";
import { feasibleStepsRemaining } from "../lib/brain/gates";
import { runTool, type BrainAdapters, type ToolContext } from "../lib/brain/tools";
import { liveAdapters } from "../lib/geology/discovery/live-adapters";
import { catalogSource, logLibrary } from "../lib/geology/welllogs/sources";

const args = process.argv.slice(2);
const opt = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const apis = args.filter((a, i) => !a.startsWith("--") && !["--owner", "--out"].includes(args[i - 1])).map(a => a.replace(/\D/g, ""));

async function main() {
  if (!apis.length || apis.some(a => !/^42\d{8}$/.test(a))) throw Error("Give 10-digit Texas API numbers.");
  const { createClient } = await import("@supabase/supabase-js");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw Error("Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (run with --env-file=.env.local).");
  const db = createClient(url, key, { auth: { persistSession: false } });
  const live = liveAdapters({ outDir: mkdtempSync(path.join(os.tmpdir(), "welllog-availability-")) });
  const adapters = { ...live, wellIndex: async () => [], wellLogCatalog: catalogSource(db), logLibrary: logLibrary(db, opt("--owner") ?? null) } as unknown as BrainAdapters;
  const ctx: ToolContext = { ledger: new Ledger(), adapters, question: "Which well logs exist for these wells, and which can be acquired and interpreted?", wells: new Map(), cache: {} };
  const call = async (tool: string, input: unknown) => {
    ctx.ledger.log({ type: "tool_call", tool, input });
    const r = await runTool(tool, input, ctx);
    if (r.isError) throw Error(`${tool}: ${r.content}`);
    return JSON.parse(r.content);
  };
  const found = await call("find_well_logs", { api10s: apis, field: "", county: "", families: [], formats: [] });
  const ids: string[] = found.wells.flatMap((w: { logs: { id: string }[] }) => w.logs.map(l => l.id));
  const acquired: { results: Record<string, unknown>[] }[] = [];
  for (let i = 0; i < ids.length; i += 25) acquired.push(await call("acquire_well_logs", { log_ids: ids.slice(i, i + 25) }));
  const results = acquired.flatMap(a => a.results);
  const ev = ctx.ledger.evidence.get(found.evidence)!;
  const plans = (ev.data as { plans: { id: string; interpretation: { kind: string; note: string }; routes: { channel: string; requires: string | null; how: string }[] }[] }).plans;
  const report = {
    generated: new Date().toISOString(), wells: apis, catalogSource: ev.source.label, gisCrossCheck: (ev.data as { gisCrossCheck: string | null }).gisCrossCheck,
    summary: found.summary,
    perWell: found.wells.map((w: { api10: string; lease: string | null; operator: string | null; field: string | null; catalogLogs: number; gisWellLogRecords: number | null; gisAgrees: boolean | null; logs: { id: string; description: string; format: string; topFt: number; bottomFt: number; logDate: string; imageMb: number; held: unknown; interpretable: string }[] }) => ({
      api10: w.api10, lease: w.lease, operator: w.operator, field: w.field, catalogLogs: w.catalogLogs, gisWellLogRecords: w.gisWellLogRecords, gisAgrees: w.gisAgrees,
      logs: w.logs.map(l => { const r = results.find(x => x.id === l.id) ?? {}; const p = plans.find(x => x.id === l.id);
        return { file: l.id, description: l.description, format: l.format, intervalFt: [l.topFt, l.bottomFt], logDate: l.logDate, imageMb: l.imageMb,
          exists: true, held: !!l.held, acquisition: r.status, interpretable: l.interpretable, interpretationNote: p?.interpretation.note, routes: p?.routes }; }) })),
    rasterValidation: found.rasterValidation,
    remainingSteps: feasibleStepsRemaining(ctx).filter(s => ["acquire_logs", "evaluate_logs", "digitize_acquired_log"].includes(s.id)),
  };
  const out = opt("--out");
  if (out) writeFileSync(out, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}

main().catch(e => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
