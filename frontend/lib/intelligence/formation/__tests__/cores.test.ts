import { describe, expect, it } from "vitest";
import coreIndex from "../data/cores-usgs-crc-texas.json";
import farnsworth from "../data/core-analyses-farnsworth.json";
import { CORE_DATASETS, coreAnalysesOf, coresOf } from "../cores";

describe("core datasets register", () => {
  it("records terms for every dataset examined, a holding for each integrated one and a reason for each left out", () => {
    expect(CORE_DATASETS.length).toBeGreaterThan(0);
    for (const d of CORE_DATASETS) {
      expect(d.terms.length).toBeGreaterThan(10);
      if (d.integrated) { expect(d.holding?.sha256).toMatch(/^[0-9a-f]{64}$/); expect(d.holding?.retrieved).toMatch(/^\d{4}-\d{2}-\d{2}$/); }
      else expect(d.reason?.length).toBeGreaterThan(10);
    }
    expect(CORE_DATASETS.filter(d => d.integrated).map(d => d.id)).toEqual(["usgs-crc-texas-cores", "netl-edx-farnsworth-legacy-core"]);
    expect(CORE_DATASETS.filter(d => d.id.startsWith("beg")).every(d => !d.integrated)).toBe(true);
  });

  it("keeps no well names, lease names or operators in the committed core data", () => {
    const keys = new Set([...coreIndex.rows.flatMap(r => Object.keys(r)), ...farnsworth.wells.flatMap(w => Object.keys(w))]);
    for (const k of keys) expect(k).not.toMatch(/name|operator|lease/i);
    expect(farnsworth.leftOut).toEqual({ ambiguousColumns: 919, incomplete: 0 });
  });
});

describe("coresOf", () => {
  it("lists a well's catalogued core intervals as measured existence, not rock properties", () => {
    const c = coresOf("4208930651");
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ library: "R799", canonical: "Wilcox Group", topFt: 9054, baseFt: 9110, analysis: true, repository: "USGS Core Research Center, library R799" });
    expect(c[0].provenance.class).toBe("measured");
    expect(c[0].provenance.note).toContain("not a rock property");
    expect(coresOf("4200000000")).toEqual([]);
  });
});

describe("coreAnalysesOf", () => {
  it("summarises a well's published core plugs, with attribution", () => {
    const a = coreAnalysesOf("4235702062")!;
    expect(a.formation).toBe("Morrow");
    expect(a.samples).toHaveLength(9);
    expect(a.samples.every((s, i) => i === 0 || s.depthFt >= a.samples[i - 1].depthFt)).toBe(true);
    const mean = Math.round((a.samples.reduce((s, x) => s + x.porosityPct, 0) / 9) * 10) / 10;
    expect(a.porosityMeanPct).toBe(mean);
    expect(a.topFt).toBe(a.samples[0].depthFt);
    expect(a.provenance.class).toBe("measured");
    expect(a.provenance.sources[0].dataset).toContain("Farnsworth Unit Legacy Core Data");
    expect(coreAnalysesOf("4200000000")).toBeNull();
  });
});
