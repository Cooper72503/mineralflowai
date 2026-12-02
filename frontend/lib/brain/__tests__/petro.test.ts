import { describe, expect, it } from "vitest";
import { Ledger } from "../ledger";
import { runTool, type BrainAdapters, type ToolContext } from "../tools";
import { _resetLogCache } from "../tools-petro";
import { RASTER_VALIDATION } from "../../geology/ingest/raster-log";
import { W2_UNITS } from "../tool-kit";

// Synthetic anhydritic dolomite, built forward from Kerans-style end members (dolomite 2.87 g/cm3, 4 pu, 43.5 us/ft;
// anhydrite 2.95, −0.2 pu, 50; fluid 1.0, 100 pu, 150), limestone-scaled neutron, and Archie with m = 2.14·0.1 + 1.76, n 2, Rw 0.2, no a.
const zone = (d: number) => (d <= 4530 ? { phi: 0.01, vd: 0.09, va: 0.9, sw: 1 } : d <= 4570 ? { phi: 0.12, vd: 0.85, va: 0.03, sw: 0.35 } : { phi: 0.1, vd: 0.88, va: 0.02, sw: 1 });
const M = 2.14 * 0.1 + 1.76;
function las(opts: { density: boolean }) {
  const rows: string[] = [];
  for (let d = 4500; d <= 4600; d += 0.5) {
    const z = zone(d), rho = z.phi + z.vd * 2.87 + z.va * 2.95, n = (z.phi * 100 + z.vd * 4 - z.va * 0.2) / 100, dt = z.phi * 150 + z.vd * 43.5 + z.va * 50, rt = 0.2 / (z.phi ** M * z.sw ** 2);
    rows.push([d.toFixed(1), "15", ...(opts.density ? [rho.toFixed(5)] : []), n.toFixed(5), dt.toFixed(4), rt.toFixed(4)].join(" "));
  }
  return `~V\n VERS. 2.0 :\n WRAP. NO :\n~W\n STRT.FT 4500 :\n STOP.FT 4600 :\n STEP.FT 0.5 :\n NULL. -999.25 :\n UWI . 42-165-00001 :\n~C\n DEPT.FT :\n GR .GAPI :\n${opts.density ? " RHOB.G/CC :\n" : ""} NPHI.V/V :\n DT .US/F :\n ILD .OHMM :\n~P\n MATR. LIMESTONE : neutron matrix\n~A\n${rows.join("\n")}\n`;
}

function ctxWith(text: string): ToolContext {
  _resetLogCache();
  const ledger = new Ledger(() => "2026-11-30T00:00:00Z");
  const ctx: ToolContext = { ledger, adapters: { uploadedLogs: async () => [{ name: "t.las", sha256: "b".repeat(64), bytes: text.length, text }] } as unknown as BrainAdapters, question: "q", wells: new Map(), cache: {} };
  ledger.addEvidence({ tool: "search_published_studies", kind: "published", summary: "matrix values", source: { label: "Kerans and others (1992)", locator: "p. 140, Table 9" }, scope: { level: "field", subject: "Seminole San Andres Unit" },
    units: { "parameters.density, dolomite": "g/cm3", "parameters.density, anhydrite": "g/cm3", "parameters.density, pore fluid": "g/cm3", "parameters.CNL, dolomite": "pu", "parameters.CNL, anhydrite": "pu", "parameters.CNL, pore fluid": "pu", "parameters.acoustic, dolomite": "us/ft", "parameters.acoustic, pore fluid": "us/ft" },
    data: { parameters: { "density, dolomite": 2.87, "density, anhydrite": 2.95, "density, pore fluid": 1.0, "CNL, dolomite": 4, "CNL, anhydrite": -0.2, "CNL, pore fluid": 100, "acoustic, dolomite": 43.5, "acoustic, pore fluid": 150 } } }); // E1
  ledger.addEvidence({ tool: "search_published_studies", kind: "published", summary: "Archie", source: { label: "Lucia and others (1995)", locator: "p. 26" }, scope: { level: "field", subject: "Seminole San Andres Unit" },
    units: { "parameters.Rw": "ohm-m", "parameters.n": "dimensionless", "parameters.m intercept": "dimensionless", "parameters.m slope on φsv/φt": "dimensionless" },
    data: { expression: "Sw = (Rw / (φ^m · Rt))^(1/n), with m = 2.14·(φsv/φt) + 1.76", parameters: { Rw: 0.2, n: 2, "m intercept": 1.76, "m slope on φsv/φt": 2.14 } } }); // E2
  ledger.addEvidence({ tool: "record", kind: "measurement", summary: "requester criteria", source: { label: "test criteria" }, scope: { level: "well", subject: "x" }, units: { phi: "fraction", sw: "fraction", hmin: "ft", vug: "fraction" }, data: { phi: 0.06, sw: 0.5, hmin: 5, vug: 0.1 } }); // E3
  ledger.addEvidence({ tool: "get_completion_records", kind: "record", summary: "W-2", source: { label: "W-2" }, scope: { level: "well", subject: "4216500001" }, units: W2_UNITS,
    data: { formationTops: [{ formation: "SAN ANDRES", tvdFt: 4400 }], perforations: [{ fromFt: 4540, toFt: 4550 }], potentialTest: { oilBopd: 20 } } }); // E4
  return ctx;
}
const E = (evidence: string, path: string) => ({ evidence, path }), none = E("", "");
const K = (p: string) => E("E1", `parameters.${p}`);
const legacy = { top_ft: 4500, base_ft: 4600, formation: "SAN ANDRES", matrix_density: none, fluid_density: none, archie_a: none, archie_m: none, archie_n: E("E2", "parameters.n"), rw: E("E2", "parameters.Rw"), gr_clean: none, gr_shale: none, porosity_cutoff: E("E3", "phi"), sw_cutoff: E("E3", "sw"), vshale_cutoff: none };
const lith = { lithology_method: "density-neutron", neutron_values_basis: "limestone",
  lithology_minerals: [{ name: "dolomite", density: K("density, dolomite"), neutron: K("CNL, dolomite"), sonic: none, pe: none }, { name: "anhydrite", density: K("density, anhydrite"), neutron: K("CNL, anhydrite"), sonic: none, pe: none }],
  lithology_fluid: { density: K("density, pore fluid"), neutron: K("CNL, pore fluid"), sonic: none, pe: none } };
const out = async (ctx: ToolContext, tool: string, input: unknown) => { const r = await runTool(tool, input, ctx); if (r.isError) throw Error(r.content); return JSON.parse(r.content); };

describe("evaluate_log_interval on an anhydritic dolomite", () => {
  it("solves porosity and dolomite/anhydrite, variable-m Sw, intervals, formation, completion and oil saturation from evidence", async () => {
    const ctx = ctxWith(las({ density: true }));
    await out(ctx, "list_uploaded_logs", {});
    const r = await out(ctx, "identify_hydrocarbon_intervals", { log_id: "bbbbbbbbbbbb", ...legacy, porosity_model: "neutron-density", nd_method: "mineral_solution", ...lith,
      saturation_model: "archie_variable_m", m_slope: E("E2", "parameters.m slope on φsv/φt"), m_intercept: E("E2", "parameters.m intercept"), vug_ratio: E("E3", "vug"),
      min_thickness: E("E3", "hmin"), tops: E("E4", "formationTops"), perforations: E("E4", "perforations"),
      fluid_evidence: [{ evidence: "E4", path: "potentialTest.oilBopd", kind: "test_recovered_oil", top: E("E4", "perforations[0].fromFt"), base: E("E4", "perforations[0].toFt") }] });
    expect(r.models).toMatchObject({ porosity: "neutron-density", porosityDetail: "mineral_solution", saturation: "archie_variable_m", lithology: "density-neutron" });
    expect(r.porosity.p50).toBeCloseTo(0.1, 3);
    expect(r.lithologyDetail.dominantShare.find((x: { label: string }) => x.label === "anhydrite").fraction).toBeCloseTo(61 / 201, 2);
    expect(r.hydrocarbonIntervals).toHaveLength(1);
    expect(r.hydrocarbonIntervals[0]).toMatchObject({ topFt: 4530.3, baseFt: 4570.3, thicknessFt: 40, formation: "SAN ANDRES", completion: { status: "partly_completed", completedFt: 10 } });
    expect(r.hydrocarbonIntervals[0].meanSw).toBeCloseTo(0.35, 3);
    expect(r.hydrocarbonIntervals[0].fluidEvidence[0]).toMatch(/oilBopd = 20/);
    expect(r.netReservoirFt).toBe(70); // 140 reservoir samples × 0.5 ft (61 anhydrite samples fail)
    expect(r.netPay.netFt).toBeCloseTo(40, 0);
    expect(r.oilSaturation).not.toBeNull();
    expect(r.parameters["dolomite.density"]).toMatchObject({ value: 2.87, evidence: "E1" });
    const e = ctx.ledger.evidence.get(r.evidence)!;
    expect((e.data as { curve: { nphi: number; lith: string }[] }).curve[0]).toMatchObject({ lith: "anhydrite" });
    expect(e.derivedFrom).toEqual(expect.arrayContaining(["E1", "E2", "E3", "E4"]));
  });
  it("withholds oil saturation without fluid evidence and needs a minimum thickness for intervals", async () => {
    const ctx = ctxWith(las({ density: true }));
    await out(ctx, "list_uploaded_logs", {});
    const r = await out(ctx, "evaluate_log_interval", { log_id: "bbbbbbbbbbbb", ...legacy, porosity_model: "neutron-density", nd_method: "mineral_solution", ...lith, saturation_model: "archie_variable_m", m_slope: E("E2", "parameters.m slope on φsv/φt"), m_intercept: E("E2", "parameters.m intercept"), vug_ratio: E("E3", "vug") });
    expect(r.oilSaturation).toBeNull();
    expect(r.hydrocarbonIntervals).toEqual([]);
    expect(r.flags.join(" ")).toMatch(/no minimum thickness[\s\S]*|No fluid evidence/);
  });
  it("computes sonic porosity on a log without density, and refuses a model whose parameter is missing", async () => {
    const ctx = ctxWith(las({ density: false }));
    await out(ctx, "list_uploaded_logs", {});
    const r = await out(ctx, "evaluate_log_interval", { log_id: "bbbbbbbbbbbb", ...legacy, porosity_model: "sonic", sonic_model: "wyllie", dt_matrix: K("acoustic, dolomite"), dt_fluid: K("acoustic, pore fluid") });
    expect(r.models.porosity).toBe("sonic");
    expect(r.samples.evaluated).toBe(201);
    const bad = await runTool("evaluate_log_interval", { log_id: "bbbbbbbbbbbb", ...legacy, porosity_model: "neutron", neutron_values_basis: "sandstone", neutron_matrix: K("CNL, dolomite"), neutron_fluid: K("CNL, pore fluid") }, ctx);
    expect(bad.isError).toBe(true);
    expect(bad.content).toMatch(/sandstone scale but the log is limestone-scaled/);
  });
  it("accepts a usable digitized scan and refuses an unusable one", async () => {
    const ctx = ctxWith(las({ density: false }));
    const ok = ctx.ledger.addEvidence({ tool: "digitize_scanned_log", kind: "measurement", summary: "digitized", source: { label: "scan" }, scope: { level: "well", subject: "x" }, units: {}, data: { scan: { id: "s", source: "USGS scan", sha256: "c", page: 1 }, usable: true, confidence: 0.8, qc: [], validation: "test", lasText: las({ density: false }) } });
    const sonicArgs = { log_id: ok.id, ...legacy, porosity_model: "sonic", sonic_model: "raymer_hunt_gardner", dt_matrix: K("acoustic, dolomite"), dt_fluid: K("acoustic, pore fluid") };
    // Marked usable, but its curve families have not passed validation against original digital logs: refused.
    const refused = await runTool("evaluate_log_interval", sonicArgs, ctx);
    expect(refused.isError).toBe(true);
    expect(refused.content).toMatch(/not passed validation against original digital logs; digitized curves of that kind cannot enter reservoir calculations/);
    const saved = { ...RASTER_VALIDATION.passed };
    Object.assign(RASTER_VALIDATION.passed, { gamma_ray: true, neutron: true, sonic: true, resistivity: true });
    let r;
    try { r = await out(ctx, "evaluate_log_interval", sonicArgs); }
    finally { for (const k of Object.keys(RASTER_VALIDATION.passed)) delete RASTER_VALIDATION.passed[k]; Object.assign(RASTER_VALIDATION.passed, saved); }
    expect(r.log.digitized).toBe(true);
    expect(r.flags[0]).toMatch(/digitized from a raster scan/);
    const no = ctx.ledger.addEvidence({ tool: "digitize_scanned_log", kind: "measurement", summary: "digitized", source: { label: "scan" }, scope: { level: "well", subject: "x" }, units: {}, data: { usable: false, qc: [{ check: "depth calibration", passed: false, detail: "" }] } });
    const n = await runTool("evaluate_log_interval", { log_id: no.id, ...legacy }, ctx);
    expect(n.content).toMatch(/not usable \(depth calibration\)/);
  });
});

describe("attached logs belong to their own investigation", () => {
  it("two investigations in one process each see only their own files", async () => {
    const mk = (name: string, sha: string, text: string): ToolContext => ({ ledger: new Ledger(() => "2026-12-02T00:00:00Z"), question: "q", wells: new Map(), cache: {},
      adapters: { uploadedLogs: async () => [{ name, sha256: sha.repeat(64), bytes: text.length, text }] } as unknown as BrainAdapters });
    const a = mk("first.las", "a", las({ density: true })), b = mk("second.las", "c", las({ density: false }));
    const ra = await out(a, "list_uploaded_logs", {}), rb = await out(b, "list_uploaded_logs", {});
    expect(ra.logs.map((l: { file: string }) => l.file)).toEqual(["first.las"]);
    expect(rb.logs.map((l: { file: string }) => l.file)).toEqual(["second.las"]);
    const none: ToolContext = { ...mk("x", "d", ""), adapters: { uploadedLogs: async () => [] } as unknown as BrainAdapters, cache: {} };
    expect((await out(none, "list_uploaded_logs", {})).logs).toEqual([]);
  });
});

describe("digitized-scan evidence is never a direct calculation input", () => {
  it("refuses a digitization's numbers (confidence, scale, values) as porosity, saturation or any input", async () => {
    const ctx: ToolContext = { ledger: new Ledger(() => "2026-12-02T00:00:00Z"), adapters: {} as BrainAdapters, question: "q", wells: new Map(), cache: {} };
    const d = ctx.ledger.addEvidence({ tool: "digitize_scanned_log", kind: "calculated", summary: "digitized NPHI", source: { label: "scan" }, scope: { level: "well", subject: "x" },
      units: { confidence: "fraction", "curves[].scale.left": "v/v" }, data: { usable: true, confidence: 0.2, curves: [{ mnemonic: "NPHI", unit: "v/v", track: 2, scale: { left: 0.45, right: -0.15, log: false } }] } });
    const r = await runTool("oil_in_place", { saturation_basis: "initial", inputs: [{ name: "porosity", evidence: d.id, path: "confidence" }] }, ctx);
    expect(r.isError).toBe(true);
    expect(r.content).toMatch(/scanned-log digitization; its values are not rock or fluid properties/);
  });
});
