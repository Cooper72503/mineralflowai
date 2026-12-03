import { describe, expect, it } from "vitest";
import { describeArea, LIMITS, parseCampaignRequest } from "../parse";
import { COUNTIES } from "../vocab";

const polygon = { kind: "polygon" as const, ring: [[-100.6, 32.6], [-100.3, 32.6], [-100.3, 32.9], [-100.6, 32.9]] as [number, number][] };

describe("campaign request parser: the four example requests", () => {
  it("conventional oil opportunities in Fisher County → every type, Fisher County, oil, conventional", () => {
    const r = parseCampaignRequest("Find overlooked conventional oil opportunities in Fisher County.");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.spec.area).toEqual({ kind: "county", counties: ["FISHER"] });
    expect(r.spec.opportunityTypes).toHaveLength(8);
    expect(r.spec).toMatchObject({ hydrocarbon: "oil", conventional: true, formations: [], wellStatuses: [], notUnderstood: [] });
    expect(r.spec.limits).toEqual({ candidates: 25, deepInvestigations: 3, budgetUsd: 15 });
    expect(r.used.map(u => u.text)).toEqual(expect.arrayContaining(["Fisher County", "conventional", "oil", "overlooked", "opportunities"]));
  });

  it("plugged wells that penetrated productive formations never completed, with no area → asks for an area", () => {
    const r = parseCampaignRequest("Identify plugged wells that penetrated productive formations that were never completed.");
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toBe("needs_area");
    expect(r.message).toMatch(/Choose an area: a county, an RRC district, a TRRC field, or an area drawn on the map \(circle or polygon\)/);
    expect(r.draft).toMatchObject({ area: null, opportunityTypes: ["plugged_redevelopment"], wellStatuses: ["plugged"], notUnderstood: [] });
    // With a county named, the same request runs.
    const withArea = parseCampaignRequest("Identify plugged wells in Fisher County that penetrated productive formations that were never completed.");
    expect(withArea.ok && withArea.spec.area).toEqual({ kind: "county", counties: ["FISHER"] });
  });

  it("San Andres reservoirs with evidence supporting additional oil recovery → field-level, statewide", () => {
    const r = parseCampaignRequest("Find San Andres reservoirs with evidence supporting additional oil recovery.");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.spec).toMatchObject({ area: { kind: "statewide" }, formations: ["San Andres"], opportunityTypes: ["secondary_tertiary_recovery"], hydrocarbon: "oil", notUnderstood: [] });
    expect(r.notes.join(" ")).toMatch(/runs statewide/);
  });

  it("Devonian redevelopment within a drawn area → the polygon, Devonian, the three wellbore-reuse types", () => {
    const r = parseCampaignRequest("Identify Devonian redevelopment opportunities within this geographic area.", { mapArea: polygon });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.spec).toMatchObject({ area: polygon, formations: ["Devonian"], opportunityTypes: ["bypassed_pay", "untested_formation", "plugged_redevelopment"], notUnderstood: [] });
    // Without a drawn area the request says so and asks for one.
    const none = parseCampaignRequest("Identify Devonian redevelopment opportunities within this geographic area.");
    expect(none.ok).toBe(false);
    if (!none.ok) expect(none.message).toMatch(/refers to a drawn area, but none is drawn/);
    const circle = parseCampaignRequest("Identify Devonian redevelopment opportunities within this geographic area.", { mapArea: { kind: "circle", lat: 32.7, lng: -100.4, radiusMiles: 4 } });
    expect(circle.ok && circle.spec.area).toEqual({ kind: "circle", lat: 32.7, lng: -100.4, radiusMiles: 4 });
  });
});

describe("campaign request parser: vocabulary and limits", () => {
  it("returns the words it did not use, in order, never dropping them", () => {
    const r = parseCampaignRequest("Find overlooked oil opportunities in Fisher County near the windmill tank before 1995");
    expect(r.ok && r.spec.notUnderstood).toEqual(["near", "windmill", "tank", "before", "1995"]);
  });

  it("reads districts, several counties, quoted and named fields, and refuses a drawn area outside Texas", () => {
    const d = parseCampaignRequest("bypassed pay in RRC district 8A");
    expect(d.ok && d.spec.area).toEqual({ kind: "district", districts: ["8A"] });
    const c = parseCampaignRequest("Strawn bypassed pay in Fisher and Nolan counties");
    expect(c.ok && c.spec).toMatchObject({ area: { kind: "county", counties: ["FISHER", "NOLAN"] }, formations: ["Strawn"], opportunityTypes: ["bypassed_pay"] });
    const q = parseCampaignRequest("infill in \"FIELD X (CANYON SAND)\"");
    expect(q.ok && q.spec.area).toEqual({ kind: "field", fields: [{ name: "FIELD X (CANYON SAND)", number: null }] });
    const lookup = (n: string) => (n === "PARDUE" ? [{ name: "PARDUE (SWASTIKA)", number: "69098830" }, { name: "PARDUE (ELLENBURGER)", number: "69098332" }] : []);
    const f = parseCampaignRequest("reservoir extension in the Pardue field", { fieldLookup: lookup });
    expect(f.ok && f.spec.area).toEqual({ kind: "field", fields: [{ name: "PARDUE (SWASTIKA)", number: "69098830" }, { name: "PARDUE (ELLENBURGER)", number: "69098332" }] });
    const out = parseCampaignRequest("infill here", { mapArea: { kind: "circle", lat: 40, lng: -100, radiusMiles: 2 } });
    expect(out.ok).toBe(false);
  });

  it("bounds the limits: candidates ≤ 100, deep investigations ≤ 5, budget = investigations × $5", () => {
    const r = parseCampaignRequest("top 500 bypassed pay in Fisher County, investigate the top 9");
    expect(r.ok && r.spec.limits).toEqual({ candidates: LIMITS.candidates.max, deepInvestigations: 5, budgetUsd: 25 });
    const z = parseCampaignRequest("infill in Fisher County with no deep investigations, 10 candidates");
    expect(z.ok && z.spec.limits).toEqual({ candidates: 10, deepInvestigations: 0, budgetUsd: 0 });
    const ui = parseCampaignRequest("infill in Fisher County", { limits: { candidates: 40, deepInvestigations: 2 } });
    expect(ui.ok && ui.spec.limits).toEqual({ candidates: 40, deepInvestigations: 2, budgetUsd: 10 });
  });

  it("does not read ordinary lower-case words or basin names as formations", () => {
    const r = parseCampaignRequest("infill around the canyon bend in the Permian Basin in Fisher County");
    expect(r.ok && r.spec.formations).toEqual([]);
    expect(r.ok && r.spec.notUnderstood).toEqual(expect.arrayContaining(["canyon", "bend", "Permian", "Basin"]));
  });

  it("knows all 254 Texas counties and describes areas", () => {
    expect(COUNTIES).toHaveLength(254);
    expect(describeArea({ kind: "county", counties: ["FISHER"] })).toBe("Fisher County");
    const w = parseCampaignRequest("waterflood candidates in Deaf Smith County");
    expect(w.ok && w.spec.area).toEqual({ kind: "county", counties: ["DEAF SMITH"] });
  });
});
