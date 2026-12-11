/**
 * The Decision Record: the PDF behind "Generate Decision Record".
 *
 * Thirteen sections, in the order a buyer reads them, rendered from the same
 * deal evidence and the same decision layer the page shows, under the
 * assumptions the user set. Every figure carries a bracketed source number
 * that resolves in the appendix; assumptions carry their basis.
 */
import React from "react";
import { oilSensitivity, SENSITIVITY_DISCLOSURE } from "./oil-sensitivity";
import path from "node:path";
import { Document, Page, Text, View, Link, Font, renderToBuffer } from "@react-pdf/renderer";
import { C, S as baseStyles, fmtUsd, fmtDec, TYPE_LABEL, ProductionChart } from "../report-builder";
import type { Deal, DealLease } from "./build";
import type { DealDecisionRecord, LeaseDecisionRecord, Finding } from "./decision-layer";
import { ownerValuesUnder, summarizeReasons } from "./decision-layer";
import { OWNER_LABEL_NOTE } from "../ownership/redact";
import type { AssumptionBasis, EconomicsAssumptions } from "../economics-provider";
import type { Verdict } from "./underwriting";

import { formatShare } from "../title/report";
import { scenarioScope, scenarioStatus } from "./report-scope";
import { exposureSentence, inactiveSentence, monthLabel, reportingGapReason, stoppedSentence } from "./distress";
import { differsSentence, filledSentence } from "../sales/reconcile";
import { describeRoz } from "../../geology/san-andres-roz";

const e = React.createElement;
// Reuse the repository's licensed GOLD fonts. Embed them so the viewer does
// not substitute Helvetica with incompatible character metrics.
const fontDir = path.join(process.cwd(), "lib", "trrc", "gold", "fonts");
Font.register({ family: "DecisionSans", fonts: [
  { src: path.join(fontDir, "NimbusSans-Regular.otf"), fontWeight: 400 },
  { src: path.join(fontDir, "NimbusSans-Bold.otf"), fontWeight: 700 },
] });
const S = Object.fromEntries(Object.entries(baseStyles).map(([key, value]) => [key, {
  ...value,
  ...("fontFamily" in value ? { fontFamily: "DecisionSans", fontWeight: value.fontFamily === "Helvetica-Bold" ? 700 : 400 } : {}),
}])) as typeof baseStyles;
function kv(label: string, value: string | null | undefined) {
  return e(View, { style: S.kvRow }, e(Text, { style: S.kvLabel }, label), e(Text, { style: S.kvValue }, value ?? "Unavailable"));
}
const VERDICT: Record<Verdict, { bg: string; fg: string }> = { BUY: { bg: C.greenBg, fg: C.green }, REVIEW: { bg: C.yellowBg, fg: C.yellow }, PASS: { bg: C.redBg, fg: C.red } };
const refs = (ids: string[]) => ids.length ? ` [${[...new Set(ids)].join(", ")}]` : "";
const num = (v: number) => Math.round(v).toLocaleString("en-US");
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const pct = (v: number | null | undefined, d = 1) => v === null || v === undefined || !Number.isFinite(v) ? "Not calculated" : `${v.toFixed(d)}%`;
const leaseTitle = (l: DealLease) => `${l.leaseName ?? "Lease"} — RRC ${l.district}-${l.leaseNumber}`;
const api = (a: string) => `${a.slice(0, 2)}-${a.slice(2, 5)}-${a.slice(5)}`;

export interface DecisionRecordInput {
  deal: Deal;
  record: DealDecisionRecord;
  basisByLease: Record<string, AssumptionBasis>;
  /** Assumption fields the user changed from the starting values. */
  editedByLease: Record<string, (keyof EconomicsAssumptions)[]>;
}

function Chrome({ deal, children }: { deal: Deal; children?: React.ReactNode }) {
  return e(Page, { size: "LETTER", style: S.page, wrap: true },
    e(View, { fixed: true, style: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end", marginBottom: 12, paddingBottom: 6, borderBottomWidth: 1, borderBottomColor: C.border } },
      e(Text, { style: { fontSize: 7, fontFamily: "DecisionSans", fontWeight: 700, color: C.navy } }, "MineralFlow AI — Decision Record"),
      e(Text, { style: { fontSize: 7, color: C.gray } }, `Package ${deal.packageId.slice(0, 8)} · ${deal.generatedAt.slice(0, 10)}`)),
    children,
    e(View, { fixed: true, style: S.footer },
      e(Text, { style: S.footerText }, "CONFIDENTIAL — Public-record screening, not a title opinion, reserve report or appraisal"),
      e(Text, { style: S.footerText, render: ({ pageNumber, totalPages }: { pageNumber: number; totalPages: number }) => `${pageNumber} / ${totalPages}` })));
}
function Th({ cols }: { cols: [string, number, ("left" | "right")?][] }) {
  return e(View, { style: S.tableHeader }, ...cols.map(([t, w, a], i) => e(Text, { key: i, style: [S.tableHeaderCell, { width: w, textAlign: a ?? "left", paddingRight: 4 }] }, t)));
}
function Tr({ i, cols }: { i: number; cols: [string, number, ("left" | "right")?, string?][] }) {
  return e(View, { style: i % 2 === 0 ? S.tableRow : S.tableRowAlt, wrap: false },
    ...cols.map(([t, w, a, color], j) => e(Text, { key: j, style: [S.tableCell, { width: w, textAlign: a ?? "left", paddingRight: 4, color: color ?? C.dark }] }, t)));
}
const Note = (t: string) => e(Text, { style: S.noteText }, t);
const Body = (t: string) => e(Text, { style: S.bodyText }, t);
const Sub = (t: string) => e(Text, { style: S.subTitle, minPresenceAhead: 50 }, t);
const Section = (t: string) => e(Text, { style: [S.sectionTitle, { marginTop: 0 }], minPresenceAhead: 65 }, t);
const Bullet = (t: string, key: string | number, color: string = C.dark) => e(Text, { key, style: [S.flagItem, { color }] }, `• ${t}`);
const sevColor = (s: 1 | 2 | 3) => s === 3 ? C.red : s === 2 ? C.yellow : C.dark;
function Badge({ verdict, large = false }: { verdict: Verdict; large?: boolean }) {
  const v = VERDICT[verdict];
  return e(Text, { style: [S.badge, { backgroundColor: v.bg, color: v.fg, fontSize: large ? 11 : 7, paddingHorizontal: large ? 10 : 6, paddingVertical: large ? 4 : 2 }] }, verdict);
}
const deckRef = (deal: Deal) => deal.sources.find(s => s.label === "Price deck")?.id ?? "";
const stdRef = (deal: Deal) => deal.sources.find(s => s.label === "MineralFlow standard assumptions")?.id ?? "";
const leaseRec = (inp: DecisionRecordInput, l: DealLease) => inp.record.leases.find(r => r.leaseKey === l.key)!;

// 1 ─────────────────────────────────────────────────────────────────────────
// Presentation only: never change the decision, assumptions, or calculated values.
// One lease per executive page avoids mixing different interests or price bases.
function Executive({ inp, only = 0 }: { inp: DecisionRecordInput; only?: number }) {
  const { deal, record } = inp;
  const l = deal.leases[only];
  const r = l ? record.leases.find(x => x.leaseKey === l.key) : undefined;
  const heading = (text: string) => e(Text, { style: { fontFamily: "DecisionSans", fontWeight: 700, fontSize: 9, color: C.navy, marginTop: 12, marginBottom: 6 } }, text);
  const copy = (text: string) => e(Text, { style: { fontSize: 8.5, lineHeight: 1.35, marginBottom: 5, color: C.dark } }, text);
  const finding = (title: string, text: string) => e(View, { wrap: false, style: { marginBottom: 5 } },
    e(Text, { style: { fontSize: 8.5, fontWeight: 700, marginBottom: 2 } }, title), copy(text));
  const verdict = only === 0 ? record.verdict : (r?.verdict ?? record.verdict);
  const d = r?.distress;
  const filledMonths = (l?.seller?.months ?? []).filter(m => m.basis === "filled").map(m => m.month);
  const gapReason = l && r && r.economics.status !== "calculated" ? reportingGapReason(l.production) : null;
  const headline = filledMonths.length && verdict !== "BUY" ? `Run statements show production ${monthLabel(filledMonths[0])}–${monthLabel(filledMonths[filledMonths.length - 1])} that the operator never filed with TRRC${d?.inactive.denied ? `; ${d.inactive.denied} wells are inactive with plugging extensions denied` : ""}.`
    : d?.stopped && verdict === "PASS" ? `TRRC's current filings show no production since ${monthLabel(d.lastProducingMonth)}; there is no production value to price.`
    : d?.stopped ? `TRRC shows no production since ${monthLabel(d.lastProducingMonth)}; value requires the seller's run statements.`
    : verdict === "REVIEW" ? "Evidence gaps require review before acquisition approval."
    : verdict === "PASS" ? "The current record does not support proceeding under these assumptions."
    : "The decision engine supports this scenario, subject to its stated conditions.";
  const banner = e(View, { style: { backgroundColor: VERDICT[verdict].bg, padding: 10, flexDirection: "row", alignItems: "center", marginTop: 8, marginBottom: 3 } },
    e(Badge, { verdict, large: true }),
    e(Text, { style: { flex: 1, marginLeft: 10, fontSize: 10, fontWeight: 700, color: C.navy } }, headline));
  const packageScope = `${deal.submitted} submitted APIs (${deal.distinctApis} distinct); ${deal.leases.length} resolved lease(s); ${deal.excluded.length} excluded input(s). Shared lease production is counted once.`;
  if (!l || !r) return e(View, {}, Section("1. EXECUTIVE DECISION SUMMARY"), banner, heading("THE ASSET"), copy(packageScope),
    heading("CONDITIONAL ECONOMICS"), copy("Unavailable: no matched lease decision is available. No value is asserted."),
    heading("NEXT ACTIONS"), copy("Resolve excluded inputs and retrieve the missing identity and evidence before generating a new decision."),
    Note("All exclusions and reasons remain in Sections 2 and 12."));
  const a = r.economics.assumptions, s = r.economics.scenarios;
  const t = l.title.analysis;
  const title = t ? `${l.title.indexedInstruments} tract-associated recordings; ${l.title.readInstruments} read; ${Math.max(0, l.title.indexedInstruments - l.title.readInstruments)} index-only. Assessment: ${t.statusDisplay}. ${t.reviewQueueOpenCount ?? "Unknown number of"} open review items.`
    : `Title analysis unavailable: ${l.title.reason ?? l.title.status}.`;
  const forms = l.wells.filter(w => w.formsLacking).length;
  const shut = l.wells.filter(w => /SHUT/i.test(w.status ?? "")).length;
  const off = l.wells.filter(w => w.inPackage && !w.onProration).length;
  const facts = [d?.stopped ? stoppedSentence(d) : null, filledSentence(l.seller?.months ?? []), differsSentence(l.seller?.months ?? []), d ? inactiveSentence(d, l.apis.length) : null, exposureSentence(r.plugging, r.economics.assumptions)].filter((x): x is string => !!x);
  const coverage = l.regulatory.coverage ?? [];
  const incomplete = l.coverage.filter(c => c.retrieved < c.wells).length;
  const limited = coverage.filter(c => c.status !== "verified").length;
  const inactive = d?.inactive.wells ? `${d.inactive.wells} on TRRC's inactive-well report${d.inactive.denied ? ` (${d.inactive.denied} with the plugging extension denied)` : ""}` : "0 on TRRC's inactive-well report";
  const reg = `${forms} well(s) with forms lacking; ${off} submitted well(s) absent from proration; ${shut} shut in on the proration schedule; ${inactive}.${d?.inactiveViolationWells ? ` ${d.inactiveViolationWells} cited for an inactive unplugged well.` : ""} ${l.regulatory.critical.length} critical and ${l.regulatory.important.length} important flag(s). ${incomplete} incomplete source group(s); ${coverage.length ? `${limited} limited/unavailable checks` : "per-well regulatory coverage unavailable"}.`;
  const forecast = d?.stopped ? `${stoppedSentence(d)} A decline curve cannot value a lease that reports no production.`
    : gapReason ? `Forecast/economics unavailable: ${gapReason}`
    : s ? `Base forecast: ${s.base.lifeMonths} months${s.base.atHorizonCap ? " (model horizon cap reached)" : " to the modeled economic limit"}. ${l.trailingUnreportedMonths} later month(s) unreported. Values depend on assumed prices, costs and the production tail; not certified reserves.`
    : `Forecast/economics unavailable: ${r.economics.reason ?? "Insufficient supported inputs"}.`;
  const sources = refs([deckRef(deal), stdRef(deal), ...l.sources.production].filter(Boolean));
  return e(View, {},
    e(Text, { style: { fontSize: 18, fontWeight: 700, color: C.navy, marginBottom: 5 } }, l.leaseName ?? `RRC ${l.district}-${l.leaseNumber}`),
    e(Text, { style: { fontSize: 8, color: C.gray } }, `1. EXECUTIVE DECISION SUMMARY${deal.leases.length > 1 ? ` — LEASE ${only + 1} OF ${deal.leases.length}` : ""}`),
    banner,
    ...(facts.length ? [heading("WHAT THE RECORD SHOWS"), ...facts.map((f, i) => e(Text, { key: `f${i}`, style: { fontSize: 8.5, lineHeight: 1.35, marginBottom: 4, color: C.dark } }, `• ${f}`))]
      : verdict === "PASS" ? [Note(summarizeReasons(only === 0 ? record.reasons : r.reasons, 1)[0] ?? "See Section 12 for decision reasons.")] : []),
    heading("THE ASSET"), copy(`${packageScope}${refs(l.sources.wells)}`),
    copy(`${l.operator ?? "Operator unavailable"} | ${l.county ?? "County unavailable"} | RRC ${l.district}-${l.leaseNumber}. ${l.producingWells} well(s) carried as producing.`),
    heading("CONDITIONAL ECONOMICS"),
    e(View, { style: { backgroundColor: "#F0F4F8", padding: 8, marginBottom: 7 } },
      copy(`Assumed ${a.interestType === "royalty" ? "royalty" : "working-interest"} scenario: NRI ${a.netRevenueInterest} (${(a.netRevenueInterest * 100).toFixed(2)}% of lease revenue)${a.interestType === "working" ? `; WI ${a.workingInterest}` : ""}.`),
      e(Text, { style: { fontSize: 8, color: C.gray } }, "Entering a decimal does not verify ownership. These are conditional interest values, not an established price for the entire operated lease.")),
    s ? e(View, { style: { flexDirection: "row", marginBottom: 7 } },
      e(View, { style: { width: "45%" } }, Note(`Base value at ${a.discountRatePct}%`), e(Text, { style: { fontSize: 19, fontWeight: 700, color: C.navy } }, fmtUsd(s.base.presentValue))),
      e(View, { style: { width: "55%" } }, Note("Conditional entry range"),
        e(Text, { style: { fontSize: 12, fontWeight: 700, color: C.navy } }, r.entry ? `${fmtUsd(r.entry.rangeLow)} – ${fmtUsd(r.entry.rangeHigh)}` : "Unavailable"),
        Note(r.entry ? `Walk-away ceiling: ${fmtUsd(r.entry.ceiling)}` : "No supported entry analysis")))
      : copy(d?.stopped ? `No production value is established from the public record. ${verdict === "PASS" ? "TRRC's current filings are zero." : "Volumes on the seller's run statements, reconciled to TRRC, are required before any value is stated."}`
        : gapReason ? "Unavailable: too few consecutive reported months to fit a decline (see 03). No value is asserted."
        : `Unavailable: ${(r.economics.reason ?? "Insufficient supported inputs").replace(/\.$/, "")}. No value is asserted.`),
    r.exit ? copy(`${r.exit.holdYears}-year base exit: ${fmtUsd(r.exit.byScenario.base.exitValue)} | Hold cash: ${fmtUsd(r.exit.byScenario.base.holdCash)}. Return: ${r.exit.byScenario.base.multiple === null ? "Not calculated" : `${r.exit.byScenario.base.multiple.toFixed(2)}x`} / ${pct(r.exit.byScenario.base.irrPct)} IRR at ${fmtUsd(r.exit.entryBasisUsd)} (${r.exit.entryBasisLabel}).`) : null,
    Note(`Asking price: ${a.askingPriceUsd === null ? "not supplied; IRR at asking unavailable" : fmtUsd(a.askingPriceUsd)}. Basis: $${a.oilPriceUsdBbl.toFixed(2)}/bbl oil; $${a.gasPriceUsdMcf.toFixed(2)}/Mcf gas; ${a.discountRatePct}% hurdle. ${a.interestType === "royalty" ? "Royalty bears no direct operating costs." : "Working interest bears its modeled costs."}${sources}`),
    Note(`Valuation origin: month after ${l.lastReportedMonth ?? "unavailable production date"}; not rolled forward to the report date. Full assumptions: Section 8.`),
    heading("THREE MATERIAL FINDINGS"),
    finding("01  Title and ownership", `${title} A selected seller interest is not verified by these scenario inputs.${refs(l.sources.title)}`),
    finding("02  Regulatory and well scope", `${reg}${refs(l.sources.wells)}`),
    finding("03  Forecast dependence", `${forecast}${refs(l.sources.production)}`),
    heading("NEXT ACTIONS"),
    copy(filledMonths.length || gapReason
      ? `1. ${gapReason ? "Obtain run statements for the months with no report (see 03) so the lease can be valued; confirm each statement with the purchaser." : "Confirm the run-statement volumes with the purchaser."}\n2. Ask the operator to file the missing TRRC production reports and explain the gap; unfiled production is a compliance exposure that transfers with the operated interest.\n3. ${d?.inactive.wells ? `Obtain the operator's plugging schedule and plugging bids for the ${d.inactive.wells} inactive wells, and set who bears that cost at closing.` : "Confirm the interest being evaluated against ownership evidence."}`
      : d?.stopped
      ? `1. ${verdict === "PASS" ? "Do not proceed at the asking price on this record." : `Obtain the seller's purchaser run statements from ${monthLabel(d.lastProducingMonth)} forward and reconcile each month to TRRC.`}\n2. ${d.unreportedMonths > 3 ? `Ask the operator why no production report has been filed for ${d.unreportedMonths} months; unreported production is itself a compliance exposure.` : "Ask the operator whether the lease is shut in pending work or being abandoned."}\n3. ${d.inactive.wells ? "Obtain the operator's plugging schedule and plugging bids for the inactive wells, and confirm who bears that cost at closing." : "Confirm the interest being evaluated against ownership evidence."}`
      : "1. Confirm the interest being evaluated against ownership evidence.\n2. Review priority title findings and cited images; resolve unsupported links.\n3. Validate material cost assumptions and any regulatory or scope discrepancies."),
    Note("Full risks, contradictions, exclusions and decision conditions remain in Section 12. No summary item clears an unresolved finding."));
}

// 2 ─────────────────────────────────────────────────────────────────────────
function Overview({ inp }: { inp: DecisionRecordInput }) {
  const { deal } = inp;
  // One row per lease; every well is listed in Section 3. A per-API table here repeated it.
  const leaseRows = deal.leases.map(l => {
    const r = inp.record.leases.find(x => x.leaseKey === l.key);
    const sub = l.wells.filter(w => w.inPackage);
    return { lease: `${l.leaseName ?? ""} (${l.district}-${l.leaseNumber})`, operator: l.operator ?? "—", county: l.county ?? "—", apis: String(l.apis.length),
      proration: `${sub.filter(w => w.onProration).length} of ${sub.length}`, inactive: String(r?.distress.inactive.wells ?? sub.filter(w => w.inactive).length), status: scenarioStatus(r) };
  });
  if (deal.leases.length) return e(View, {}, Section("2. ASSET AND API OVERVIEW"),
    Body(`${deal.submitted} API numbers submitted (${deal.distinctApis} distinct). ${deal.leases.length} resolved lease${deal.leases.length === 1 ? "" : "s"} identified; each lease's production is counted once however many of its wells were submitted. Each well is listed in Section 3.${refs(deal.leases.flatMap(l => l.sources.wells))}`),
    Note("Scope is the submitted API list. This report does not establish that the list includes every asset offered by a seller."),
    e(Th, { cols: [["Lease", 150], ["Operator", 100], ["County", 50], ["APIs", 32, "right"], ["On proration", 58, "right"], ["Inactive", 42, "right"], ["Scenario status", 88]] }),
    ...leaseRows.map((r, i) => e(Tr, { key: i, i, cols: [[r.lease, 150], [r.operator, 100], [r.county, 50], [r.apis, 32, "right"], [r.proration, 58, "right"], [r.inactive, 42, "right", r.inactive !== "0" ? C.red : undefined], [r.status, 88]] })),
    ...((deal.sellerStatements ?? []).length ? [Sub("Seller-supplied run statements"), ...(deal.sellerStatements ?? []).map((st, j) => Note(`${st.fileName} (${st.purchasers.join(", ") || "purchaser not stated"}, ${st.pageCount} pages): ${st.matched.map(m => `${m.leaseName ?? m.leaseKey} ${m.months.length} month(s)`).join("; ") || "no package lease matched"}.${st.unmatched.length ? ` Not in this package, so not used: ${st.unmatched.map(u => `${u.propertyName}${u.stateLease ? ` (state lease ${u.stateLease})` : ""}, ${u.months.length} month(s), ${u.netBbl.toLocaleString("en-US")} bbl`).join("; ")}.` : ""}${st.warnings.length ? ` ${st.warnings.join(" ")}` : ""}`))] : []),
    ...(deal.excluded.length ? [Sub("Excluded inputs"), e(Th, { cols: [["Input", 110], ["Reason", 410]] }),
      ...deal.excluded.map((x, i) => e(Tr, { key: `x${i}`, i, cols: [[x.input, 110], [x.reason, 410, "left", C.red]] }))] : []));
  const rows = [
    ...deal.leases.flatMap(l => l.members.map(m => ({ input: m.input, api: m.api ?? "", lease: `${l.leaseName ?? ""} (${l.district}-${l.leaseNumber})`, operator: l.operator ?? "—", county: l.county ?? "—", status: l.wells.find(w => w.api10 === m.api)?.status ?? (l.wells.find(w => w.api10 === m.api)?.onProration === false ? "Not on proration schedule" : "—"), included: scenarioStatus(inp.record.leases.find(r => r.leaseKey === l.key)) }))),
    ...deal.excluded.map(x => ({ input: x.input, api: x.api ?? "", lease: "—", operator: "—", county: "—", status: "—", included: `Excluded: ${x.reason}` })),
  ];
  return e(View, {}, Section("2. ASSET AND API OVERVIEW"),
    Body(`${deal.submitted} API numbers submitted (${deal.distinctApis} distinct). ${deal.leases.length} resolved lease${deal.leases.length === 1 ? "" : "s"} identified; each lease's production is counted once however many of its wells were submitted.${refs(deal.leases.flatMap(l => l.sources.wells))}`),
    Note("Scope is the submitted API list. This report does not establish that the list includes every asset offered by a seller."),
    e(Th, { cols: [["API", 72], ["Lease", 150], ["Operator", 100], ["County", 50], ["Proration status", 70], ["Scenario status", 90]] }),
    ...rows.map((r, i) => e(Tr, { key: i, i, cols: [[r.input, 72], [r.lease, 150], [r.operator, 100], [r.county, 50], [r.status, 70, "left", /SHUT/i.test(r.status) ? C.yellow : undefined], [r.included, 90, "left", r.included.startsWith("Excluded") ? C.red : undefined]] })));
}

// 3 ─────────────────────────────────────────────────────────────────────────
function Identity({ inp }: { inp: DecisionRecordInput }) {
  return e(View, {}, Section("3. WELL AND LEASE IDENTITY"),
    Note("Each API was resolved through TRRC's wellbore query to one well, district and lease. A well carried on more than one lease with none current, or a query TRRC did not answer, is excluded rather than attached to a guess."),
    ...inp.deal.leases.map((l, i) => e(View, { key: i, style: { marginBottom: 10 } },
      Sub(leaseTitle(l)),
      kv("Lease type", `${l.leaseType === "O" ? "Oil" : "Gas"} lease, district ${l.district}${refs(l.sources.wells)}`),
      kv("Field", l.field), kv("County", l.county), kv("Operator", `${l.operator ?? "—"}${l.operatorNo ? ` (P-5 ${l.operatorNo})` : ""}${refs(l.sources.wells)}`),
      kv("Producing wells", `${l.producingWellsBasis}${refs(l.sources.wells)}`),
      e(Th, { cols: [["API", 80], ["Well", 40], ["Proration status", 140], ["TRRC inactive report", 130], ["Forms", 55], ["Submitted", 50]] }),
      ...l.wells.map((w, j) => e(Tr, { key: j, i: j, cols: [[api(w.api10), 80], [w.wellNo ?? "—", 40], [w.onProration ? (w.status ?? "—") : "Not on the oil proration schedule", 140, "left", w.status && /SHUT/i.test(w.status) ? C.yellow : undefined],
        [w.inactive ? `Inactive since ${w.inactive.shutIn ?? "?"}${w.inactive.extension ? `; ext. ${w.inactive.extension.toLowerCase()}` : ""}` : w.inPackage && w.inactive === null ? "Not listed" : "—", 130, "left", w.inactive ? C.red : undefined],
        [w.formsLacking ? "Lacking" : w.onProration ? "Complete" : "—", 55, "left", w.formsLacking ? C.red : undefined], [w.inPackage ? "Yes" : "No", 50]] })),
      ...rozBlock(l))));
}

/** Published San Andres ROZ context for the lease's field. Context for review; it enters no value or verdict. */
function rozBlock(l: DealLease) {
  if (!l.roz) return [];
  const d = describeRoz(l.roz.context, "lease");
  const r = refs(l.roz.sources);
  return [
    e(Text, { key: "rozh", style: [S.flagLabel, { color: C.navy, marginTop: 8 }] }, "SAN ANDRES RESIDUAL OIL ZONE — PUBLISHED CONTEXT"),
    e(View, { key: "rozs" }, Body(`${d.summary}${r}`)),
    ...d.figures.map((f, j) => e(View, { key: `rozf${j}` }, kv(f.label, f.value))),
    e(View, { key: "rozr" }, Note(d.reservoirNote)),
    e(View, { key: "rozc" }, Note(d.caveat)),
  ];
}

// 4 ─────────────────────────────────────────────────────────────────────────
function Production({ inp, only }: { inp: DecisionRecordInput; only: number }) {
  const l = inp.deal.leases[only];
  const p = refs(l.sources.production);
  const gasOf = (r: typeof l.production[number]) => (r.gas_mcf ?? 0) + (r.casinghead_gas_mcf ?? 0);
  const chartRows = l.production.slice(-36).map(r => ({ ...r, gas_mcf: r.gas_mcf === null && r.casinghead_gas_mcf === null ? null : gasOf(r) }));
  return e(View, {},
    only === 0 ? Section("4. PRODUCTION") : null,
    Sub(leaseTitle(l)),
    e(View, { style: { flexDirection: "row", marginBottom: 6 } },
      e(ProductionChart, { months: chartRows, metricKey: "oil_bbl", title: "Oil, last 36 months", unit: "bbl/month", color: C.navy }),
      e(ProductionChart, { months: chartRows, metricKey: "gas_mcf", title: "Gas incl. casinghead, last 36 months", unit: "mcf/month", color: C.accent })),
    kv("Reported history", `${l.production.length} months through ${l.lastReportedMonth ?? "—"}${l.trailingUnreportedMonths ? `; ${l.trailingUnreportedMonths} later month(s) not yet reported` : ""}${p}`),
    kv(l.seller?.months.some(m => m.basis === "filled") ? "Cumulative (TRRC and run statements)" : "Cumulative (reported window)", `${num(sum(l.production.map(r => r.oil_bbl ?? 0)))} bbl oil, ${num(sum(l.production.map(gasOf)))} mcf gas${p}${l.seller?.months.some(m => m.basis === "filled") ? refs(l.seller.sources) : ""}`),
    e(View, { style: { marginTop: 6 } },
      e(Th, { cols: [["Month", 60], ["Oil, bbl", 70, "right"], ["Gas, mcf", 65, "right"], ["Casinghead, mcf", 75, "right"], ["Water, bbl", 65, "right"], ["Basis", 185]] }),
      ...l.production.slice(-24).reverse().map((r, j) => {
        const sm = l.seller?.months.find(m => m.month === r.production_month.slice(0, 7));
        const basis = !sm ? (r.oil_bbl === null ? "No report filed with TRRC" : "TRRC") : sm.basis === "filled" ? `Run statement; no TRRC report${refs(sm.sourceIds)}` : sm.basis === "differs" ? `TRRC; statement shows ${num(sm.oilBbl)}${refs(sm.sourceIds)}` : `TRRC; statement agrees${refs(sm.sourceIds)}`;
        return e(Tr, { key: j, i: j, cols: [[r.production_month, 60], [r.oil_bbl === null ? "Not reported" : num(r.oil_bbl), 70, "right"], [r.gas_mcf === null ? "—" : num(r.gas_mcf), 65, "right"], [r.casinghead_gas_mcf === null ? "—" : num(r.casinghead_gas_mcf), 75, "right"], [r.water_bbl === null ? "Not reported" : num(r.water_bbl), 65, "right"],
          [basis, 185, "left", sm?.basis === "filled" ? C.accent : sm?.basis === "differs" ? C.red : undefined]] });
      })),
    Note(`Lease-level volumes as reported to TRRC; each month counted once across the submitted wells. A blank month is not a zero. Well-level allocation is not attempted.${l.seller?.months.some(m => m.basis === "filled") ? " Months marked “Run statement” are the purchaser’s sold volumes from seller-supplied statements, used where TRRC has no report; they are not TRRC records." : ""}${p}`));
}

// 5 ─────────────────────────────────────────────────────────────────────────
const SOURCE_LABEL: Record<string, string> = {
  search_by_api: "Wellbore query", fetch_well_status: "Well status (fallback)", fetch_production: "Production Data Query", fetch_p4_records: "P-4 gatherer/purchaser",
  fetch_severance_records: "Severance", fetch_oil_proration: "Oil proration schedule", fetch_completion_records: "Completions (W-2/G-1)", fetch_plugging_records: "Plugging status (GIS well layer)",
  fetch_orphan_well: "Orphan well list", fetch_injection_records: "Injection (H-10)", fetch_drilling_permits: "Drilling permits (W-1)", fetch_gis_plat: "GIS location and survey",
  fetch_coda_records: "Imaged well documents", search_by_operator: "Operator (P-5)", fetch_compliance_violations: "Compliance violations (RRC OIL)", fetch_county_records: "County records check", fetch_inactive_well_status: "Inactive well report",
};
/** Limited or unavailable checks, one line per distinct result with the wells it applies to. */
function groupedGaps(l: DealLease) {
  const groups = new Map<string, { status: string; reason: string; apis: string[]; sources: string[] }>();
  for (const c of (l.regulatory.coverage ?? []).filter(c => c.status !== "verified")) {
    const key = `${c.status}|${c.reason}`;
    const g = groups.get(key) ?? { status: c.status, reason: c.reason, apis: [], sources: [] };
    g.apis.push(c.api); g.sources.push(c.sourceId); groups.set(key, g);
  }
  return [...groups.values()];
}

/** Inactive, unplugged wells: the obligation a buyer of the working interest takes on. */
function inactiveBlock(inp: DecisionRecordInput, l: DealLease) {
  const r = leaseRec(inp, l);
  const wells = l.wells.filter(w => w.inPackage && w.inactive);
  if (!wells.length) return [];
  const exposure = exposureSentence(r.plugging, r.economics.assumptions);
  return [
    e(Text, { key: "ih", style: [S.flagLabel, { color: C.red, marginTop: 6 }] }, "INACTIVE WELLS AND PLUGGING OBLIGATION"),
    Body(inactiveSentence(r.distress, l.apis.length) ?? ""),
    e(Th, { key: "it", cols: [["API", 80], ["Well", 45], ["Shut in", 60], ["Extension", 70], ["TRRC citation", 265]] }),
    ...wells.map((w, j) => {
      const v = (w.violations ?? []).find(x => /3\.14\(b\)\(2\)|inactive unplugged/i.test(`${x.rule} ${x.description}`));
      return e(Tr, { key: `iw${j}`, i: j, cols: [[api(w.api10), 80], [w.wellNo ?? "—", 45], [w.inactive!.shutIn ?? "—", 60], [w.inactive!.extension ?? "—", 70, "left", /denied/i.test(w.inactive!.extension ?? "") ? C.red : undefined],
        [v ? `${v.description} (${v.rule.replace(/\s*\[.*\]/, "")}); ${v.action ?? "action not stated"}${v.discovered ? `, ${v.discovered}` : ""}` : "—", 265]] });
    }),
    ...(exposure ? [Note(exposure)] : []),
  ];
}

function Regulatory({ inp }: { inp: DecisionRecordInput }) {
  return e(View, {}, Section("5. RRC AND REGULATORY DILIGENCE"),
    ...inp.deal.leases.map((l, i) => e(View, { key: i, style: { marginBottom: 10 } },
      Sub(`${leaseTitle(l)}${refs(l.sources.wells)}`),
      ...l.regulatory.critical.map((f, j) => Bullet(`Critical: ${f}`, `c${j}`, C.red)),
      ...l.regulatory.important.map((f, j) => Bullet(`Important: ${f}`, `m${j}`, C.yellow)),
      !l.regulatory.critical.length && !l.regulatory.important.length ? Body(l.regulatory.coverage?.length && l.regulatory.coverage.every(c => c.status === "verified") ? "No critical or important flags identified in the verified sources." : "Regulatory clearance is not established. Limited or unavailable checks are listed below; no flagged finding does not mean a clean result.") : null,
      ...inactiveBlock(inp, l),
      ...groupedGaps(l).map((g, j) => Bullet(`${g.apis.length === 1 ? `${g.apis[0]}: ` : ""}${g.status.toUpperCase()} — ${g.reason}${g.apis.length > 1 ? ` (${g.apis.length} wells)` : ""}${refs(g.sources.slice(0, 3))}${g.sources.length > 3 ? ` and ${g.sources.length - 3} more` : ""}`, `gap${j}`, g.status === "unavailable" ? C.red : C.yellow)),
      e(Th, { cols: [["TRRC source", 170], ["Retrieved", 70, "right"], ["Last failure", 250]] }),
      ...l.coverage.map((c, j) => e(Tr, { key: j, i: j, cols: [[SOURCE_LABEL[c.source] ?? c.source, 170], [`${c.retrieved} of ${c.wells}`, 70, "right", c.retrieved < c.wells ? C.yellow : undefined], [c.retrieved < c.wells ? (c.lastError ?? "").slice(0, 90) : "—", 250]] })),
      Note("Compliance violations are searched by each well's API in TRRC's RRC OIL system (records from August 1, 2015). Plugging status comes from TRRC's GIS well layer; the online W-3 query is retired, so no W-3 certificate is asserted either way."))));
}

// 6 ─────────────────────────────────────────────────────────────────────────
function Title({ inp, only }: { inp: DecisionRecordInput; only: number }) {
  const l = inp.deal.leases[only];
  const r = leaseRec(inp, l);
  const t = l.title.analysis;
  const values = ownerValuesUnder(l, r.economics.assumptions);
  const clerk = t ? t.searchCoverage.filter(c => c.provider.startsWith("county:")) : [];
  const latest = new Map<string, typeof clerk[number]>(); for (const q of clerk) latest.set(`${q.queryType}|${q.queryValue}`, q);
  const ran = [...latest.values()].filter(q => q.status !== "skipped_bounded");
  return e(View, {},
    only === 0 ? Section("6. TITLE AND OWNERSHIP") : null,
    only === 0 ? Note("Title research is assembled from county clerk records; a chronology alone does not establish continuous ownership. \"Read\" instruments were extracted from the recorded image and cite their page; \"Index\" rows are the clerk's index entries. This is evidence of the record, not a title opinion; ownership fractions are never inferred from the chain.") : null,
    Sub(`${leaseTitle(l)} — title evidence and branches${refs(l.sources.title)}`),
    t ? e(View, {},
      kv("Tracts", t.tracts.filter(x => x.matchStatus === "confirmed").map(x => x.tractLabel).join("; ") || "No confirmed tract"),
      kv("Recordings", `${l.title.indexedInstruments} on the tract; ${l.title.readInstruments} read from the recorded image${refs(l.sources.title)}`),
      kv("Assessment", `${t.statusDisplay} (analysis v${t.version}, ${t.generatedAt.slice(0, 10)})`),
      Sub("Tract / interest branches"),
      Note("Earliest and apparent holders below are the graph's evidence states, not certified owners. Unsupported or partial transitions remain open; an earliest/root record does not prove earlier title."),
      ...(t.branches ?? []).map((b, j) => e(View, { key: `branch${j}`, style: { marginBottom: 8 } },
        Body(`${b.tractLabel} — ${b.interestType.replace(/_/g, " ")}`),
        Note(`Earliest evidenced: ${b.earliestEvidencedHolders.map(p => p.displayName).join("; ") || "Not established"}. Apparent holders: ${b.apparentHolders.map(h => `${h.parties.map(p => p.displayName).join(" & ")} (${h.status.replace(/_/g, " ")}; ${formatShare(h)})`).join("; ") || "Not established"}.`),
        Note(`${b.events.length} events; ${b.events.filter(e => e.support === "unsupported" || e.support === "partial" || e.support === "not_evaluated").length} unsupported, partial or unevaluated transitions; ${b.unresolvedAllocations.length} unresolved allocations.`))),
      Sub("Recording chronology"),
      Note("A recording may appear in several tract/interest branches. Each row identifies its branch and event support; Read means extracted text, not accepted ownership."),
      e(Th, { cols: [["Recorded", 58], ["Instrument", 104], ["Grantor  >  Grantee", 226], ["Evidence", 40], ["Reference", 82]] }),
      ...t.chronology.map((row, j) => {
        const cite = row.citations.find(c => c.sourceUrl) ?? row.citations[0];
        const ref = [row.recordingReference ?? cite?.label ?? "", row.contentVerified && cite?.page ? `p. ${cite.page}` : ""].filter(Boolean).join(" | ");
        const event = (t.branches ?? []).flatMap(b => b.events).find(ev => ev.eventId === row.rowId);
        const context = `${row.tractLabel} | ${row.interestType.replace(/_/g, " ")} | ${row.effect.replace(/_/g, " ")} | ${event?.support ?? "support not established"}`;
        return e(View, { key: j, style: j % 2 === 0 ? S.tableRow : S.tableRowAlt, wrap: false },
          e(Text, { style: [S.tableCell, { width: 58 }] }, row.recordedDate ?? row.executionDate ?? "—"),
          e(Text, { style: [S.tableCell, { width: 104, paddingRight: 4 }] }, row.clerkDocType ?? String(row.instrumentType).replace(/_/g, " ")),
          e(Text, { style: [S.tableCell, { width: 226, paddingRight: 4 }] }, `${context}\n${row.fromParties.map(p => p.displayName).join("; ") || "—"}  >  ${row.toParties.map(p => p.displayName).join("; ") || "—"}${row.fraction ? `  (interest stated: ${row.fraction})` : ""}`),
          e(Text, { style: [S.tableCell, { width: 40, color: row.contentVerified ? C.green : C.gray, fontFamily: "DecisionSans", fontWeight: row.contentVerified ? 700 : 400 }] }, row.contentVerified ? "Read" : "Index"),
          row.contentVerified && cite?.sourceUrl ? e(Link, { src: cite.sourceUrl, style: [S.tableCell, { width: 82, color: C.link }] }, ref || "Source") : e(Text, { style: [S.tableCell, { width: 82 }] }, ref || "—"));
      }),
      Note(`County clerk searches run: ${ran.length}; ${ran.filter(q => q.status === "success").length} returned recordings.`),
      ...t.limitations.map((x, j) => e(Text, { key: `l${j}`, style: S.noteText }, `Limitation: ${x}`)))
      : Bullet(`No chain of title: ${l.title.reason}`, "nt", C.yellow),
    Sub(`${leaseTitle(l)} — appraisal-roll cross-check${refs(l.sources.roll)}`),
    l.ownership.status === "matched"
      ? e(View, {},
          Note(`Owners and decimals as carried by the ${l.ownership.sources.map(s => `${s.county} County appraisal roll, tax year ${s.taxYear}`).join("; ")}. An appraisal roll does not establish legal title or the seller’s conveyable interest. Values are PV at ${r.economics.assumptions.discountRatePct}% under this record's assumptions. Mailing addresses are not printed.`),
          e(Th, { cols: [["Owner", 220], ["Interest", 90], ["Decimal", 80, "right"], ["Value (base)", 90, "right"]] }),
          ...l.ownership.tracts.flatMap(tr => tr.owners).map((o, j) => {
            const v = values.get(`${o.tractKey ?? o.cadLeaseNumber ?? ""}|${o.sourceRow}`);
            return e(Tr, { key: j, i: j, cols: [[o.ownerName, 220], [TYPE_LABEL[o.interestType], 90], [fmtDec(o.decimal), 80, "right"], [v === null || v === undefined ? "—" : fmtUsd(v), 90, "right"]] });
          }),
          l.ownership.ownerNamesWithheld ? Note(OWNER_LABEL_NOTE) : null)
      : Bullet(`Appraisal-roll cross-check unavailable: ${(l.ownership.reason ?? "no roll matched").replace(/\.+$/, "")}. This is separate from the clerk-document ownership analysis above. The economics use the stated assumption; no seller interest is established by that assumption.`, "no", C.yellow));
}

// 7 ─────────────────────────────────────────────────────────────────────────
function Forecast({ inp }: { inp: DecisionRecordInput }) {
  return e(View, {}, Section("7. FORECAST"),
    ...inp.record.leases.map((r, i) => {
      const l = inp.deal.leases.find(x => x.key === r.leaseKey)!;
      const f = r.economics.forecast, s = r.economics.scenarios, p = refs(l.sources.production);
      return e(View, { key: i, style: { marginBottom: 10 } },
        Sub(leaseTitle(l)),
        Note(`Forecast origin: the month after the last reported production month (${l.lastReportedMonth ?? "unavailable"}). Values are conditional at that origin, not automatically rolled forward to the report date.${p}`),
        f.fit ? kv(`Decline fit (${f.phase})`, `qi ${num(f.fit.qi)}/month, initial decline ${f.fit.diAnnualPct.toFixed(1)}%/yr, b ${f.fit.b.toFixed(2)}, R² ${f.fit.rSquared.toFixed(2)}; current decline ${f.fit.currentAnnualDeclinePct.toFixed(1)}%/yr${p}`) : kv("Decline fit", "Unavailable"),
        s ? kv("Remaining (gross, base)", `${num(f.remainingGrossOilBbl)} bbl oil, ${num(f.remainingGrossGasMcf)} mcf gas over ${s.base.lifeMonths} months${s.base.atHorizonCap ? " (still economic at the 40-year cap)" : ""}`) : null,
        s ? kv("Economic life", `${s.downside.lifeMonths} months downside  |  ${s.base.lifeMonths} base  |  ${s.upside.lifeMonths} upside`) : null,
        s ? e(View, { style: { marginTop: 4 } },
          e(Th, { cols: [["Year (base)", 80], ["Gross oil, bbl", 110, "right"], ["Gross gas, mcf", 110, "right"]] }),
          ...s.base.annual.slice(0, 10).map((y, j) => e(Tr, { key: j, i: j, cols: [[`Year ${y.year}`, 80], [num(y.grossOilBbl), 110, "right"], [num(y.grossGasMcf), 110, "right"]] }))) : null,
        ...r.economics.disclosures.map((d, j) => e(Text, { key: `d${j}`, style: S.noteText }, d)));
    }));
}

// 8 ─────────────────────────────────────────────────────────────────────────
const ASSUMPTION_ROWS: [keyof EconomicsAssumptions, string, (v: unknown) => string][] = [
  ["oilPriceUsdBbl", "Oil price", v => `$${Number(v).toFixed(2)}/bbl`], ["gasPriceUsdMcf", "Gas price", v => `$${Number(v).toFixed(2)}/mcf`],
  ["gasDifferentialUsdMcf", "Gas differential (e.g. Waha)", v => `$${Number(v).toFixed(2)}/mcf`], ["nglYieldBblPerMmcf", "NGL yield", v => `${Number(v)} bbl/MMcf`], ["nglPriceUsdBbl", "NGL price", v => `$${Number(v).toFixed(2)}/bbl`],
  ["discountRatePct", "Discount rate", v => `${Number(v)}%`], ["oilSeverancePct", "Oil severance tax", v => `${Number(v)}%`], ["gasSeverancePct", "Gas severance tax", v => `${Number(v)}%`], ["adValoremPct", "Ad valorem tax", v => `${Number(v)}%`],
  ["loeUsdPerBoe", "Operating cost", v => `$${Number(v).toFixed(2)}/BOE`], ["fixedOpexUsdPerWellMonth", "Fixed cost per producing well", v => `$${num(Number(v))}/month`], ["workoverUsdPerBoe", "Workover reserve", v => `$${Number(v).toFixed(2)}/BOE`],
  ["pluggingCostUsdPerWell", "Plugging cost per inactive well", v => `$${num(Number(v))}`],
  ["interestType", "Interest type", v => v === "royalty" ? "Royalty" : "Working interest"], ["netRevenueInterest", "Net revenue interest", v => String(v)], ["workingInterest", "Working interest", v => String(v)],
  ["operatorNri", "Operator revenue share (economic limit)", v => String(v)], ["downsidePricePct", "Downside price change", v => `${Number(v)}%`], ["upsidePricePct", "Upside price change", v => `+${Number(v)}%`],
  ["holdYears", "Hold period", v => `${Number(v)} years`], ["askingPriceUsd", "Asking price", v => v === null ? "Not entered" : fmtUsd(Number(v))],
];
const ROYALTY_NOTE: Partial<Record<keyof EconomicsAssumptions, string>> = {
  loeUsdPerBoe: ". Not charged to a royalty; sets when the operator stops producing",
  fixedOpexUsdPerWellMonth: ". Not charged to a royalty; sets when the operator stops producing",
  workoverUsdPerBoe: ". Not charged to a royalty",
  pluggingCostUsdPerWell: ". Not borne by a royalty",
};
function Assumptions({ inp }: { inp: DecisionRecordInput }) {
  return e(View, {}, Section("8. SCENARIO ASSUMPTIONS"),
    Note("Every input to the economics, with its source. Values the user changed are marked. Downside and upside apply the stated price changes to oil, gas and NGL; costs are held."),
    ...inp.record.leases.map((r, i) => {
      const a = r.economics.assumptions, basis = inp.basisByLease[r.leaseKey], edited = new Set(inp.editedByLease[r.leaseKey] ?? []);
      const s = r.economics.scenarios;
      return e(View, { key: i, style: { marginBottom: 10 } },
        Sub(r.leaseName),
        Note(scenarioScope(a, r.economics.asset.lastReportedMonth)),
        e(Th, { cols: [["Assumption", 160], ["Value", 100], ["Basis", 260]] }),
        ...ASSUMPTION_ROWS.filter(([k]) => a.interestType === "working" || k !== "workingInterest").map(([k, label, fmt], j) => e(Tr, { key: j, i: j, cols: [[label, 160], [fmt(a[k]), 100], [edited.has(k) ? `Entered by user${a.interestType === "royalty" ? ROYALTY_NOTE[k] ?? "" : ""}` : `${basis?.[k] ?? "—"}${a.interestType === "royalty" ? ROYALTY_NOTE[k] ?? "" : ""}`, 260, "left", edited.has(k) ? C.accent : undefined]] })),
        s ? e(View, { style: { marginTop: 6 } },
          e(Th, { cols: [["Case", 100], ["Oil", 100, "right"], ["Gas", 100, "right"]] }),
          ...(["downside", "base", "upside"] as const).map((k, j) => e(Tr, { key: k, i: j, cols: [[k[0].toUpperCase() + k.slice(1), 100], [`$${s[k].oilPriceUsdBbl.toFixed(2)}/bbl`, 100, "right"], [`$${s[k].gasPriceUsdMcf.toFixed(2)}/mcf`, 100, "right"]] }))) : null);
    }),
    Note(`Price source: ${inp.deal.deckLabel}.${refs([deckRef(inp.deal), stdRef(inp.deal)])}`));
}

// 9 ─────────────────────────────────────────────────────────────────────────
function Economics({ inp }: { inp: DecisionRecordInput }) {
  const { deal } = inp;
  return e(View, {}, Section("9. ECONOMICS"),
    ...inp.record.leases.map((r, i) => {
      const s = r.economics.scenarios, a = r.economics.assumptions;
      const l = deal.leases.find(x => x.key === r.leaseKey)!;
      if (!s) return e(View, { key: i }, Sub(r.leaseName), Bullet(`Not calculated: ${r.economics.reason}`, "x", C.yellow));
      return e(View, { key: i, style: { marginBottom: 10 } },
        Sub(`${r.leaseName}${refs([deckRef(deal), stdRef(deal), ...l.sources.production])}`),
        Note(scenarioScope(a, l.lastReportedMonth)),
        kv("Provider", `${r.economics.provider.name} (EconomicsProvider "${r.economics.provider.id}", v${r.economics.provider.version})`),
        e(Th, { cols: [["", 150], ["Downside", 110, "right"], ["Base", 110, "right"], ["Upside", 110, "right"]] }),
        ...([
          [`Present value at ${a.discountRatePct}%`, (k: "downside" | "base" | "upside") => fmtUsd(s[k].presentValue)],
          ["Undiscounted net cash flow", (k: "downside" | "base" | "upside") => fmtUsd(s[k].undiscountedNet)],
          ["Net oil to the interest, bbl", (k: "downside" | "base" | "upside") => num(s[k].netOilBbl)],
          ["Net gas to the interest, mcf", (k: "downside" | "base" | "upside") => num(s[k].netGasMcf)],
          ["Economic life, months", (k: "downside" | "base" | "upside") => String(s[k].lifeMonths)],
        ] as const).map(([label, f], j) => e(Tr, { key: j, i: j, cols: [[label, 150], [f("downside"), 110, "right"], [f("base"), 110, "right"], [f("upside"), 110, "right"]] })),
        e(Text, { style: [S.subTitle, { marginTop: 8 }] }, "Base case by year"),
        e(Th, { cols: [["Year", 50], ["Revenue", 100, "right"], ["Taxes", 90, "right"], ["Costs", 90, "right"], ["Net cash flow", 100, "right"]] }),
        ...s.base.annual.slice(0, 10).map((y, j) => e(Tr, { key: j, i: j, cols: [[String(y.year), 50], [fmtUsd(y.revenue), 100, "right"], [fmtUsd(y.taxes), 90, "right"], [fmtUsd(y.costs), 90, "right"], [fmtUsd(y.net), 100, "right"]] })),
        s.base.annual.length > 10 ? Note(`Years 11–${s.base.annual.length}: ${fmtUsd(sum(s.base.annual.slice(10).map(y => y.net)))} further net cash flow.`) : null);
    }));
}

function OilSensitivity({ inp, only }: { inp: DecisionRecordInput; only: number }) {
  const l = inp.deal.leases[only], r = leaseRec(inp, l), a = r.economics.assumptions;
  const rows = oilSensitivity(r.economics.asset, a);
  return e(View, {}, Section("9. ECONOMICS — OIL PRICE SENSITIVITY"),
    Sub(`${leaseTitle(l)}${refs([...l.sources.production, stdRef(inp.deal)])}`),
    Note(scenarioScope(a, l.lastReportedMonth)),
    kv("Operator / location", `${l.operator ?? "Unavailable"} / ${l.county ?? "Unavailable"} County`),
    kv("Selected costs", `LOE $${a.loeUsdPerBoe}/BOE; fixed $${a.fixedOpexUsdPerWellMonth}/producing well/month; workover $${a.workoverUsdPerBoe}/BOE`),
    kv("Interest / hold / hurdle", `${a.interestType}; NRI ${a.netRevenueInterest}; WI ${a.workingInterest}; ${a.holdYears} years; ${a.discountRatePct}%`),
    Note("Costs use the location benchmark or user inputs disclosed in Section 8. No operator-specific actual expense is asserted. Lower/higher cost presets are illustrative ±20% sensitivities. Royalty interests bear no direct operating costs; costs affect the operator's economic limit."),
    Note(SENSITIVITY_DISCLOSURE),
    ...(rows.every(row => row.annualNet === null) ? [Bullet(`Not calculated at any oil price: ${r.distress.stopped ? `${stoppedSentence(r.distress)} Price does not change a lease with no production.` : rows.find(row => row.reason)?.reason ?? r.economics.reason ?? "the economics are unavailable."}`, "na", C.yellow)] : [
    e(Th, { cols: [["Oil $/bbl", 55], ["Year 1 net", 90, "right"], ["Entry ceiling", 95, "right"], ["Hold cash", 90, "right"], ["Exit value", 95, "right"], ["IRR at asking", 65, "right"]] }),
    ...rows.map((row, i) => e(Tr, { key: i, i, cols: [[String(row.oilPriceUsdBbl), 55],
      ...([['annualNet',90],['ceiling',95],['holdCash',90],['exitValue',95]] as const).map(([k,w]): [string, number, "right"] => [row[k] === null ? "Unavailable" : fmtUsd(row[k]!), w, "right"]), [a.askingPriceUsd ? pct(row.irrPct) : "No asking price",65,"right"]] })),
    ...[...new Set(rows.map(row => row.reason).filter(Boolean))].map((reason, i) => Bullet(`Unavailable: ${reason}`, i, C.yellow))]),
    Note("Conditional scenario results do not clear title gaps or authorize an acquisition. Entry/exit formulas and return basis are described in Sections 10–11."));
}

// 10 ────────────────────────────────────────────────────────────────────────
function Entry({ inp }: { inp: DecisionRecordInput }) {
  return e(View, {}, Section("10. MINERALFLOW ENTRY ANALYSIS"),
    Note("Recommended range: from the downside-case value to the base-case value at a hurdle 5 points above the discount rate. Walk-away ceiling: the base-case value at the discount rate. With an asking price, the IRR, payout and multiple are on the base-case cash flows."),
    ...inp.record.leases.map((r, i) => {
      const x = r.entry;
      if (!x) return e(View, { key: i }, Sub(r.leaseName), Bullet("Not calculated: the economics are unavailable.", "x", C.yellow));
      return e(View, { key: i, style: { marginBottom: 10 } }, Sub(r.leaseName),
        Note(scenarioScope(r.economics.assumptions, r.economics.asset.lastReportedMonth)),
        kv("Hurdle (discount rate)", `${x.hurdlePct}%`),
        kv("Recommended range", `${fmtUsd(x.rangeLow)} – ${fmtUsd(x.rangeHigh)}`),
        kv("Walk-away ceiling", fmtUsd(x.ceiling)),
        kv("Asking price", x.askingPriceUsd ? `${fmtUsd(x.askingPriceUsd)} (${x.position})` : "Not entered"),
        x.askingPriceUsd ? kv("IRR at asking", pct(x.askingIrrPct)) : null,
        x.askingPriceUsd ? kv("Payout", x.askingPayoutMonths ? `${x.askingPayoutMonths} months` : "Not within the forecast") : null,
        x.askingPriceUsd ? kv("Life multiple", x.askingMultiple ? `${x.askingMultiple.toFixed(2)}x undiscounted` : "—") : null);
    }));
}

// 11 ────────────────────────────────────────────────────────────────────────
function Exit({ inp }: { inp: DecisionRecordInput }) {
  return e(View, {}, Section("11. MINERALFLOW EXIT ANALYSIS"),
    Note("Hold for the stated period, then sell the remaining cash flow to a buyer at the same hurdle. Total = cash received in the hold + the exit value. Multiple and IRR are on the entry basis shown."),
    ...inp.record.leases.map((r, i) => {
      const x = r.exit;
      if (!x) return e(View, { key: i }, Sub(r.leaseName), Bullet("Not calculated: the economics are unavailable.", "x", C.yellow));
      return e(View, { key: i, style: { marginBottom: 10 } }, Sub(`${r.leaseName} — ${x.holdYears}-year hold from the ${x.entryBasisLabel} (${fmtUsd(x.entryBasisUsd)})`),
        e(Th, { cols: [["", 150], ["Downside", 110, "right"], ["Base", 110, "right"], ["Upside", 110, "right"]] }),
        ...([
          ["Cash received in the hold", (k: "downside" | "base" | "upside") => fmtUsd(x.byScenario[k].holdCash)],
          ["Exit value", (k: "downside" | "base" | "upside") => fmtUsd(x.byScenario[k].exitValue)],
          ["Total", (k: "downside" | "base" | "upside") => fmtUsd(x.byScenario[k].total)],
          ["Multiple", (k: "downside" | "base" | "upside") => x.byScenario[k].multiple === null ? "—" : `${x.byScenario[k].multiple!.toFixed(2)}x`],
          ["IRR", (k: "downside" | "base" | "upside") => pct(x.byScenario[k].irrPct)],
        ] as const).map(([label, f], j) => e(Tr, { key: j, i: j, cols: [[label, 150], [f("downside"), 110, "right"], [f("base"), 110, "right"], [f("upside"), 110, "right"]] })));
    }));
}

// 12 ────────────────────────────────────────────────────────────────────────
/** Per-well repeats ("<lease>: …: 4216533187: <reason>") stated once with the number of wells. */
function groupFindings(items: Finding[]): Finding[] {
  const texts = summarizeReasons(items.map(f => f.text), Number.MAX_SAFE_INTEGER);
  return texts.map(text => {
    const from = items.filter(f => f.text === text || text.startsWith(f.text.replace(/\d{10}: /, "").replace(/\.$/, "").slice(0, 40)));
    return { kind: "missing", severity: (Math.max(1, ...from.map(f => f.severity)) as 1 | 2 | 3), text, sources: [...new Set(from.flatMap(f => f.sources))] };
  });
}
function Risks({ inp }: { inp: DecisionRecordInput }) {
  const list = (title: string, items: Finding[], key: string) => items.length ? e(View, { key },
    e(Text, { style: [S.flagLabel, { color: C.gray, marginTop: 4 }] }, title),
    ...items.map((f, j) => Bullet(`${f.text}${refs(f.sources)}`, `${key}${j}`, sevColor(f.severity)))) : null;
  return e(View, {}, Section("12. RISKS, CONTRADICTIONS AND MISSING DILIGENCE"),
    ...inp.record.leases.map((r: LeaseDecisionRecord, i) => e(View, { key: i, style: { marginBottom: 10 } }, Sub(r.leaseName),
      r.risks.length ? e(Text, { style: [S.flagLabel, { color: C.gray }] }, "RISKS") : null,
      ...r.risks.map((k, j) => Bullet(k.text, `r${j}`, sevColor(k.severity))),
      list("CONTRADICTIONS IN THE RECORD", r.contradictions, "c"),
      list("MISSING DILIGENCE", r.missing, "m"))),
    list("PACKAGE EVIDENCE AND EXCLUDED INPUTS", groupFindings(inp.record.dealFindings), "d"));
}

// 13 ────────────────────────────────────────────────────────────────────────
const PER_WELL = /^(\d{10}|\d{2}-\d{3}-\d{5}): /;
const CHECK_SHORT: Record<string, string> = {
  "plugging records": "Plug", "orphan well": "Orph", "inactive well status": "Inact", "injection records": "Inj", "compliance violations": "Viol",
  "drilling permits": "W-1", "completion records": "W-2", "coda records": "Docs", "gis plat": "GIS", "p4 records": "P-4", "severance records": "Sev",
  "oil proration": "Pror", "production": "Prod", "county records": "Cnty", "well status": "Stat",
};
/**
 * Per-well TRRC checks as one grid (well × check, each cell the linked
 * source number) instead of one appendix entry per check per well, which
 * ran a 47-well package's appendix to thirteen pages.
 */
function PerWellSources({ sources }: { sources: Deal["sources"] }) {
  const byApi = new Map<string, Map<string, Deal["sources"][number]>>();
  const checks = new Set<string>();
  for (const s of sources) {
    const api = PER_WELL.exec(s.detail)![1].replace(/\D/g, "");
    const check = s.label.replace(/^TRRC /, "");
    checks.add(check);
    byApi.set(api, (byApi.get(api) ?? new Map()).set(check, s));
  }
  const cols = [...checks].sort();
  const w = Math.max(22, Math.floor(440 / Math.max(1, cols.length)));
  return e(View, {},
    Sub("Per-well TRRC checks"),
    Note(`Each cell is the source number for that well's check, linked to the TRRC record. Results are stated in Section 5. Columns: ${cols.map(c => `${CHECK_SHORT[c] ?? c.slice(0, 5)} = ${c}`).join("; ")}.`),
    e(Th, { cols: [["API", 72], ...cols.map((c): [string, number, "right"] => [CHECK_SHORT[c] ?? c.slice(0, 5), w, "right"])] }),
    ...[...byApi].sort(([a], [b]) => a.localeCompare(b)).map(([apiNo, m], i) => e(View, { key: apiNo, style: i % 2 === 0 ? S.tableRow : S.tableRowAlt, wrap: false },
      e(Text, { style: [S.tableCell, { width: 72 }] }, api(apiNo)),
      ...cols.map(c => { const src = m.get(c); return src?.url ? e(Link, { key: c, src: src.url, style: [S.tableCell, { width: w, textAlign: "right", color: C.link }] }, src.id) : e(Text, { key: c, style: [S.tableCell, { width: w, textAlign: "right" }] }, src?.id ?? "—"); }))));
}

function Appendix({ inp }: { inp: DecisionRecordInput }) {
  const { deal } = inp;
  const perWell = deal.sources.filter(s => s.label.startsWith("TRRC ") && PER_WELL.test(s.detail));
  const listed = perWell.length > 12 ? deal.sources.filter(s => !perWell.includes(s)) : deal.sources;
  return e(View, {}, Section("13. SOURCE AND EVIDENCE APPENDIX"),
    Note("Every bracketed number in this record refers to a source below."),
    ...listed.map((s, i) => e(View, { key: i, style: { marginBottom: 5 }, wrap: false },
      e(Text, { style: { fontSize: 8, fontFamily: "DecisionSans", fontWeight: 700 } }, `[${s.id}] ${s.label}`),
      e(Text, { style: S.flagItem }, `${s.detail.replace(/\.+$/, "")}${s.retrievedAt ? `. Retrieved ${s.retrievedAt.slice(0, 16).replace("T", " ")} UTC` : ""}.`),
      s.url ? e(Link, { src: s.url, style: S.trrcLink }, s.url) : null)),
    perWell.length > 12 ? e(PerWellSources, { sources: perWell }) : null,
    Sub("Economics provider"),
    ...[...new Set(inp.record.leases.map(r => `${r.economics.provider.name} (id "${r.economics.provider.id}", version ${r.economics.provider.version}). Supplied through MineralFlow's EconomicsProvider interface; a partner forecast and economics plug in at the same point.`))].map((t, i) => Bullet(t, `p${i}`)),
    Sub("Scope"),
    ...[
      "Production is lease-level as reported to TRRC; well-level allocation is not attempted.",
      "The chain of title reports county clerk records; only instruments marked Read were extracted from the recorded image. It is not a title opinion.",
      "Owner decimals, where shown, are reported by the appraisal district and require verification against conveyances and division orders.",
      "Forecasts are screening decline fits, not certified reserves; values are screening values, not an appraisal.",
      `Retrieval runs: ${deal.leases.flatMap(l => l.runIds).map(r => r.slice(0, 8)).join(", ") || "none"}.`,
    ].map((t, i) => Bullet(t, `s${i}`)));
}

export async function renderDecisionRecordPdf(inp: DecisionRecordInput): Promise<Buffer> {
  const { deal } = inp;
  const one = (C2: (p: { inp: DecisionRecordInput }) => React.ReactElement, key: string) => e(Chrome, { key, deal }, e(C2, { inp }));
  const perLease = (C2: (p: { inp: DecisionRecordInput; only: number }) => React.ReactElement, key: string) =>
    deal.leases.map((_, i) => e(Chrome, { key: `${key}${i}`, deal }, e(C2, { inp, only: i })));
  // With nothing calculated, sections 7 and 9–11 are each one line; they share a page.
  const noEconomics = inp.record.leases.every(r => !r.economics.scenarios);
  const gap = (el: React.ReactElement, key: string) => e(View, { key, style: { marginTop: 14 } }, el);
  const economics = noEconomics
    ? [e(Chrome, { key: "7-11", deal }, e(Forecast, { inp }), gap(e(Economics, { inp }), "9"), ...deal.leases.map((_, i) => gap(e(OilSensitivity, { inp, only: i }), `9s${i}`)), gap(e(Entry, { inp }), "10"), gap(e(Exit, { inp }), "11")), one(Assumptions, "8")]
    : [one(Forecast, "7"), one(Assumptions, "8"), one(Economics, "9"), ...perLease(OilSensitivity, "9s"), e(Chrome, { key: "10-11", deal }, e(Entry, { inp }), e(View, { style: { marginTop: 18 } }, e(Exit, { inp })))];
  const doc = e(Document, { title: `MineralFlow Decision Record ${deal.packageId.slice(0, 8)}`, author: "MineralFlow AI" },
    ...(deal.leases.length ? perLease(Executive, "1") : [one(Executive, "1")]), e(Chrome, { key: "2-3", deal }, e(Overview, { inp }), gap(e(Identity, { inp }), "3")), ...perLease(Production, "4"), one(Regulatory, "5"), ...perLease(Title, "6"),
    ...economics, one(Risks, "12"), one(Appendix, "13"));
  return renderToBuffer(doc as never);
}
