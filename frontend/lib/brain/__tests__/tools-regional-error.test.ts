import { describe, expect, it } from "vitest";
import { Ledger } from "../ledger";
import { runTool, type BrainAdapters, type ToolContext } from "../tools";

const ctxWith = (): ToolContext => ({
  ledger: new Ledger(() => "2026-12-04T00:00:00Z"), question: "What lies under this well?", wells: new Map(), cache: {},
  adapters: { wellIndex: async () => [], surveyCell: async () => null, completions: async () => ({ api10: "", status: "none_on_file", detail: "", filings: [] }), leaseProduction: async () => null, usgsIndex: async () => null, trrcLogIndex: async () => new Map(), begAllowed: false } as unknown as BrainAdapters,
});
const out = async (ctx: ToolContext, tool: string, input: unknown) => { const r = await runTool(tool, input, ctx); if (r.isError) throw Error(r.content); return JSON.parse(r.content); };
// A Loving County point inside the Bone Spring maps.
const LOVING = { lat: 31.85, lng: -103.6 }, API = "4230199991";
type F = { formation: string; topSubseaFt: number | null; topStatus: string; measuredError: Record<string, unknown> | string; validatedError: { warning: string | null } | string };

describe("regional readings carry the measured error beside the unchanged map value", () => {
  it("gives a well's county error and, for the Bone Spring, the bias by the member a filed top names", async () => {
    const ctx = ctxWith();
    ctx.wells.set(API, { api10: API, lat: LOVING.lat, lng: LOVING.lng } as never);
    const r = await out(ctx, "regional_geology", { api10: API, latitude: 0, longitude: 0 });
    const tbs = (r.formations as F[]).find(f => f.formation === "Third Bone Spring")!;
    expect(tbs.topStatus).toBe("interpolated");
    const m = tbs.measuredError as { area: string; n: number; medianBiasFt: number; citation: string; byFiledName: { filedNameClass: string; medianBiasFt: number }[]; note: string };
    expect(m).toMatchObject({ area: "Loving County (Delaware Basin)", n: 1070, medianBiasFt: 89, citation: "docs/validation/regional-layer-bulk-results-2026-12-02.md" });
    expect(m.byFiledName.map(x => x.filedNameClass)).toEqual(["carbonate", "sand", "unqualified", "shale"]);
    expect(m.note).toMatch(/not applied/);
    // The published value is unchanged: the evidence holds the map's own reading and the error beside it.
    const ev = [...ctx.ledger.evidence.values()].find(e => e.tool === "regional_geology" && (e.data as { formation?: string }).formation === "Third Bone Spring")!;
    const d = ev.data as { top: { subseaFt: number; value: number }; measuredError: { n: number } };
    expect(d.top.subseaFt).toBe(tbs.topSubseaFt);
    expect(d.top.subseaFt).toBe(Math.round(d.top.value));
    expect(d.measuredError.n).toBe(1070);
    expect(ev.units["measuredError.medianBiasFt"]).toBe("ft");
    expect(ev.units["measuredError.byFiledName[].medianBiasFt"]).toBe("ft");
    // No reading tells the Brain to apply an offset to the map.
    for (const f of r.formations as F[]) if (typeof f.validatedError !== "string" && f.validatedError.warning) expect(f.validatedError.warning).not.toMatch(/without that correction/);
  });
  it("gives the layer-wide error at a bare coordinate and says how to get the county's", async () => {
    const r = await out(ctxWith(), "regional_geology", { api10: "", latitude: LOVING.lat, longitude: LOVING.lng });
    const tbs = (r.formations as F[]).find(f => f.formation === "Third Bone Spring")!;
    expect(tbs.measuredError).toMatchObject({ area: "Delaware Basin, every county scored", n: 3194, medianBiasFt: 387 });
    expect(r.note).toMatch(/give api10 for the county figure/);
  });
  it("states each surface's measured error along a cross-section", async () => {
    const ctx = ctxWith();
    const r = await out(ctx, "regional_cross_section", { from_latitude: 31.85, from_longitude: -103.9, to_latitude: 31.85, to_longitude: -103.3 });
    const s = (r.surfaces as { layer: string; measuredError: { interpolated: { n: number; medianBiasFt: number }; byFiledName: unknown[] | null; citation: string } }[]).find(x => x.layer === "eia-delaware-thirdbonespring-structure")!;
    expect(s.measuredError.interpolated).toMatchObject({ n: 3194, medianBiasFt: 387 });
    expect(s.measuredError.citation).toBe("docs/validation/regional-layer-bulk-results-2026-12-02.md");
    expect(s.measuredError.byFiledName!.length).toBe(4);
    const ev = [...ctx.ledger.evidence.values()].find(e => e.tool === "regional_cross_section")!;
    expect(ev.units["surfaces[].measuredError.interpolated.p90AbsFt"]).toBe("ft");
  });
});
