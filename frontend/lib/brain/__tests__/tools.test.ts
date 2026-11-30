import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { categorize, parseFieldSearch, parseWellboreTable, wellboreResultCount, type GisWell } from "../../geology/discovery/trrc-wells";
import { Ledger, statedNumbers } from "../ledger";
import { feasibleStepsRemaining, qualitativeProblems, recommendationProblems, type ClaimV2 } from "../gates";
import { runTool, type BrainAdapters, type ToolContext } from "../tools";
import { fPValue, spearman } from "../tools-analysis";
import type { WellSources } from "../tool-kit";
import { normalizeApi, questionFor } from "../requests";
import { _resetLogCache } from "../tools-petro";

const fixture = (f: string) => readFileSync(path.join(__dirname, "../../geology/discovery/__tests__/fixtures", f), "utf8");

describe("statewide TRRC well sources", () => {
  it("reads the Wellbore Query grid without lease names, and the field search answer", () => {
    const html = fixture("ewa-wellbore-165-00002.html");
    const rows = parseWellboreTable(html);
    expect(wellboreResultCount(html)).toBe(5);
    expect(rows).toHaveLength(5);
    expect(rows[0]).toEqual({ api10: "4216500002", district: "8A", leaseNumber: "60717", wellNumber: "46W", field: "SEMINOLE, EAST (SAN ANDRES)", operator: 'BLOCK "T" PETROLEUM, INC.', county: "GAINES", onSchedule: true, apiDepthFt: 5556 });
    expect(JSON.stringify(rows)).not.toMatch(/UNIT"/); // lease names are dropped
    expect(parseFieldSearch('<rrcResponse type="queryContent"> <FieldVO FldNm_OgFld="TEX-MEX, SE. (WICHITA ALBANY)" FldNmbr_OgFld="89010700"/> </rrcResponse>')).toEqual([{ name: "TEX-MEX, SE. (WICHITA ALBANY)", number: "89010700" }]);
  });
  it("maps TRRC map symbols to categories", () => {
    expect(["Oil Well", "Dry Hole", "Plugged Oil Well", "Plugged Oil / Gas Well", "Injection / Disposal from Oil", "Permitted Location", "Shut-In Oil", "Gas Well", "Canceled / Abandoned Location"].map(categorize))
      .toEqual(["oil", "dry", "plugged_oil", "plugged_oil_gas", "injection", "location_only", "shut_in", "gas", "location_only"]);
  });
  it("normalizes API input and builds the product's questions", () => {
    expect(["42-165-00002", "4216500002", "165-00002", "16500002"].map(normalizeApi)).toEqual(Array(4).fill("4216500002"));
    expect(normalizeApi("12345")).toBeNull();
    const q = questionFor({ kind: "prospect", api10: "4216500002", finderRunId: "r", screening: { field: "SEMINOLE, EAST (SAN ANDRES)", score: 65 } });
    expect(q).toMatch(/API 42-165-00002[\s\S]*bypassed pay[\s\S]*pursue, investigate further, or reject[\s\S]*context to verify, not evidence/);
  });
  it("does not treat an API number or field number as a stated quantity", () => {
    expect(statedNumbers("In well 4216538158 (field 89010700) the top is at 7,386 ft").filter(n => !n.exempt).map(n => n.value)).toEqual([7386]);
  });
});

// ─── a synthetic field for the calculation tools ──────────────────────────
const LAT = 31.9, LNG = -102.3, MI_LAT = 364_000 / 5280, MI_LNG = MI_LAT * Math.cos((LAT * Math.PI) / 180);
const at = (xMi: number, yMi: number) => ({ lat: LAT + yMi / MI_LAT, lng: LNG + xMi / MI_LNG });
type Spec = { api10: string; x: number; y: number; elev: number; datum: string; tops: [string, number][]; perfs?: [number, number][]; test?: { oil: number; water: number; date?: string } ; td?: number };

function ctxWith(specs: Spec[], sources?: Partial<WellSources>): ToolContext {
  const ledger = new Ledger(() => "2026-11-27T00:00:00Z");
  const ctx: ToolContext = { ledger, adapters: { wellIndex: async () => [], surveyCell: async () => null, completions: async () => ({ api10: "", status: "none_on_file", detail: "", filings: [] }), leaseProduction: async () => null, usgsIndex: async () => null, trrcLogIndex: async () => new Map(), begAllowed: false, ...(sources ? { wells: sources as WellSources } : {}) } as BrainAdapters, question: "What traps the reservoir?", wells: new Map(), cache: {} };
  for (const s of specs) {
    const p = at(s.x, s.y);
    ctx.wells.set(s.api10, { api10: s.api10, ...p, status: "oil", county: "ECTOR", field: "F", leases: [] });
    ledger.addEvidence({ tool: "get_completion_records", kind: "record", units: { "elevation.ft": "ft", "formationTops[].tvdFt": "ft" }, summary: `W-2 ${s.api10}`, source: { label: "W-2" }, scope: { level: "well", subject: s.api10 },
      data: { api10: s.api10, elevation: { ft: s.elev, datum: s.datum }, filedOn: s.test?.date ?? "2015-01-01", totalDepthTvdFt: s.td ?? null, formationTops: s.tops.map(([formation, tvdFt]) => ({ formation, tvdFt })), perforations: (s.perfs ?? []).map(([fromFt, toFt]) => ({ fromFt, toFt })), potentialTest: s.test ? { oilBopd: s.test.oil, waterBwpd: s.test.water, gasMcfd: null, testedOn: s.test.date ?? null } : null } });
  }
  return ctx;
}
const ids = (n: number) => Array.from({ length: n }, (_, i) => `E${i + 1}`);
const out = async (ctx: ToolContext, tool: string, input: unknown) => { const r = await runTool(tool, input, ctx); if (r.isError) throw Error(r.content); return JSON.parse(r.content); };

describe("structure with datum normalization, uncertainty and a closure test", () => {
  // A plane rising 20 ft/mile to the west; ground-datum wells read 15 ft deep (depths measured from an unrecorded rig floor).
  const grid: [number, number][] = [[0, 0], [1, 0], [2, 0], [0, 1], [1, 1], [2, 1], [0, 2], [1, 2], [2, 2]];
  const plane = (x: number, y: number) => -4000 - 20 * x + 0 * y;
  const specs: Spec[] = grid.map(([x, y], k) => { const ground = k % 2 === 0; const sub = plane(x, y) - (ground ? 15 : 0); return { api10: `42135000${String(k).padStart(2, "0")}`, x, y, elev: 3000, datum: ground ? "GL" : "RKB", tops: [["SAN ANDRES", 3000 - sub]] }; });
  it("estimates the ground-vs-rig offset from the data, normalizes, and reports dip with its standard error", async () => {
    const ctx = ctxWith(specs);
    const s = await out(ctx, "structure_from_tops", { formation: "SAN ANDRES", completion_evidence: ids(9) });
    expect(s.datum.applied).toBe(true);
    expect(s.datum.offsetFt).toBeCloseTo(-15, 0);
    expect(s.plane.dipFtPerMile).toBeCloseTo(20, 0);
    expect(s.plane.downDipAzimuthDeg).toBe(90);
    expect(s.plane.rmsMisfitFt).toBeLessThan(1);
    expect(s.leaveOneOut.dipMinFtPerMile).toBeCloseTo(20, 0);
    expect(s.quadratic.betterThanPlane).toBe(false);
  });
  it("finds a closure when the tops form a dome inside the wells", async () => {
    const dome = (x: number, y: number) => -4000 - 30 * ((x - 1) ** 2 + (y - 1) ** 2) + 5 * x;
    const ctx = ctxWith(grid.map(([x, y], k) => ({ api10: `42135001${String(k).padStart(2, "0")}`, x, y, elev: 3000, datum: "RKB", tops: [["SAN ANDRES", 3000 - dome(x, y)]] as [string, number][] })));
    const s = await out(ctx, "structure_from_tops", { formation: "SAN ANDRES", completion_evidence: ids(9) });
    expect(s.quadratic.betterThanPlane).toBe(true);
    expect(s.quadratic.crest.insideWells).toBe(true);
    expect(s.quadratic.closure.present).toBe(true);
    expect(s.quadratic.closure.amplitudeFt).toBeGreaterThan(20);
  });
  it("computes F-test p-values and Spearman correlations", () => {
    expect(fPValue(10, 3, 10)).toBeLessThan(0.01);
    expect(fPValue(0.5, 3, 10)).toBeGreaterThan(0.5);
    expect(spearman([1, 2, 3, 4, 5], [5, 4, 3, 2, 1])).toBe(-1);
    expect(spearman([1, 2, 3], [1, 2, 3])).toBeNull();
  });
});

describe("pick reconciliation, test rates, interval inventory and edge wells", () => {
  // Six wells pick the top on one convention; two pick the base (200 ft deeper) under the same name.
  const pickSpecs: Spec[] = Array.from({ length: 8 }, (_, k) => {
    const x = k % 4, y = Math.floor(k / 4), top = 7000 + 10 * x, deep = k >= 6;
    return { api10: `42165002${String(k).padStart(2, "0")}`, x, y, elev: 3500, datum: "RKB", tops: deep ? [["WICHITA ALBANY", top + 200]] : [["WICHITA ALBANY", top], ["BASE WICHITA ALBANY", top + 200]],
      perfs: [[top + 50, top + 150]], test: { oil: 100, water: 20 + 60 * x, date: `20${10 + k}-06-01` } };
  });
  it("flags picks on another convention and names the top they behave like", async () => {
    const r = await out(ctxWith(pickSpecs), "reconcile_formation_picks", { formation: "WICHITA ALBANY", completion_evidence: ids(8) });
    expect(r.conforming.count).toBe(6);
    expect(r.outliers.map((o: { api10: string }) => o.api10)).toEqual(["4216500206", "4216500207"]);
    expect(r.outliers[0].behavesLike.name).toBe("BASE WICHITA ALBANY");
    expect(r.isopachs[0]).toMatchObject({ upper: "WICHITA ALBANY", lower: "BASE WICHITA ALBANY", meanFt: 200 });
  });
  it("relates water cut to structural position", async () => {
    const ctx = ctxWith(pickSpecs.slice(0, 6));
    await out(ctx, "structure_from_tops", { formation: "WICHITA ALBANY", completion_evidence: ids(6) });
    const t = await out(ctx, "analyze_test_rates", { completion_evidence: ids(6), structure_evidence: "E7" });
    expect(t.tests).toBe(6);
    expect(t.stats.waterCutVsStructuralElevation.rho).toBeLessThan(-0.8); // wetter down-dip (east)
    expect(t.stats.waterCutVsStructuralElevation.significantAt95).toBe(true);
  });
  it("lists behind-pipe and deeper candidates for a subject well", async () => {
    const ctx = ctxWith([
      { api10: "4216500300", x: 0, y: 0, elev: 3500, datum: "KB", tops: [["SAN ANDRES", 4500], ["GLORIETA", 5800], ["CLEARFORK", 6200]], perfs: [[4520, 4600]], test: { oil: 30, water: 300 }, td: 6400 },
      { api10: "4216500301", x: 1, y: 0, elev: 3500, datum: "KB", tops: [["SAN ANDRES", 4500], ["GLORIETA", 5800], ["CLEARFORK", 6200]], perfs: [[6250, 6350]], test: { oil: 80, water: 40 } },
      { api10: "4216500302", x: 0, y: 1, elev: 3500, datum: "KB", tops: [["SAN ANDRES", 4500], ["CLEARFORK", 6200], ["WICHITA ALBANY", 7000]], perfs: [[7050, 7150]], test: { oil: 60, water: 20 } },
    ]);
    const r = await out(ctx, "interval_inventory", { completion_evidence: ids(3), subject_api10: "4216500300", subject_lookup_evidence: "" });
    expect(r.subject.behindPipeCandidates.map((c: { formation: string }) => c.formation)).toEqual(["CLEARFORK"]);
    expect(r.subject.deeperUndevelopedCandidates).toEqual(["WICHITA ALBANY"]);
    expect(r.offsetFormations.find((f: { formation: string }) => f.formation === "CLEARFORK")).toMatchObject({ wellsWithOilOnTest: 1, wellsWithIsolatedOilTest: 1 });
  });
  it("attributes a top-less well's perforations by correlation with the nearest well's tops", async () => {
    const ctx = ctxWith([
      { api10: "4216500310", x: 0, y: 0, elev: 3500, datum: "GL", tops: [["SPRABERRY", 7000], ["WOLFCAMP", 8500]], perfs: [[7100, 7200]], test: { oil: 50, water: 50 } },
      { api10: "4216500311", x: 0.3, y: 0, elev: 3510, datum: "GL", tops: [], perfs: [[7100, 7200], [8600, 8700]], test: { oil: 20, water: 80 } },
    ]);
    const r = await out(ctx, "interval_inventory", { completion_evidence: ids(2), subject_api10: "", subject_lookup_evidence: "" });
    const w = r.perWell.find((x: { api10: string }) => x.api10 === "4216500311");
    expect(w.topsBasis).toMatch(/correlated from 4216500310's filed tops \(0\.3 mi away, shifted \+10 ft/);
    expect(w.completions.map((c: { formations: string[] }) => c.formations)).toEqual([["SPRABERRY"], ["WOLFCAMP"]]);
    expect(r.unattributedWells).toEqual([]);
    expect(r.offsetFormations.find((f: { formation: string }) => f.formation === "WOLFCAMP")).toMatchObject({ wellsWithOilOnTest: 1, wellsWithIsolatedOilTest: 0 }); // commingled
  });
  it("finds wells around a field with statewide sources and places them on structure", async () => {
    const field: Spec[] = Array.from({ length: 6 }, (_, k) => ({ api10: `42165005${String(k).padStart(2, "0")}`, x: k % 3, y: Math.floor(k / 3), elev: 3500, datum: "RKB", tops: [["WICHITA ALBANY", 7000 + 40 * (k % 3)]] }));
    const sources: Partial<WellSources> = {
      searchFields: async () => [{ name: "TEST (WICHITA ALBANY)", number: "12345678" }],
      countyCode: async () => "165",
      fieldWells: async () => ({ rows: field.map(s => ({ api10: s.api10, district: "8A", leaseNumber: "1", wellNumber: "1", field: "TEST (WICHITA ALBANY)", operator: "OP", county: "GAINES", onSchedule: true, apiDepthFt: 7500 })), reported: 6 }),
      locate: async apis => new Map(apis.map(a => { const s = field.find(f => f.api10 === a)!; return [a, { api10: a, ...at(s.x, s.y), symbol: "Oil Well", category: "oil", locationSource: null, layer: 1 } as GisWell]; })),
      inBox: async () => [{ api10: "4216599901", ...at(-0.5, 0.5), symbol: "Dry Hole", category: "dry", locationSource: null, layer: 1 }, { api10: "4216599902", ...at(2.6, 0.5), symbol: "Oil Well", category: "oil", locationSource: null, layer: 1 }] as GisWell[],
      wellbore: async () => [],
    };
    const ctx = ctxWith(field, sources);
    const around = await out(ctx, "find_wells_around_field", { county: "GAINES", field: "TEST (WICHITA ALBANY)", buffer_miles: 1, with_fields: 0 });
    expect(around.outsideWells).toBe(2);
    const s = await out(ctx, "structure_from_tops", { formation: "WICHITA ALBANY", completion_evidence: ids(6) });
    const edge = await out(ctx, "classify_edge_wells", { around_evidence: around.evidence, structure_evidence: s.evidence });
    expect(edge.wells.find((w: { api10: string }) => w.api10 === "4216599901").position).toBe("updip");   // west, where the top is shallower
    expect(edge.wells.find((w: { api10: string }) => w.api10 === "4216599902").position).toBe("downdip");
  });
});

describe("qualitative, standing and recommendation gates", () => {
  const ledger = new Ledger();
  const w2 = ledger.addEvidence({ tool: "get_completion_records", kind: "record", units: { "formationTops[].tvdFt": "ft" }, summary: "W-2", source: { label: "W-2" }, scope: { level: "well", subject: "4216538158" }, data: { formationTops: [{ formation: "TOP WICHITA ALBANY ANHYDRITE", tvdFt: 7386 }] } });
  const ok = (over: Partial<ClaimV2>): ClaimV2 => ({ statement: "", basis: "reported", scope: "well", quantities: [], evidence: [w2.id], reasoning: "", standing: "established", ...over });
  it("requires lithology and age words to be in the cited evidence", () => {
    const p = qualitativeProblems([ok({ statement: "The well reached an anhydrite top." }), ok({ statement: "The pay is a Leonardian carbonate." })], "x", ledger).join(" ");
    expect(p).not.toMatch(/"anhydrite"/);
    expect(p).toMatch(/states "Leonardian", which no evidence it cites contains/);
    expect(p).toMatch(/states "carbonate", which no evidence it cites contains/);
  });
  it("keeps interpretations in inferred claims, and the finding sentence within the claims", () => {
    const p = qualitativeProblems([ok({ statement: "The field is a homocline with no closure." })], "A stratigraphic trap holds the oil.", ledger).join(" ");
    expect(p).toMatch(/marked reported but uses the interpretive term "homocline"/);
    expect(p).toMatch(/The finding sentence states "stratigraphic trap", which no claim states/);
    expect(qualitativeProblems([ok({ statement: "The field is a homocline with no closure.", basis: "inferred", standing: "interpretation", reasoning: "Eight tops fit one plane with small misfit." })], "The field is a homocline.", ledger)).toEqual([]);
  });
  it("ties claim standing to basis and to the state of the hypothesis", () => {
    const L = new Ledger(); const e = L.addEvidence({ ...w2, id: undefined } as never); L.hypothesis("Updip porosity loss seals the trap.", "logs");
    const p = qualitativeProblems([{ statement: "Updip porosity loss seals the trap.", basis: "inferred", scope: "field", quantities: [], evidence: [e.id], reasoning: "No closure is resolvable on the structure.", standing: "interpretation", hypothesis: "H1" },
      { statement: "The top is at 7,386 ft.", basis: "inferred", scope: "well", quantities: [], evidence: [e.id], reasoning: "Read from the filing directly.", standing: "established" }], "x", L).join(" ");
    expect(p).toMatch(/rests on H1, which is untested; its standing must be hypothesis/);
    expect(p).toMatch(/is established but its basis is inferred/);
  });
  it("holds a recommendation to the claims it rests on", () => {
    const ctx = { request: { kind: "well", api10: "4216500002" }, ledger: new Ledger() } as ToolContext;
    const hyp: ClaimV2 = ok({ basis: "inferred", standing: "hypothesis", hypothesis: "H1", reasoning: "r".repeat(30) });
    expect(recommendationProblems({ recommendation: "pursue", reasoning: "Offsets produce from an interval this well penetrated and never completed.", claims: [1] }, [hyp], ctx).join(" ")).toMatch(/cannot rest on hypotheses alone/);
    expect(recommendationProblems({ recommendation: "not_applicable", reasoning: "x".repeat(50) }, [], ctx).join(" ")).toMatch(/recommend pursue, investigate_further or reject/);
    expect(recommendationProblems({ recommendation: "investigate_further", reasoning: "x".repeat(50), nextSteps: [] }, [], ctx).join(" ")).toMatch(/list the specific next steps/);
  });
  it("lists feasible steps not yet taken, and drops the ones declined", async () => {
    const ctx = ctxWith(Array.from({ length: 3 }, (_, k) => ({ api10: `421650040${k}`, x: k, y: 0, elev: 3500, datum: "KB", tops: [["SAN ANDRES", 4500]] as [string, number][], test: { oil: 10, water: 10 } })));
    ctx.request = { kind: "well", api10: "4216500400" };
    const steps = feasibleStepsRemaining(ctx).map(s => s.id);
    expect(steps).toEqual(expect.arrayContaining(["published_studies", "well_logs", "structure", "test_rates", "subject_lookup", "offsets", "interval_inventory", "production"]));
    await out(ctx, "decline_step", { step: "production", reason: "The subject's leases were consolidated into a unit with no online history." });
    expect(feasibleStepsRemaining(ctx).map(s => s.id)).not.toContain("production");
    const gap = await runTool("record_gap", { missing: "Logs", why_needed: "Porosity", tools_tried: ["find_scanned_logs"], alternatives_tried: "none", effect_on_conclusion: "e",
      data_request: { item: "Digital logs of 42-165-00400", from: "The operator", why: "Porosity of the producing interval", would_change: "Rock quality would move from a gap to a log estimate." } }, ctx);
    expect(gap.isError && gap.content).toMatch(/lists tools this investigation has not called: find_scanned_logs/);
  });
});

describe("regional geology tools", () => {
  it("reads published surfaces at a coordinate as regional evidence, with the ground elevation as a measurement", async () => {
    const ctx = ctxWith([]);
    ctx.adapters.surfaceElevation = async () => ({ elevationFt: 2717, source: "USGS 3DEP (test)", url: "https://epqs.nationalmap.gov/v1/json", resolutionM: 1, acquired: "11/1/2018" });
    const r = await out(ctx, "regional_geology", { api10: "", latitude: 31.95, longitude: -101.95 });
    const wcA = r.formations.find((f: { formation: string }) => f.formation === "Wolfcamp A");
    expect(wcA.topStatus).toBe("interpolated");
    expect(wcA.depthBelowGroundFt).toBe(2717 - wcA.topSubseaFt);
    const kinds = [...ctx.ledger.evidence.values()].map(e => `${e.kind}:${e.scope.level}`);
    expect(kinds).toContain("measurement:well");
    expect(kinds.filter(k => k === "published:regional").length).toBeGreaterThan(5);
    expect(kinds).toContain("calculated:regional");
    const depth = [...ctx.ledger.evidence.values()].find(e => e.kind === "calculated")!;
    expect(depth.derivedFrom!.length).toBeGreaterThan(1);
  });
  it("still answers without a ground elevation, and says so", async () => {
    const ctx = ctxWith([]);
    const r = await out(ctx, "regional_geology", { api10: "", latitude: 31.95, longitude: -101.95 });
    expect(r.groundElevation).toMatch(/No ground-elevation source/);
    expect(r.depthEstimates).toBeNull();
  });
  it("refuses a regional map's thickness as net pay in a volumetric calculation", async () => {
    const ctx = ctxWith([]);
    await out(ctx, "regional_geology", { api10: "", latitude: 31.95, longitude: -101.95 });
    const wcA = [...ctx.ledger.evidence.values()].find(e => e.tool === "regional_geology" && (e.data as { formation?: string }).formation === "Wolfcamp A")!;
    const r = await runTool("oil_in_place", { inputs: [{ name: "net_pay", evidence: wcA.id, path: "thickness.thicknessFt" }], saturation_basis: "present" }, ctx);
    expect(r.isError).toBe(true);
    expect(r.content).toMatch(/regional map reading[\s\S]*not net pay/);
  });
  it("samples published surfaces along a line", async () => {
    const ctx = ctxWith([]);
    const r = await out(ctx, "regional_cross_section", { from_latitude: 31.9, from_longitude: -102.2, to_latitude: 31.9, to_longitude: -101.7 });
    expect(r.surfaces.some((s: { formation: string }) => s.formation === "Wolfcamp A")).toBe(true);
  });
});

describe("rock-quality tools on an attached digital log", () => {
  // A synthetic log with known rock: tight 5000–5040 ft (φ 0.03), pay 5040.5–5080 ft (φ 0.12, Sw 0.30), wet 5080.5–5100 ft (φ 0.15, Sw 0.80).
  // ρb = ρma − φ(ρma − ρf) with ρma 2.87, ρf 1.0; Rt = a·Rw / (φ^m · Sw^n) with a 1, m 2, n 2, Rw 0.05. One bad-hole sample at 5060 ft.
  const zone = (d: number) => (d <= 5040 ? { phi: 0.03, sw: 1 } : d <= 5080 ? { phi: 0.12, sw: 0.3 } : { phi: 0.15, sw: 0.8 });
  const rows: string[] = [];
  for (let d = 5000; d <= 5100; d += 0.5) { const z = zone(d); rows.push([d.toFixed(1), "20", (2.87 - z.phi * 1.87).toFixed(4), d === 5060 ? "0.30" : "0.00", (0.05 / (z.phi ** 2 * z.sw ** 2)).toFixed(4)].join(" ")); }
  const las = `~V\n VERS. 2.0 : CWLS\n WRAP. NO : one line\n~W\n STRT.FT 5000 :\n STOP.FT 5100 :\n STEP.FT 0.5 :\n NULL. -999.25 :\n WELL. TEST 1 : WELL\n UWI . 42-135-00001 : UNIQUE WELL ID\n~C\n DEPT.FT : depth\n GR  .GAPI : gamma ray\n RHOB.G/CC : bulk density\n DRHO.G/CC : correction\n ILD .OHMM : deep\n~P\n MDEN.G/C3 2.87 : matrix density\n FDEN.G/C3 1.0 : fluid density\n A   . 1 : tortuosity\n M   . 2 : cementation\n N   . 2 : saturation exponent\n RW  .OHMM 0.05 : formation water resistivity\n PHIC.V/V 0.06 : porosity cutoff\n SWC .V/V 0.5 : sw cutoff\n~A\n${rows.join("\n")}\n`;
  const p = (k: string) => ({ evidence: "E1", path: `parameters.${k}.value` }), none = { evidence: "", path: "" };
  it("lists the log, then computes porosity, Archie saturation and net pay through the engine, excluding bad hole", async () => {
    _resetLogCache();
    const ctx = ctxWith([]);
    ctx.adapters.uploadedLogs = async () => [{ name: "test.las", sha256: "a".repeat(64), bytes: las.length, text: las }];
    const l = await out(ctx, "list_uploaded_logs", {});
    expect(l.logs[0].curves.map((c: { role: string }) => c.role).sort()).toEqual(["drho", "gr", "rhob", "rt"]);
    expect(l.logs[0].well.api10).toBe("4213500001");
    const r = await out(ctx, "evaluate_log_interval", { log_id: "aaaaaaaaaaaa", top_ft: 5000, base_ft: 5100, formation: "TEST", matrix_density: p("MDEN"), fluid_density: p("FDEN"),
      archie_a: p("A"), archie_m: p("M"), archie_n: p("N"), rw: p("RW"), gr_clean: none, gr_shale: none, porosity_cutoff: p("PHIC"), sw_cutoff: p("SWC"), vshale_cutoff: none });
    expect(r.samples).toMatchObject({ evaluated: 200, badHole: 1 });
    expect(r.porosity.p50).toBeCloseTo(0.12, 2);
    expect(r.netPay.netFt).toBeCloseTo(39.5, 1); // 79 pay samples × 0.5 ft
    expect(r.netPay.netPorosity).toBeCloseTo(0.12, 3);
    expect(r.netPay.netSw).toBeCloseTo(0.3, 3);
    const e = ctx.ledger.evidence.get(r.evidence)!;
    expect(e.derivedFrom).toContain("E1");
    expect((e.data as { flags: string[] }).flags.join(" ")).toMatch(/not calibrated to core/);
  });
  it("stops and names the missing parameter instead of assuming one", async () => {
    _resetLogCache();
    const ctx = ctxWith([]);
    ctx.adapters.uploadedLogs = async () => [{ name: "test.las", sha256: "a".repeat(64), bytes: las.length, text: las }];
    await out(ctx, "list_uploaded_logs", {});
    const r = await runTool("evaluate_log_interval", { log_id: "aaaaaaaaaaaa", top_ft: 5000, base_ft: 5100, formation: "TEST", matrix_density: none, fluid_density: p("FDEN"),
      archie_a: none, archie_m: none, archie_n: none, rw: none, gr_clean: none, gr_shale: none, porosity_cutoff: none, sw_cutoff: none, vshale_cutoff: none }, ctx);
    expect(r.isError).toBe(true);
    expect(r.content).toMatch(/matrix and fluid density are needed/);
  });
  it("leaves CO2 screening criteria undetermined without evidence", async () => {
    const ctx = ctxWith([]);
    const r = await out(ctx, "co2_eor_screening", { api_gravity: { evidence: "", path: "" }, viscosity: { evidence: "", path: "" }, oil_saturation: { evidence: "", path: "" }, depth: { evidence: "", path: "" } });
    expect(r.value.overall).toBe("undetermined");
  });
});
