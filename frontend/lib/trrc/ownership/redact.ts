/**
 * The redaction boundary for county mineral-roll owner data (Phase 0 P0-A, R4).
 *
 * Cooper, 2026-12-04: mineral-owner names and mailing addresses are internal only, with no customer access.
 * Cooper, 2026-12-10: customers keep each owner's decimal interest and interest type; acres and market value are
 * dropped from every customer-facing output; internal staff see everything.
 *
 * loadLeaseOwnership returns every result through redactLeaseOwnership for the reader's viewer, and every
 * customer-facing output built from roll ownership (run report PDF, deal JSON / engine / summary, acquisition PDF,
 * Decision Record model and PDF) is derived from that result, so this is the one place owner data is decided.
 * It runs after the roll's own arithmetic: each tract's share of lease production is computed in mineral-roll.ts
 * from the tracts' market values before this point, and no later computation (valuation, offers, decision layer)
 * reads acres or market value, so customers and staff get the same computed figures (tested).
 *
 * For a viewer who is not internal staff:
 *  - ownerName becomes a stable ordinal label ("Owner 1", "Owner 2", ...): the same owner name gets the same label
 *    everywhere in one result, numbered in the order owners are listed (largest decimal first);
 *  - inCareOf, mineralAccountNumber, acres and marketValue (owner and tract) are removed. Owner number, mailing
 *    address, city/state/zip and privacy code are never read from the roll at all (column list in mineral-roll.ts);
 *  - interest type, decimal interest, lease and legal description stay.
 * Internal staff see the roll as carried.
 */
import type { LeaseOwnership, RollOwner } from "./mineral-roll";
import type { OwnerDataViewer } from "./roll-access";

export const OWNER_LABEL = (n: number) => `Owner ${n}`;
/** Printed under every owner table that shows ordinal labels (run report, acquisition report, Decision Record). */
export const OWNER_LABEL_NOTE = "Owners are listed as Owner 1, Owner 2, ... numbered from the largest decimal interest down; names are withheld.";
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
      decimal: o.decimal, acres: null, marketValue: null, rollLeaseName: o.rollLeaseName, operatorName: o.operatorName,
      legalDescription: o.legalDescription, mineralAccountNumber: null, cadLeaseNumber: o.cadLeaseNumber, sourceRow: o.sourceRow,
    };
    done.set(o, out);
    return out;
  };
  return {
    ...ownership,
    ownerNamesWithheld: true,
    owners: ownership.owners.map(redact),
    tracts: ownership.tracts.map(t => ({ ...t, marketValue: null, owners: t.owners.map(redact) })),
  };
}
