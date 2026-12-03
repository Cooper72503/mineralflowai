/**
 * Integration points for discovery campaigns, read by the campaign job (stage 1) through `discoveryWiring()` so tests
 * and scripts can inject their own.
 *
 *  1. profileSubject — the formation profile (lib/intelligence/formation/). Not wired yet: until it is, stage 1 rests
 *     on stage 0's screening facts and no candidate reaches R1/R2.
 *  2. developmentCost — cited cost references and cost tiers (lib/engineering/development-cost.ts).
 *  3. basinOf — the Permian sub-basin at the candidate's location, from the published basin and sub-basin boundaries
 *     the regional geology reads (lib/geology/regional). Without a location or the data file, it is not established
 *     and the Midland and Delaware cost references are not applied.
 */
import { COST_TIER, matchCostReferences, referenceRange, type CostBasin } from "../../engineering/development-cost";
import { permianSettingAt } from "../../geology/regional/query";
import type { BasinOf, CostModel, ProfileSubject } from "./stage1";

export const profileSubject: ProfileSubject | null = null;
export const developmentCost: CostModel | null = { tier: COST_TIER, match: q => matchCostReferences(q), range: referenceRange };

const SUB_BASIN: Record<string, CostBasin> = { "Midland Basin": "midland", "Delaware Basin": "delaware" };

export const basinOf: BasinOf = c => {
  if (!c.location) return null;
  const s = permianSettingAt(c.location.lat, c.location.lng);
  if (!s) return null;
  const basin: CostBasin = (s.subBasin ? SUB_BASIN[s.subBasin] : undefined) ?? (s.inPermianBasin ? "permian_other" : "other");
  const where = s.subBasin ? `in the ${s.subBasin}` : s.inPermianBasin ? "in the Permian Basin outside the mapped sub-basins" : "outside the mapped Permian Basin";
  return { basin, basis: `Location ${where} (${s.source}).` };
};

export function discoveryWiring(): { profile: ProfileSubject | null; cost: CostModel | null; basinOf: BasinOf | null } {
  return { profile: profileSubject, cost: developmentCost, basinOf };
}
