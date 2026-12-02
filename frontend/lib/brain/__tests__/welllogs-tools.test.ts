import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { acquisitionPlan, interpretability, neubusWellLogUrl } from "../../geology/welllogs/acquisition";
import { catalogSource, logLibrary, provenanceOf } from "../../geology/welllogs/sources";
import { feasibleStepsRemaining } from "../gates";
import { Ledger } from "../ledger";
import { runTool, type BrainAdapters, type ToolContext } from "../tools";
import type { CatalogLog, LibraryLogFile } from "../tool-kit";

const sha = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");
const LAS = `~V\n VERS. 2.0 :\n WRAP. NO :\n~W\n STRT.FT 4500 :\n STOP.FT 4501 :\n STEP.FT 0.5 :\n NULL. -999.25 :\n UWI . 42-165-00002 :\n SRVC. LOGCO :\n~C\n DEPT.FT :\n GR .GAPI :\n ILD .OHMM :\n~A\n4500 20 10\n4500.5 21 11\n4501 22 12\n`;
const lasBytes = Buffer.from(LAS, "latin1"), tifBytes = new Uint8Array([0x49, 0x49, 42, 0, 8, 0, 0, 0]);
const listing = (row: number) => ({ month: "2018-11", sourceUrl: "https://www.rrc.texas.gov/media/x/nov2018.xlsx", sourceSha256: "f".repeat(64), sheet: "08", row });
const log = (id: string, api10: string, format: string, description: string, families: string[], row: number): CatalogLog => ({
  id, api10, county: "GAINES", countyCode: "165", district: "8A", fieldName: "TEST FIELD (SAN ANDRES)", leaseNumber: "1", leaseName: "TEST UNIT", wellNumber: String(row), operator: "TEST OPERATING LLC",
  topFt: 4600, bottomFt: 5700, logDate: "2018-10-18", scanDate: "2018-10-20", imageMb: 2.5, description, typeLabel: null, families, format, listing: listing(row) });
const CATALOG = [
  log("held_las_1.las", "4216500002", "las", "GAMMA RAY / RESISTIVITY", ["gamma_ray", "resistivity"], 2),
  log("held_tif_1.tif", "4216500002", "tiff", "Resistivity", ["resistivity"], 3),
  log("open_tif_1.tif", "4216500003", "tiff", "Resistivity", ["resistivity"], 4),
];
const FILES: (LibraryLogFile & { bytes_: Uint8Array })[] = [
  { sha256: sha(lasBytes), name: "held_las_1.las", format: "las", bytes: lasBytes.length, api10: "4216500002", catalogId: "held_las_1.las", sourceKind: "trrc_imaged_records_manual", provenance: "Retrieved by a person from TRRC's imaged-records portal (Neubus), on 2026-12-02, public record", bytes_: lasBytes },
  { sha256: sha(tifBytes), name: "held_tif_1.tif", format: "tiff", bytes: tifBytes.length, api10: "4216500002", catalogId: "held_tif_1.tif", sourceKind: "energy_depot", provenance: "Purchased through Energy-Depot (TRRC volume download), order T-1, public record", bytes_: tifBytes },
];

function ctx(over: Partial<BrainAdapters> = {}): ToolContext {
  const adapters = {
    trrcLogIndex: async (api8s: string[]) => new Map(api8s.map(a => [a, a === "16500002" ? 2 : 1])),
    wellLogCatalog: { search: async (q: { ids?: string[]; api10s?: string[] }) => ({ logs: CATALOG.filter(l => (!q.ids?.length || q.ids.includes(l.id)) && (!q.api10s?.length || q.api10s.includes(l.api10!))), truncated: false, source: "test catalog" }) },
    logLibrary: {
      find: async (q: { catalogIds?: string[] }) => FILES.filter(f => q.catalogIds?.includes(f.catalogId!)).map(({ bytes_: _b, ...f }) => f),
      read: async (s: string) => { const f = FILES.find(x => x.sha256 === s)!; const { bytes_, ...file } = f; return { file, bytes: bytes_ }; },
    },
    ...over,
  } as unknown as BrainAdapters;
  return { ledger: new Ledger(() => "2026-12-02T00:00:00Z"), adapters, question: "q", wells: new Map(), cache: {} };
}
/** Runs a tool as the reasoning loop does: the call is logged, then run. */
const out = async (c: ToolContext, tool: string, input: unknown) => { c.ledger.log({ type: "tool_call", tool, input }); const r = await runTool(tool, input, c); if (r.isError) throw Error(r.content); return JSON.parse(r.content); };
const FIND = { api10s: ["4216500002", "4216500003", "4216500004"], field: "", county: "", families: [], formats: [] };

describe("find_well_logs", () => {
  it("groups TRRC's catalog by well, cross-checks the GIS layer, marks what is held and how the rest is obtained", async () => {
    const c = ctx();
    const r = await out(c, "find_well_logs", FIND);
    expect(r.summary).toMatchObject({ wells: 3, logs: 3, las: 1, tiff: 2, held: 2, wellsWithoutLogs: ["4216500004"] });
    const w2 = r.wells.find((w: { api10: string }) => w.api10 === "4216500002");
    expect(w2).toMatchObject({ catalogLogs: 2, gisWellLogRecords: 2, gisAgrees: true, las: 1, images: 1, held: 2, lease: "TEST UNIT #2" });
    expect(r.wells.find((w: { api10: string }) => w.api10 === "4216500004")).toMatchObject({ catalogLogs: 0, gisWellLogRecords: 1, gisAgrees: false });
    expect(r.access).toMatch(/1 file\(s\) are not held.*CAPTCHA.*Energy-Depot.*Public Information Act/);
    const e = c.ledger.evidence.get(r.evidence)!;
    expect(e.kind).toBe("index");
    const plan = (e.data as { plans: { id: string; routes: { channel: string; how: string }[] }[] }).plans.find(p => p.id === "open_tif_1.tif")!;
    expect(plan.routes.map(x => x.channel)).toEqual(["trrc_imaged_records", "energy_depot", "trrc_records_request", "operator"]);
    expect(plan.routes[0].how).toContain(neubusWellLogUrl("4216500003"));
    expect(plan.routes[0].how).toContain("open_tif_1.tif");
  });
  it("refuses an empty query and reports a catalog failure as a source failure", async () => {
    const r = await runTool("find_well_logs", { ...FIND, api10s: [] }, ctx());
    expect(r.isError).toBe(true);
    const bad = await runTool("find_well_logs", FIND, ctx({ wellLogCatalog: { search: async () => { throw Error("timeout"); } } } as Partial<BrainAdapters>));
    expect(bad.content).toMatch(/source failure, not an absence of logs/);
  });
});

describe("acquire_well_logs", () => {
  it("loads held LAS into the petrophysics tools with provenance, held images for the digitizer, and returns routes for the rest", async () => {
    const c = ctx();
    await out(c, "find_well_logs", FIND);
    expect(feasibleStepsRemaining(c).map(s => s.id)).toContain("acquire_logs");
    const r = await out(c, "acquire_well_logs", { log_ids: ["held_las_1.las", "held_tif_1.tif", "open_tif_1.tif", "nope.tif"] });
    const by = Object.fromEntries(r.results.map((x: { id: string }) => [x.id, x]));
    expect(by["held_las_1.las"]).toMatchObject({ status: "loaded", format: "las", sha256: sha(lasBytes) });
    expect(by["held_tif_1.tif"]).toMatchObject({ status: "loaded", format: "tiff", next: `digitize_scanned_log with file_sha256 ${sha(tifBytes)}` });
    expect(by["open_tif_1.tif"].status).toBe("not_held");
    expect(by["open_tif_1.tif"].dataRequest.item).toMatch(/Well-log image open_tif_1.tif of API 4216500003/);
    expect(by["nope.tif"].status).toBe("not_in_catalog");
    expect(c.cache.acquiredImages?.get(sha(tifBytes))?.catalogId).toBe("held_tif_1.tif");
    const steps = feasibleStepsRemaining(c).map(s => s.id);
    expect(steps).toContain("evaluate_logs");
    expect(steps).not.toContain("acquire_logs");
    const listed = await out(c, "list_uploaded_logs", {});
    expect(listed.logs).toHaveLength(1);
    expect(listed.logs[0]).toMatchObject({ file: "held_las_1.las", well: { api10: "4216500002", serviceCompany: "LOGCO" } });
    expect(c.ledger.evidence.get(listed.logs[0].evidence)!.source.label).toMatch(/held_las_1.las \(Retrieved by a person from TRRC's imaged-records portal/);
    // Listing again does not duplicate evidence.
    const again = await out(c, "list_uploaded_logs", {});
    expect(again.logs[0].evidence).toBe(listed.logs[0].evidence);
  });
  it("merges requester attachments with acquired files, one log per file", async () => {
    const c = ctx({ uploadedLogs: async () => [{ name: "mine.las", sha256: sha(lasBytes), bytes: lasBytes.length, text: LAS }] } as Partial<BrainAdapters>);
    await out(c, "acquire_well_logs", { log_ids: ["held_las_1.las"] });
    const listed = await out(c, "list_uploaded_logs", {});
    expect(listed.logs.map((l: { file: string }) => l.file)).toEqual(["held_las_1.las"]);
  });
});

describe("acquisition plan and interpretability", () => {
  it("never calls a raster curve usable before its family passes validation", () => {
    expect(interpretability({ format: "las", families: [] }, []).kind).toBe("digital_curves");
    expect(interpretability({ format: "tiff", families: ["resistivity"] }, []).note).toMatch(/recorded but not used in calculations/);
    expect(interpretability({ format: "tiff", families: ["resistivity"] }, ["resistivity"]).note).toMatch(/Digitized resistivity curves may be used/);
    expect(interpretability({ format: "tiff", families: ["bond"] }, []).kind).toBe("not_a_log_curve");
    const p = acquisitionPlan(CATALOG[2], null, []);
    expect(p.status).toBe("not_held");
    expect(p.routes.every(r => !r.automated)).toBe(true);
  });
});

/** A PostgREST-style builder that records the filters applied and resolves to fixed rows. */
function fakeDb(rows: Record<string, unknown>[], files: Record<string, Uint8Array> = {}) {
  const calls: [string, ...unknown[]][] = [];
  const builder: Record<string, unknown> = {};
  for (const m of ["select", "order", "limit", "in", "ilike", "eq", "overlaps", "or", "maybeSingle"]) builder[m] = (...a: unknown[]) => { calls.push([m, ...a]); return builder; };
  builder.then = (res: (v: unknown) => unknown) => res({ data: calls.some(c => c[0] === "maybeSingle") ? rows[0] ?? null : rows, error: null });
  const db = { from: (t: string) => { calls.push(["from", t]); return builder; },
    storage: { from: () => ({ download: async (p: string) => files[p] ? { data: new Blob([new Uint8Array(files[p])]), error: null } : { data: null, error: { message: "not found" } } }) } };
  return { db: db as unknown as SupabaseClient, calls };
}

describe("database sources", () => {
  it("builds catalog filters from the query and requires a well, field or county", async () => {
    const { db, calls } = fakeDb([]);
    const cat = catalogSource(db);
    expect((await cat.search({})).source).toMatch(/required/);
    await cat.search({ field: "O D C (SAN, ANDRES)%", county: "165", families: ["density"], formats: ["las"] });
    expect(calls).toContainEqual(["ilike", "field_name", "%O D C SAN ANDRES%"]);
    expect(calls).toContainEqual(["eq", "county_code", "165"]);
    expect(calls).toContainEqual(["overlaps", "families", ["density"]]);
    expect(calls).toContainEqual(["in", "format", ["las"]]);
  });
  it("shows only public files and the requester's own, and rejects a stored copy whose hash differs", async () => {
    const good = new Uint8Array([1, 2, 3]);
    const row = { sha256: sha(good), name: "a.las", format: "las", bytes: 3, api10: "4216500002", catalog_id: "a.las", source_kind: "operator", source_detail: { retrievedBy: "operator data room", order: "X" }, storage_path: "public/a.las", owner_id: null, acquired_at: "2026-12-02T00:00:00Z" };
    const { db, calls } = fakeDb([row], { "public/a.las": good });
    const lib = logLibrary(db, "11111111-1111-1111-1111-111111111111");
    const found = await lib.find({ catalogIds: ["a.las"] });
    expect(found[0].provenance).toBe("Supplied by the operator, by operator data room, recorded 2026-12-02, order X, public record");
    expect(calls).toContainEqual(["or", "owner_id.is.null,owner_id.eq.11111111-1111-1111-1111-111111111111"]);
    expect((await lib.read(row.sha256)).bytes).toEqual(good);
    const { db: db2 } = fakeDb([{ ...row, sha256: "0".repeat(64) }], { "public/a.las": good });
    await expect(logLibrary(db2, null).read("0".repeat(64))).rejects.toThrow(/does not match its recorded SHA-256/);
    expect(provenanceOf({ source_kind: "energy_depot", source_detail: {}, acquired_at: "2026-12-01T00:00:00Z", owner_id: "u" })).toMatch(/Energy-Depot.*private to its owner/);
  });
});
