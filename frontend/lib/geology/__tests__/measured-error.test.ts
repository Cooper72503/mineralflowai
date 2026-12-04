import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { countyOfApi, loadMeasuredError, measuredError, type ErrCell } from "../regional/measured-error";

const docs = path.join(process.cwd(), "..", "docs/validation");
type Stat = { n: number; medianBiasFt: number; p50AbsFt: number; p90AbsFt: number } | null;
const bulk = JSON.parse(readFileSync(path.join(docs, "regional-layer-bulk-results-2026-12-02.json"), "utf8")) as { layers: Record<string, { sets: { A: { interpolated: Stat; extrapolated: Stat } }; A: { byCounty: Record<string, Stat> } }> };
const bs = JSON.parse(readFileSync(path.join(docs, "bone-spring-discrepancy-results-2026-12-03.json"), "utf8")) as { T1: Record<string, { byClass: Record<string, Record<string, Stat>> }>; byCounty: Record<string, Record<string, Stat>> };
const cellOf = (s: Stat): ErrCell | null => (s ? [s.n, s.p50AbsFt, s.p90AbsFt, s.medianBiasFt] : null);
const file = loadMeasuredError()!;
const TBS = "eia-delaware-thirdbonespring-structure";

describe("measured-error.json is a faithful copy of the committed validation results", () => {
  it("has every layer's set A interpolated and extrapolated error, and every county cell with n ≥ 10", () => {
    expect(Object.keys(file.layers).sort()).toEqual(Object.keys(bulk.layers).sort());
    for (const [id, L] of Object.entries(bulk.layers)) {
      expect(file.layers[id].interpolated).toEqual(cellOf(L.sets.A.interpolated));
      expect(file.layers[id].extrapolated).toEqual(cellOf(L.sets.A.extrapolated));
      for (const [k, s] of Object.entries(L.A.byCounty)) if (s && s.n >= 10) expect(file.layers[id].counties[k.split(" ")[0]].cell).toEqual(cellOf(s));
      expect(file.layers[id].citation).toBe("docs/validation/regional-layer-bulk-results-2026-12-02.md");
    }
  });
  it("has the Bone Spring biases by class of filed name (set A, interpolated) and only for the three Bone Spring layers", () => {
    const ids = { "1": "eia-delaware-firstbonespring-structure", "2": "eia-delaware-secondbonespring-structure", "3": TBS };
    for (const [cycle, id] of Object.entries(ids)) {
      const b = file.layers[id].byFiledName!;
      expect(b.citation).toBe("docs/validation/bone-spring-discrepancy-results-2026-12-03.md");
      for (const k of ["carbonate", "sand", "unqualified", "shale"]) {
        const s = bs.T1[cycle].byClass.A[k];
        if (s && s.n >= 30) expect(b.layerWide[k as "sand"]).toEqual(cellOf(s)); else expect(b.layerWide[k as "sand"]).toBeUndefined();
      }
      for (const [key, s] of Object.entries(bs.byCounty[cycle])) {
        const [set, k, place] = key.split("|");
        if (set === "A" && s!.n >= 10 && k !== "mixed" && k !== "other") expect(b.counties[place.split(" ")[0]][k as "sand"]).toEqual(cellOf(s));
      }
    }
    expect(Object.entries(file.layers).filter(([, L]) => L.byFiledName).map(([id]) => id).sort()).toEqual(Object.values(ids).sort());
  });
});

describe("measuredError", () => {
  it("gives the county's own error for an interpolated reading, and the Bone Spring bias by member, never applied", () => {
    const m = measuredError(TBS, { county: "301", status: "interpolated" })!;
    expect(m).toMatchObject({ status: "interpolated", area: "Loving County (Delaware Basin)", n: 1070, p50AbsFt: 111, p90AbsFt: 761, medianBiasFt: 89, citation: "docs/validation/regional-layer-bulk-results-2026-12-02.md" });
    expect(m.byFiledNameCitation).toBe("docs/validation/bone-spring-discrepancy-results-2026-12-03.md");
    expect(m.byFiledName!.find(x => x.filedNameClass === "carbonate")).toMatchObject({ area: "Loving County", n: 73, medianBiasFt: 108 });
    expect(m.byFiledName!.find(x => x.filedNameClass === "sand")).toMatchObject({ area: "Loving County", n: 124, medianBiasFt: 734 });
    // No Loving shale cell with n ≥ 10: the layer-wide figure, labelled as such.
    expect(m.byFiledName!.find(x => x.filedNameClass === "shale")).toMatchObject({ area: "Delaware Basin, every county scored", n: 139, medianBiasFt: 182 });
    expect(m.note).toMatch(/reported unchanged; this error is stated beside it and is not applied/);
    expect(m.note).toMatch(/Compare a filed top with this map by its class/);
  });
  it("falls back to the layer-wide figure, and says why, when the county has none or is unknown", () => {
    const andrews = measuredError(TBS, { county: "003", status: "interpolated" })!;
    expect(andrews).toMatchObject({ area: "Delaware Basin, every county scored", n: 3194, medianBiasFt: 387 });
    expect(andrews.note).toMatch(/Andrews County has fewer than 10 scored tops/);
    expect(measuredError(TBS, { status: "interpolated" })).toMatchObject({ n: 3194, p50AbsFt: 403, p90AbsFt: 813 });
  });
  it("uses the extrapolated error for an extrapolated reading, or the interpolated one as a lower bound when too few were scored", () => {
    expect(measuredError("eia-delaware-wolfcamp-a-structure", { county: "389", status: "extrapolated" })).toMatchObject({ status: "extrapolated", n: 1021, p50AbsFt: 133, p90AbsFt: 1302 });
    const wcC = measuredError("eia-midland-wolfcamp-c-structure-2020", { status: "extrapolated" })!;
    expect(wcC).toMatchObject({ status: "interpolated", n: 81, medianBiasFt: -281 });
    expect(wcC.note).toMatch(/scored 17 times \(fewer than 30\), so the interpolated error is given and is a lower bound/);
    expect(wcC.byFiledName).toBeNull();
  });
  it("gives nothing outside the map or for a layer never scored", () => {
    expect(measuredError(TBS, { county: "301", status: "outside" })).toBeNull();
    expect(measuredError("no-such-layer", { status: "interpolated" })).toBeNull();
  });
  it("reads the county from a Texas API number", () => {
    expect(countyOfApi("4230136287")).toBe("301");
    expect(countyOfApi("")).toBeNull();
    expect(countyOfApi("3001512345")).toBeNull();
  });
});
