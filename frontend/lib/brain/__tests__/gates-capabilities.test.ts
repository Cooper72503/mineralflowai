import { describe, expect, it, vi } from "vitest";
import { Ledger } from "../ledger";
import type { BrainAdapters, ToolContext, ToolDef } from "../tool-kit";

// Stand-ins for the tools other workstreams register, so the gate's applicability rules can be tested before they land.
const stub = (name: string): ToolDef => ({ spec: { name, description: name, parameters: { type: "object", properties: {}, required: [], additionalProperties: false } }, run: async () => ({ content: "{}", evidence: [] }) });
vi.mock("../tools-bulk", () => ({ BULK_TOOLS: [stub("get_historical_wellbore"), stub("get_field_production"), stub("picks_near_point")] }));
vi.mock("../tools-raster", () => ({ RASTER_TOOLS: [stub("digitize_scanned_log")] }));
vi.mock("../tools-engineering", () => ({ ENGINEERING_TOOLS: [stub("production_forecast"), stub("economic_screening")] }));
const { feasibleStepsRemaining } = await import("../gates");

const ctxOf = (over: Partial<ToolContext> = {}, adapters: Partial<BrainAdapters> = {}): ToolContext => ({
  ledger: new Ledger(), question: "q", wells: new Map(), cache: {},
  adapters: { wellIndex: async () => [], surveyCell: async () => null, completions: async () => ({ api10: "", status: "none_on_file", detail: "", filings: [] }), leaseProduction: async () => null, usgsIndex: async () => null, trrcLogIndex: async () => new Map(), begAllowed: false, ...adapters } as BrainAdapters,
  ...over,
});
const bulk = { completions: async () => [], wellbore: async () => null, fieldProduction: async () => null, searchFields: async () => [], picksNear: async () => [], coverage: () => ({ datasets: [] }) };

describe("capability steps with the other workstreams' tools registered", () => {
  it("asks for bulk history and field production only when the bulk store is mounted, naming the registered tools", () => {
    const off = ctxOf({ request: { kind: "well", api10: "4216500002" } });
    expect(feasibleStepsRemaining(off).map(s => s.id)).not.toContain("bulk_history");
    const on = ctxOf({ request: { kind: "well", api10: "4216500002" } }, { bulk });
    on.ledger.addEvidence({ tool: "lookup_well", kind: "index", units: {}, summary: "w", source: { label: "x" }, scope: { level: "well", subject: "4216500002" }, data: {} });
    const steps = feasibleStepsRemaining(on);
    expect(steps.find(s => s.id === "bulk_history")?.text).toMatch(/get_historical_wellbore/);
    expect(steps.find(s => s.id === "field_production")?.text).toMatch(/get_field_production/);
    on.ledger.log({ type: "tool_call", tool: "get_historical_wellbore", input: {} });
    on.ledger.log({ type: "tool_call", tool: "get_field_production", input: {} });
    expect(feasibleStepsRemaining(on).map(s => s.id)).not.toEqual(expect.arrayContaining(["bulk_history"]));
    expect(feasibleStepsRemaining(on).map(s => s.id)).not.toContain("field_production");
  });
  it("asks to digitize a matched scanned log only when no digital log is attached and scans can be retrieved", () => {
    const scans = (c: ToolContext) => c.ledger.addEvidence({ tool: "find_scanned_logs", kind: "index", units: {}, summary: "s", source: { label: "x" }, scope: { level: "wells", subject: "a" }, data: { logs: [{ nearestMiles: 0.04, coversInterval: true }] } });
    const retrieval = { scannedLog: async () => null };
    const a = ctxOf({ request: { kind: "well", api10: "4216500002" } }, retrieval); scans(a);
    expect(feasibleStepsRemaining(a).find(s => s.id === "digitize_scanned_log")?.text).toMatch(/digitize_scanned_log[\s\S]*only if the result is usable/);
    const b = ctxOf({ request: { kind: "well", api10: "4216500002", logs: [{ sha256: "a".repeat(64), name: "x.las", path: "p", bytes: 1 }] } }, retrieval); scans(b);
    expect(feasibleStepsRemaining(b).map(s => s.id)).not.toContain("digitize_scanned_log");
    const c = ctxOf({ request: { kind: "well", api10: "4216500002" } }); scans(c);
    expect(feasibleStepsRemaining(c).map(s => s.id)).not.toContain("digitize_scanned_log");
  });
  it("asks for an economic screening only once a forecast or recovery scenario is calculated, and not for a field research question", () => {
    const ctx = ctxOf({ request: { kind: "well", api10: "4216500002" } });
    expect(feasibleStepsRemaining(ctx).map(s => s.id)).not.toContain("economics");
    ctx.ledger.addEvidence({ tool: "production_forecast", kind: "calculated", units: {}, summary: "f", source: { label: "x" }, scope: { level: "lease", subject: "a" }, data: { group: "forecast", calc: { status: "calculated" } } });
    expect(feasibleStepsRemaining(ctx).find(s => s.id === "economics")?.text).toMatch(/economic_screening[\s\S]*every price and cost assumption/);
    ctx.ledger.addEvidence({ tool: "economic_screening", kind: "calculated", units: {}, summary: "e", source: { label: "x" }, scope: { level: "lease", subject: "a" }, data: { group: "economics", calc: { status: "stopped" } } });
    expect(feasibleStepsRemaining(ctx).map(s => s.id)).not.toContain("economics");
    const field = ctxOf({ request: { kind: "field", field: "F", county: "GAINES" } });
    field.ledger.addEvidence({ tool: "production_forecast", kind: "calculated", units: {}, summary: "f", source: { label: "x" }, scope: { level: "field", subject: "a" }, data: { group: "forecast", calc: { status: "calculated" } } });
    expect(feasibleStepsRemaining(field).map(s => s.id)).not.toContain("economics");
  });
});
