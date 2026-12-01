import { describe, expect, it } from "vitest";
import { ctxFor, fails, noRange, out, published, R } from "./engineering-fixtures";
import { GAINES_ROZ_PARTITIONS } from "../../geology/san-andres-roz";
import { NOT_RESERVES } from "../../engineering/recovery";

const args = (o: Record<string, unknown>) => ({ subject: "Seminole", ooip: noRange, ooip_is_original: true, production_evidence: [], bulk_field: "", first_production: noRange, same_reservoir_basis: "", factors: [], requester_assumptions: [], ...o });
const FIELD_IN_PARTITION: Record<number, string> = { 1: "WASSON", 2: "HAVEMEYER", 3: "SEMINOLE (SAN ANDRES)", 4: "JENKINS", 5: "CEDAR LAKE" };

describe("recovery_scenarios", () => {
  it("reproduces DOE/NETL-2020/2627 technically recoverable CO2-EOR volumes (Exhibit 2-8) from each partition's oil in place and recovery percentage", async () => {
    for (const p of GAINES_ROZ_PARTITIONS) {
      const ctx = ctxFor();
      const s = await out(ctx, "search_published_studies", { terms: "zzzz", field_name: FIELD_IN_PARTITION[p.id], county: "GAINES" });
      const id = s.rozContext.evidence;
      const r = await out(ctx, "recovery_scenarios", args({ subject: `DOE ROZ Partition #${p.id}`, ooip: { evidence: id, path: "partition.oipMMbbl.total" }, factors: [{ name: "rf_co2_eor", evidence: id, path: "partition.technicallyRecoverablePctOip" }] }));
      const row = r.calc.value.scenarios[0];
      expect(row.process).toBe("co2_eor");
      expect(Math.abs(row.eur.central / 1e6 - p.technicallyRecoverableMMbbl) / p.technicallyRecoverableMMbbl).toBeLessThan(0.02); // the published percentage is rounded to a whole percent
      expect(row.future).toBeNull();
      expect(r.calc.flags.join(" ")).toMatch(/residual-oil-zone oil in place in the fairway outside existing fields/);
      expect(r.classification).toBe("technically_recoverable");
    }
  });

  it("states future recoverable oil per process when production runs from first production, and stops a process whose factor is below recovery to date", async () => {
    const ctx = ctxFor();
    const s = await out(ctx, "search_published_studies", { terms: "Seminole cumulative", field_name: "", county: "" });
    const cum = s.measurements.find((m: { measurement: string }) => m.measurement === "ri116-seminole-cumulative-oil").evidence;
    const n = published(ctx, 1100, "MMstb", { low: 1000, high: 1200, subject: "Seminole" });
    const wf = published(ctx, 0.4, "fraction", { low: 0.35, high: 0.45, subject: "Analog waterflood", level: "regional" }), pr = published(ctx, 15, "percent", { subject: "Seminole" });
    const r = await out(ctx, "recovery_scenarios", args({ ooip: R(n.id), production_evidence: [cum], factors: [{ name: "rf_primary", ...R(pr.id) }, { name: "rf_waterflood", ...R(wf.id) }] }));
    expect(r.calc.status).toBe("calculated");
    const [primary, flood] = r.calc.value.scenarios;
    expect(primary.status).toBe("stopped");
    expect(flood.future.central).toBeCloseTo(1100e6 * 0.4 - 274e6, 0);
    expect(flood.future.low).toBeCloseTo(1000e6 * 0.35 - 274e6, 0);
    expect(flood.eur.central).toBeCloseTo(440e6, 0);
    expect(r.calc.flags).toContain(NOT_RESERVES);
    expect(r.calc.flags.join(" ")).toMatch(/regional analog/);
    expect(r.table.rows).toHaveLength(1);
  });

  it("never assumes a recovery factor; accepts one only from evidence or the requester's own words; refuses reserves framing", async () => {
    const ctx = ctxFor("Evaluate the unit using a 12% CO2 recovery factor.");
    const n = published(ctx, 100, "MMstb");
    const none = await out(ctx, "recovery_scenarios", args({ ooip: R(n.id) }));
    expect(none.calc.status).toBe("stopped");
    expect(none.calc.missing.join(" ")).toMatch(/never assumed/);
    const q = await out(ctx, "recovery_scenarios", args({ ooip: R(n.id), requester_assumptions: [{ name: "rf_co2_eor", value: 12, unit: "percent", quote: "12% CO2 recovery factor" }] }));
    expect(q.calc.value.scenarios[0].eur.central).toBeCloseTo(12e6, 0);
    expect(q.assumptions.find((a: { basis: string }) => a.basis === "requester")).toBeTruthy();
    expect(await fails(ctx, "recovery_scenarios", args({ ooip: R(n.id), requester_assumptions: [{ name: "rf_waterflood", value: 35, unit: "percent", quote: "35% waterflood" }] }))).toMatch(/not in the requester's question/);
    expect(await fails(ctx, "recovery_scenarios", args({ subject: "PUD reserves", ooip: R(n.id) }))).toMatch(/never classifies/);
  });
});
