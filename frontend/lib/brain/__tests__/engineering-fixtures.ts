/** Shared synthetic evidence for the engineering tool tests (not a test file itself). */
import { Ledger, type EvidenceItem } from "../ledger";
import { runTool, type BrainAdapters, type ToolContext } from "../tools";
import { EARTH_RADIUS_FT } from "../../engineering/acreage";

export function ctxFor(question = "Assess the San Andres unit."): ToolContext {
  const ledger = new Ledger(() => "2026-11-30T00:00:00Z");
  const adapters = { wellIndex: async () => [], surveyCell: async () => null, completions: async () => ({ api10: "", status: "none_on_file", detail: "", filings: [] }), leaseProduction: async () => null, usgsIndex: async () => null, trrcLogIndex: async () => new Map(), begAllowed: false } as unknown as BrainAdapters;
  return { ledger, adapters, question, wells: new Map(), cache: {} };
}

export async function out(ctx: ToolContext, tool: string, input: unknown) {
  const r = await runTool(tool, input, ctx);
  if (r.isError) throw Error(r.content);
  return JSON.parse(r.content);
}
export const fails = async (ctx: ToolContext, tool: string, input: unknown) => { const r = await runTool(tool, input, ctx); if (!r.isError) throw Error(`expected ${tool} to refuse: ${r.content}`); return r.content; };

export const add = (ctx: ToolContext, e: Partial<Omit<EvidenceItem, "id" | "at">> & { data: unknown; units: Record<string, string> }): EvidenceItem =>
  ctx.ledger.addEvidence({ tool: "test_source", kind: "published", summary: "test", source: { label: "Test source" }, scope: { level: "field", subject: "Test unit" }, ...e });

/** A published value as search_published_studies records it. */
export const published = (ctx: ToolContext, value: number, unit: string, extra: { low?: number; high?: number; subject?: string; level?: EvidenceItem["scope"]["level"]; label?: string; comparisonOnly?: boolean } = {}) =>
  add(ctx, { tool: "search_published_studies", kind: "published", units: { value: unit, low: unit, high: unit }, comparisonOnly: extra.comparisonOnly, source: { label: extra.label ?? "Test study", locator: "Table 1" },
    scope: { level: extra.level ?? "field", subject: extra.subject ?? "Test unit" }, data: { value, low: extra.low ?? null, high: extra.high ?? null, unit } });

export const noRange = { evidence: "", path: "" };
export const R = (evidence: string, path = "value") => ({ evidence, path });

/** Latitude/longitude of a point `xFt` east and `yFt` north of a centre, on the same sphere the acreage helper projects with. */
export function offset(lat0: number, lng0: number, xFt: number, yFt: number) {
  const k = (Math.PI / 180) * EARTH_RADIUS_FT;
  return { lat: lat0 + yFt / k, lng: lng0 + xFt / (k * Math.cos((lat0 * Math.PI) / 180)) };
}

/** A list_field_wells-shaped evidence item. */
export function wellList(ctx: ToolContext, wells: { api10: string; lat: number | null; lng: number | null; status: string }[], totalWells = wells.length, subject = "TEST (SAN ANDRES)") {
  return add(ctx, { tool: "list_field_wells", kind: "index", source: { label: "TRRC Wellbore Query and TRRC GIS well locations (test)" }, scope: { level: "field", subject },
    units: { "extent.latMin": "deg", "extent.latMax": "deg", "extent.lngMin": "deg", "extent.lngMax": "deg", "wells[].lat": "deg", "wells[].lng": "deg", "wells[].apiDepthFt": "ft", totalWells: "count", located: "count", offset: "count" },
    data: { field: subject, totalWells, located: wells.length, wells } });
}

/** A get_lease_production-shaped evidence item from monthly oil volumes. */
export function leaseProduction(ctx: ToolContext, firstMonth: string, oil: (number | null)[], lease = "8A-99999", gas?: (number | null)[]) {
  const [y0, m0] = firstMonth.split("-").map(Number);
  const monthly = oil.map((o, k) => { const t = y0 * 12 + (m0 - 1) + k; return { month: `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`, oilBbl: o, casingheadGasMcf: gas?.[k] ?? null, gasMcf: null }; });
  const reported = monthly.filter(r => r.oilBbl !== null);
  return add(ctx, { tool: "get_lease_production", kind: "record", source: { label: "TRRC Production Data Query (test)", locator: `lease ${lease}` }, scope: { level: "lease", subject: lease },
    units: { months: "count", reportedMonths: "count", cumulativeOilBbl: "bbl", "monthly[].oilBbl": "bbl/month", "monthly[].casingheadGasMcf": "mcf/month" },
    data: { lease, firstMonth: monthly[0].month, lastMonth: monthly.at(-1)!.month, months: monthly.length, reportedMonths: reported.length, cumulativeOilBbl: reported.reduce((s, r) => s + (r.oilBbl ?? 0), 0), monthly } });
}
