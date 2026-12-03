import { describe, expect, it } from "vitest";
import type { FormationAtSubject, HydrocarbonIndication, Provenance, SubjectFormationProfile } from "../../contracts";
import type { Stage0Candidate } from "../stage0";
import { assess, compareCandidates, rankCandidates, runStage1, type CostModel, type ScreenedCandidate } from "../stage1";

const prov = (cls: Provenance["class"], ref = "x"): Provenance => ({ class: cls, sources: [{ dataset: "fixture", ref }] });
const unknown = (reason = "not held") => ({ value: null, reason });

/** A test cost model shaped like lib/engineering/development-cost.ts (one vertical reference at 9,000 ft). */
const cost: CostModel = {
  tier: { recompletion: "C1_recomplete_open_wellbore", workover: "C1_recomplete_open_wellbore", reentry_plugged: "C2_reenter_plugged_wellbore", new_vertical: "C3_new_vertical", new_horizontal: "C4_new_horizontal" },
  match: q => q.activity !== "new_vertical" ? [] : [{
    reference: { id: "ref-vertical", year: 2014, lowUsd: 2.5e6, highUsd: 2.5e6, citation: "Fixture cost study", page: "p. 1", well: { play: "fixture vertical" } },
    applicable: q.basin === "midland" && q.tvdFt !== null && Math.abs(q.tvdFt - 9000) / 9000 <= 0.3,
    reasons: q.basin === "midland" ? [] : ["the reference is for the midland basin"],
  }],
  range: ms => { const ok = ms.filter(m => m.applicable); return ok.length ? { lowUsd: ok[0].reference.lowUsd, highUsd: ok[0].reference.highUsd, years: [2014], ids: [ok[0].reference.id] } : null; },
};

const s0 = (over: Partial<Stage0Candidate> & Pick<Stage0Candidate, "id">): Stage0Candidate => ({
  subject: { kind: "well", api10: over.id.split("|")[1] ?? "4215199001" }, opportunityType: "bypassed_pay", formation: "Strawn", formationAsFiled: false,
  screeningBasis: ["Strawn is completed in 4 offset wells within 2 mi (nearest 42-151-90001 at 0.3 mi, by perforations)."], cautions: [], against: [],
  activity: "recompletion", hydrocarbonEvidence: "completion", wellbore: { plugged: false, tdFt: 6300, topFt: 5400, elevationFt: 2000, horizontal: false }, ...over,
});
const entry = (over: Partial<FormationAtSubject> = {}): FormationAtSubject => ({
  formation: "Strawn", penetration: { status: "penetrated", basis: "filed top", provenance: prov("measured") },
  topTvdFt: { value: 5400, provenance: prov("measured") }, baseTvdFt: unknown(), thicknessFt: unknown(), subseaTopFt: unknown(),
  completion: { status: "never_completed", intervals: [], provenance: null }, hydrocarbons: [], reservoirQuality: unknown("no log evaluated"),
  offsetProduction: unknown(), structure: unknown(), continuity: unknown(), depletion: unknown(), remainingPotential: unknown(), hypotheses: [], ...over,
});
const profileWith = (api10: string, f: FormationAtSubject[]): SubjectFormationProfile => ({ subject: { kind: "well", api10 }, wells: [], formations: f, gaps: [], builtAt: "2026-12-03", datasets: [] });
const logOn = (api10: string, distanceMiles: number | null): HydrocarbonIndication => ({ kind: "log_evaluation", where: { api10, distanceMiles }, detail: "porosity 12%, Sw 45% over 14 ft", provenance: prov("calculated", api10) });
const test = (api10: string, distanceMiles: number): HydrocarbonIndication => ({ kind: "potential_test", where: { api10, distanceMiles }, detail: "38 bbl/d oil", provenance: prov("measured", api10) });
const opts = { cost, radiusMiles: 2 };

describe("stage 1 rock-first assessment", () => {
  it("R1 measured on the subject plus hydrocarbon evidence and nothing against it: supported opportunity", () => {
    const c = s0({ id: "bypassed_pay|4215199001|Strawn" });
    const a = assess(c, profileWith("4215199001", [entry({ hydrocarbons: [logOn("4215199001", 0), test("4215190001", 0.3)] })]), null, opts);
    expect(a.classification).toBe("supported_opportunity");
    expect(a.assessment!.rock.tier).toBe("R1_measured_subject");
    expect(a.assessment!.cost.tier).toBe("C1_recomplete_open_wellbore");
    expect(a.assessment!.cost.estimateUsd).toEqual({ value: null, reason: "Tier only: no published cost reference for this activity is held." });
    expect(a.assessment!.economics.status).toBe("not_assessable");
    expect(a.evidenceClasses).toEqual(["measured", "calculated"]);
  });

  it("R2 on offsets within the radius only; offsets beyond it do not count", () => {
    const c = s0({ id: "bypassed_pay|4215199001|Strawn" });
    expect(assess(c, profileWith("4215199001", [entry({ hydrocarbons: [logOn("4215190002", 1.2)] })]), null, opts).assessment!.rock.tier).toBe("R2_measured_offsets");
    const far = assess(c, profileWith("4215199001", [entry({ hydrocarbons: [logOn("4215190002", 4.5)] })]), null, opts);
    expect(far.assessment!.rock.tier).toBe("R3_hydrocarbons_no_rock");
    expect(far.classification).toBe("research_lead");
  });

  it("hydrocarbons without measured rock is a research lead; no evidence at all is rejected", () => {
    const lead = assess(s0({ id: "bypassed_pay|4215199001|Strawn" }), null, null, opts);
    expect(lead.assessment!.rock.tier).toBe("R3_hydrocarbons_no_rock");
    expect(lead.classification).toBe("research_lead");
    expect(lead.evidenceClasses).toEqual(["offset_analog"]);
    const none = assess(s0({ id: "bypassed_pay|4215199001|Strawn", hydrocarbonEvidence: null }), null, null, opts);
    expect(none.assessment!.rock.tier).toBe("R5_none");
    expect(none.classification).toBe("rejected");
  });

  it("anything found against it rejects, even with measured rock", () => {
    const c = s0({ id: "bypassed_pay|4215199001|Strawn" });
    const completed = assess(c, profileWith("4215199001", [entry({ hydrocarbons: [logOn("4215199001", 0)], completion: { status: "completed", intervals: [{ fromFt: 5410, toFt: 5430, result: null }], provenance: prov("measured") } })]), null, opts);
    expect(completed.classification).toBe("rejected");
    expect(completed.reasons[0]).toMatch(/already completed in Strawn \(5410–5430 ft\)/);
    const disposal = assess(s0({ id: "bypassed_pay|4215199001|Strawn", against: ["A filing lists Strawn with a disposal remark."] }), profileWith("4215199001", [entry({ hydrocarbons: [logOn("4215199001", 0), test("x", 0.2)] })]), null, opts);
    expect(disposal.classification).toBe("rejected");
    const short = assess(c, profileWith("4215199001", [entry({ penetration: { status: "not_reached", basis: "total depth 5,000 ft above the mapped top", provenance: prov("calculated") } })]), null, opts);
    expect(short.classification).toBe("rejected");
  });

  it("dollars only from an applicable cited reference; basin only from evidence", () => {
    const infill = s0({ id: "infill|32.7,-100.3|Strawn", subject: { kind: "location", lat: 32.7, lng: -100.3, radiusMiles: 0.5 }, opportunityType: "infill", activity: "new_vertical", wellbore: undefined });
    const deep = profileWith("x", [entry({ topTvdFt: { value: 8800, provenance: prov("measured") } })]);
    const other = assess(infill, deep, null, opts);
    expect(other.assessment!.cost.tier).toBe("C3_new_vertical");
    expect(other.assessment!.cost.estimateUsd.value).toBeNull();
    expect(other.assessment!.cost.basis).toMatch(/Sub-basin not established from evidence/);
    const midland = assess(infill, deep, null, { ...opts, basinOf: () => ({ basin: "midland", basis: "Midland Basin from the regional map at the subject." }) });
    expect(midland.assessment!.cost.estimateUsd).toMatchObject({ value: { low: 2.5e6, high: 2.5e6 }, provenance: { class: "published_regional" } });
    expect(assess(infill, deep, null, { radiusMiles: 2, cost: null }).assessment!.cost.tier).toBe("C_unknown");
  });
});

describe("lexicographic ranking", () => {
  /** Same candidate shape at different distances and ages: the distance and age live only in the basis text. */
  const make = (id: string, rockOnSubject: boolean, distanceMiles: number, year: number, activity: Stage0Candidate["activity"] = "recompletion"): ScreenedCandidate => {
    const api = id.split("|")[1];
    const c = s0({ id, activity, screeningBasis: [`Drilled ${year}.`, `Strawn is completed in 3 offset wells within 2 mi (nearest at ${distanceMiles} mi).`] });
    return assess(c, profileWith(api, [entry({ hydrocarbons: rockOnSubject ? [logOn(api, 0), test("o", distanceMiles)] : [test("o", distanceMiles)] })]), null, opts);
  };

  it("proximity and age cannot move a candidate across rock tiers", () => {
    const far_old_r1 = make("bypassed_pay|4215100001|Strawn", true, 1.9, 1952);
    const near_new_r3 = make("bypassed_pay|4215100002|Strawn", false, 0.05, 2024);
    expect(far_old_r1.assessment!.rock.tier).toBe("R1_measured_subject");
    expect(near_new_r3.assessment!.rock.tier).toBe("R3_hydrocarbons_no_rock");
    for (const order of [[far_old_r1, near_new_r3], [near_new_r3, far_old_r1]]) expect(rankCandidates(order).map(c => c.id)).toEqual([far_old_r1.id, near_new_r3.id]);
    // Swapping distances and ages between them changes nothing.
    const a = make("bypassed_pay|4215100001|Strawn", true, 0.05, 2024), b = make("bypassed_pay|4215100002|Strawn", false, 1.9, 1952);
    expect(rankCandidates([b, a]).map(c => c.id)).toEqual([a.id, b.id]);
  });

  it("within a rock tier, cost decides; distance does not", () => {
    const reentry = make("plugged_redevelopment|4215100003|Strawn", true, 0.05, 2024, "reentry_plugged");
    const recomplete = make("bypassed_pay|4215100004|Strawn", true, 1.9, 1940, "recompletion");
    expect(rankCandidates([reentry, recomplete]).map(c => c.id)).toEqual([recomplete.id, reentry.id]);
    // Equal on every key: a fixed order of the identifiers breaks the tie, never distance or age.
    const x = make("bypassed_pay|4215100005|Strawn", true, 0.05, 2024), y = make("bypassed_pay|4215100006|Strawn", true, 1.9, 1940);
    const x2 = make("bypassed_pay|4215100005|Strawn", true, 1.9, 1940), y2 = make("bypassed_pay|4215100006|Strawn", true, 0.05, 2024);
    expect(compareCandidates(x, y)).not.toBe(0);
    expect(Math.sign(compareCandidates(x2, y2))).toBe(Math.sign(compareCandidates(x, y)));
  });

  it("class precedes rock: a rejected R1 ranks below a research lead", () => {
    const rejected = assess(s0({ id: "bypassed_pay|4215100007|Strawn", against: ["disposal remark"] }), profileWith("4215100007", [entry({ hydrocarbons: [logOn("4215100007", 0)] })]), null, opts);
    const lead = assess(s0({ id: "bypassed_pay|4215100008|Strawn" }), null, null, opts);
    expect(rankCandidates([rejected, lead]).map(c => c.classification)).toEqual(["research_lead", "rejected"]);
  });
});

describe("runStage1", () => {
  it("profiles each subject once, records failures, and ranks", async () => {
    const calls: string[] = [];
    const profile = async (s: { kind: string; api10?: string }) => {
      calls.push(s.api10 ?? "");
      if (s.api10 === "4215100009") throw new Error("store unavailable");
      return profileWith(s.api10!, [entry({ hydrocarbons: [logOn(s.api10!, 0)] })]);
    };
    const r = await runStage1({ radiusMiles: 2, candidates: [
      s0({ id: "bypassed_pay|4215100010|Strawn" }), s0({ id: "bypassed_pay|4215100010|Canyon", formation: "Canyon" }), s0({ id: "bypassed_pay|4215100009|Strawn" }),
    ] }, { profile: profile as never, cost });
    expect(calls.sort()).toEqual(["4215100009", "4215100010"]);
    expect(r.profiles).toEqual({ built: 1, failed: 1, notWired: false });
    expect(r.candidates.map(c => c.rank)).toEqual([1, 2, 3]);
    expect(r.candidates[0].id).toBe("bypassed_pay|4215100010|Strawn");
    expect(r.candidates[0].assessment!.upside.notes[0]).toMatch(/Also screened on this subject: Canyon/);
    expect(r.candidates.find(c => c.id.includes("4215100009"))!.reasons.join(" ")).toMatch(/could not be built: store unavailable/);
    const unwired = await runStage1({ radiusMiles: 2, candidates: [s0({ id: "bypassed_pay|4215100010|Strawn" })] }, { profile: null, cost: null });
    expect(unwired.limitations.join(" ")).toMatch(/not wired/);
  });
});
