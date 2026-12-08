/**
 * The redaction boundary for county mineral-roll owner data (Phase 0 P0-A, R4).
 *
 * Cooper, 2026-12-04: mineral-owner names and mailing addresses are internal only, with no customer access.
 * loadLeaseOwnership returns every result through redactLeaseOwnership for the reader's viewer, and every
 * customer-facing output built from roll ownership (run report PDF, deal JSON, acquisition PDF, Decision Record,
 * on-screen summaries) is derived from that result, so this is the one place owner identity is decided.
 *
 * For a viewer who is not internal staff:
 *  - ownerName becomes a stable ordinal label ("Owner 1", "Owner 2", ...): the same owner name gets the same label
 *    everywhere in one result, numbered in the order owners are listed (largest decimal first);
 *  - inCareOf and mineralAccountNumber are removed. Owner number, mailing address, city/state/zip and privacy code
 *    are never read from the roll at all (see the column list in mineral-roll.ts);
 *  - interest type, decimal, acres, market value, lease and legal description stay (not names or addresses; the
 *    decimals staying visible is an assumption for Cooper to confirm).
 * Internal staff see the roll as carried.
 */
import type { LeaseOwnership, RollOwner } from "./mineral-roll";
import type { OwnerDataViewer } from "./roll-access";

export const OWNER_LABEL = (n: number) => `Owner ${n}`;
const identity = (name: string) => name.trim().replace(/\s+/g, " ").toUpperCase();

export function redactLeaseOwnership(ownership: LeaseOwnership, viewer: OwnerDataViewer): LeaseOwnership {
  if (viewer.internal) return { ...ownership, ownerNamesWithheld: false };
  const labels = new Map<string, string>();
  const labelFor = (name: string) => {
    const key = identity(name);
    if (!labels.has(key)) labels.set(key, OWNER_LABEL(labels.size + 1));
    return labels.get(key)!;
  };
  for (const o of ownership.owners) labelFor(o.ownerName);
  const done = new Map<RollOwner, RollOwner>();
  // Built field by field, so a field added to RollOwner later does not pass through unreviewed.
  const redact = (o: RollOwner): RollOwner => {
    const existing = done.get(o);
    if (existing) return existing;
    const out: RollOwner = {
      tractKey: o.tractKey, ownerName: labelFor(o.ownerName), inCareOf: null, interestType: o.interestType, interestTypeCode: o.interestTypeCode,
      decimal: o.decimal, acres: o.acres, marketValue: o.marketValue, rollLeaseName: o.rollLeaseName, operatorName: o.operatorName,
      legalDescription: o.legalDescription, mineralAccountNumber: null, cadLeaseNumber: o.cadLeaseNumber, sourceRow: o.sourceRow,
    };
    done.set(o, out);
    return out;
  };
  return {
    ...ownership,
    ownerNamesWithheld: true,
    owners: ownership.owners.map(redact),
    tracts: ownership.tracts.map(t => ({ ...t, owners: t.owners.map(redact) })),
  };
}
