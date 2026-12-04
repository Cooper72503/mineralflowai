import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { CampaignSpec } from "../../contracts";
import { stepCampaign } from "../campaign";
import { supabaseCampaignDb, type CampaignJob } from "../job";
import { buildFixtureStore } from "./fixture-store";

/**
 * What the job writes while it screens (stage progress, migration 051) must fit the tables as the migrations define
 * them, as the stored candidate rows must (candidate-row.test.ts): through the job's own Supabase adapter, every
 * column it writes exists, every required column of a progress batch is filled, and the checks hold. Without 051
 * applied, the screen runs in one step and writes nothing to it.
 */
const mig = (f: string) => readFileSync(path.join(__dirname, "../../../../../supabase/migrations", f), "utf8");
const columnsOf = (sql: string, table: string) => {
  const start = sql.indexOf(`create table if not exists public.${table}`);
  const body = sql.slice(start, sql.indexOf("\n);", start));
  return [...body.matchAll(/^\s+(\w+) (text|integer|uuid|jsonb|timestamptz|numeric|boolean)([^\n]*),?$/gm)].map(m => ({ name: m[1], type: m[2], rest: m[3] }));
};
const added = (sql: string, table: string) => [...sql.matchAll(new RegExp(`alter table public\\.${table} add column if not exists (\\w+) (\\w+)`, "g"))].map(m => m[1]);
const campaignColumns = new Set([...columnsOf(mig("049_discovery_campaigns.sql"), "discovery_campaigns").map(c => c.name), ...["049_discovery_campaigns.sql", "050_discovery_campaign_access.sql", "051_discovery_campaign_progress.sql"].flatMap(f => added(mig(f), "discovery_campaigns"))]);
const batchColumns = columnsOf(mig("051_discovery_campaign_progress.sql"), "discovery_screen_batches");

const store = buildFixtureStore();
afterAll(() => rmSync(store.dir, { recursive: true, force: true }));
const spec: CampaignSpec = {
  query: "Find bypassed pay and plugged wells in Fisher County", area: { kind: "county", counties: ["Fisher"] }, formations: [],
  opportunityTypes: ["bypassed_pay", "plugged_redevelopment", "untested_formation"], wellStatuses: [], hydrocarbon: "oil", notUnderstood: [],
  limits: { candidates: 25, deepInvestigations: 0, budgetUsd: 0 },
};

/** A Supabase client double: records every write; reads return what was written (or the error `missing` names). */
function client(missing = false) {
  const writes: { table: string; op: string; payload: unknown }[] = [];
  const batches: Record<string, unknown>[] = [];
  let screenJson: unknown = null;
  const from = (table: string) => {
    let op = "select", payload: unknown = null;
    const reply = () => {
      if (missing && (table === "discovery_screen_batches" || (op === "select" && table === "discovery_campaigns")))
        return { data: null, error: { code: table === "discovery_campaigns" ? "42703" : "PGRST205", message: `column or table for screening progress does not exist` } };
      if (op === "update" && table === "discovery_campaigns") { const p = payload as Record<string, unknown>; if ("screen_json" in p) screenJson = p.screen_json; return { data: [{ id: "c1" }], error: null }; }
      if (op === "upsert" && table === "discovery_screen_batches") { const r = payload as { batch: number }; batches.splice(batches.findIndex(b => b.batch === r.batch) >>> 0, batches.some(b => b.batch === r.batch) ? 1 : 0, r as never); return { data: null, error: null }; }
      if (op === "delete" && table === "discovery_screen_batches") { batches.length = 0; return { data: null, error: null }; }
      if (op === "select" && table === "discovery_campaigns") return { data: { screen_json: screenJson }, error: null };
      if (op === "select" && table === "discovery_screen_batches") return { data: [...batches].sort((a, b) => (a.batch as number) - (b.batch as number)), error: null };
      return { data: [], error: null };
    };
    const q: Record<string, unknown> = {
      update: (p: unknown) => { op = "update"; payload = p; writes.push({ table, op, payload: p }); return q; },
      upsert: (p: unknown) => { op = "upsert"; payload = p; for (const r of Array.isArray(p) ? p : [p]) writes.push({ table, op, payload: r }); return q; },
      delete: () => { op = "delete"; writes.push({ table, op, payload: null }); return q; },
      select: () => q, eq: () => q, in: () => q, order: () => q, single: () => q,
      then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve(reply()).then(ok, bad),
    };
    return q;
  };
  return { db: { from, rpc: async () => ({ data: null, error: null }) } as never, writes, batches };
}
const job = (): CampaignJob => ({ id: "c1", user_id: "u1", query: spec.query, spec_json: spec, phase: "screen", deep_planned: 0, budget_usd: 0, spent_usd: 0, notes_json: [], claim_token: "t1" });

describe("screening progress as the job stores it", () => {
  it("writes only columns the migrations define, and progress batches that satisfy discovery_screen_batches", async () => {
    const c = client();
    const r = await stepCampaign(job(), { db: supabaseCampaignDb(c.db, job()), store, profile: null, cost: null, deepEnabled: false, config: { profileConcurrency: 1, screenBatch: 1, heapBudgetBytes: Infinity } });
    expect(r.status).toBe("complete");
    for (const w of c.writes.filter(w => w.table === "discovery_campaigns" && w.op === "update"))
      for (const k of Object.keys(w.payload as object)) expect(campaignColumns.has(k), `discovery_campaigns.${k}`).toBe(true);
    expect(c.writes.some(w => w.table === "discovery_campaigns" && (w.payload as Record<string, unknown>)?.screen_json && typeof (w.payload as Record<string, unknown>).screen_json === "object")).toBe(true);
    const rows = c.writes.filter(w => w.table === "discovery_screen_batches" && w.op === "upsert").map(w => w.payload as Record<string, unknown>);
    expect(rows.length).toBeGreaterThan(1);
    const required = batchColumns.filter(col => /not null/.test(col.rest) && !/default/.test(col.rest));
    expect(required.map(col => col.name).sort()).toEqual(["batch", "campaign_id", "candidates_json", "subject_keys"]);
    for (const row of rows) {
      for (const col of required) expect(row[col.name], col.name).not.toBeUndefined();
      for (const k of Object.keys(row)) expect(batchColumns.map(col => col.name), k).toContain(k);
      for (const col of batchColumns) {
        const v = row[col.name];
        if (v === undefined) continue;
        if (col.type === "integer") { expect(Number.isInteger(v), col.name).toBe(true); expect(v as number).toBeGreaterThanOrEqual(0); }
        if (col.type === "jsonb") expect(Array.isArray(v), col.name).toBe(true);
      }
    }
    // Progress is cleared once the candidates are stored.
    const cleared = c.writes.findIndex(w => w.table === "discovery_campaigns" && w.op === "update" && (w.payload as Record<string, unknown>).screen_json === null);
    expect(cleared).toBeGreaterThan(c.writes.findLastIndex(w => w.table === "discovery_candidates"));
    expect(c.batches).toHaveLength(0);
  });

  it("without migration 051 the screen runs in one step and writes no progress", async () => {
    const c = client(true);
    const r = await stepCampaign(job(), { db: supabaseCampaignDb(c.db, job()), store, profile: null, cost: null, deepEnabled: false, config: { profileConcurrency: 1, screenBatch: 1, heapBudgetBytes: Infinity } });
    expect(r.status).toBe("complete");
    expect(c.writes.filter(w => w.table === "discovery_screen_batches")).toHaveLength(0);
    expect(c.writes.filter(w => w.table === "discovery_campaigns" && w.payload && ("screen_json" in (w.payload as object) || "attempts" in (w.payload as object)))).toHaveLength(0);
    expect(c.writes.filter(w => w.table === "discovery_candidates").length).toBeGreaterThan(0);
  });
});
