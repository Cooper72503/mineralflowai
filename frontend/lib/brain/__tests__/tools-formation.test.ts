import { afterEach, describe, expect, it } from "vitest";
import { Ledger } from "../ledger";
import { INTELLIGENCE_TOOLS_ENABLED, TOOLS, activeTools, runTool, toolSpecs, type BrainAdapters, type ToolContext } from "../tools";
import { FORMATION_TOOLS, subjectOf } from "../tools-formation";
import { OPPORTUNITY_TOOLS } from "../tools-opportunity";
import { toolCategories } from "../investigate";
import { fakeStore, offsetWells } from "../../intelligence/formation/__tests__/fake-store";

const FLAG = "MINERALFLOW_INTELLIGENCE_TOOLS";
const saved = process.env[FLAG];
afterEach(() => { if (saved === undefined) delete process.env[FLAG]; else process.env[FLAG] = saved; });
const names = () => TOOLS.map(t => t.spec.name);

const ctxWith = (bulk?: unknown): ToolContext => ({
  ledger: new Ledger(() => "2026-12-03T00:00:00Z"), question: "Which formations has this well penetrated?", wells: new Map(), cache: {},
  adapters: { wellIndex: async () => [], surveyCell: async () => null, completions: async () => ({ api10: "", status: "none_on_file", detail: "", filings: [] }), leaseProduction: async () => null, usgsIndex: async () => null, trrcLogIndex: async () => new Map(), begAllowed: false, ...(bulk ? { bulk } : {}) } as unknown as BrainAdapters,
});
const args = (o: Record<string, unknown>) => ({ kind: "well", api10: "", district: "", lease: "", lease_type: "", field_name: "", field_number: "", county: "", lat: 0, lng: 0, radius_miles: 0, formations: [], ...o });

describe("formation_profile registration (MINERALFLOW_INTELLIGENCE_TOOLS)", () => {
  it("is not registered while the flag is unset or not exactly \"true\"", async () => {
    for (const v of [undefined, "", "1", "TRUE", "false"]) {
      if (v === undefined) delete process.env[FLAG]; else process.env[FLAG] = v;
      expect(INTELLIGENCE_TOOLS_ENABLED()).toBe(false);
      expect(names()).not.toContain("formation_profile");
      expect(toolSpecs().map(s => s.name)).not.toContain("formation_profile");
      expect(toolCategories().flatMap(c => c.tools)).not.toContain("formation_profile");
    }
    const r = await runTool("formation_profile", args({ api10: "4232900001" }), ctxWith(fakeStore(offsetWells())));
    expect(r.isError).toBe(true);
    expect(r.content).toContain("Unknown tool formation_profile");
  });

  it("is registered when the flag is \"true\", read at run time without re-importing tools.ts", () => {
    delete process.env[FLAG];
    const before = TOOLS.length;
    process.env[FLAG] = "true";
    expect(INTELLIGENCE_TOOLS_ENABLED()).toBe(true);
    expect(TOOLS.length).toBe(before + FORMATION_TOOLS.length + OPPORTUNITY_TOOLS.length);
    expect(names()).toContain("formation_profile");
    expect([...TOOLS].map(t => t.spec.name)).toEqual(activeTools().map(t => t.spec.name));
    expect(toolSpecs().filter(s => s.name === "formation_profile")).toHaveLength(1);
    expect(toolCategories().find(c => c.title === "Structure, correlation and interval analysis")?.tools).toContain("formation_profile");
    expect(toolCategories().find(c => c.title === "Reservoir engineering and economics")?.tools).toEqual(expect.arrayContaining(["development_cost", "opportunity_economics"]));
    expect(toolCategories().find(c => c.title === "Other")).toBeUndefined();
    delete process.env[FLAG];
    expect(TOOLS.length).toBe(before);
  });

  it("keeps TOOLS behaving as an array for its consumers", () => {
    delete process.env[FLAG];
    expect(Array.isArray(TOOLS)).toBe(true);
    expect(TOOLS.find(t => t.spec.name === "conclude")).toBeDefined();
    expect(TOOLS.some(t => t.spec.name === "formation_profile")).toBe(false);
  });
});

describe("formation_profile", () => {
  it("records the profile as calculated evidence with its units, and remembers the subject's location", async () => {
    process.env[FLAG] = "true";
    const ctx = ctxWith(fakeStore([{ api10: "4232900001", x: 0, y: 0, tdFt: 8600, tops: [["SPRABERRY", 6800], ["DEAN", 8010]], perfs: [[7100, 7200]], oilBopd: 30 }, ...offsetWells()]));
    const r = await runTool("formation_profile", args({ api10: "4232900001" }), ctx);
    expect(r.isError).toBeFalsy();
    const out = JSON.parse(r.content);
    expect(out.formations.map((f: { formation: string }) => f.formation)).toEqual(["Spraberry", "Dean", "Wolfcamp"]);
    expect(out.formations[0]).toMatchObject({ penetration: "penetrated", topTvdFt: 6800, topClass: "measured", completion: "completed" });
    const e = ctx.ledger.toJSON().evidence.find(x => x.id === out.evidence)!;
    expect(e).toMatchObject({ tool: "formation_profile", kind: "calculated", scope: { level: "well", subject: "42-329-00001" } });
    expect(e.units["formations[].topTvdFt.value"]).toBe("ft");
    expect(ctx.wells.get("4232900001")).toMatchObject({ lat: 32, lng: -102 });
  });

  it("refuses without the bulk store, and with a malformed subject", async () => {
    process.env[FLAG] = "true";
    expect((await runTool("formation_profile", args({ api10: "4232900001" }), ctxWith())).content).toContain("bulk store is not installed");
    const r = await runTool("formation_profile", args({ api10: "123" }), ctxWith(fakeStore(offsetWells())));
    expect(r.isError).toBe(true);
    expect(r.content).toContain("api10 must be 10 digits");
  });
});

describe("subjectOf", () => {
  const base = args({}) as Parameters<typeof subjectOf>[0];
  it("builds each kind of subject, or says what is missing", () => {
    expect(subjectOf({ ...base, kind: "well", api10: "4216500033" })).toEqual({ kind: "well", api10: "4216500033" });
    expect(subjectOf({ ...base, kind: "lease", district: "8A", lease: "12345", lease_type: "gas" })).toEqual({ kind: "lease", district: "8A", lease: "12345", leaseType: "gas" });
    expect(subjectOf({ ...base, kind: "lease", district: "8A" })).toBe("A lease needs district and lease.");
    expect(subjectOf({ ...base, kind: "field", field_name: "SPRABERRY (TREND AREA)" })).toEqual({ kind: "field", fieldName: "SPRABERRY (TREND AREA)", fieldNumber: null, county: null });
    expect(subjectOf({ ...base, kind: "location", lat: 32, lng: -102, radius_miles: 10 })).toEqual({ kind: "location", lat: 32, lng: -102, radiusMiles: 3 });
    expect(subjectOf({ ...base, kind: "location" })).toBe("A location needs lat and lng.");
    expect(subjectOf({ ...base, kind: "basin" })).toContain("kind must be");
  });
});
