import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { row } from "../campaign";
import { runStage0 } from "../stage0";
import { runStage1 } from "../stage1";
import { buildFixtureStore } from "./fixture-store";

/**
 * The stored candidate row must satisfy the table as migration 049 defines it. A production campaign once ran its
 * whole screen and then failed to store anything because the row lacked a NOT NULL column; the job's tests used stub
 * rows, so nothing compared the row with the table.
 */
const sql = readFileSync(path.join(__dirname, "../../../../../supabase/migrations/049_discovery_campaigns.sql"), "utf8");
const table = sql.slice(sql.indexOf("create table if not exists public.discovery_candidates"), sql.indexOf("alter table public.discovery_candidates"));
const columns = [...table.matchAll(/^\s+(\w+) (text|integer|uuid|jsonb|timestamptz|numeric)([^\n]*),?$/gm)].map(m => ({ name: m[1], rest: m[3] }));
const set = (rest: string) => { const m = rest.match(/in \(([^)]*)\)/); return m ? m[1].split(",").map(s => s.trim().replace(/^'|'$/g, "")) : null; };
const store = buildFixtureStore();
afterAll(() => rmSync(store.dir, { recursive: true, force: true }));

describe("stored candidate rows", () => {
  it("carry every required column of discovery_candidates, with values its checks allow", async () => {
    const spec = { query: "Find bypassed pay in Fisher County", area: { kind: "county" as const, counties: ["FISHER"] }, formations: [], opportunityTypes: ["bypassed_pay" as const, "plugged_redevelopment" as const, "marginal_optimization" as const], wellStatuses: [], hydrocarbon: "oil" as const, notUnderstood: [], limits: { candidates: 25, deepInvestigations: 1, budgetUsd: 5 } };
    const s1 = await runStage1(await runStage0(spec, { store }), { profile: null, cost: null });
    expect(s1.candidates.length).toBeGreaterThan(0);
    // Supplied by the job (campaign_id, user_id) or by defaults.
    const filledElsewhere = new Set(["id", "campaign_id", "user_id", "investigation_id", "deep_status", "created_at", "updated_at"]);
    const required = columns.filter(c => /not null/.test(c.rest) && !filledElsewhere.has(c.name));
    expect(required.map(c => c.name)).toContain("opportunity_type");
    for (const x of s1.candidates) {
      const r = row(x) as Record<string, unknown>;
      for (const c of required) {
        expect(r[c.name], `${c.name} of ${x.id}`).not.toBeNull();
        expect(r[c.name], `${c.name} of ${x.id}`).not.toBeUndefined();
        const allowed = set(c.rest);
        if (allowed) expect(allowed, `${c.name} of ${x.id}`).toContain(r[c.name]);
      }
      // Nothing outside the table's columns.
      for (const k of Object.keys(r)) expect(columns.map(c => c.name)).toContain(k);
    }
  });
});
