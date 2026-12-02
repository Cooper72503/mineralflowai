import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { refreshWellLogLists, WELL_LOG_LIST_PAGE } from "../refresh";

/** Just enough of supabase-js over in-memory tables for the refresh. */
function memoryDb(tables: Record<string, Record<string, unknown>[]>) {
  const key: Record<string, string> = { trrc_well_log_lists: "url", trrc_well_logs: "id" };
  const from = (t: string) => {
    const rows = (tables[t] ??= []);
    let filter: (r: Record<string, unknown>) => boolean = () => true;
    const q = {
      select: () => q,
      in: (c: string, v: unknown[]) => { filter = r => v.includes(r[c]); return q; },
      eq: (c: string, v: unknown) => { filter = r => r[c] === v; return q; },
      then: (res: (v: unknown) => unknown) => res({ data: rows.filter(filter), error: null }),
      upsert: async (v: Record<string, unknown> | Record<string, unknown>[], o: { ignoreDuplicates?: boolean } = {}) => {
        for (const r of Array.isArray(v) ? v : [v]) { const i = rows.findIndex(x => x[key[t]] === r[key[t]]); if (i < 0) rows.push(r); else if (!o.ignoreDuplicates) rows[i] = { ...rows[i], ...r }; }
        return { error: null };
      },
      update: (patch: Record<string, unknown>) => ({ eq: async (c: string, v: unknown) => { for (const r of rows) if (r[c] === v) Object.assign(r, patch); return { error: null }; } }),
    };
    return q;
  };
  return { from } as unknown as SupabaseClient;
}

const LIST = "https://www.rrc.texas.gov/media/uyglfufq/dec2013.zip", OLD = "https://www.rrc.texas.gov/media/old/nov2013.xlsx";
const fakeFetch = (bytes: Buffer, seen: string[]) => (async (u: string) => {
  seen.push(u);
  if (u === WELL_LOG_LIST_PAGE) return new Response(`<a href="/media/uyglfufq/dec2013.zip">December 2013</a><a href="/media/old/nov2013.xlsx">November 2013</a>`);
  if (u === LIST) return new Response(new Uint8Array(bytes));
  return new Response("", { status: 404 });
}) as unknown as typeof fetch;

describe("refreshing the catalog from TRRC's monthly lists", () => {
  it("reads only lists it has not read, adds new records and appends the month to records already listed", async () => {
    const bytes = readFileSync(path.join(__dirname, "fixtures", "trrc-well-log-list-2013-12.zip"));
    const tables: Record<string, Record<string, unknown>[]> = {
      trrc_well_log_lists: [{ url: OLD, month: "2013-11", error: null }],
      trrc_well_logs: [{ id: "214-001-001775-16-1.tif", listed_in: ["2013-11"], list_month: "2013-11" }],
    };
    const seen: string[] = [];
    const r = await refreshWellLogLists(memoryDb(tables), { fetchImpl: fakeFetch(bytes, seen), pauseMs: 0 });
    expect(seen).toEqual([WELL_LOG_LIST_PAGE, LIST]);
    expect(r).toMatchObject({ linked: 2, known: 1 });
    expect(r.read[0]).toMatchObject({ month: "2013-12", records: 585, relisted: 1, error: null });
    expect(r.read[0].added).toBe(tables.trrc_well_logs.length - 1);
    const kept = tables.trrc_well_logs.find(x => x.id === "214-001-001775-16-1.tif")!;
    expect(kept).toMatchObject({ list_month: "2013-11", listed_in: ["2013-11", "2013-12"] });
    expect(tables.trrc_well_log_lists.find(x => x.url === LIST)).toMatchObject({ month: "2013-12", records: 585, error: null });
    // A second refresh has nothing to read.
    const again = await refreshWellLogLists(memoryDb(tables), { fetchImpl: fakeFetch(bytes, seen), pauseMs: 0 });
    expect(again.read).toEqual([]);
  });
  it("records an unreadable list with its error so the next refresh retries it", async () => {
    const tables: Record<string, Record<string, unknown>[]> = { trrc_well_log_lists: [], trrc_well_logs: [] };
    const r = await refreshWellLogLists(memoryDb(tables), { fetchImpl: fakeFetch(Buffer.from("not a workbook"), []), pauseMs: 0 });
    expect(r.read.map(x => x.error)).toEqual([expect.any(String), "download answered 404"]);
    expect(tables.trrc_well_log_lists.every(x => x.error)).toBe(true);
  });
});
