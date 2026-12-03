/**
 * Integration points for discovery campaigns. Both are null on this branch: the modules they wire live on other
 * workstreams' branches, and this branch does not merge them.
 *
 *  1. profileSubject — the formation profile (WS-F, lib/intelligence/formation/). Wire it as
 *       import { profileSubject as formationProfile } from "../formation/<module>";
 *       export const profileSubject: ProfileSubject | null = subject => formationProfile(subject);
 *     (adapting arguments if WS-F's function takes a store or options). Until then stage 1 rests on stage 0's
 *     screening facts and no candidate reaches R1/R2.
 *
 *  2. developmentCost — lib/engineering/development-cost.ts (main 348b4ac). Wire it as
 *       import { COST_TIER, matchCostReferences, referenceRange } from "../../engineering/development-cost";
 *       export const developmentCost: CostModel | null = { tier: COST_TIER, match: q => matchCostReferences(q), range: referenceRange };
 *     Until then cost tiers are C_unknown and say why.
 *
 * Both are read by campaign.ts (stage 1) through `discoveryWiring()`, so tests and scripts can inject their own.
 */
import type { CostModel, ProfileSubject } from "./stage1";

export const profileSubject: ProfileSubject | null = null;
export const developmentCost: CostModel | null = null;

export function discoveryWiring(): { profile: ProfileSubject | null; cost: CostModel | null } {
  return { profile: profileSubject, cost: developmentCost };
}
