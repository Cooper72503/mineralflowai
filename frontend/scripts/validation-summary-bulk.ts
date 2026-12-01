/**
 * Write lib/geology/regional/data/regional-validation.json from a bulk validation run (validate-regional-bulk.ts),
 * so the Brain's regional_geology answers carry each map's measured error.
 *
 *   npx tsx scripts/validation-summary-bulk.ts <bulk-results.json>
 *
 * Only wells spudded after a map's publication count; maps with fewer than MIN_TOPS such tops are left unvalidated.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
const MIN_TOPS = 30;
type S = { n: number; wells: number; maeFt: number; rmseFt: number; medianAbsFt: number; medianFt: number; p90AbsFt: number; grossOver1000Ft: number; screened: { maeFt: number; rmseFt: number } | null };
const r = JSON.parse(readFileSync(process.argv[2], "utf8")) as { scoredAt: string; byLayer: Record<string, { contourIntervalFt: number | null; withinOneIntervalPct: number | null; independent: { all: S | null } }> };
const layers = Object.entries(r.byLayer).filter(([, v]) => (v.independent.all?.n ?? 0) >= MIN_TOPS).map(([layer, v]) => {
  const s = v.independent.all!;
  return { layer, wells: s.wells, tops: s.n, independence: "wells spudded after the map's publication date (TRRC bulk completion filings 2020-08-31 to 2026-11-29)",
    maeFt: s.screened?.maeFt ?? s.maeFt, rmseFt: s.screened?.rmseFt ?? s.rmseFt, medianAbsFt: s.medianAbsFt, biasFt: s.medianFt, p90AbsFt: s.p90AbsFt,
    withinOneIntervalPct: v.withinOneIntervalPct ?? undefined, grossErrorPct: Math.round((1000 * s.grossOver1000Ft) / s.n) / 10,
    systematicOffset: v.contourIntervalFt ? Math.abs(s.medianFt) > v.contourIntervalFt / 2 : false, validatedOn: r.scoredAt.slice(0, 10),
    report: "Map minus operator-filed subsea top (filed elevation minus TVD) at the TRRC surface location. MAE and RMSE after removing gross filing errors (more than 5 MAD from the median); median and P90 over all tops." };
});
const out = path.join(__dirname, "../lib/geology/regional/data/regional-validation.json");
writeFileSync(out, JSON.stringify({ minTops: MIN_TOPS, layers }, null, 1));
console.log(layers.map(l => `${l.layer}: ${l.tops} tops, median |e| ${l.medianAbsFt} ft${l.systematicOffset ? ", OFFSET" : ""}`).join("\n"));
