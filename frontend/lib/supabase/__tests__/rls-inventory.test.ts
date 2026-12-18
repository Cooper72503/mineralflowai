/**
 * Guard (Phase 0 P0-A, AC8): every table a migration creates in the public schema has a row in the RLS inventory in
 * supabase/README.md, as does subscriptions (made in the dashboard; no migration creates it). profiles is created by 067
 * when absent. A new table without an inventory row fails this test.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SUPABASE = path.resolve(__dirname, "../../../../supabase");
const DASHBOARD_TABLES = ["subscriptions"];

/** public tables created by `create table` in the given migration texts (comments ignored), with the first file. */
function tablesCreated(migrations: Record<string, string>): Map<string, string> {
  const out = new Map<string, string>();
  for (const file of Object.keys(migrations).sort()) {
    const sql = migrations[file].replace(/--[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const m of sql.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?((?:"?\w+"?\.)?"?\w+"?)/gi)) {
      const parts = m[1].replace(/"/g, "").toLowerCase().split(".");
      const [schema, name] = parts.length === 2 ? parts : ["public", parts[0]];
      if (schema === "public" && !out.has(name)) out.set(name, file);
    }
  }
  return out;
}

/** Table names listed in the README's inventory block. */
function inventoryTables(readme: string): Set<string> {
  const block = readme.split("<!-- rls-inventory:start -->")[1]?.split("<!-- rls-inventory:end -->")[0];
  if (block === undefined) throw new Error("README has no RLS inventory block");
  return new Set([...block.matchAll(/^\|\s*`([a-z_][a-z0-9_]*)`\s*\|/gim)].map(m => m[1]));
}

function missingFromInventory(migrations: Record<string, string>, readme: string): string[] {
  const listed = inventoryTables(readme);
  return [...tablesCreated(migrations).keys(), ...DASHBOARD_TABLES].filter(t => !listed.has(t)).sort();
}

const migrations = Object.fromEntries(readdirSync(path.join(SUPABASE, "migrations")).filter(f => /^\d{3}_.+\.sql$/.test(f))
  .map(f => [f, readFileSync(path.join(SUPABASE, "migrations", f), "utf8")]));
const readme = readFileSync(path.join(SUPABASE, "README.md"), "utf8");

describe("RLS inventory in supabase/README.md", () => {
  it("has a row for every table a migration creates, plus subscriptions", () => {
    expect(tablesCreated(migrations).size).toBeGreaterThanOrEqual(65);
    expect(tablesCreated(migrations).get("profiles")).toBe("067_tenant_isolation.sql");
    expect(missingFromInventory(migrations, readme)).toEqual([]);
  });
  it("lists no table that does not exist (no stale rows)", () => {
    const known = new Set([...tablesCreated(migrations).keys(), ...DASHBOARD_TABLES]);
    expect([...inventoryTables(readme)].filter(t => !known.has(t))).toEqual([]);
  });
  it("fails when a table is missing from the README", () => {
    const without = readme.replace(/^\|\s*`mineral_roll_interests`\s*\|.*\n/m, "");
    expect(without).not.toBe(readme);
    expect(missingFromInventory(migrations, without)).toEqual(["mineral_roll_interests"]);
    const withNew = { ...migrations, "999_new.sql": "create table if not exists public.brand_new_table (id uuid);" };
    expect(missingFromInventory(withNew, readme)).toEqual(["brand_new_table"]);
  });
  it("ignores commented-out and non-public tables", () => {
    expect([...tablesCreated({ "a.sql": "-- create table nope (id int);\ncreate table storage.x (id int);\ncreate table \"public\".\"yes\" (id int);" }).keys()]).toEqual(["yes"]);
  });
});
