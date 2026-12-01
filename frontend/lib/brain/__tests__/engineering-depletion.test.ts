import { describe, expect, it } from "vitest";
import { add, ctxFor, fails, leaseProduction, noRange, out, published, R } from "./engineering-fixtures";
import type { FieldProductionSummary } from "../contracts";

const args = (o: Partial<{ subject: string; ooip: { evidence: string; path: string }; ooip_is_original: boolean; production_evidence: string[]; bulk_field: string; first_production: { evidence: string; path: string }; same_reservoir_basis: string }>) =>
  ({ subject: "Seminole", ooip: noRange, ooip_is_original: true, production_evidence: [], bulk_field: "", first_production: noRange, same_reservoir_basis: "", ...o });
const seminoleCum = async (ctx: ReturnType<typeof ctxFor>) => {
  const s = await out(ctx, "search_published_studies", { terms: "Seminole cumulative", field_name: "", county: "" });
  return s.measurements.find((m: { measurement: string }) => m.measurement === "ri116-seminole-cumulative-oil").evidence as string;
};

describe("historical_recovery and remaining_oil_in_place", () => {
  it("uses the registered Seminole cumulative (RI 116, 274.0 MMbbl since first production, as of 1979) against a stated OOIP, carrying its range", async () => {
    const ctx = ctxFor();
    const cum = await seminoleCum(ctx);
    const n = published(ctx, 1100, "MMstb", { low: 1000, high: 1200, subject: "Seminole" });
    const h = await out(ctx, "historical_recovery", args({ ooip: R(n.id), production_evidence: [cum] }));
    expect(h.classification).toBe("historical");
    expect(h.calc.value.central).toBeCloseTo(274 / 1100, 9);
    expect(h.calc.value.low).toBeCloseTo(274 / 1200, 9);
    expect(h.calc.value.asOf).toBe("1979-01-01");
    expect(h.calc.value.coverage).toBe("since_first_production");
    expect(h.calc.flags.join(" ")).toMatch(/stated by the investigation, not by its source/);
    const r = await out(ctx, "remaining_oil_in_place", args({ ooip: R(n.id), production_evidence: [cum] }));
    expect(r.classification).toBe("in_place");
    expect(r.calc.value.central).toBe(826e6); expect(r.calc.value.low).toBe(726e6); expect(r.calc.value.high).toBe(926e6);
    expect(r.applicability.join(" ")).toMatch(/Inventory only/);
  });

  it("states that lease production online from 1993 understates recovery, and stops remaining oil naming the earlier production it needs", async () => {
    const ctx = ctxFor();
    const p = leaseProduction(ctx, "1993-01", Array(120).fill(10_000));
    const n = published(ctx, 50, "MMstb", { subject: "8A-99999" });
    const h = await out(ctx, "historical_recovery", args({ subject: "Test unit", ooip: R(n.id), production_evidence: [p.id] }));
    expect(h.calc.value.central).toBeCloseTo(1.2e6 / 50e6, 9);
    expect(h.calc.value.coverage).toBe("partial");
    expect(h.calc.flags.join(" ")).toMatch(/online lease history begins in January 1993/);
    const r = await out(ctx, "remaining_oil_in_place", args({ subject: "Test unit", ooip: R(n.id), production_evidence: [p.id] }));
    expect(r.calc.status).toBe("stopped");
    expect(r.needed.join(" ")).toMatch(/cumulative oil produced before 1993-01/);
  });

  it("treats a series as complete only with evidence of first production inside it, and splices a dated cumulative with later months", async () => {
    const ctx = ctxFor();
    const p = leaseProduction(ctx, "2001-03", Array(60).fill(5_000));
    const disc = add(ctx, { tool: "get_completion_records", kind: "record", units: {}, scope: { level: "lease", subject: "8A-99999" }, data: { completedOn: "2001-03-15" } });
    const n = published(ctx, 10, "MMstb", { subject: "8A-99999" });
    const r = await out(ctx, "remaining_oil_in_place", args({ subject: "Test unit", ooip: R(n.id), production_evidence: [p.id], first_production: { evidence: disc.id, path: "completedOn" } }));
    expect(r.calc.value.central).toBe(10e6 - 300_000);
    expect(r.calc.value.asOf).toBe("2006-03-01");
    // A cumulative to 1979 plus monthly volumes that start only in 1993 leaves a gap.
    const cum = await seminoleCum(ctx);
    const late = leaseProduction(ctx, "1993-01", Array(12).fill(1_000), "Seminole");
    const N = published(ctx, 1100, "MMstb", { subject: "Seminole" });
    const h = await out(ctx, "historical_recovery", args({ ooip: R(N.id), production_evidence: [cum, late.id] }));
    expect(h.calc.value.npBbl).toBe(274e6 + 12_000);
    expect(h.calc.value.coverage).toBe("partial");
    expect(h.calc.flags.join(" ")).toMatch(/leaving a gap/);
  });

  it("reads field production from the bulk TRRC field tables when the server has them, and says so when it does not", async () => {
    const ctx = ctxFor();
    const n = published(ctx, 100, "MMstb", { subject: "TEST (SAN ANDRES)" });
    expect(await fails(ctx, "historical_recovery", args({ subject: "Test field", ooip: R(n.id), bulk_field: "12345678" }))).toMatch(/bulk field tables are not available/);
    const summary: FieldProductionSummary = { fieldNo: "12345678", fieldName: "TEST (SAN ANDRES)", district: "8A", discoveryDate: "1950-01-01", depthFt: 5200, cumulativeOilBbl: 30e6, cumulativeGasMcf: null, asOf: "2024-12-31",
      annual: [{ year: 2023, oilBbl: 400_000, gasMcf: null }, { year: 2024, oilBbl: 380_000, gasMcf: null }], source: { dataset: "TRRC Oil Annual Report Field Tables", file: "olf334.txt", sha256: "x".repeat(64) } };
    ctx.adapters.bulk = { fieldProduction: async () => summary } as unknown as NonNullable<typeof ctx.adapters.bulk>;
    const h = await out(ctx, "historical_recovery", args({ subject: "Test field", ooip: R(n.id), bulk_field: "12345678" }));
    expect(h.calc.value.central).toBeCloseTo(0.3, 9);
    expect(h.calc.value.coverage).toBe("since_first_production");
    const rec = [...ctx.ledger.evidence.values()].find(e => e.tool === "bulk_field_production")!;
    expect(ctx.ledger.evidence.get(h.evidence)!.derivedFrom).toContain(rec.id);
  });

  it("requires a stated basis when production and oil in place share no subject, refuses comparison-only OOIP and reserves framing", async () => {
    const ctx = ctxFor();
    const p = leaseProduction(ctx, "1993-01", Array(24).fill(1_000));
    const n = published(ctx, 5, "MMstb", { subject: "Somewhere else" });
    expect(await fails(ctx, "historical_recovery", args({ subject: "Unit", ooip: R(n.id), production_evidence: [p.id] }))).toMatch(/do not share a subject/);
    const ok = await out(ctx, "historical_recovery", args({ subject: "Unit", ooip: R(n.id), production_evidence: [p.id], same_reservoir_basis: "The OOIP area is the hull of this lease's wells." }));
    expect(ok.calc.flags.join(" ")).toMatch(/investigation's statement/);
    const s = await out(ctx, "search_published_studies", { terms: "Seminole original oil", field_name: "", county: "" });
    const lucia = s.measurements.find((m: { measurement: string }) => m.measurement === "lucia-seminole-ooip-as-printed").evidence;
    expect(await fails(ctx, "historical_recovery", args({ ooip: R(lucia), production_evidence: [p.id] }))).toMatch(/comparison-only/);
    expect(await fails(ctx, "remaining_oil_in_place", args({ subject: "Possible reserves", ooip: R(n.id) }))).toMatch(/never classifies/);
  });

  it("stops and lists what is missing with no evidence at all", async () => {
    const r = await out(ctxFor(), "historical_recovery", args({}));
    expect(r.calc.status).toBe("stopped");
    expect(r.calc.missing).toEqual(["original oil in place for this reservoir", "cumulative oil production with its as-of date"]);
  });
});
