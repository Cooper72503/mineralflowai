import { describe, expect, it } from "vitest";
import { buildReport, SECTION_GROUPS } from "../model";
import { fixtureInvestigation, partialInvestigation } from "./fixture";

describe("report model from every evidence type", () => {
  const m = buildReport(fixtureInvestigation());

  it("numbers twenty sections once, in order", () => {
    expect(m.sections.map(s => s.n)).toEqual(Array.from({ length: 20 }, (_, k) => String(k + 1).padStart(2, "0")));
    expect(m.sections.map(s => s.key)).toContain("hc");
  });

  it("completes every assessment component for the full fixture", () => {
    expect(m.assessment.components.filter(c => c.status !== "completed").map(c => c.key)).toEqual([]);
    expect(m.assessment.partial).toBe(false);
  });

  it("labels a partial investigation partial and names what is missing", () => {
    const p = buildReport(partialInvestigation());
    expect(p.assessment.partial).toBe(true);
    expect(p.assessment.statement).toMatch(/^Partial assessment: \d+ of 13/);
    expect(p.assessment.statement).toMatch(/not a complete reservoir assessment/);
    for (const k of ["rock", "volumes", "economics", "recommendation", "production"]) expect(p.assessment.components.find(c => c.key === k)!.status).toBe("not_completed");
    expect(p.metrics[1]).toMatchObject({ label: "Assessment", value: "Partial" });
  });

  it("shows a CO2 screen with the EOR results, without completing the recovery assessment on its own", () => {
    const inv = partialInvestigation();
    const criteria = [{ criterion: "Oil gravity", status: "meets", detail: "32 degAPI; criterion > 25 °API" }, { criterion: "Oil viscosity at reservoir conditions", status: "undetermined", detail: "Reservoir-condition oil viscosity — not documented." },
      { criterion: "Oil saturation in the target", status: "undetermined", detail: "not documented" }, { criterion: "Depth", status: "meets", detail: "5000 ft; criterion > 2,500 ft" }];
    (inv.result.ledger.evidence as unknown[]).push({ id: "E900", tool: "co2_eor_screening", kind: "calculated", summary: "CO2 screening: undetermined", source: { label: "MineralFlow EOR engine (documented CO2-miscible screening criteria)" }, scope: { level: "well", subject: "CO2 EOR screening" },
      data: { status: "calculated", quantity: "CO2 miscible-flood screening", value: { overall: "undetermined", criteria }, unit: "screen", equation: "each documented property against the published criterion", method: "Preliminary screening", inputs: [], flags: ["Screening identifies candidates only; it does not establish recoverable oil."], regionalInputs: true } });
    const p = buildReport(inv);
    const co2 = p.engineering.find(x => x.tool === "co2_eor_screening")!;
    expect(co2).toMatchObject({ group: "eor", classificationLabel: "Screening", status: "calculated", title: "CO2 miscible-flood screening" });
    expect(SECTION_GROUPS.recovery).toContain(co2.group);
    expect(co2.result).toBe("Undetermined against the published CO2-miscible criteria (2 of 4 met)");
    expect(co2.table!.rows.map(r => r[0])).toEqual(criteria.map(c => c.criterion));
    expect(co2.flags.join(" ")).toMatch(/regional values, not measurements/);
    const rec = p.assessment.components.find(c => c.key === "recovery")!;
    expect(rec.status).toBe("partial");
    expect(rec.detail).toMatch(/CO2 screening only, no recoverable volume/);
  });

  it("reads petrophysics: one interval and one log panel per evaluation", () => {
    expect(m.petro).toHaveLength(2);
    const pay = m.petro[0];
    expect(pay.models.find(x => x.label === "Saturation" || x.label === "Water saturation")!.value).toBe("Archie");
    expect(pay.parameters.find(x => x.name.startsWith("Matrix density"))).toMatchObject({ value: "2.87 g/cm3" });
    expect(pay.stats.map(s => s.property)).toEqual(["Porosity (fraction)", "Water saturation (fraction)", "Oil saturation (fraction)", "Shale volume (fraction)"]);
    expect(pay.netPay).toMatch(/^70 ft of 200 ft/);
    expect(m.petro[1].netPay).toMatch(/^Not computed: No water-saturation model/);
    expect(m.panels.logs.map(p => p.kind)).toEqual(["figure", "figure"]);
  });

  it("lists hydrocarbon intervals with their fluid evidence, and marks log-only indications", () => {
    expect(m.hcIntervals).toHaveLength(2);
    expect(m.hcIntervals[0].fluidEvidence).toMatch(/tested 65 bbl\/d oil/);
    expect(m.hcIntervals[1].fluidEvidence).toMatch(/log indication only/);
  });

  it("draws digitized curves only when the scan passed QC", () => {
    expect(m.panels.digitized.map(p => p.kind)).toEqual(["figure", "unavailable"]);
    expect(m.panels.digitized[1].kind === "unavailable" && m.panels.digitized[1].reason).toMatch(/depth calibration residual/);
  });

  it("carries every engineering result once, with classification, inputs, assumptions and stop reasons", () => {
    const groups = new Set(m.engineering.map(x => x.group));
    for (const g of ["acreage", "thickness", "volumetrics", "depletion", "material_balance", "recovery", "eor", "forecast", "economics", "sensitivity", "legacy_oip"]) expect(groups.has(g as never)).toBe(true);
    const shown = Object.values(SECTION_GROUPS).flat();
    for (const x of m.engineering) expect(shown).toContain(x.group);
    const v = m.engineering.find(x => x.group === "volumetrics")!;
    expect(v).toMatchObject({ classificationLabel: "In place", status: "calculated" });
    expect(v.result).toMatch(/^12,600,000 stb central \(low 9,100,000, high 16,200,000\)/);
    expect(v.inputs.map(i => i.symbol)).toEqual(["A", "h", "φ", "Swi", "Bo"]);
    const mb = m.engineering.find(x => x.group === "material_balance")!;
    expect(mb.stop!.missing).toContain("reservoir pressure history");
    expect(m.engineering.find(x => x.group === "economics")!.assumptions.map(a => a.basis)).toEqual(["Evidence", "Requester", "Published default"]);
    expect(m.panels.series[m.engineering.find(x => x.group === "forecast")!.ref][0].kind).toBe("figure");
  });

  it("reports production, regional profiles, data requests and stopped calculations", () => {
    expect(m.production.leases).toHaveLength(1);
    expect(m.production.declines[0].remaining).toMatch(/not reserves/);
    expect(m.production.fields[0].name).toBe("FIXTURE (SAN ANDRES)");
    expect(m.panels.fieldProduction[0].kind).toBe("figure");
    expect(m.panels.regionalProfiles[0].kind).toBe("figure");
    expect(m.dataRequests.map(r => r.item)).toEqual(["Reservoir pressure history and PVT study", "Core analysis for the San Andres at the subject"]);
    expect(m.stoppedCalculations.map(s => s.title)).toEqual(expect.arrayContaining(["Material balance"]));
    expect(m.development.furtherResearch).toEqual(["Core analysis."]);
  });

  it("reads field production stored without the contract's source and asOf (the bulk tool's earlier shape)", () => {
    const inv = fixtureInvestigation();
    const E = inv.result.ledger.evidence as { tool: string; data: Record<string, unknown>; source: { label: string } }[];
    const f = E.find(e => e.tool === "get_field_production")!;
    const { source: _s, asOf, ...rest } = f.data as Record<string, unknown>;
    f.data = { ...rest, cumulativeThrough: asOf };
    f.source = { label: "TRRC Oil Annual Report Field Tables (olf334), report year 2025" };
    const r = buildReport(inv);
    expect(r.production.fields[0].asOf).toBe(asOf);
    expect((r.panels.fieldProduction[0] as { caption: string }).caption).toMatch(/as listed in TRRC Oil Annual Report Field Tables \(olf334\), report year 2025/);
  });

  it("spans lease production to the last reported month, and lists a lease as unread only when no call for it succeeded", () => {
    const inv = fixtureInvestigation();
    const E = inv.result.ledger.evidence as { tool: string; data: { monthly: { month: string; oilBbl: number | null }[]; lastMonth?: string } }[];
    const l = E.find(e => e.tool === "get_lease_production")!;
    l.data.monthly = [...l.data.monthly, { month: "2025-01", oilBbl: null }, { month: "2025-02", oilBbl: null }];
    l.data.lastMonth = "2025-02";
    const entries = inv.result.ledger.entries as Record<string, unknown>[];
    const top = Math.max(...entries.map(e => e.seq as number));
    entries.push({ seq: top + 1, type: "tool_call", tool: "get_lease_production", input: { district: "08", lease: "12345" } }, { seq: top + 2, type: "tool_result", tool: "get_lease_production", ok: false },
      { seq: top + 3, type: "tool_call", tool: "get_lease_production", input: { district: "08", lease: "77777" } }, { seq: top + 4, type: "tool_result", tool: "get_lease_production", ok: false });
    const r = buildReport(inv);
    expect(r.production.leases[0].span).toBe("2017-01 to 2024-12");
    const cap = (r.panels.production as { caption?: string }).caption ?? "";
    expect(cap).toMatch(/could not be read: lease 08-77777\./);
    expect(cap).not.toMatch(/08-12345\./);
  });

  it("never calls an estimate reserves", () => {
    const { provenance: _p, ...rest } = m;
    const text = JSON.stringify(rest);
    expect(text).not.toMatch(/\b(proved|probable|possible) reserves/i);
    for (const hit of text.matchAll(/reserves/gi)) expect(text.slice(Math.max(0, hit.index! - 6), hit.index)).toMatch(/not (a )?$/i);
  });
});

describe("report PDF", () => {
  it("renders the full and the partial fixture without error", async () => {
    const { renderInvestigationReport } = await import("../pdf");
    const { PDFDocument } = await import("pdf-lib");
    for (const inv of [fixtureInvestigation(), partialInvestigation()]) {
      const pdf = await renderInvestigationReport(buildReport(inv));
      expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
      expect((await PDFDocument.load(pdf)).getPageCount()).toBeGreaterThan(8);
    }
  }, 60_000);
});
