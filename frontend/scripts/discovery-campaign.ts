/**
 * Run a discovery campaign's stages 0 and 1 locally on a TRRC bulk store: no database, no deep investigations, no
 * model calls, no TRRC query apps, no downloads. Prints candidate counts per type, the stage-1 classes and tiers, the
 * runtime, and the top of the ranking.
 *
 *   npx tsx scripts/discovery-campaign.ts --store <bulk store dir> ["<request>"] [--circle lat,lng,miles] [--stub-profile] [--cost <development-cost.ts>] [--json <out.json>] [--concurrency n]
 *
 * Stage 1 uses the same wiring as the worker (lib/intelligence/discovery/wiring.ts): formation profiles on this store,
 * cited development costs and the Permian sub-basin. --stub-profile replaces the profiles with empty ones; --cost
 * points at another module exporting COST_TIER, matchCostReferences and referenceRange.
 */
import { formationProfiler } from "../lib/intelligence/formation/profile";
import { bulkStore } from "../lib/geology/bulk/store";
import { basinOf, developmentCost } from "../lib/intelligence/discovery/wiring";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { StoreManifest } from "../lib/geology/bulk/store";
import type { Subject, SubjectFormationProfile } from "../lib/intelligence/contracts";
import { parseCampaignRequest } from "../lib/intelligence/discovery/parse";
import { runStage0 } from "../lib/intelligence/discovery/stage0";
import { runStage1, type CostModel } from "../lib/intelligence/discovery/stage1";

const args = process.argv.slice(2);
const flag = (k: string) => { const i = args.indexOf(k); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v; };
const useStub = args.includes("--stub-profile"); if (useStub) args.splice(args.indexOf("--stub-profile"), 1);
const dir = flag("--store"), costPath = flag("--cost"), jsonOut = flag("--json"), circle = flag("--circle"), concurrency = flag("--concurrency");
const query = args[0] ?? "Find overlooked conventional oil opportunities in Fisher County.";
if (!dir) { console.error("--store <bulk store dir> is required"); process.exit(2); }

// --circle lat,lng,miles stands in for an area drawn on the map.
const c = circle?.split(",").map(Number);
const parsed = parseCampaignRequest(query, c?.length === 3 ? { mapArea: { kind: "circle", lat: c[0], lng: c[1], radiusMiles: c[2] } } : {});
if (!parsed.ok) { console.error(parsed.message); process.exit(2); }
const spec = parsed.spec;
const store = { dir, manifest: JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf8")) as StoreManifest };

async function main() {
let cost: CostModel | null = null;
if (costPath) {
  const m = await import(pathToFileURL(path.resolve(costPath)).href);
  cost = { tier: m.COST_TIER, match: q => m.matchCostReferences(q), range: m.referenceRange };
}
const stub = async (subject: Subject): Promise<SubjectFormationProfile> => ({ subject, wells: [], formations: [], gaps: ["Stub profile (--stub-profile): no formation profile was built."], builtAt: new Date().toISOString(), datasets: [] });

const t0 = Date.now();
const s0 = await runStage0(spec, { store });
const real = useStub ? null : formationProfiler(bulkStore(dir!));
const s1 = await runStage1(s0, { profile: real ?? stub, cost: cost ?? developmentCost, basinOf, ...(concurrency ? { concurrency: Number(concurrency) } : {}) });
const total = Date.now() - t0;

const tally = <T extends string>(xs: T[]) => xs.reduce((m, x) => ({ ...m, [x]: (m[x] ?? 0) + 1 }), {} as Record<string, number>);
const kept = s1.candidates.slice(0, spec.limits.candidates);
const summary = {
  query, area: s0.area, spec: { opportunityTypes: spec.opportunityTypes, formations: spec.formations, hydrocarbon: spec.hydrocarbon, conventional: !!spec.conventional, radiusMiles: s0.radiusMiles, limits: spec.limits },
  stage0: { hitsPerType: s0.hits, distinctCandidates: s0.candidates.length + s0.beyondCeiling, profiled: s0.candidates.length, beyondCeiling: s0.beyondCeiling, profiledPerType: tally(s0.candidates.map(c => c.opportunityType)), examined: s0.examined, runtimeMs: s0.runtimeMs },
  stage1: { classes: s1.counts, rockTiers: tally(s1.candidates.map(c => c.assessment!.rock.tier)), costTiers: tally(s1.candidates.map(c => c.assessment!.cost.tier)), dollarEstimates: s1.candidates.filter(c => c.assessment!.cost.estimateUsd.value).length, runtimeMs: s1.runtimeMs },
  reported: { candidates: kept.length, perType: tally(kept.map(c => c.opportunityType)), perClass: tally(kept.map(c => c.classification)) },
  totalRuntimeMs: total,
  limitations: [...s0.limitations, ...s1.limitations],
  top: kept.slice(0, 10).map(c => ({ rank: c.rank, id: c.id, class: c.classification, rock: c.assessment!.rock.tier, cost: c.assessment!.cost.tier, upside: c.assessment!.upside.notes.length, evidence: c.evidenceClasses })),
};
console.log(JSON.stringify(summary, null, 1));
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ summary, stage0: s0, stage1: s1 }, null, 1));
}
main().catch(e => { console.error(e); process.exit(1); });
