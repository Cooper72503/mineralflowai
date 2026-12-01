import { describe, expect, it } from "vitest";
import { convertDepth, datumMismatch, datumOf, depthPick } from "../depth";

describe("depth and datum", () => {
  it("reads datum codes as written and TRRC's numeric codes", () => {
    expect(["KB", "K.B.", "rkb", "Ground Level", "GR", "DF", "RT", "1", "5", "", null, "XX"].map(datumOf)).toEqual(["KB", "KB", "RKB", "GL", "GR", "DF", "RT", "GL", "RKB", "unknown", "unknown", "unknown"]);
  });

  it("builds a pick: subsea = elevation − TVD, KB reference unless stated, canonical unit", () => {
    const p = depthPick({ formation: "SAN ANDRES - HIGH FLOWS, H2S", tvdFt: 4850, mdFt: null, elevationFt: 3320, elevationDatum: "GL", source: "test", filedOn: "2021-01-02" });
    expect(p).toMatchObject({ canonical: "San Andres", match: "exact", tvdFt: 4850, reference: "KB", elevationDatum: "GL", subseaFt: -1530 });
    expect(datumMismatch(p)).toMatch(/too deep/);
    const k = depthPick({ formation: "Glorieta", tvdFt: 6000, elevationFt: 3340, elevationDatum: "RKB", reference: "RKB", source: "test" });
    expect(k.subseaFt).toBe(-2660);
    expect(datumMismatch(k)).toBeNull();
  });

  it("treats zero depths and elevations as not filed, and base picks as no unit top", () => {
    expect(depthPick({ formation: "YATES", tvdFt: 0, elevationFt: 3000, elevationDatum: "GL", source: "t" })).toMatchObject({ tvdFt: null, subseaFt: null });
    expect(depthPick({ formation: "YATES", tvdFt: 2000, elevationFt: 0, elevationDatum: "GL", source: "t" })).toMatchObject({ elevationFt: null, subseaFt: null });
    expect(depthPick({ formation: "BASE DEAN", tvdFt: 8200, elevationFt: 2700, elevationDatum: "KB", source: "t" })).toMatchObject({ canonical: null, match: null, subseaFt: -5500 });
  });

  it("converts depths between references", () => {
    // KB at 3,335 ft, ground at 3,320 ft: 5,000 ft below KB is 4,985 ft below ground.
    expect(convertDepth(5000, { elevationFt: 3335 }, { elevationFt: 3320 })).toBe(4985);
  });
});
