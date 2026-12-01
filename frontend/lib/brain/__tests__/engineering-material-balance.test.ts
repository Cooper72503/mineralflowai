import { describe, expect, it } from "vitest";
import { add, ctxFor, out } from "./engineering-fixtures";

// A tank with known N above the bubble point, rebuilt from the Havlena–Odeh terms and recorded as one PVT/pressure evidence item.
const N = 50e6, boi = 1.3, pi = 4000, swi = 0.25, cw = 3e-6, cf = 4e-6, co = 1.5e-5;
const point = (p: number) => { const bo = boi * (1 + co * (pi - p)); const Et = (bo - boi) + boi * (cw * swi + cf) * (pi - p) / (1 - swi); return { date: `20${String(p).slice(0, 2)}-01-01`, p, bo, np: N * Et / bo }; };
const ref = (evidence: string, name: string, path: string) => ({ name, evidence, path });

describe("material_balance", () => {
  it("recovers OOIP from dated pressure, PVT and production evidence with documented absence of an aquifer", async () => {
    const ctx = ctxFor();
    const pts = [point(3600), point(3200), point(2800)];
    const e = add(ctx, { tool: "test_pvt_study", kind: "measurement", units: { pi: "psia", boi: "rb/stb", swi: "fraction", cw: "1/psi", cf: "1/psi", m: "dimensionless", pb: "psia", "points[].p": "psia", "points[].bo": "rb/stb", "points[].np": "stb" },
      data: { pi, boi, swi, cw, cf, m: 0, pb: 2000, points: pts, aquifer: "no water influx observed" } });
    const r = await out(ctx, "material_balance", { subject: "Test tank", initial: [ref(e.id, "pressure", "pi"), ref(e.id, "Boi", "boi"), ref(e.id, "Swi", "swi"), ref(e.id, "cw", "cw"), ref(e.id, "cf", "cf"), ref(e.id, "m", "m"), ref(e.id, "bubblePoint", "pb")],
      points: pts.map((p, k) => ({ date: p.date, inputs: [ref(e.id, "pressure", `points[${k}].p`), ref(e.id, "Bo", `points[${k}].bo`), ref(e.id, "Np", `points[${k}].np`)] })), aquifer: { kind: "documented_absent", evidence: e.id, path: "aquifer" } });
    expect(r.group).toBe("material_balance"); expect(r.classification).toBe("in_place");
    expect(r.calc.value.central).toBeCloseTo(N, -1);
    expect(r.calc.value.averageOilSaturation).toBeCloseTo((1 - swi) * (1 - pts[2].np / N) * (pts[2].bo / boi), 9);
    expect(r.table.rows).toHaveLength(3);
  });

  it("stops without pressure and PVT evidence, listing what is needed", async () => {
    const r = await out(ctxFor(), "material_balance", { subject: "Test unit", initial: [], points: [], aquifer: { kind: "unknown", evidence: "", path: "" } });
    expect(r.calc.status).toBe("stopped");
    expect(r.needed).toEqual(expect.arrayContaining(["initial reservoir pressure (psia)", "initial oil FVF Boi (rb/stb)", "initial water saturation Swi", "bubble-point pressure (psia)", "at least one dated pressure and production point"]));
    expect(r.needed.join(" ")).toMatch(/no active aquifer/);
  });
});
