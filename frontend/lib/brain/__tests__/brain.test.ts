import type { BetaContentBlock, BetaMessage, BetaMessageParam, MessageCreateParamsNonStreaming } from "@anthropic-ai/sdk/resources/beta/messages";
import { describe, expect, it } from "vitest";
import { auditMarkdown } from "../audit";
import { investigate, type CreateMessage } from "../investigate";
import { Ledger, statedNumbers, traceClaims } from "../ledger";
import type { BrainAdapters } from "../tools";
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

/** A scripted stand-in for the model: each turn is a list of tool calls (or text), optionally computed from the conversation so far. */
type Turn = ({ tool: string; input: unknown } | { text: string })[] | ((messages: BetaMessageParam[]) => ({ tool: string; input: unknown } | { text: string })[]);
function scripted(turns: Turn[], opts: { refuseAt?: number } = {}) {
  const calls: MessageCreateParamsNonStreaming[] = [];
  let n = 0, id = 0;
  const create: CreateMessage = async params => {
    calls.push(structuredClone(params));
    const turn = turns[n++] ?? [{ text: "Done." }];
    const steps = typeof turn === "function" ? turn(params.messages) : turn;
    const content = steps.map(s => "tool" in s ? { type: "tool_use", id: `tu_${++id}`, name: s.tool, input: s.input } : { type: "text", text: s.text, citations: null }) as BetaContentBlock[];
    const refused = opts.refuseAt === n;
    return { id: `msg_${n}`, type: "message", role: "assistant", model: "claude-opus-5-5", content: refused ? [] : content, stop_reason: refused ? "refusal" : content.some(c => c.type === "tool_use") ? "tool_use" : "end_turn",
      stop_details: refused ? { type: "refusal", category: null, explanation: null } : null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 10, cache_read_input_tokens: 50, cache_creation_input_tokens: 0 } } as unknown as BetaMessage;
  };
  return { create, calls };
}

/** The JSON a tool returned for the most recent result in the conversation that matches `pick`. */
function lastResult(messages: BetaMessageParam[], pick: (o: Record<string, unknown>) => boolean): Record<string, unknown> {
  for (const m of [...messages].reverse()) if (m.role === "user" && Array.isArray(m.content))
    for (const b of m.content) if (b.type === "tool_result" && typeof b.content === "string") { try { const o = JSON.parse(b.content); if (pick(o)) return o; } catch { /* not JSON */ } }
  throw Error("no matching tool result");
}

describe("the reasoning loop", () => {
  it("retrieves evidence, calculates from it, is held to the evidence gates, and concludes with a traceable finding", async () => {
    const { create, calls } = scripted([
      [{ tool: "find_fields", input: { county: "GAINES", name_contains: "TEST" } }, { tool: "list_field_wells", input: { county: "GAINES", field: FIELD, offset: 0, limit: 10 } }],
      [{ tool: "record_hypothesis", input: { statement: "The field is a structural trap on the Wichita-Albany.", test: "Formation tops should show closure or consistent dip." } },
        ...["4216500001", "4216500002", "4216500003"].map(a => ({ tool: "get_completion_records", input: { api10: a } }))],
      [{ tool: "structure_from_tops", input: { formation: "WICHITA", completion_evidence: ["E3", "E4", "E5"] } }],
      [{ tool: "conclude", input: { finding: "The Wichita-Albany dips 999 ft/mile.", claims: [{ statement: "The top dips 999 ft/mile toward the east.", evidence: ["E6"] }], uncertainty: "Low.", limitations: [], further_research: [] } }],
      [...["E3", "E4", "E5"].map(e => ({ tool: "assess_evidence", input: { evidence: e, relevance: "high", reliability: "medium", reason: "Operator-filed top on an approved W-2." } })),
        { tool: "update_hypothesis", input: { id: "H1", status: "unresolved", evidence: ["E6"], reason: "Three wells show dip but cannot show closure." } }],
      messages => {
        const s = lastResult(messages, o => o.evidence === "E6") as { plane: { dipFtPerMile: number; downDipAzimuthDeg: number }; reliefFt: number };
        return [{ tool: "conclude", input: {
          finding: `Across the three wells with filed tops, the Wichita-Albany top dips about ${s.plane.dipFtPerMile} ft/mile toward azimuth ${s.plane.downDipAzimuthDeg} degrees.`,
          claims: [
            { statement: `The top lies between 3,000 and 3,100 ft below sea level, a relief of ${s.reliefFt} ft.`, evidence: ["E6"] },
            { statement: `A plane through the three tops dips ${s.plane.dipFtPerMile} ft/mile toward azimuth ${s.plane.downDipAzimuthDeg} degrees.`, evidence: ["E6"] },
          ], uncertainty: "Three wells; tops are operator picks.", limitations: ["Three wells cannot establish closure."], further_research: ["Tops from more wells."] } }];
      },
    ]);
    const r = await investigate({ question: "What is the structure of the Wichita-Albany in TEST FIELD?", adapters: adapters(), create, now: () => "2026-11-24T00:00:00Z" });

    expect(r.status).toBe("concluded");
    expect(r.turns).toBe(6);
    const s = r.ledger.evidence.get("E6")!.data as { wells: { subseaFt: number }[]; plane: { dipFtPerMile: number; downDipAzimuthDeg: number }; reliefFt: number };
    expect(s.wells.map(w => w.subseaFt)).toEqual([-3000, -3100, -3000]);
    expect(s.reliefFt).toBe(100);
    expect(s.plane.dipFtPerMile).toBeCloseTo(100, 0);
    expect(s.plane.downDipAzimuthDeg).toBe(90);
    expect(r.ledger.evidence.get("E6")!.derivedFrom).toEqual(["E3", "E4", "E5"]);

    const rejected = r.ledger.entries.find(e => e.type === "conclusion_rejected");
    expect(rejected && rejected.type === "conclusion_rejected" && rejected.problems.join(" ")).toMatch(/states 999, which appears in none of E6.*Assess the evidence the finding relies on before concluding: E3, E4, E5/);
    expect(r.ledger.finding!.claims).toHaveLength(2);

    // every model turn received the tools and system prompt, and each turn's tool results came back in one user message
    expect(calls.every(c => c.tools?.length === 16 && typeof c.system === "string")).toBe(true);
    const turn2Results = calls[2].messages.at(-1)!;
    expect(Array.isArray(turn2Results.content) && turn2Results.content.filter(b => b.type === "tool_result")).toHaveLength(4);

    const md = auditMarkdown(r);
    expect(md).toMatch(/## Finding[\s\S]*\[E6\][\s\S]*## Conclusions rejected by the evidence gates[\s\S]*states 999[\s\S]*\*\*H1\*\*[\s\S]*unresolved[\s\S]*## Evidence register/);
    expect(md).toMatch(/\| E3 \| TRRC W-2 filing, packet P1; https:\/\/webapps\.rrc\.texas\.gov\/CMPL\/x\?packetSummaryId=1; sha256 abc… \| well: 4216500001 .* relevance high, reliability medium/);
  });

  it("refuses a calculation input that is not in the cited evidence, and stops without a finding when the model will not conclude", async () => {
    const { create } = scripted([
      [{ tool: "list_field_wells", input: { county: "GAINES", field: FIELD, offset: 0, limit: 10 } }],
      [{ tool: "oil_in_place", input: { inputs: [{ name: "porosity", evidence: "E1", value: 0.12, unit: "fraction" }], saturation_basis: "initial" } }],
      [{ text: "Porosity is typically 12% in this play." }], [{ text: "I cannot continue." }], [{ text: "Stopping." }],
    ]);
    const r = await investigate({ question: "How much oil is in place?", adapters: adapters(), create });
    expect(r.status).toBe("no_finding");
    const refusedCalc = r.ledger.entries.find(e => e.type === "tool_result" && e.tool === "oil_in_place");
    expect(refusedCalc && refusedCalc.type === "tool_result" && !refusedCalc.ok && refusedCalc.note).toMatch(/porosity: 0\.12 does not appear in E1/);
    expect([...r.ledger.evidence.values()].some(e => e.tool === "oil_in_place")).toBe(false);
    expect(r.ledger.finding).toBeNull();
  });

  it("stops on a model refusal without running any tool", async () => {
    const { create } = scripted([[{ tool: "find_fields", input: { county: "GAINES", name_contains: "" } }]], { refuseAt: 1 });
    const r = await investigate({ question: "q", adapters: adapters(), create });
    expect(r.status).toBe("refused");
    expect(r.ledger.evidence.size).toBe(0);
  });

  it("records a failed source as a tool error the model sees, not as an empty answer", async () => {
    const { create, calls } = scripted([[{ tool: "list_field_wells", input: { county: "GAINES", field: FIELD, offset: 0, limit: 5 } }], [{ tool: "get_completion_records", input: { api10: "4216500001" } }], [{ text: "x" }], [{ text: "x" }], [{ text: "x" }]]);
    await investigate({ question: "q", adapters: adapters({ completions: async api10 => ({ api10, status: "failed", detail: "TRRC timeout", filings: [] }) }), create });
    const res = calls[2].messages.at(-1)!;
    expect(Array.isArray(res.content) && res.content[0]).toMatchObject({ type: "tool_result", is_error: true, content: expect.stringMatching(/TRRC completions query failed: TRRC timeout/) });
  });
});

describe("traceability of stated numbers", () => {
  const ledger = new Ledger();
  const e = ledger.addEvidence({ tool: "t", summary: "s", source: { label: "x" }, scope: { level: "lease", subject: "8A-60509" }, data: { cumulativeOilBbl: 1881182, subseaFt: -1541.5, topTvdFt: 4992 } });
  it("skips identifiers and small counts, scales millions, and matches magnitudes of signed values", () => {
    expect(statedNumbers("API 42-165-37711 on lease 8A-60509 in 7 wells").filter(n => !n.exempt)).toEqual([]);
    expect(traceClaims([{ statement: "Lease 8A-60509 produced 1.88 million bbl; the top is 1,541.5 ft below sea level at 4,992 ft.", evidence: [e.id] }], ledger)).toEqual([]);
  });
  it("flags a number the cited evidence does not contain, an unknown id and an uncited claim", () => {
    const p = traceClaims([{ statement: "Porosity averages 12.5%.", evidence: [e.id] }, { statement: "x", evidence: ["E99"] }, { statement: "y", evidence: [] }], ledger);
    expect(p.join(" ")).toMatch(/states 12\.5, which appears in none of E1.*cites E99, which is not in the ledger.*Claim 3 \("y"\) cites no evidence/);
  });
});
