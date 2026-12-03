import { rmSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CampaignSpec, OpportunityType } from "../../contracts";
import { runStage0, type Stage0Candidate } from "../stage0";
import type { StoreRef } from "../area";
import { buildFixtureStore } from "./fixture-store";

let store: StoreRef;
beforeAll(() => { store = buildFixtureStore(); });
afterAll(() => rmSync(store.dir, { recursive: true, force: true }));

const spec = (types: OpportunityType[], o: Partial<CampaignSpec> = {}): CampaignSpec => ({
  query: "fixture", area: { kind: "county", counties: ["Fisher"] }, formations: [], opportunityTypes: types, wellStatuses: [], hydrocarbon: "oil",
  notUnderstood: [], limits: { candidates: 25, deepInvestigations: 3, budgetUsd: 15 }, ...o,
});
const wells = (cs: Stage0Candidate[]) => cs.map(c => (c.subject.kind === "well" ? c.subject.api10 : null)).filter(Boolean).sort();

describe("stage 0 generators on a fixture store", () => {
  it("bypassed pay: an open wellbore completed below a formation it penetrated, which offsets produce", async () => {
    const r = await runStage0(spec(["bypassed_pay"]), { store });
    const c = r.candidates.find(x => x.id === "bypassed_pay|4215199001|Strawn")!;
    expect(c).toBeDefined();
    expect(c.formation).toBe("Strawn");
    expect(c.activity).toBe("recompletion");
    expect(c.hydrocarbonEvidence).toBe("test");
    expect(c.screeningBasis.join("\n")).toMatch(/Penetrated Strawn: filed top 5,400 ft/);
    expect(c.screeningBasis.join("\n")).toMatch(/none between its top \(5,400 ft\) and the next deeper filed top \(Ellenburger, 6,200 ft\)/);
    expect(c.screeningBasis.join("\n")).toMatch(/offset test in it recovered hydrocarbons .*25 bbl\/d oil/);
    expect(c.screeningBasis.join("\n")).toMatch(/Field FIELD X \(STRAWN\) \(99990001\)/);
    // The plugged well and the untested well are other types; the Ellenburger well has no producing offsets.
    expect(wells(r.candidates)).not.toContain("4215199002");
    expect(wells(r.candidates)).not.toContain("4215199005");
    expect(r.examined["never completed, no production in the formation within the radius"]).toBeGreaterThanOrEqual(1);
  });

  it("plugged redevelopment: the plugged wellbore, re-entry as the activity", async () => {
    const r = await runStage0(spec(["plugged_redevelopment"]), { store });
    expect(wells(r.candidates)).toEqual(["4215199002"]);
    expect(r.candidates[0].activity).toBe("reentry_plugged");
    expect(r.candidates[0].screeningBasis[0]).toMatch(/wellbore plugged \(TRRC Full Wellbore plugging record dated 2010-03-01\)/);
  });

  it("untested formation: a wellbore with tops and no completion filed", async () => {
    const r = await runStage0(spec(["untested_formation"]), { store });
    const c = r.candidates.find(x => x.id === "untested_formation|4215199003|Strawn")!;
    expect(c.screeningBasis.join("\n")).toMatch(/no completion is filed for this wellbore/);
  });

  it("reservoir extension: a penetration outside the producing cluster's outline, within the radius", async () => {
    const r = await runStage0(spec(["reservoir_extension"]), { store });
    expect(wells(r.candidates)).toEqual(["4215199004"]);
    expect(r.candidates[0].screeningBasis.at(-1)).toMatch(/Extension rule: outside the outline of 8 wells completed in Strawn/);
    // Without the extension type, the same well is bypassed pay with the extension noted.
    const b = await runStage0(spec(["bypassed_pay"]), { store });
    expect(b.candidates.find(x => x.id === "bypassed_pay|4215199004|Strawn")!.screeningBasis.at(-1)).toMatch(/Also outside the outline/);
  });

  it("infill: a location inside a producing cluster, farther than twice its spacing from every completion", async () => {
    const r = await runStage0(spec(["infill"]), { store });
    expect(r.candidates).toHaveLength(1);
    const c = r.candidates[0];
    expect(c.subject.kind).toBe("location");
    expect(c.formation).toBe("Canyon");
    expect(c.activity).toBe("new_vertical");
    expect(c.screeningBasis[1]).toMatch(/Gap: 0\.7\d* mi to the nearest completion in Canyon/);
  });

  it("secondary or tertiary recovery: large, mature fields, with CO2 criteria as the next test only", async () => {
    const r = await runStage0(spec(["secondary_tertiary_recovery"]), { store });
    expect(r.candidates.map(c => c.id)).toEqual(["secondary_tertiary_recovery|99990001"]);
    const b = r.candidates[0].screeningBasis.join("\n");
    expect(b).toMatch(/cumulative oil 5,000,000 bbl/);
    expect(b).toMatch(/Next test, not a pass/);
    expect(b).toMatch(/undetermined \(not held\)/);
  });

  it("marginal optimization: low report-year output per producing well, saying which wells it cannot name", async () => {
    const r = await runStage0(spec(["marginal_optimization"]), { store });
    expect(r.candidates.map(c => c.id)).toEqual(["marginal_optimization|99990001"]);
    expect(r.candidates[0].screeningBasis[1]).toMatch(/Field average 1\.4 bbl\/d per producing well/);
    expect(r.candidates[0].cautions[0]).toMatch(/does not identify which wells are marginal/);
  });

  it("residual oil zone: only fields the published study places, and it says coverage is limited", async () => {
    const fisher = await runStage0(spec(["residual_oil_zone"]), { store });
    expect(fisher.candidates).toHaveLength(0);
    expect(fisher.limitations.join(" ")).toMatch(/Gaines County only; the screen says nothing about residual oil zones elsewhere/);
    const gaines = await runStage0(spec(["residual_oil_zone"], { area: { kind: "county", counties: ["Gaines"] } }), { store });
    expect(gaines.candidates.map(c => c.id)).toEqual(["residual_oil_zone|46379500"]);
    expect(gaines.candidates[0].hydrocarbonEvidence).toBe("published");
    expect(gaines.examined["Gaines fields the ROZ study does not place"]).toBe(1);
  });

  it("a named formation limits the screen; a drawn circle limits the area", async () => {
    const strawn = await runStage0(spec(["bypassed_pay", "plugged_redevelopment", "untested_formation", "infill"], { formations: ["Canyon"] }), { store });
    expect(strawn.candidates.every(c => c.formation === "Canyon")).toBe(true);
    const circle = await runStage0(spec(["bypassed_pay", "plugged_redevelopment", "untested_formation"], { area: { kind: "circle", lat: 32.7, lng: -100.3, radiusMiles: 0.2 } }), { store });
    expect(wells(circle.candidates)).toEqual(["4215199001", "4215199002", "4215199003"]);
  });

  it("records the datasets it read and never exceeds the profiling ceiling", async () => {
    const r = await runStage0(spec(["bypassed_pay", "plugged_redevelopment", "untested_formation", "reservoir_extension", "infill"]), { store, ceiling: 2 });
    expect(r.candidates).toHaveLength(2);
    expect(r.beyondCeiling).toBeGreaterThan(0);
    expect(r.limitations.join(" ")).toMatch(/were not profiled \(ceiling 2\)/);
    // A filed test in the formation is profiled before completion-only evidence.
    expect(r.candidates.every(c => c.hydrocarbonEvidence === "test")).toBe(true);
    expect(r.datasets.map(d => d.name)).toContain("TRRC Full Wellbore (dbf900)");
  });
});

describe("stage 0 memory bound", () => {
  it("refuses an area holding more wells than one screen reads, saying how to narrow it", async () => {
    const { SCREEN } = await import("../stage0");
    const saved = SCREEN.maxWellsRead;
    (SCREEN as { maxWellsRead: number }).maxWellsRead = 5;
    try { await expect(runStage0(spec(["bypassed_pay"]), { store })).rejects.toThrow(/Narrow the area/); }
    finally { (SCREEN as { maxWellsRead: number }).maxWellsRead = saved; }
  });
});
