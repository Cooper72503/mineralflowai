/**
 * Synthetic county-roll rows carrying sentinel strings in every owner-identifying column (AC6). Nothing here is real
 * data: owners, addresses and numbers are made-up markers, so any appearance of "7F3A" in an output is a leak.
 * Shared by the in-memory output test (pii-sentinel.test.ts) and the database-backed one (pii-sentinel.db.test.ts).
 */
import React from "react";
import { Document, renderToBuffer } from "@react-pdf/renderer";
import type { PriceDeck } from "../../eia-pricing";
import type { LeaseOwnership } from "../mineral-roll";
import type { InterestValuation } from "../interest-value";
import { OwnershipPage } from "../../report-builder";
import { renderDealPdf } from "../../deal/pdf";
import { renderDecisionRecordPdf } from "../../deal/decision-record-pdf";
import { applyAssumptionEdits, assembleDecision } from "../../deal/decision-layer";
import { summarizeDeal } from "../../deal/build";
import { decideLease, offersFor } from "../../deal/underwriting";
import { auditFixture } from "../../deal/__tests__/report-audit-fixture";

export const SENTINEL_MARK = "7F3A";
export const SENTINEL_OWNERS = ["SENTINEL-OWNER-7F3A", "SENTINEL-OWNER-TWO-7F3A", "SENTINEL-OWNER-THREE-7F3A"];
/** Every owner-identifying column of mineral_roll_interests (migration 038), as a sentinel. */
export const sentinelPii = (n: number) => ({
  owner_number: `SENTINEL-OWNERNO-${n}-7F3A`,
  owner_name: SENTINEL_OWNERS[n],
  in_care_of: `SENTINEL-CAREOF-${n}-7F3A`,
  mailing_address: `SENTINEL-MAIL-${n}-7F3A 100 EXAMPLE ST`,
  mailing_city_state_zip: `TESTVILLE TX 00000 SENTINEL-CSZ-${n}-7F3A`,
  mineral_account_number: `SENTINEL-ACCT-${n}-7F3A`,
  privacy_code: `SENTINEL-PRIV-${n}-7F3A`,
});

/** Sentinel acres and market values: distinctive numbers that appear in no other figure. Customers must never see them. */
export const SENTINEL_ACRES = [7310.731, 7320.732, 7330.733];
export const SENTINEL_MARKET = [7317317.31, 7327327.32, 7337337.33];
/** The tract's market value: the sum of its owners' values, computed the way mineral-roll.ts does. */
export const SENTINEL_TRACT_MARKET = SENTINEL_MARKET.reduce((s, v) => s + v, 0);

/** Every way a sentinel number could be printed: raw, with thousands separators, and rounded. */
function numberForms(v: number): string[] {
  return [...new Set([String(v), v.toLocaleString("en-US", { maximumFractionDigits: 6 }), Math.round(v).toLocaleString("en-US"), String(Math.round(v))])];
}
const escape = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Sentinel acres / market values found in the text (each form bounded so it cannot match inside a longer number). */
export function numericLeaks(text: string): string[] {
  const found: string[] = [];
  for (const v of [...SENTINEL_ACRES, ...SENTINEL_MARKET, SENTINEL_TRACT_MARKET])
    for (const f of numberForms(v)) if (new RegExp(`(?<![\\d.,])${escape(f)}(?![\\d])`).test(text)) found.push(f);
  return found;
}

export const ROLL_LEASE = { leaseNumber: "054321", leaseName: "TEST SENTINEL UNIT", county: "TESTCOUNTY" };
export const ROLL_IMPORT_ID = "11111111-2222-4333-8444-555555555555";
export const ROLL_IMPORT = { id: ROLL_IMPORT_ID, county: "TESTCOUNTY", tax_year: 2025, source_file_name: "TEST-ROLL.csv", source_sha256: "d".repeat(64),
  interest_type_basis: "Synthetic test roll.", status: "complete", row_count: 3 };
/** Full roll rows (every column, PII included), as the table holds them. */
export const ROLL_ROWS = [
  { interest_type: "royalty", decimal_interest: 0.125, n: 0 },
  { interest_type: "overriding_royalty", decimal_interest: 0.0625, n: 1 },
  { interest_type: "working_interest", decimal_interest: 0.8125, n: 2 },
].map(({ interest_type, decimal_interest, n }) => ({
  import_id: ROLL_IMPORT_ID, county: "TESTCOUNTY", tax_year: 2025, rrc_lease_number: "54321", cad_lease_number: "TST1", lease_name: "TEST SENTINEL UNIT",
  operator_name: "TEST OPERATOR LLC", legal_description: "SEC 1 BLK 1 TEST SURVEY", interest_type_code: null, interest_type, decimal_interest,
  acres: SENTINEL_ACRES[n], market_value: SENTINEL_MARKET[n], source_row: n + 2, ...sentinelPii(n),
}));

export const DECK: PriceDeck = { source: "eia_live", asOf: "2026-08", wtiSpotUsdBbl: 80, henryHubUsdMcf: 3,
  scenarios: { stress: { oilUsdBbl: 60, gasUsdMcf: 2.25 }, base: { oilUsdBbl: 80, gasUsdMcf: 3 }, strip: { oilUsdBbl: 80, gasUsdMcf: 3 }, upside: { oilUsdBbl: 100, gasUsdMcf: 3.75 } } } as PriceDeck;
export const SERIES = { monthlyOilBbl: Array.from({ length: 24 }, (_, i) => 3000 * Math.exp(-0.03 * i)), monthlyGasMcf: [] as number[] };

/** Minimal in-memory stand-in for the service-role Supabase client: serves full rows, whatever columns are asked for. */
export function fakeServiceClient(tables: Record<string, Record<string, unknown>[]>) {
  return {
    from(table: string) {
      const eq: Record<string, unknown> = {}; let inList: [string, unknown[]] | null = null;
      const q: Record<string, unknown> = {
        select: () => q, order: () => q, range: () => q,
        in: (k: string, v: unknown[]) => { inList = [k, v]; return q; },
        eq: (k: string, v: unknown) => { eq[k] = v; return q; },
        then: (res: (x: unknown) => unknown) => Promise.resolve(res({
          data: (tables[table] ?? []).filter(r => Object.entries(eq).every(([k, v]) => r[k] === v) && (!inList || inList[1].includes(r[inList[0]]))),
          error: null,
        })),
      };
      return q;
    },
  };
}

async function pdfText(pdf: Buffer): Promise<string> {
  const parse = (await import("pdf-parse/lib/pdf-parse.js")).default as (b: Buffer, options?: Record<string, unknown>) => Promise<{ text: string }>;
  return (await parse(pdf)).text;
}

/**
 * Every customer-facing output built from one lease's roll ownership: the ownership load and valuation (route
 * JSON), the deal model (?format=json / ?format=engine), the on-screen summary (?format=summary), the Decision
 * Record model and PDF, the acquisition PDF, and the run report's ownership page (PDF).
 */
export interface Output { name: string; text: string; /** The output carries the owner table (decimal and interest type per owner). */ owners: "json" | "pdf" | null; pdf: boolean }
export async function customerOutputs(ownership: LeaseOwnership, valuation: InterestValuation): Promise<{ outputs: Output[]; record: unknown }> {
  const fx = auditFixture({ deck: DECK });
  const lease = fx.deal.leases[0];
  lease.ownership = ownership; lease.valuation = valuation; lease.offers = offersFor(valuation);
  lease.sources = { ...lease.sources, roll: ["3"] };
  lease.decision = decideLease({ valuation, ownership, fitRSquared: 0.97, monthsOfHistory: 30, trailingUnreportedMonths: 1, currentAnnualDeclinePct: 25,
    producingWells: 1, prorationWells: 1, shutInWells: 0, formsLackingWells: 0, regulatoryCritical: [], regulatoryImportant: [], excludedMembers: 0,
    title: { status: "published", readInstruments: 1, indexedInstruments: 4, reason: null } });
  const start = applyAssumptionEdits(fx.deal, {});
  const assumptions = Object.fromEntries(Object.entries(start.byLease).map(([k, v]) => [k, v.assumptions]));
  const record = assembleDecision(fx.deal, assumptions);
  const decisionPdf = await renderDecisionRecordPdf({ deal: fx.deal, record,
    basisByLease: Object.fromEntries(Object.entries(start.byLease).map(([k, v]) => [k, v.basis])), editedByLease: {} });
  const acquisitionPdf = await renderDealPdf(fx.deal);
  const run = { id: "00000000-0000-4000-8000-0000000000ff", original_input: "4200000001", resolved_lease_number: ROLL_LEASE.leaseNumber } as never;
  const runPdf = await renderToBuffer(React.createElement(Document, {}, React.createElement(OwnershipPage,
    { run, id: { apiNumber: "42-000-00001", wellName: ROLL_LEASE.leaseName, county: "TESTCOUNTY" } as never, ownership, valuation, generatedAt: "2026-12-07T00:00:00Z" })) as never);
  const outputs: Output[] = [
    { name: "ownership load (JSON)", text: JSON.stringify(ownership), owners: "json", pdf: false },
    { name: "interest valuation (JSON)", text: JSON.stringify(valuation), owners: "json", pdf: false },
    { name: "deal model (?format=json)", text: JSON.stringify({ ok: true, deal: fx.deal }), owners: "json", pdf: false },
    { name: "deal engine model (?format=engine)", text: JSON.stringify({ ok: true, deal: fx.deal, starting: start.byLease }), owners: "json", pdf: false },
    { name: "on-screen summary (?format=summary)", text: JSON.stringify(summarizeDeal(fx.deal)), owners: null, pdf: false },
    { name: "Decision Record model (JSON)", text: JSON.stringify(record), owners: null, pdf: false },
    { name: "Decision Record PDF (text)", text: await pdfText(decisionPdf), owners: "pdf", pdf: true },
    { name: "acquisition report PDF (text)", text: await pdfText(acquisitionPdf), owners: "pdf", pdf: true },
    { name: "run report ownership page PDF (text)", text: await pdfText(runPdf), owners: "pdf", pdf: true },
  ];
  return { outputs, record };
}

/** Whitespace is removed before matching so a sentinel wrapped across lines or text runs is still found. */
export const leaks = (text: string) => text.replace(/\s+/g, "").includes(SENTINEL_MARK);
/** Whitespace-insensitive containment, for PDF text that wraps across lines. */
export const containsLoose = (text: string, phrase: string) => text.replace(/\s+/g, "").includes(phrase.replace(/\s+/g, ""));
