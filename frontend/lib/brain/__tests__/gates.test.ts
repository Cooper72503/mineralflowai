import { describe, expect, it } from "vitest";
import { Ledger, type Claim } from "../ledger";
import { assessmentProblems, competingInterpretationProblems, componentsOf, feasibleStepsRemaining, recommendationProblems, reservesProblems, type ClaimV2 } from "../gates";
import { runTool, type BrainAdapters, type ToolContext } from "../tools";
import { auditMarkdown } from "../audit";

const ctxOf = (over: Partial<ToolContext> = {}): ToolContext => ({
  ledger: new Ledger(() => "2026-11-30T00:00:00Z"),
  adapters: { wellIndex: async () => [], surveyCell: async () => null, completions: async () => ({ api10: "", status: "none_on_file", detail: "", filings: [] }), leaseProduction: async () => null, usgsIndex: async () => null, trrcLogIndex: async () => new Map(), begAllowed: false } as BrainAdapters,
  question: "Is the well worth pursuing?", wells: new Map(), cache: {}, ...over,
});
const w2 = (L: Ledger, api10 = "4216500002", over: Record<string, unknown> = {}) => L.addEvidence({ tool: "get_completion_records", kind: "record", units: { "formationTops[].tvdFt": "ft", "potentialTest.oilBopd": "bbl/day" }, summary: "W-2", source: { label: "W-2" }, scope: { level: "well", subject: api10 },
  data: { api10, formationTops: [{ formation: "SAN ANDRES", tvdFt: 4992 }], perforations: [{ fromFt: 5000, toFt: 5100 }], potentialTest: { oilBopd: 40, waterBwpd: 200, gasMcfd: null }, ...over } });
const claim = (over: Partial<ClaimV2>): ClaimV2 => ({ statement: "", basis: "reported", scope: "well", quantities: [], evidence: [], reasoning: "", standing: "established", ...over });

describe("no reserves language", () => {
  it("refuses reserves categories and any use of 'reserves' in the finding and claims", () => {
    const p = reservesProblems([
      { label: "The finding sentence", text: "The lease holds 1.2 million bbl of proved undeveloped reserves.", strict: true },
      { label: "Claim 1", text: "Remaining reserves are about 300,000 bbl.", strict: true },
      { label: "Claim 2", text: "The offset is a PUD location with 2P upside.", strict: true },
    ]).join(" ");
    expect(p).toMatch(/The finding sentence uses "proved undeveloped reserves"/);
    expect(p).toMatch(/Claim 1 uses "reserves"/);
    expect(p).toMatch(/Claim 2 uses "PUD", "2P"/);
    expect(p).toMatch(/in place, technically recoverable, historical, screening or forecast/);
  });
  it("allows a negated use, a reserve pit, and plain 'reserves' outside the claims, but never a reserves category", () => {
    expect(reservesProblems([
      { label: "Claim 1", text: "The decline forecast is a technical volume, not reserves.", strict: true },
      { label: "Claim 2", text: "Reserves were not estimated; the record shows a reserve pit.", strict: true },
      { label: "Limitation 1", text: "A reserves evaluation by a qualified evaluator is outside this investigation.", strict: false },
    ])).toEqual([]);
    expect(reservesProblems([{ label: "Next step 1", text: "Book the interval as probable reserves.", strict: false }]).join(" ")).toMatch(/Next step 1 uses "probable reserves"/);
  });
  it("refuses a number bound to a field named as reserves", () => {
    const c: Claim = { statement: "The decline leaves 52,000 bbl.", basis: "calculated", scope: "lease", quantities: [{ value: 52000, unit: "bbl", evidence: "E1", path: "forecast.remainingReserves" }], evidence: ["E1"], reasoning: "" };
    expect(reservesProblems([], [c]).join(" ")).toMatch(/binds 52000 from "forecast\.remainingReserves".*forecast\.forecastRemaining/);
  });
});

describe("assessment components", () => {
  const all = (status: string, evidence: string[] = [], note = "Outside the question; nothing was sought for it.") => ["geology", "completions", "hydrocarbon_evidence", "rock_quality", "volumes", "recovery", "development_economics"].map(component => ({ component, status, evidence, note }));
  it("recognises what each kind of evidence can complete, including the shared contract shapes", () => {
    const L = new Ledger();
    const rec = w2(L);
    const petro = L.addEvidence({ tool: "evaluate_log_interval", kind: "calculated", units: {}, summary: "log", source: { label: "x" }, scope: { level: "well", subject: "a" }, data: { interval: { topFt: 1, baseFt: 2 }, porosity: { mean: 0.1, p50: 0.1 }, waterSaturation: { mean: 0.4 }, netPay: { netFt: 12 }, hydrocarbonIntervals: [] } });
    const eng = (group: string, status: string) => L.addEvidence({ tool: "some_engineering_tool", kind: "calculated", units: {}, summary: group, source: { label: "x" }, scope: { level: "lease", subject: "a" }, data: { group, title: group, subject: "a", calc: { status }, assumptions: [], applicability: [], classification: "screening" } });
    const hist = L.addEvidence({ tool: "historical_wellbore", kind: "record", units: {}, summary: "h", source: { label: "x" }, scope: { level: "well", subject: "a" }, data: { api10: "4216500002", formations: [{ name: "SAN ANDRES", depthFt: 4990 }], completions: [{ perforations: [], potential: { oilBopd: 30, gasMcfd: null, waterBwpd: 1 } }] } });
    const fieldProd = L.addEvidence({ tool: "field_production", kind: "record", units: {}, summary: "f", source: { label: "x" }, scope: { level: "field", subject: "a" }, data: { fieldNo: "1", fieldName: "F", cumulativeOilBbl: 1e6, annual: [] } });
    const index = L.addEvidence({ tool: "find_scanned_logs", kind: "index", units: {}, summary: "logs", source: { label: "x" }, scope: { level: "wells", subject: "a" }, data: { logs: [] } });
    expect(componentsOf(rec).sort()).toEqual(["completions", "geology", "hydrocarbon_evidence"]);
    expect(componentsOf(petro).sort()).toEqual(["hydrocarbon_evidence", "rock_quality"]);
    expect(componentsOf(eng("volumetrics", "calculated"))).toEqual(["volumes"]);
    expect(componentsOf(eng("volumetrics", "stopped"))).toEqual([]);   // a stopped calculation completes nothing
    expect(componentsOf(eng("forecast", "calculated"))).toEqual(["recovery"]);
    expect(componentsOf(eng("economics", "calculated"))).toEqual(["development_economics"]);
    expect(componentsOf(hist).sort()).toEqual(["completions", "geology", "hydrocarbon_evidence"]);
    expect(componentsOf(fieldProd)).toEqual(["hydrocarbon_evidence"]);
    expect(componentsOf(index)).toEqual([]);
  });
  it("requires every component once, completed ones backed by evidence of that kind, and notes for partial and not assessed", () => {
    const L = new Ledger(); const rec = w2(L);
    const rows = all("not_assessed");
    rows[0] = { component: "geology", status: "completed", evidence: [rec.id], note: "" };
    rows[3] = { component: "rock_quality", status: "completed", evidence: [rec.id], note: "" };   // a filing is not rock-quality evidence
    rows[4] = { component: "volumes", status: "partial", evidence: [], note: "short" };
    rows[5] = { component: "recovery", status: "not_assessed", evidence: [], note: "no" };
    const { problems, assessment } = assessmentProblems([...rows.slice(0, 6), { component: "reserves", status: "completed", evidence: [], note: "" }], [], "f", L);
    const p = problems.join(" ");
    expect(assessment).toBeNull();
    expect(p).toMatch(/"reserves" is not one of/);
    expect(p).toMatch(/does not state development_economics/);
    expect(p).toMatch(/rock_quality is marked completed, but none of E1 is evidence that completes it \(a log evaluation/);
    expect(p).toMatch(/volumes is partial: cite the evidence/);
    expect(p).toMatch(/volumes is partial: the note must say what is missing/);
    expect(p).toMatch(/recovery is not_assessed: the note must say why/);
    expect(p).not.toMatch(/geology is marked completed/);
  });
  it("refuses a claim resting on evidence of a component the finding says it did not assess", () => {
    const L = new Ledger();
    const v = L.addEvidence({ tool: "oil_in_place", kind: "calculated", units: { "value.central": "stb" }, summary: "OIP", source: { label: "engine" }, scope: { level: "lease", subject: "x" }, data: { status: "calculated", value: { central: 1000 } } });
    const p = assessmentProblems(all("not_assessed"), [claim({ statement: "Oil in place is about 1,000 stb.", evidence: [v.id] })], "f", L).problems.join(" ");
    expect(p).toMatch(/Claim 1 rests on E1, volumes evidence, but the assessment marks volumes not_assessed/);
  });
  it("marks anything short of every component completed as partial, and refuses calling it complete", () => {
    const L = new Ledger(); const rec = w2(L);
    const rows = all("not_assessed"); rows[0] = { component: "geology", status: "completed", evidence: [rec.id], note: "Filed tops." };
    const ok = assessmentProblems(rows, [], "The San Andres top is filed in the subject well.", L);
    expect(ok.problems).toEqual([]);
    expect(ok.assessment!.coverage).toBe("partial");
    expect(ok.assessment!.components).toHaveLength(7);
    expect(assessmentProblems(rows, [], "This complete reservoir assessment finds the well is worth pursuing.", L).problems.join(" ")).toMatch(/partial assessment \(completions, hydrocarbon_evidence.*calls it complete reservoir assessment/);
  });
  it("calls an assessment complete only when every component was completed with its evidence", () => {
    const L = new Ledger(); const rec = w2(L);
    const petro = L.addEvidence({ tool: "evaluate_log_interval", kind: "calculated", units: {}, summary: "log", source: { label: "x" }, scope: { level: "well", subject: "a" }, data: { interval: {}, porosity: { p50: 0.1 }, netPay: null } });
    const eng = (group: string) => L.addEvidence({ tool: "eng", kind: "calculated", units: {}, summary: group, source: { label: "x" }, scope: { level: "lease", subject: "a" }, data: { group, calc: { status: "calculated" } } }).id;
    const rows = [{ component: "geology", ev: rec.id }, { component: "completions", ev: rec.id }, { component: "hydrocarbon_evidence", ev: rec.id }, { component: "rock_quality", ev: petro.id }, { component: "volumes", ev: eng("volumetrics") }, { component: "recovery", ev: eng("recovery") }, { component: "development_economics", ev: eng("economics") }]
      .map(r => ({ component: r.component, status: "completed", evidence: [r.ev], note: "" }));
    const r = assessmentProblems(rows, [], "f", L);
    expect(r.problems).toEqual([]);
    expect(r.assessment!.coverage).toBe("complete");
  });
});

describe("competing interpretations before pursue or reject", () => {
  const established = claim({ statement: "The offsets produce from the San Andres.", evidence: ["E1"] });
  it("needs two recorded hypotheses, each supported, refuted or explicitly unresolved", () => {
    const ctx = ctxOf({ request: { kind: "well", api10: "4216500002" } });
    w2(ctx.ledger);
    const rec = (r: string) => recommendationProblems({ recommendation: r as "pursue", reasoning: "Offsets produce from an interval this well penetrated and never completed.", claims: [1] }, [established], ctx).join(" ");
    expect(rec("pursue")).toMatch(/needs at least two competing interpretations of the evidence, recorded with record_hypothesis \(0 recorded\)/);
    ctx.ledger.hypothesis("The uncompleted San Andres holds oil updip of the water contact.", "Offset tests and structure");
    ctx.ledger.hypothesis("The San Andres here is below the oil-water contact and wet.", "Offset water cuts versus structure");
    expect(rec("reject")).toMatch(/H1, H2 are untested/);
    ctx.ledger.log({ type: "hypothesis_update", id: "H1", status: "supported", evidence: ["E1"], reason: "Offsets test oil." });
    expect(rec("pursue")).toMatch(/H2 is untested/);
    ctx.ledger.log({ type: "hypothesis_update", id: "H2", status: "unresolved", evidence: ["E1"], reason: "No log over the interval." });
    expect(rec("pursue")).toBe("");
    expect(competingInterpretationProblems(ctx.ledger, "pursue")).toEqual([]);
    // investigate_further and not_applicable do not need them
    expect(recommendationProblems({ recommendation: "investigate_further", reasoning: "x".repeat(50), nextSteps: ["Obtain logs"] }, [], ctxOf({ request: { kind: "well", api10: "4216500002" } }))).toEqual([]);
  });
});

describe("record_gap carries a targeted data request", () => {
  const base = { missing: "Porosity of the San Andres at the subject", why_needed: "Rock quality", tools_tried: ["find_scanned_logs"], alternatives_tried: "Offsets", effect_on_conclusion: "Rock quality stays unknown" };
  it("refuses a gap without a specific request, and records one with it", async () => {
    const ctx = ctxOf();
    ctx.ledger.log({ type: "tool_call", tool: "find_scanned_logs", input: {} });
    const missing = await runTool("record_gap", base, ctx);
    expect(missing.isError && missing.content).toMatch(/data_request is required/);
    const vague = await runTool("record_gap", { ...base, data_request: { item: "logs", from: "unknown", why: "needed", would_change: "maybe" } }, ctx);
    expect(vague.content).toMatch(/item must name the specific record[\s\S]*from must say who holds it[\s\S]*why must say[\s\S]*would_change must say/);
    const request = { item: "Digital density and resistivity logs of 42-165-00002, 4,900–5,200 ft", from: "The operator, or a commercial log library", why: "Porosity and water saturation of the uncompleted interval", would_change: "Pay with oil saturation would support pursue; wet rock would support reject." };
    const ok = await runTool("record_gap", { ...base, data_request: request }, ctx);
    expect(ok.isError).toBeFalsy();
    expect(ctx.ledger.dataRequests).toEqual([{ item: request.item, from: request.from, why: request.why, wouldChange: request.would_change }]);
  });
});

describe("conclude applies the new gates and records the assessment and data requests", () => {
  it("rejects reserves language and a missing assessment, then accepts a partial assessment and keeps the data requests", async () => {
    const ctx = ctxOf({ question: "What is the San Andres top at the well?", turn: 40, maxTurns: 40 });
    const rec = w2(ctx.ledger);
    ctx.ledger.log({ type: "tool_call", tool: "find_scanned_logs", input: {} });
    await runTool("assess_evidence", { evidence: rec.id, relevance: "high", reliability: "medium", reason: "Operator-filed W-2." }, ctx);
    await runTool("record_gap", { missing: "Logs", why_needed: "Rock quality", tools_tried: ["find_scanned_logs"], alternatives_tried: "Offsets", effect_on_conclusion: "No rock quality",
      data_request: { item: "Digital logs of 42-165-00002 over the San Andres", from: "The operator", why: "Porosity and saturation", would_change: "Would establish whether the interval is pay." } }, ctx);
    const c = { statement: "The San Andres top is filed at 4,992 ft in the well.", basis: "reported", scope: "well", standing: "established", hypothesis: "", quantities: [{ value: 4992, unit: "ft", evidence: rec.id, path: "formationTops[0].tvdFt" }], evidence: [rec.id], reasoning: "" };
    const base = { claims: [c], uncertainty: "Operator pick.", limitations: [], further_research: [], recommendation: "not_applicable", recommendation_reasoning: "A research question about one depth; no prospect is at issue.", recommendation_claims: [], next_steps: [] };
    const rows = ["geology", "completions", "hydrocarbon_evidence", "rock_quality", "volumes", "recovery", "development_economics"].map(component => component === "geology"
      ? { component, status: "completed", evidence: [rec.id], note: "Filed top." } : { component, status: "not_assessed", evidence: [], note: "Outside this depth question; not pursued." });
    const bad = await runTool("conclude", { ...base, finding: "The San Andres at 4,992 ft holds proved reserves.", assessment: rows.slice(0, 3) }, ctx);
    expect(bad.isError).toBe(true);
    expect(bad.content).toMatch(/The finding sentence uses \\"proved reserves\\"/);
    expect(bad.content).toMatch(/does not state rock_quality, volumes, recovery, development_economics/);
    const good = await runTool("conclude", { ...base, finding: "The San Andres top is filed at 4,992 ft in the well.", assessment: rows }, ctx);
    expect(good.isError).toBeFalsy();
    const f = ctx.ledger.finding!;
    expect(f.assessment!.coverage).toBe("partial");
    expect(f.assessment!.components.find(x => x.component === "geology")!.status).toBe("completed");
    expect(f.dataRequests).toEqual([{ item: "Digital logs of 42-165-00002 over the San Andres", from: "The operator", why: "Porosity and saturation", wouldChange: "Would establish whether the interval is pay." }]);
    const md = auditMarkdown({ status: "concluded", ledger: ctx.ledger, model: "scripted/test", turns: 1, conversation: [], usage: { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 } });
    expect(md).toMatch(/### Assessment coverage: partial assessment[\s\S]*\| Geology: formations penetrated, tops, structure \| completed \| \[E1\] \| Filed top\. \|[\s\S]*\| Reservoir rock quality: logs, core, published calibrations \| not assessed \| — \|/);
    expect(md).toMatch(/## Data requests[\s\S]*\| Digital logs of 42-165-00002 over the San Andres \| The operator \| Porosity and saturation \| Would establish whether the interval is pay\. \|/);
  });
});

describe("feasible steps for the newer capabilities appear only where they apply", () => {
  it("asks for the attached logs to be evaluated only when logs are attached", () => {
    const without = ctxOf({ request: { kind: "well", api10: "4216500002" } });
    expect(feasibleStepsRemaining(without).map(s => s.id)).not.toContain("evaluate_logs");
    const withLogs = ctxOf({ request: { kind: "well", api10: "4216500002", logs: [{ sha256: "a".repeat(64), name: "x.las", path: "u/x.las", bytes: 1 }] } });
    const step = feasibleStepsRemaining(withLogs).find(s => s.id === "evaluate_logs");
    expect(step?.text).toMatch(/attached 1 digital log[\s\S]*evaluate_log_interval/);
    withLogs.ledger.log({ type: "tool_call", tool: "evaluate_log_interval", input: {} });
    expect(feasibleStepsRemaining(withLogs).map(s => s.id)).not.toContain("evaluate_logs");
  });
  it("asks for volumes only once net pay is evaluated, and for a decline only with a production history", () => {
    const ctx = ctxOf({ request: { kind: "field", field: "F", county: "GAINES" } });
    expect(feasibleStepsRemaining(ctx).map(s => s.id)).not.toEqual(expect.arrayContaining(["volumes"]));
    expect(feasibleStepsRemaining(ctx).map(s => s.id)).not.toContain("production_decline");
    ctx.ledger.addEvidence({ tool: "evaluate_log_interval", kind: "calculated", units: {}, summary: "log", source: { label: "x" }, scope: { level: "well", subject: "a" }, data: { interval: {}, porosity: { p50: 0.1 }, netPay: { netFt: 20 } } });
    ctx.ledger.addEvidence({ tool: "get_lease_production", kind: "record", units: {}, summary: "p", source: { label: "x" }, scope: { level: "lease", subject: "8A-1" }, data: { reportedMonths: 6 } });
    const ids = feasibleStepsRemaining(ctx).map(s => s.id);
    expect(ids).toContain("volumes");
    expect(ids).not.toContain("production_decline");   // six months is not a history
    ctx.ledger.addEvidence({ tool: "get_lease_production", kind: "record", units: {}, summary: "p", source: { label: "x" }, scope: { level: "lease", subject: "8A-2" }, data: { reportedMonths: 120 } });
    expect(feasibleStepsRemaining(ctx).map(s => s.id)).toContain("production_decline");
    ctx.ledger.log({ type: "tool_call", tool: "oil_in_place", input: {} });
    ctx.ledger.log({ type: "tool_call", tool: "fit_production_decline", input: {} });
    expect(feasibleStepsRemaining(ctx).map(s => s.id)).not.toEqual(expect.arrayContaining(["volumes"]));
    expect(feasibleStepsRemaining(ctx).map(s => s.id)).not.toContain("production_decline");
  });
  it("treats API, lease and location requests as subjects with their own first steps", () => {
    const api = feasibleStepsRemaining(ctxOf({ request: { kind: "api", api10: "4216500002", objective: "o".repeat(20) } })).map(s => s.id);
    expect(api).toEqual(expect.arrayContaining(["subject_lookup", "subject_filings", "offsets"]));
    expect(api).not.toContain("field_edges");
    const lease = ctxOf({ request: { kind: "lease", district: "8A", lease: "60509", leaseType: "oil", objective: "o".repeat(20) } });
    expect(feasibleStepsRemaining(lease).find(s => s.id === "lease_production")?.text).toMatch(/lease 8A-60509/);
    lease.ledger.log({ type: "tool_call", tool: "get_lease_production", input: { district: "8A", lease: "60509" } });
    expect(feasibleStepsRemaining(lease).map(s => s.id)).not.toContain("lease_production");
    expect(feasibleStepsRemaining(ctxOf({ request: { kind: "location", lat: 32.7, lng: -102.6, radiusMiles: 1, objective: "o".repeat(20) } })).map(s => s.id)).toContain("regional_at_location");
    expect(recommendationProblems({ recommendation: "not_applicable", reasoning: "x".repeat(50) }, [], ctxOf({ request: { kind: "location", lat: 32.7, lng: -102.6, radiusMiles: 1, objective: "o".repeat(20) } })).join(" ")).toMatch(/recommend pursue, investigate_further or reject/);
  });
  it("does not ask for bulk history, digitizing or economics when those capabilities are not available", () => {
    const ctx = ctxOf({ request: { kind: "well", api10: "4216500002" } });
    ctx.ledger.addEvidence({ tool: "find_scanned_logs", kind: "index", units: {}, summary: "s", source: { label: "x" }, scope: { level: "wells", subject: "a" }, data: { logs: [{ nearestMiles: 0.05, coversInterval: true }] } });
    const ids = feasibleStepsRemaining(ctx).map(s => s.id);
    expect(ids).not.toContain("bulk_history");          // no bulk store mounted
    expect(ids).not.toContain("digitize_scanned_log");  // no scanned-log retrieval configured
    expect(ids).not.toContain("economics");             // no forecast
  });
});
