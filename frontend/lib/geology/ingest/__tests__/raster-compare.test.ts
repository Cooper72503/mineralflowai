import { describe, expect, it } from "vitest";
import { parseLas } from "../las";
import { compareCurve, lasEligibility, lasFamilies, texasDecision } from "../raster-compare";

// A gamma-ray-like signal with structure at several wavelengths, 4000–4400 ft every 0.5 ft.
const gr = (d: number) => 60 + 40 * Math.sin(d / 7) + 15 * Math.sin(d / 2.3) + 10 * Math.cos(d / 31);
const lasText = (extra = "") => { const rows: string[] = []; for (let d = 4000; d <= 4400; d += 0.5) rows.push(`${d} ${gr(d).toFixed(3)} ${(0.12 + 0.05 * Math.sin(d / 9)).toFixed(4)}`);
  return `~V\n VERS. 2.0 :\n WRAP. NO :\n~W\n STRT.FT 4000 :\n STOP.FT 4400 :\n STEP.FT 0.5 :\n NULL. -999.25 :\n DATE. 2019-03-20 : LOG DATE\n${extra}~C\n DEPT.FT :\n GR .GAPI :\n NPHI.V/V :\n~A\n${rows.join("\n")}\n`; };
const las = parseLas(lasText());
const curve = (f: (d: number) => number | null) => { const c: { depthFt: number; value: number | null }[] = []; for (let d = 4050; d <= 4350; d += 0.5) c.push({ depthFt: d, value: f(d) }); return c; };
const scale = { left: 0, right: 150, log: false };
const run = (f: (d: number) => number | null, residual = 0.3) => compareCurve({ curve: curve(f), scale, depthResidualFt: residual, las, lasIndex: 1, family: "gamma_ray" });

describe("comparing a digitized curve with the original LAS (pre-registered criteria)", () => {
  it("finds the families a LAS carries and checks it is the original recording of the run", () => {
    expect(lasFamilies(las).map(f => `${f.family}:${f.mnemonic}`)).toEqual(["gamma_ray:GR", "neutron:NPHI"]);
    expect(lasEligibility(las, "2019-03-21").eligible).toBe(true);
    expect(lasEligibility(las, "2019-04-20").reasons[0]).toMatch(/more than 2 days/);
    expect(lasEligibility(parseLas(lasText(" SRVC. NEURALOG DIGITIZING :\n")), "2019-03-20").reasons[0]).toMatch(/digitizing vendor/);
  });
  it("passes a faithful curve, with gain 1 and no offset", () => {
    const c = run(d => gr(d));
    expect(c.allPass).toBe(true);
    expect(c).toMatchObject({ D2_lagFt: 0, E1_medianPctSpan: 0, V1_coverage: 1 });
    expect(c.diagnostic).toMatchObject({ gain: 1, offsetPctSpan: 0, wrongCurve: false });
  });
  it("fails a depth shift on D2, a scale error on E1/E2 (gain shows it) and flags a wrong curve", () => {
    const shifted = run(d => gr(d + 5));
    expect(shifted.pass.D2).toBe(false); expect(shifted.D2_lagFt).toBe(5);
    const scaled = run(d => 1.3 * gr(d));
    expect(scaled.pass.E1 || scaled.pass.E2).toBe(false); expect(scaled.diagnostic.gain).toBeCloseTo(1.3, 2); expect(scaled.pass.C1).toBe(true);
    const inverted = run(d => 150 - gr(d));
    expect(inverted.diagnostic.wrongCurve).toBe(true); expect(inverted.allPass).toBe(false);
    expect(run(d => (d % 10 < 6 ? null : gr(d))).pass.V1).toBe(false);
    expect(run(d => gr(d), 1.4).pass.D1).toBe(false);
  });
  it("applies the Texas decision rule", () => {
    const ok = (a: string) => ({ api10: a, allPass: true });
    expect(texasDecision(true, [ok("1"), ok("2"), ok("3")]).verdict).toBe("confirmed");
    expect(texasDecision(true, [ok("1"), { api10: "2", allPass: false }, ok("3")]).verdict).toBe("revoked");
    expect(texasDecision(true, [ok("1")]).verdict).toBe("not_enough_texas_evidence");
    expect(texasDecision(false, [ok("1"), ok("2"), ok("3"), ok("4")]).verdict).toBe("not_validated");
    expect(texasDecision(false, ["1", "2", "3", "4", "5"].map(ok)).verdict).toBe("validated_on_texas");
  });
});
