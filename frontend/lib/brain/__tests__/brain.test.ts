import { describe, expect, it } from "vitest";
import { auditMarkdown } from "../audit";
import { investigate } from "../investigate";
import type { ModelRequest, ReasoningModel, Turn as ConvTurn } from "../inference/types";
import { Ledger, statedNumbers, traceClaims, type Claim } from "../ledger";
import { TOOLS, type BrainAdapters } from "../tools";
import type { W2Record } from "../../geology/discovery/w2";
import type { FieldWell } from "../../geology/discovery/research-field";

// Three wells: B one mile east of A, C one mile north of A. The Wichita-Albany top
// is 100 ft deeper at B, so the formation dips about 100 ft/mile toward the east.
const LAT = 32.6, LNG = -102.6, DLAT = 5280 / 364_000, DLNG = 5280 / (364_000 * Math.cos(((LAT + DLAT / 3) * Math.PI) / 180));
const FIELD = "TEST FIELD (WICHITA ALBANY)";
const wells: FieldWell[] = [
  { api10: "4216500001", lat: LAT, lng: LNG, status: "producing", field: FIELD, lease: "11111", district: "8A" },
  { api10: "4216500002", lat: LAT, lng: LNG + DLNG, status: "producing", field: FIELD, lease: "11111", district: "8A" },
  { api10: "4216500003", lat: LAT + DLAT, lng: LNG, status: "shut_in", field: FIELD, lease: "22222", district: "8A" },
  { api10: "4216500004", lat: LAT, lng: LNG, status: "producing", field: "OTHER FIELD (SAN ANDRES)", lease: "33333", district: "8A" },
];
const top: Record<string, number> = { "4216500001": 6400, "4216500002": 6500, "4216500003": 6400 };
const record = (api10: string) => ({ api10, elevation: { ft: 3400, datum: "GL" }, formationTops: [{ formation: "WICHITA ALBANY", encountered: true, tvdFt: top[api10], mdFt: null, remarks: "" }], perforations: [], logsRun: [], blank: [] }) as unknown as W2Record;

const adapters = (over: Partial<BrainAdapters> = {}): BrainAdapters => ({
  wellIndex: async () => wells,
  surveyCell: async () => ({ survey: "PSL", block: "A-1", section: "5" }),
  completions: async api10 => top[api10]
    ? { api10, status: "found", detail: "1", filings: [{ packetId: `P${api10.slice(-1)}`, packetType: "W-2", submitted: null, url: `https://webapps.rrc.texas.gov/CMPL/x?packetSummaryId=${api10.slice(-1)}`, retrievedAt: "t", sha256: "abc", bytes: 1, pdf: new Uint8Array(), text: "", record: record(api10), error: null }] }
    : { api10, status: "none_on_file", detail: "none", filings: [] },
  leaseProduction: async () => null,
  usgsIndex: async () => ({ rows: [], sha256: "x" }),
  trrcLogIndex: async () => new Map(),
  begAllowed: false,
  ...over,
});

/** A scripted stand-in for any reasoning model: each turn is a list of tool calls (or text), optionally computed from the conversation so far. */
type Step = { tool: string; input: unknown } | { text: string };
type Turn = Step[] | ((conversation: ConvTurn[]) => Step[]);
function scripted(turns: Turn[], opts: { refuseAt?: number } = {}) {
  const requests: ModelRequest[] = [];
  let n = 0, id = 0;
  const model: ReasoningModel = { provider: "scripted", id: "test", async next(req) {
    requests.push(structuredClone(req));
    const turn = turns[n++] ?? [{ text: "Done." }];
    const steps = typeof turn === "function" ? turn(req.turns) : turn;
    const refused = opts.refuseAt === n;
    const toolCalls = refused ? [] : steps.flatMap(s => "tool" in s ? [{ id: `tu_${++id}`, name: s.tool, input: s.input }] : []);
    return { text: refused ? "" : steps.flatMap(s => "text" in s ? [s.text] : []).join("\n"), reasoning: [], toolCalls, stop: refused ? "refusal" : toolCalls.length ? "tool_calls" : "end",
      stopDetail: refused ? "declined" : undefined, usage: { inputTokens: 100, outputTokens: 10, cachedInputTokens: 50 } };
  } };
  return { model, requests };
}

const NA = { recommendation: "not_applicable", recommendation_reasoning: "A structural question about a field; there is no prospect to recommend.", recommendation_claims: [], next_steps: [] };
/** The assessment a structural research question supports: geology from the structure map, the rest outside the question. */
const ASSESSMENT = [
  { component: "geology", status: "completed", evidence: ["E6"], note: "Structure of the Wichita-Albany from three filed tops." },
  { component: "completions", status: "partial", evidence: ["E3"], note: "Filings read for tops only; perforations not inventoried." },
  ...["hydrocarbon_evidence", "rock_quality", "volumes", "recovery", "development_economics"].map(component => ({ component, status: "not_assessed", evidence: [], note: "Outside this structural question; no evidence was sought." })),
];

/** The JSON a tool returned for the most recent result in the conversation that matches `pick`. */
function lastResult(conversation: ConvTurn[], pick: (o: Record<string, unknown>) => boolean): Record<string, unknown> {
  for (const t of [...conversation].reverse()) if (t.role === "tool")
    for (const r of t.results) { try { const o = JSON.parse(r.content); if (pick(o)) return o; } catch { /* not JSON */ } }
  throw Error("no matching tool result");
}

describe("the reasoning loop", () => {
  it("retrieves evidence, calculates from it, is held to the evidence gates, and concludes with a traceable finding", async () => {
    const { model, requests } = scripted([
      [{ tool: "find_fields", input: { county: "GAINES", name_contains: "TEST" } }, { tool: "list_field_wells", input: { county: "GAINES", field: FIELD, offset: 0, limit: 10 } }],
      [{ tool: "record_hypothesis", input: { statement: "The field is a structural trap on the Wichita-Albany.", test: "Formation tops should show closure or consistent dip." } },
        ...["4216500001", "4216500002", "4216500003"].map(a => ({ tool: "get_completion_records", input: { api10: a } }))],
      [{ tool: "structure_from_tops", input: { formation: "WICHITA", completion_evidence: ["E3", "E4", "E5"] } }],
      [{ tool: "conclude", input: { finding: "The Wichita-Albany dips 999 ft/mile.", claims: [{ statement: "The top dips 999 ft/mile toward the east.", basis: "calculated", scope: "field", standing: "established", hypothesis: "",
        quantities: [{ value: 999, unit: "ft/mile", evidence: "E6", path: "plane.dipFtPerMile" }], evidence: ["E6"], reasoning: "" }], uncertainty: "Low.", limitations: [], further_research: [], ...NA, assessment: ASSESSMENT } }],
      [...["E3", "E4", "E5"].map(e => ({ tool: "assess_evidence", input: { evidence: e, relevance: "high", reliability: "medium", reason: "Operator-filed top on an approved W-2." } })),
        { tool: "update_hypothesis", input: { id: "H1", status: "unresolved", evidence: ["E6"], reason: "Three wells show dip but cannot show closure." } },
        ...["published_studies", "well_logs", "field_edges"].map(step => ({ tool: "decline_step", input: { step, reason: "This scripted test field has no studies, logs or edge wells to retrieve." } }))],
      conversation => {
        const s = lastResult(conversation, o => o.evidence === "E6") as { plane: { dipFtPerMile: number; downDipAzimuthDeg: number }; reliefFt: number };
        return [{ tool: "conclude", input: {
          finding: `Across the three wells with filed tops, the Wichita-Albany top dips about ${s.plane.dipFtPerMile} ft/mile toward azimuth ${s.plane.downDipAzimuthDeg} degrees.`,
          claims: [
            { statement: `In these three wells the top lies between 3,000 and 3,100 ft below sea level, a relief of ${s.reliefFt} ft.`, basis: "calculated", scope: "wells", standing: "established", hypothesis: "", evidence: ["E6"], reasoning: "",
              quantities: [{ value: -3000, unit: "ft", evidence: "E6", path: "highestSubseaFt" }, { value: -3100, unit: "ft", evidence: "E6", path: "lowestSubseaFt" }, { value: s.reliefFt, unit: "ft", evidence: "E6", path: "reliefFt" }] },
            { statement: `A plane through the three tops dips ${s.plane.dipFtPerMile} ft/mile toward azimuth ${s.plane.downDipAzimuthDeg} degrees.`, basis: "calculated", scope: "wells", standing: "established", hypothesis: "", evidence: ["E6"], reasoning: "",
              quantities: [{ value: s.plane.dipFtPerMile, unit: "ft/mile", evidence: "E6", path: "plane.dipFtPerMile" }, { value: s.plane.downDipAzimuthDeg, unit: "deg", evidence: "E6", path: "plane.downDipAzimuthDeg" }] },
          ], uncertainty: "Three wells; tops are operator picks.", limitations: ["Three wells cannot establish closure."], further_research: ["Tops from more wells."], ...NA, assessment: ASSESSMENT } }];
      },
    ]);
    const r = await investigate({ question: "What is the structure of the Wichita-Albany in TEST FIELD?", adapters: adapters(), model, now: () => "2026-11-24T00:00:00Z" });

    expect(r.status).toBe("concluded");
    expect(r.turns).toBe(6);
    const s = r.ledger.evidence.get("E6")!.data as { wells: { subseaFt: number }[]; plane: { dipFtPerMile: number; downDipAzimuthDeg: number }; reliefFt: number };
    expect(s.wells.map(w => w.subseaFt)).toEqual([-3000, -3100, -3000]);
    expect(s.reliefFt).toBe(100);
    expect(s.plane.dipFtPerMile).toBeCloseTo(100, 0);
    expect(s.plane.downDipAzimuthDeg).toBe(90);
    expect(r.ledger.evidence.get("E6")!.derivedFrom).toEqual(["E3", "E4", "E5"]);

    const rejected = r.ledger.entries.find(e => e.type === "conclusion_rejected");
    const why = rejected && rejected.type === "conclusion_rejected" ? rejected.problems.join(" ") : "";
    expect(why).toMatch(/E6 "plane\.dipFtPerMile" is 1\d\d(\.\d)?, not 999/);   // the fabricated number is not what the calculation says
    expect(why).toMatch(/speaks for the field but E6 covers only a sample of wells/); // three wells are not the field
    expect(why).toMatch(/Assess the evidence the finding relies on before concluding: E3, E4, E5/);
    expect(why).toMatch(/Material steps remain[\s\S]*\[published_studies\][\s\S]*\[well_logs\]/); // concluding early with feasible steps untaken is refused
    expect(r.ledger.finding!.claims).toHaveLength(2);

    // every model turn received the tools and system prompt, and each turn's tool results came back in one user message
    expect(requests.every(q => q.tools.length === TOOLS.length && q.system.length > 0)).toBe(true);
    const turn2Results = requests[2].turns.at(-1)!;
    expect(turn2Results.role === "tool" && turn2Results.results).toHaveLength(4);
    expect(r.model).toBe("scripted/test");

    const md = auditMarkdown(r);
    expect(md).toMatch(/## Finding[\s\S]*\[E6\][\s\S]*## Conclusions rejected by the evidence gates[\s\S]*not 999[\s\S]*\*\*H1\*\*[\s\S]*unresolved[\s\S]*## Evidence register/);
    expect(md).toMatch(/calculated, wells, established: In these three wells the top lies between 3,000 and 3,100 ft below sea level.*E6 highestSubseaFt = -3000 ft/);
    expect(md).toMatch(/\| E3 \| record \| TRRC W-2 filing, packet P1; https:\/\/webapps\.rrc\.texas\.gov\/CMPL\/x\?packetSummaryId=1; sha256 abc… \| well: 4216500001 .* relevance high, reliability medium/);
  });

  it("refuses a calculation input that is not in the cited evidence, and stops without a finding when the model will not conclude", async () => {
    const { model } = scripted([
      [{ tool: "list_field_wells", input: { county: "GAINES", field: FIELD, offset: 0, limit: 10 } }],
      [{ tool: "oil_in_place", input: { inputs: [{ name: "porosity", evidence: "E1", path: "totalWells" }], saturation_basis: "initial" } }],
      [{ text: "Porosity is typically 12% in this play." }], [{ text: "I cannot continue." }], [{ text: "Stopping." }],
    ]);
    const r = await investigate({ question: "How much oil is in place?", adapters: adapters(), model });
    expect(r.status).toBe("no_finding");
    const refusedCalc = r.ledger.entries.find(e => e.type === "tool_result" && e.tool === "oil_in_place");
    expect(refusedCalc && refusedCalc.type === "tool_result" && !refusedCalc.ok && refusedCalc.note).toMatch(/porosity: E1 "totalWells" is in count; porosity needs fraction or percent/);
    expect([...r.ledger.evidence.values()].some(e => e.tool === "oil_in_place")).toBe(false);
    expect(r.ledger.finding).toBeNull();
  });

  it("stops on a model refusal without running any tool", async () => {
    const { model } = scripted([[{ tool: "find_fields", input: { county: "GAINES", name_contains: "" } }]], { refuseAt: 1 });
    const r = await investigate({ question: "q", adapters: adapters(), model });
    expect(r.status).toBe("refused");
    expect(r.ledger.evidence.size).toBe(0);
  });

  it("records a failed source as a tool error the model sees, not as an empty answer", async () => {
    const { model, requests } = scripted([[{ tool: "list_field_wells", input: { county: "GAINES", field: FIELD, offset: 0, limit: 5 } }], [{ tool: "get_completion_records", input: { api10: "4216500001" } }], [{ text: "x" }], [{ text: "x" }], [{ text: "x" }]]);
    await investigate({ question: "q", adapters: adapters({ completions: async api10 => ({ api10, status: "failed", detail: "TRRC timeout", filings: [] }) }), model });
    const res = requests[2].turns.at(-1)!;
    expect(res.role === "tool" && res.results[0]).toMatchObject({ isError: true, content: expect.stringMatching(/TRRC completions query failed: TRRC timeout/) });
  });
});

describe("evidence gates check meaning, units, provenance and scope — not just numbers", () => {
  const ledger = new Ledger();
  const prod = ledger.addEvidence({ tool: "get_lease_production", kind: "record", units: { cumulativeOilBbl: "bbl" }, summary: "s", source: { label: "TRRC PDQ" }, scope: { level: "lease", subject: "8A-60509" }, data: { cumulativeOilBbl: 1881182 } });
  const w2 = ledger.addEvidence({ tool: "get_completion_records", kind: "record", units: { "formationTops[].tvdFt": "ft", "elevation.ft": "ft" }, summary: "s", source: { label: "W-2" }, scope: { level: "well", subject: "4216537711" },
    data: { elevation: { ft: 3436, datum: "GL" }, formationTops: [{ formation: "QUEEN", tvdFt: 4280 }, { formation: "SAN ANDRES", tvdFt: 4992 }] } });
  const pub = ledger.addEvidence({ tool: "search_published_studies", kind: "published", units: { value: "fraction" }, summary: "s", source: { label: "study" }, scope: { level: "regional", subject: "Partition 2" }, data: { value: 0.12 } });
  const cmp = ledger.addEvidence({ tool: "search_published_studies", kind: "published", units: { value: "MMbbl" }, comparisonOnly: true, summary: "s", source: { label: "study" }, scope: { level: "field", subject: "Seminole" }, data: { value: 1100 } });
  const claim = (over: Partial<Claim>): Claim => ({ statement: "", basis: "reported", scope: "well", quantities: [], evidence: [], reasoning: "", ...over });
  const top = { value: 4992, unit: "ft", evidence: w2.id, path: "formationTops[1].tvdFt" };

  it("accepts a number bound to the right field, unit, basis and scope", () => {
    expect(statedNumbers("API 42-165-37711 on lease 8A-60509 in 7 wells").filter(n => !n.exempt)).toEqual([]);
    expect(traceClaims([claim({ statement: "The San Andres top is at 4,992 ft TVD in well 42-165-37711.", quantities: [top], evidence: [w2.id] }),
      claim({ statement: "Lease 8A-60509 reported 1.88 million bbl of oil.", scope: "lease", quantities: [{ value: 1881182, unit: "bbl", evidence: prod.id, path: "cumulativeOilBbl" }], evidence: [prod.id] })], ledger)).toEqual([]);
  });
  it("rejects a number taken from the wrong field even though it appears in the evidence", () => {
    // 4280 is in the same filing, but it is the Queen top, not the San Andres top
    expect(traceClaims([claim({ statement: "The San Andres top is at 4,280 ft.", quantities: [{ ...top, value: 4280 }], evidence: [w2.id] })], ledger).join(" ")).toMatch(/"formationTops\[1\]\.tvdFt" is 4992, not 4280/);
  });
  it("rejects a wrong unit, a basis that does not match the evidence kind, and a number not bound to any field", () => {
    const p = traceClaims([claim({ statement: "The top is at 4,992 m.", quantities: [{ ...top, unit: "m" }], evidence: [w2.id] }),
      claim({ statement: "The top is at 4,992 ft.", basis: "published", quantities: [top], evidence: [w2.id] }),
      claim({ statement: "The top is at 4,992 ft with 12.5% porosity.", quantities: [top], evidence: [w2.id] })], ledger).join(" ");
    expect(p).toMatch(/is in ft, not m/);
    expect(p).toMatch(/marked published, but E2 is record evidence/);
    expect(p).toMatch(/states 12\.5 without binding it to an evidence field/);
  });
  it("does not let one well, or a regional analog, speak for the field unless the claim is an explicit inference with reasoning", () => {
    const p = traceClaims([claim({ statement: "The field's San Andres top is at 4,992 ft.", scope: "field", quantities: [top], evidence: [w2.id] }),
      claim({ statement: "Porosity is 0.12.", basis: "published", scope: "field", quantities: [{ value: 0.12, unit: "fraction", evidence: pub.id, path: "value" }], evidence: [pub.id] }),
      claim({ statement: "The field's top is near 4,992 ft.", basis: "inferred", scope: "field", quantities: [top], evidence: [w2.id], reasoning: "" })], ledger).join(" ");
    expect(p).toMatch(/speaks for the field but E2 covers only a well/);
    expect(p).toMatch(/cites regional evidence E3\. A regional value is an analog/);
    expect(p).toMatch(/is inferred, so it must state the reasoning/);
    expect(traceClaims([claim({ statement: "The field's top is near 4,992 ft.", basis: "inferred", scope: "field", quantities: [top], evidence: [w2.id], reasoning: "Only one well has a filed top; extending it to the field assumes little structural relief." })], ledger)).toEqual([]);
  });
  it("rejects assumptions, comparison-only values, fields without a declared unit, and unknown evidence", () => {
    const p = traceClaims([claim({ statement: "Bo is 1.2.", basis: "assumption" }),
      claim({ statement: "OOIP was 1,100 MMbbl.", basis: "published", scope: "field", quantities: [{ value: 1100, unit: "MMbbl", evidence: cmp.id, path: "value" }], evidence: [cmp.id] }),
      claim({ statement: "Elevation is 3,436 ft.", quantities: [{ value: 3436, unit: "ft", evidence: w2.id, path: "elevation.datum" }], evidence: [w2.id] }),
      claim({ statement: "x", evidence: ["E99"] })], ledger).join(" ");
    expect(p).toMatch(/is an assumption\. Assumptions cannot support a finding/);
    expect(p).toMatch(/E4 is a comparison-only published value/);
    expect(p).toMatch(/E2 has no numeric field at "elevation\.datum"/);
    expect(p).toMatch(/cites E99, which is not in the ledger/);
  });
});
