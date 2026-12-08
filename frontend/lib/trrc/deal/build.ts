/**
 * One deal from one package of APIs: group the wells by TRRC lease (each
 * lease's production counted once), then per lease the owners of record,
 * the chain of title, the value of every interest, offers and a verdict.
 * No user input is required; every assumption is MineralFlow's own, labeled,
 * and overridable.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadPortfolioInputs } from "../portfolio/load";
import { buildPortfolioRecord } from "../portfolio/record";
import { latestSourceAttempts, type LiteSourceAttempt, plainSourceError } from "../coverage";
import { computeProductionAnalytics, extractIdentity, generateFlags, getAttempt, type WellIdentity } from "../report-builder";
import { currentProduction, reportedProductionSeries } from "../production-series";
import { fitArpsDeclineWindowed, type DeclineCurveFit } from "../decline-curve";
import { classifyBasin, loeMidpoint } from "../basin-benchmarks";
import { getPriceDeck, USER_INPUT_DECK_BASIS, type PriceDeck } from "../eia-pricing";
import { describePriceDeck, isEiaDeck } from "../price-deck-label";
import { loadLeaseOwnership, type LeaseOwnership } from "../ownership/mineral-roll";
import type { MineralRollReader } from "../ownership/roll-access";
import { valueLeaseInterests, producingWellCount, type InterestValuation, type ByScenario } from "../ownership/interest-value";
import { loadTitleForApi } from "../gold2/title-link";
import type { TitleChainAnalysis } from "../title/chain-types";
import type { TrrcDDProductionRow, TrrcDueDiligenceRun } from "../types";
import { decideDeal, decideLease, offersFor, type LeaseDecision, type Offers, type Verdict } from "./underwriting";
import { regulatoryCoverage, unreportedMonths, type RegulatoryCoverage } from "./readiness";
import { aggregateStatus } from "../title/chain-findings";
import { titleRecordingCounts, inventoryDecisionBlockers } from "./report-scope";
import { STATUS_DISPLAY } from "../title/chain-types";
import { assessDistress, distressPassReasons, distressReviewReasons, type LeaseDistress } from "./distress";
import { defaultAssumptions } from "../economics-provider";
import { overlaySellerSales, type SellerMonth } from "../sales/reconcile";
import type { RunStatementRow } from "../sales/run-statements";
import { sanAndresRozContext, rozCitation, type RozContext } from "../../geology/san-andres-roz";

export interface Source { id: string; label: string; detail: string; retrievedAt: string | null; url: string | null }
export interface DealWell {
  api10: string; wellNo: string | null; status: string | null; formsLacking: boolean; inPackage: boolean; onProration: boolean;
  /** On TRRC's inactive-well report (submitted wells only). */
  inactive?: { shutIn: string | null; extension: string | null; pluggingDeadline: string | null } | null;
  /** RRC OIL compliance violations on record for the well (submitted wells only). */
  violations?: { rule: string; description: string; discovered: string | null; action: string | null }[];
}

export interface DealLease {
  key: string; district: string; leaseNumber: string; leaseType: string;
  leaseName: string | null; field: string | null; county: string | null; operator: string | null; operatorNo: string | null;
  apis: string[]; runIds: string[]; members: { runId: string; api: string | null; input: string }[]; wells: DealWell[];
  producingWells: number; producingWellsBasis: string;
  production: TrrcDDProductionRow[];
  lastReportedMonth: string | null; trailingUnreportedMonths: number;
  fit: DeclineCurveFit | null; fitPhase: "oil" | "gas" | null; fitWindowNote: string | null;
  basin: { name: string; loeRange: [number, number]; loeMidpoint: number } | null;
  ownership: LeaseOwnership; valuation: InterestValuation; offers: Offers;
  regulatory: { critical: string[]; important: string[]; coverage?: Array<RegulatoryCoverage & { api: string; sourceId: string }> };
  /** Stopped production and inactive, unplugged wells, from the retrieved records. Absent on reports built before it existed. */
  distress?: LeaseDistress;
  /** Months from the seller's purchaser run statements, reconciled to TRRC. */
  seller?: { months: SellerMonth[]; sources: string[] };
  /** Published San Andres residual-oil-zone context for the lease's field (Gaines County only). Context, never an input to the decision or values. */
  roz?: { context: RozContext; sources: string[] } | null;
  /** Per TRRC source: how many of the lease's wells it was retrieved for, and the last failure if any. */
  coverage: { source: string; retrieved: number; wells: number; lastError: string | null; lastAt: string | null }[];
  title: { status: "published" | "in_progress" | "not_found" | "unavailable"; reason: string | null; analysis: TitleChainAnalysis | null; readInstruments: number; indexedInstruments: number };
  decision: LeaseDecision;
  sources: Record<"production" | "wells" | "roll" | "title", string[]>;
}

export interface Deal {
  packageId: string; generatedAt: string;
  submitted: number; distinctApis: number;
  excluded: { input: string; api: string | null; reason: string }[];
  completeness?: { status: "complete" | "partial"; blockers: string[]; valuedLeases: number; totalLeases: number };
  deck: PriceDeck; deckLabel: string;
  overrides: { oilUsdBbl: number | null; gasUsdMcf: number | null; loeUsdPerBoe: number | null };
  leases: DealLease[];
  /** Purchaser run statements uploaded for the package, and any property in them no package lease matched. */
  sellerStatements?: SellerStatementSummary[];
  totals: { royaltyAndOverridePv10: ByScenario | null; workingInterestPv10: ByScenario | null };
  decision: { verdict: Verdict; reasons: string[] };
  sources: Source[];
}

export interface SellerStatementSummary {
  id: string; fileName: string; purchasers: string[]; pageCount: number; pagesWithoutText: number; createdAt: string; warnings: string[];
  matched: { leaseKey: string; leaseName: string | null; months: string[] }[];
  unmatched: { propertyName: string; stateLease: string | null; county: string | null; months: string[]; netBbl: number }[];
}

export interface DealOverrides { oilUsdBbl?: number | null; gasUsdMcf?: number | null; loeUsdPerBoe?: number | null }

export type DealLoad = { ready: true; deal: Deal } | { ready: false; reason: string; progress: { complete: number; total: number } };

const TERMINAL = ["complete", "failed", "cancelled"];
const ACTIVE_TITLE = ["pending", "resolving_wells", "searching_records", "ingesting", "analyzing"];
const zeroes = (): ByScenario => ({ stress: 0, base: 0, upside: 0 });

function deckWithOverrides(live: PriceDeck, o: DealOverrides): PriceDeck {
  if (!o.oilUsdBbl && !o.gasUsdMcf) return live;
  // A supplied gas price is $/Mcf; an unsupplied one keeps the live deck's $/Mcf (already converted on an EIA deck).
  const oil = o.oilUsdBbl ?? live.wtiSpotUsdBbl, gas = o.gasUsdMcf ?? live.henryHubUsdMcf;
  return { source: "user_input", asOf: `supplied ${new Date().toISOString().slice(0, 10)}`, ...USER_INPUT_DECK_BASIS, wtiSpotUsdBbl: oil, henryHubUsdMcf: gas,
    scenarios: { stress: { oilUsdBbl: oil * 0.75, gasUsdMcf: gas * 0.75 }, base: { oilUsdBbl: oil, gasUsdMcf: gas }, strip: { oilUsdBbl: oil, gasUsdMcf: gas }, upside: { oilUsdBbl: oil * 1.25, gasUsdMcf: gas * 1.25 } } };
}

/**
 * The deal's price line, printed in the Decision Record, the acquisition
 * report, the deal JSON and every price assumption's basis: the prices, then
 * the price-assumption line (source, as-of, retrieval, gas unit basis, heat
 * content, pricing method).
 */
export function deckLabelFor(deck: PriceDeck): string {
  const prices = isEiaDeck(deck) ? `WTI Cushing $${deck.wtiSpotUsdBbl.toFixed(2)}/bbl, Henry Hub $${deck.henryHubUsdMcf.toFixed(2)}/Mcf${deck.source === "eia_snapshot" || deck.fromSnapshot ? " (live EIA unavailable at report time)" : ""}`
    : deck.source === "user_input" ? `Supplied prices: oil $${deck.wtiSpotUsdBbl.toFixed(2)}/bbl, gas $${deck.henryHubUsdMcf.toFixed(2)}/Mcf`
    : `Placeholder prices as of ${deck.asOf} (live EIA prices unavailable)`;
  return `${prices}. Price basis: ${describePriceDeck(deck)}`;
}

/**
 * A package shares one courthouse research scope across its leases, so each
 * lease's chain is cut to the confirmed tracts its own wells sit on and the
 * recordings on those tracts. A lease whose wells reach no confirmed tract
 * gets no chain, with the reason taken from that scope's county searches.
 */
export function scopeTitleToLease(analysis: TitleChainAnalysis, leaseApis: string[], wells: DealWell[]): { analysis: TitleChainAnalysis | null; reason: string } {
  const apis = new Set([...leaseApis, ...wells.map(w => w.api10)]);
  const leaseWells = analysis.wells.filter(w => w.api14 && apis.has(w.api14.slice(0, 10)));
  const confirmed = new Map(analysis.tracts.filter(t => t.matchStatus === "confirmed").map(t => [t.id, t]));
  const tractIds = new Set(leaseWells.flatMap(w => w.associations.map(a => a.tractId)).filter(id => confirmed.has(id)));
  const counties = [...new Set(leaseWells.map(w => (w.countyName ?? "").toUpperCase()).filter(Boolean))];
  // County clerk searches only; the TRRC lookups that resolved the wells also carry a county.
  const coverage = analysis.searchCoverage.filter(c => (c.provider.startsWith("county:") || c.provider === "none") && counties.includes((c.county ?? "").toUpperCase()));
  if (!tractIds.size) {
    const byCounty = counties.map(county => {
      const rows = coverage.filter(c => (c.county ?? "").toUpperCase() === county);
      const name = county.charAt(0) + county.slice(1).toLowerCase();
      if (rows.length && rows.every(r => r.status === "provider_unavailable")) {
        const captcha = rows.some(r => /CAPTCHA/i.test(r.errorMessage ?? ""));
        return captcha ? `${name} County's records site required a CAPTCHA, so it was not searched automatically` : `${name} County clerk records are not online for automated search`;
      }
      if (!rows.length) return `${name} County was not searched`;
      return `${name} County was searched (${rows.filter(r => r.status === "success").length} of ${rows.length} searches returned recordings), but none tied a recording to a surveyed tract under this lease's wells`;
    });
    return { analysis: null, reason: byCounty.length ? byCounty.join("; ") : "None of this lease's wells were resolved in the courthouse research scope" };
  }
  const labels = new Set([...tractIds].map(id => confirmed.get(id)!.tractLabel));
  const branches = (analysis.branches ?? []).filter(b => tractIds.has(b.tractId));
  const eventIds = new Set(branches.flatMap(b => b.events.map(e => e.eventId)));
  const chronology = analysis.chronology.filter(r => eventIds.has(r.rowId) ||
    // Historical analyses lack an event mapping in some rows. Never attach
    // an ambiguous display label shared by two distinct canonical tracts.
    (labels.has(r.tractLabel) && analysis.tracts.filter(t => t.tractLabel === r.tractLabel).length === 1));
  const instrumentIds = new Set(chronology.map(r => r.instrumentId));
  const documentIds = new Set(chronology.flatMap(r => r.documentId ? [r.documentId] : []));
  const findings = (analysis.findings ?? []).filter(f => f.affectedTractId ? tractIds.has(f.affectedTractId)
    : f.instrumentIds?.length ? f.instrumentIds.some(id => instrumentIds.has(id))
    : f.citations?.some(c => c.documentId) ? f.citations.some(c => c.documentId && documentIds.has(c.documentId)) : true);
  const status = aggregateStatus({ findings, confirmedTractCount: tractIds.size, verifiedInstrumentsOnConfirmedTracts: chronology.filter(r => r.contentVerified).length });
  return { reason: "", analysis: {
    ...analysis,
    status, statusDisplay: STATUS_DISPLAY[status], branches, findings,
    tracts: analysis.tracts.filter(t => tractIds.has(t.id)),
    wells: leaseWells,
    chronology,
    sourceInventory: (analysis.sourceInventory ?? []).filter(s => documentIds.has(s.documentId) || (s.instrumentIds ?? []).some(id => instrumentIds.has(id))),
    searchCoverage: coverage,
  } };
}

/**
 * `roll` is the server-only mineral-roll reader (ownership/roll-access.ts) for the package owner: the county roll is
 * never read with `db`, which is the signed-in user's own client in the web routes.
 */
export async function loadDeal(db: SupabaseClient, userId: string, packageId: string, overrides: DealOverrides, roll: MineralRollReader | null): Promise<DealLoad> {
  const pkg = await db.from("trrc_packages").select("id, members_json").eq("id", packageId).eq("user_id", userId).maybeSingle();
  if (pkg.error) throw Error("Package lookup failed.");
  if (!pkg.data) throw Error("Package not found.");
  const members = (pkg.data.members_json as { input: string; runId: string | null }[]).map(m => ({ input: m.input, runId: m.runId }));
  const runIds = [...new Set(members.flatMap(m => m.runId ? [m.runId] : []))];

  const status = runIds.length ? await db.from("trrc_due_diligence_runs").select("id, status, title_research_job_id").eq("user_id", userId).in("id", runIds) : { data: [], error: null };
  if (status.error || (status.data ?? []).length !== runIds.length) throw Error("Package runs could not be loaded.");
  const done = (status.data ?? []).filter(r => TERMINAL.includes(String(r.status))).length;
  if (done < runIds.length) return { ready: false, reason: `Retrieving public records: ${done} of ${runIds.length} wells complete.`, progress: { complete: done, total: runIds.length } };
  const titleIds = [...new Set((status.data ?? []).flatMap(r => r.title_research_job_id ? [String(r.title_research_job_id)] : []))];
  const titleStates = new Map<string, string>();
  if (titleIds.length) {
    const titles = await db.from("title_research_jobs").select("id, status, stage_detail").eq("user_id", userId).in("id", titleIds);
    if (titles.error || titles.data?.length !== titleIds.length) throw Error("Title research status could not be loaded.");
    for (const t of titles.data ?? []) titleStates.set(String(t.id), String(t.status));
    const active = (titles.data ?? []).find(t => ACTIVE_TITLE.includes(String(t.status)));
    if (active) return { ready: false, reason: `Researching courthouse records: ${String(active.stage_detail ?? active.status)}.`, progress: { complete: done, total: runIds.length } };
  }

  const generatedAt = new Date().toISOString();
  const { input, runs } = await loadPortfolioInputs(db, userId, { members });
  const record = buildPortfolioRecord(input, runs, generatedAt);
  const live = await getPriceDeck(db);
  const deck = deckWithOverrides(live, overrides);
  const loeOverride = overrides.loeUsdPerBoe && overrides.loeUsdPerBoe > 0 ? overrides.loeUsdPerBoe : null;

  const fullRuns = runIds.length ? await db.from("trrc_due_diligence_runs").select("*").eq("user_id", userId).in("id", runIds) : { data: [], error: null };
  if (fullRuns.error) throw Error("Package runs could not be loaded.");
  type Run = TrrcDueDiligenceRun & { title_research_job_id: string | null };
  const runById = new Map((fullRuns.data ?? []).map(r => [String(r.id), r as unknown as Run]));
  const attemptsById = new Map(runs.map(r => [r.id, latestSourceAttempts(r.attempts).filter(a => a.source_name !== "submit_report")]));

  const sources: Source[] = [];
  const cite = (s: Omit<Source, "id">) => {
    const found = sources.find(x => x.label === s.label && x.detail === s.detail);
    if (found) return found.id;
    const id = String(sources.length + 1); sources.push({ id, ...s }); return id;
  };
  const deckLabel = deckLabelFor(deck);
  cite({ label: "Price deck", detail: deckLabel, retrievedAt: deck.retrievedAt ?? generatedAt, url: isEiaDeck(deck) ? "https://www.eia.gov/opendata/" : null });
  // Purchaser run statements the user uploaded. A read failure leaves the deal on TRRC alone, and says so.
  const statementLoad = await db.from("trrc_package_sales_statements").select("id, file_name, file_sha256, page_count, pages_without_text, purchasers, rows_json, warnings_json, created_at").eq("package_id", packageId).order("created_at");
  if (statementLoad.error) console.error("[deal] run statements unavailable", packageId, statementLoad.error.message);
  type StatementRecord = { id: string; file_name: string; file_sha256: string; page_count: number; pages_without_text: number; purchasers: string[]; rows_json: RunStatementRow[]; warnings_json: string[]; created_at: string };
  const statements = (statementLoad.data ?? []) as StatementRecord[];
  // Statement id -> lease key -> months used, and every row a lease took ("statementId|lease|month").
  const usedRows = new Map<string, Map<string, { leaseKey: string; leaseName: string | null; months: string[] }>>();
  const usedKeys = new Set<string>();
  const rowKey = (statementId: string, r: RunStatementRow) => `${statementId}|${r.leaseNumber ?? r.propertyName}|${r.salesMonth}`;
  cite({ label: "MineralFlow standard assumptions", detail: "Texas severance tax rates per Tex. Tax Code §202.052 (oil, 4.6%) and §201.052 (gas, 7.5%); ad valorem, operating cost, workover reserve, economic limit, discounting, offer policy and decision rules as stated in Sections 8–11", retrievedAt: null, url: "https://statutes.capitol.texas.gov/Docs/TX/htm/TX.202.htm" });

  const leases: DealLease[] = [];
  for (const stream of record.production.leaseStreams) {
    const lm = record.inventory.members.filter(m => m.productionGroup === stream.key && m.runId);
    const memberRuns = lm.map(m => runById.get(m.runId!)!).filter(Boolean);
    const first = memberRuns[0];
    const attempts = attemptsById.get(first.id) ?? [];
    const identity: WellIdentity = extractIdentity(attempts, first);
    const attemptOf = (name: string) => memberRuns.map(r => (attemptsById.get(r.id) ?? []).find(a => a.source_name === name && a.status === "success")).find(Boolean) ?? null;

    // Wells: TRRC's proration schedule for the lease, plus every package API.
    const prorationAttempt = attemptOf("fetch_oil_proration");
    const proration = memberRuns.map(r => getAttempt(attemptsById.get(r.id) ?? [], "fetch_oil_proration")).find(p => Array.isArray(p?.["wells"])) ?? null;
    const prorationWells = (Array.isArray(proration?.["wells"]) ? proration!["wells"] : []) as Record<string, unknown>[];
    const pkgApis = new Set(stream.apis);
    const wells: DealWell[] = prorationWells.map(w => {
      const tail = String(w["api_no"] ?? "").replace(/\D/g, "");
      const api10 = tail.length === 8 ? `42${tail}` : tail;
      return { api10, wellNo: (w["well_no"] as string) ?? null, status: (w["status"] as string) ?? null, formsLacking: w["forms_lacking"] === true, inPackage: pkgApis.has(api10), onProration: true };
    });
    for (const api of stream.apis) if (!wells.some(w => w.api10 === api)) {
      const wb = getAttempt(attemptsById.get(memberRuns.find(r => r.resolved_primary_api?.replace(/\D/g, "").slice(0, 10) === api)?.id ?? first.id) ?? [], "search_by_api");
      const row = (Array.isArray(wb?.["wells"]) ? (wb!["wells"] as Record<string, unknown>[]) : []).find(w => `42${String(w["api_no"] ?? "").replace(/\D/g, "")}` === api);
      wells.push({ api10: api, wellNo: (row?.["well_no"] as string) ?? null, status: null, formsLacking: false, inPackage: true, onProration: false });
    }
    // Each submitted well's inactive-well report entry and compliance record, from its own run.
    for (const w of wells) {
      const run = memberRuns.find(r => (r.resolved_primary_api ?? "").replace(/\D/g, "").slice(0, 10) === w.api10);
      if (!run) continue;
      const a = attemptsById.get(run.id) ?? [];
      const inactive = getAttempt(a, "fetch_inactive_well_status");
      const rec = (Array.isArray(inactive?.["records"]) ? inactive!["records"] as Record<string, unknown>[] : [])[0];
      w.inactive = inactive?.["is_inactive"] === true
        ? { shutIn: (rec?.["shut_in_date"] as string) ?? null, extension: (rec?.["extension_status"] as string) ?? null, pluggingDeadline: (inactive["plugging_deadline"] as string) ?? null }
        : null;
      const compliance = getAttempt(a, "fetch_compliance_violations");
      w.violations = (Array.isArray(compliance?.["violations"]) ? compliance!["violations"] as Record<string, unknown>[] : []).map(v => ({
        rule: String(v["violated_rule"] ?? ""), description: String(v["violated_rule_description"] ?? ""),
        discovered: (v["violation_discovery_date"] as string) || null, action: (v["last_enforcement_action"] as string) || null,
      }));
    }
    wells.sort((a, b) => Number(b.inPackage) - Number(a.inPackage) || a.api10.localeCompare(b.api10));
    const producing = producingWellCount(prorationWells);

    // Lease production, each month once, from the reconciled lease stream.
    const trrcProduction: TrrcDDProductionRow[] = stream.months.map(m => ({
      entity_type: "lease", api_number: null, district: stream.district, lease_number: stream.leaseNumber, gas_id: null, operator_number: null,
      production_month: m.month, oil_bbl: m.volumes.oil_bbl.value, casinghead_gas_mcf: m.volumes.casinghead_gas_mcf.value, gas_mcf: m.volumes.gas_mcf.value,
      condensate_bbl: m.volumes.condensate_bbl.value, water_bbl: m.volumes.water_bbl.value,
    }));
    // The seller's run statements for this lease: same RRC lease number, and the same county where both state one.
    const sameCounty = (c: string | null) => !c || !identity.county || c.toUpperCase() === identity.county.toUpperCase();
    const leaseStatements = statements.flatMap(st => (st.rows_json ?? []).filter(r => r.leaseNumber === String(Number(stream.leaseNumber)) && sameCounty(r.county)).map(row => {
      const sourceId = cite({ label: "Purchaser run statements (seller-supplied)", detail: `${st.file_name}; ${st.purchasers.join(", ") || "purchaser not stated"}; SHA-256 ${st.file_sha256.slice(0, 16)}; read from the statement text, not a TRRC record`, retrievedAt: st.created_at, url: null });
      const used = usedRows.get(st.id) ?? new Map(); const u = used.get(stream.key) ?? { leaseKey: stream.key, leaseName: identity.wellName || null, months: [] as string[] };
      u.months.push(row.salesMonth); used.set(stream.key, u); usedRows.set(st.id, used); usedKeys.add(rowKey(st.id, row));
      return { row, sourceId };
    }));
    const overlay = overlaySellerSales(trrcProduction, leaseStatements);
    const production = overlay.production;
    const reported = reportedProductionSeries(production);
    const fitPhase = reported.oil.length >= 6 ? "oil" : reported.gas.length >= 6 ? "gas" : null;
    const window = fitPhase ? fitArpsDeclineWindowed(fitPhase === "oil" ? reported.oil : reported.gas) : null;
    const basin = classifyBasin(identity.field || null, identity.county || null);

    const ownership = await loadLeaseOwnership(roll, { leaseNumber: stream.leaseNumber, leaseName: identity.wellName || null, county: identity.county || null });
    const valuation = valueLeaseInterests(ownership, { monthlyOilBbl: reported.oil, monthlyGasMcf: reported.gas, fieldName: identity.field || null, county: identity.county || null }, deck, producing.count, loeOverride);

    // Regulatory flags across every well on the lease, each stated once.
    const critical = new Map<string, number>(), important = new Map<string, number>();
    const regulatoryChecks: Array<RegulatoryCoverage & { api: string; sourceId: string }> = [];
    for (const run of memberRuns) {
      const a = attemptsById.get(run.id) ?? [];
      for (const c of regulatoryCoverage(a)) {
        const api = run.resolved_primary_api ?? run.original_input;
        const sourceId = cite({ label: `TRRC ${c.source.replace(/^fetch_/, "").replace(/_/g, " ")}`, detail: `${api}: ${c.status}. ${c.reason}`, retrievedAt: c.attemptedAt, url: c.url });
        regulatoryChecks.push({ ...c, api, sourceId });
      }
      // A failed read must not silently drop a well's regulatory flags: retry
      // a transient failure twice, then withhold the report rather than guess.
      let rows: unknown[] | null = null, prodError: { message: string } | null = null;
      for (let attempt = 0; attempt < 3 && rows === null; attempt++) {
        if (attempt) await new Promise(r => setTimeout(r, 750 * attempt));
        const res = await db.from("trrc_production_monthly").select("*").eq("run_id", run.id).order("production_month", { ascending: false }).limit(120);
        if (res.error) prodError = res.error; else rows = res.data ?? [];
      }
      if (rows === null) throw Error(`Production for run ${run.id.slice(0, 8)} could not be read (${prodError?.message ?? "unknown error"}); report withheld.`);
      const flags = generateFlags(a, computeProductionAnalytics(currentProduction((rows ?? []) as unknown as TrrcDDProductionRow[], a)), run);
      for (const f of flags.critical) critical.set(f, (critical.get(f) ?? 0) + 1);
      for (const f of flags.important) important.set(f, (important.get(f) ?? 0) + 1);
    }
    // A flag raised on every well is a lease-level fact; one raised on some wells says how many.
    const coverageMap = new Map<string, { retrieved: number; wells: number; lastError: string | null; lastAt: string | null }>();
    for (const run of memberRuns) for (const a of attemptsById.get(run.id) ?? []) {
      if (a.status === "not_applicable") continue;
      const c = coverageMap.get(a.source_name) ?? { retrieved: 0, wells: 0, lastError: null, lastAt: null };
      c.wells++; if (a.status === "success") c.retrieved++; else c.lastError = a.error_message ? plainSourceError(a.error_message) : a.status;
      if (!c.lastAt || a.attempted_at > c.lastAt) c.lastAt = a.attempted_at;
      coverageMap.set(a.source_name, c);
    }
    const coverage = [...coverageMap].map(([source, c]) => ({ source, ...c })).sort((a, b) => a.source.localeCompare(b.source));
    const fold = (m: Map<string, number>) => [...m].map(([f, n]) => n < memberRuns.length && memberRuns.length > 1 ? `${f} (${n} of ${memberRuns.length} submitted wells)` : f);

    // Chain of title: the lease's courthouse research scope.
    const titleIds = [...new Set(memberRuns.flatMap(r => r.title_research_job_id ? [r.title_research_job_id] : []))];
    let title: DealLease["title"] = { status: "not_found", reason: "No courthouse title research is linked to these wells.", analysis: null, readInstruments: 0, indexedInstruments: 0 };
    if (titleIds.length > 1) title = { ...title, status: "unavailable", reason: "The wells on this lease are linked to more than one title research scope." };
    else if (titleIds.length === 1) {
      const api = memberRuns.find(r => r.title_research_job_id === titleIds[0])!.resolved_primary_api ?? stream.apis[0];
      const t = await loadTitleForApi(db, api, userId, titleIds[0]);
      if (titleStates.get(titleIds[0]) !== "complete") {
        title = { ...title, status: "unavailable", reason: `Title research is ${titleStates.get(titleIds[0]) ?? "unknown"}; any earlier analysis is not the completed result of this retrieval.` };
      } else if (t.title) {
        const scoped = scopeTitleToLease(t.title, stream.apis, wells);
        title = scoped.analysis
          ? { status: "published", reason: null, analysis: scoped.analysis, ...titleRecordingCounts(scoped.analysis.chronology) }
          : { status: "not_found", reason: scoped.reason, analysis: null, readInstruments: 0, indexedInstruments: 0 };
      } else title = { status: t.status === "in_progress" ? "in_progress" : t.status === "not_found" ? "not_found" : "unavailable", reason: t.reason, analysis: null, readInstruments: 0, indexedInstruments: 0 };
    }

    const retrieved = (a: LiteSourceAttempt | null) => a?.attempted_at ?? null;
    const leaseLabel = `${identity.wellName ?? "Lease"} (RRC ${stream.district}-${stream.leaseNumber})`;
    const prodAttempt = attemptOf("fetch_production");
    const leaseSources = {
      production: [cite({ label: "TRRC Production Data Query", detail: `${leaseLabel}, ${stream.leaseType === "O" ? "oil" : "gas"} lease, monthly lease production`, retrievedAt: retrieved(prodAttempt), url: "https://webapps.rrc.texas.gov/PDQ/" })],
      wells: [
        cite({ label: "TRRC wellbore query", detail: `${stream.apis.length} submitted API(s) resolved to ${leaseLabel}`, retrievedAt: retrieved(attemptOf("search_by_api")), url: "https://webapps2.rrc.texas.gov/EWA/wellboreQueryAction.do" }),
        ...(prorationAttempt ? [cite({ label: "TRRC oil proration schedule", detail: `${prorationWells.length} well(s) on ${leaseLabel}`, retrievedAt: retrieved(prorationAttempt), url: "https://webapps2.rrc.texas.gov/EWA/oilProQueryAction.do" })] : []),
      ],
      roll: ownership.sources.map(s => cite({ label: `${s.county} County appraisal district mineral roll`, detail: `Tax year ${s.taxYear}; file ${s.fileName}; SHA-256 ${s.sha256.slice(0, 16)}`, retrievedAt: null, url: null })),
      title: title.analysis ? [cite({ label: "County clerk records (courthouse)", detail: `Title analysis v${title.analysis.version} of research scope ${title.analysis.jobId.slice(0, 8)}; ${title.analysis.searchCoverage.filter(c => c.provider.startsWith("county:")).length} clerk searches`, retrievedAt: title.analysis.generatedAt, url: null })] : [],
    };

    const excludedMembers = record.inventory.members.filter(m => m.api && stream.apis.includes(m.api) && m.status !== "reconciled").length;
    const lastReportedMonth = fitPhase === "gas" ? reported.gasLastReportedMonth : reported.oilLastReportedMonth;
    const age = unreportedMonths(lastReportedMonth, generatedAt);
    const evidenceGaps = regulatoryChecks.filter(c => c.status === "unavailable").map(c => `${c.api}: ${c.source}: ${c.reason}`);
    if (age === null) evidenceGaps.push("No valid last-reported production month is established.");
    if (!prorationAttempt) evidenceGaps.push("Proration inventory and producing-well count are unverified; any cost-floor estimate is conditional.");
    for (const run of memberRuns) if (run.status !== "complete") evidenceGaps.push(`Run ${run.id} is ${run.status}; retained evidence is partial.`);
    for (const c of regulatoryChecks) if (c.source === "fetch_plugging_records" && /shows this well as.*plugged/i.test(c.reason)) evidenceGaps.push(`${c.api}: GIS indicates a plugged well; certificate and remaining liability require review.`);
    const distress = assessDistress(production, wells, age ?? 0);
    const standard = defaultAssumptions({ oilPriceUsdBbl: deck.scenarios.base.oilUsdBbl, gasPriceUsdMcf: deck.scenarios.base.gasUsdMcf, priceBasis: "", fieldName: identity.field || null, county: identity.county || null, operatorNri: null, operatorNriBasis: null }).assumptions;
    const decision = decideLease({
      valuation, ownership, fitRSquared: window?.fit?.rSquared ?? null,
      // Months TRRC has a report for, whether or not they support a decline fit.
      monthsOfHistory: fitPhase ? (fitPhase === "oil" ? reported.oil : reported.gas).length : production.filter(r => [r.oil_bbl, r.gas_mcf, r.casinghead_gas_mcf, r.condensate_bbl].some(v => typeof v === "number")).length,
      trailingUnreportedMonths: age ?? 0,
      currentAnnualDeclinePct: window?.fit?.currentAnnualDeclinePct ?? null, producingWells: producing.count, prorationWells: prorationWells.length,
      shutInWells: prorationWells.filter(w => /SHUT/i.test(String(w["status"] ?? ""))).length, formsLackingWells: prorationWells.filter(w => w["forms_lacking"] === true).length,
      regulatoryCritical: fold(critical), regulatoryImportant: fold(important),
      title: { status: title.status, readInstruments: title.readInstruments, indexedInstruments: title.indexedInstruments, reason: title.reason,
        assessment: title.analysis?.status, findings: title.analysis?.findings.filter(f => f.severity !== "info" || f.type === "OCR_FAILED").map(f => f.title), openReviewItems: title.analysis?.reviewQueueOpenCount }, excludedMembers, evidenceGaps,
      // The decision layer restates these under the user's assumptions; here the MineralFlow standard ones apply.
      distressReasons: distressPassReasons(distress, stream.apis.length, standard),
      distressReviewReasons: distressReviewReasons(distress, stream.apis.length, standard),
    });

    const rozContext = sanAndresRozContext(identity.county || null, identity.field || null);
    leases.push({
      key: stream.key, district: stream.district, leaseNumber: stream.leaseNumber, leaseType: stream.leaseType,
      leaseName: identity.wellName || null, field: identity.field || null, county: identity.county || null, operator: identity.operator || null, operatorNo: identity.operatorNo || null,
      apis: stream.apis, runIds: memberRuns.map(r => r.id), members: lm.map(m => ({ runId: m.runId!, api: m.api, input: m.input })), wells, producingWells: producing.count, producingWellsBasis: producing.basis,
      production, lastReportedMonth,
      trailingUnreportedMonths: age ?? 0,
      fit: window?.fit ?? null, fitPhase, fitWindowNote: window?.reason ?? null,
      basin: basin ? { name: basin.name, loeRange: basin.loeUsdPerBoeRange, loeMidpoint: loeMidpoint(basin) } : null,
      ownership, valuation, offers: offersFor(valuation), regulatory: { critical: fold(critical), important: fold(important), coverage: regulatoryChecks }, distress, coverage, title, decision, sources: leaseSources,
      ...(overlay.months.length ? { seller: { months: overlay.months, sources: [...new Set(overlay.months.flatMap(m => m.sourceIds))] } } : {}),
      roz: rozContext ? { context: rozContext, sources: rozContext.status === "assigned" ? [cite({ label: "DOE/NETL San Andres residual oil zone appraisal", detail: rozCitation(rozContext).replace(/\.$/, ""), retrievedAt: null, url: null })] : [] } : null,
    });
  }
  leases.sort((a, b) => (b.valuation.totalsPv10?.base ?? 0) - (a.valuation.totalsPv10?.base ?? 0));

  const sum = (pick: (l: DealLease) => ByScenario | null) => {
    const valued = leases.map(pick).filter((x): x is ByScenario => !!x);
    return valued.length ? valued.reduce((t, x) => ({ stress: t.stress + x.stress, base: t.base + x.base, upside: t.upside + x.upside }), zeroes()) : null;
  };
  const royaltyPool = (l: DealLease): ByScenario | null => l.valuation.status !== "valued" ? null
    : l.valuation.owners.filter(o => o.interestType === "royalty" || o.interestType === "overriding_royalty").reduce((t, o) => ({ stress: t.stress + (o.pv10?.stress ?? 0), base: t.base + (o.pv10?.base ?? 0), upside: t.upside + (o.pv10?.upside ?? 0) }), zeroes());

  const grouped = new Set(leases.flatMap(l => l.apis));
  const excluded = record.inventory.members.filter(m => !m.api || !grouped.has(m.api) || m.status !== "reconciled")
    .map(m => ({ input: m.input, api: m.api, reason: m.reason ?? "Not reconciled to a lease production stream." }));
  // The rollup also includes fixed operated-sale disclaimers. Preserve its
  // actual inventory/identity/volume failures; assess title and economics
  // against this report's evidence and selected interest instead.
  const inventoryBlockers = inventoryDecisionBlockers(record.decision.blockers);
  const blockers = [...new Set([...inventoryBlockers, ...excluded.map(m => `${m.input}: ${m.reason}`),
    ...runs.filter(r => r.status !== "complete").map(r => `${r.original_input}: retrieval ${r.status}.`),
    ...leases.filter(l => l.decision.verdict === "REVIEW").flatMap(l => l.decision.reasons.map(r => `${l.leaseName ?? l.leaseNumber}: ${r}`))])];
  const completeness = { status: blockers.length ? "partial" as const : "complete" as const, blockers, valuedLeases: leases.filter(l => l.valuation.status === "valued").length, totalLeases: leases.length };

  const sellerStatements: SellerStatementSummary[] = statements.map(st => {
    const matched = [...(usedRows.get(st.id)?.values() ?? [])];
    const leftover = (st.rows_json ?? []).filter(r => !usedKeys.has(rowKey(st.id, r)));
    const unmatched = new Map<string, SellerStatementSummary["unmatched"][number]>();
    for (const r of leftover) {
      const k = `${r.leaseNumber ?? r.propertyName}|${r.county ?? ""}`;
      const u = unmatched.get(k) ?? { propertyName: r.propertyName, stateLease: r.stateLease, county: r.county, months: [], netBbl: 0 };
      u.months.push(r.salesMonth); u.netBbl = Math.round((u.netBbl + r.netBbl) * 100) / 100; unmatched.set(k, u);
    }
    return { id: st.id, fileName: st.file_name, purchasers: st.purchasers, pageCount: st.page_count, pagesWithoutText: st.pages_without_text, createdAt: st.created_at, warnings: st.warnings_json ?? [], matched, unmatched: [...unmatched.values()] };
  });

  return { ready: true, deal: {
    packageId, generatedAt, submitted: record.inventory.submittedEntries, distinctApis: record.inventory.distinctValidApis, excluded, deck, deckLabel, completeness, sellerStatements,
    overrides: { oilUsdBbl: overrides.oilUsdBbl ?? null, gasUsdMcf: overrides.gasUsdMcf ?? null, loeUsdPerBoe: loeOverride },
    leases, totals: { royaltyAndOverridePv10: sum(royaltyPool), workingInterestPv10: sum(l => l.valuation.workingInterestPv10) },
    decision: decideDeal(leases.map(l => ({ name: l.leaseName ?? `RRC ${l.district}-${l.leaseNumber}`, decision: l.decision })), blockers), sources,
  } };
}

/** What the engine page shows: the decision, offers and risks, without owner or monthly detail. */
export function summarizeDeal(d: Deal) {
  return {
    packageId: d.packageId, generatedAt: d.generatedAt, verdict: d.decision.verdict, reasons: d.decision.reasons, deckLabel: d.deckLabel,
    submitted: d.submitted, excluded: d.excluded, totals: d.totals, completeness: d.completeness,
    leases: d.leases.map(l => ({
      name: l.leaseName, district: l.district, leaseNumber: l.leaseNumber, county: l.county, operator: l.operator,
      apis: l.apis.length, prorationWells: l.wells.filter(w => w.onProration).length, producingWells: l.producingWells,
      owners: l.ownership.owners.length, ownershipStatus: l.ownership.status, ownershipReason: l.ownership.reason,
      titleStatus: l.title.status, titleReason: l.title.reason, readInstruments: l.title.readInstruments, indexedInstruments: l.title.indexedInstruments,
      valuationStatus: l.valuation.status, valuationReason: l.valuation.reason, economicLimitMonths: l.valuation.economicLimitMonths?.base ?? null,
      offers: l.offers, verdict: l.decision.verdict, reasons: l.decision.reasons, risks: l.decision.risks, conditions: l.decision.conditions,
      members: l.members,
    })),
  };
}
export type DealSummary = ReturnType<typeof summarizeDeal>;
