/**
 * Capital-opportunity tools (post-freeze; registered only with MINERALFLOW_INTELLIGENCE_TOOLS=true):
 *  - development_cost: the cost of a recompletion, re-entry or new well, from the operator's figures, the requester,
 *    or a published reference whose well type, basin and depth match; otherwise the cost tier with no dollars.
 *  - opportunity_economics: risked economics of such a project from an analog type curve (single-well analog leases
 *    in the same formation), a chance of success from offset outcomes, a cost, and prices.
 * Neither defaults a missing input; both stop and name it.
 */
import type { Assumption, EngineeringEvidence } from "./contracts";
import { stopped, type Calc, type Unit, type UsedInput } from "../engineering/evidence";
import { COST_TIER, matchCostReferences, referenceRange, type Activity, type CostBasin } from "../engineering/development-cost";
import { extend, projectEconomics, tornado, typeCurve, wilson, type ProjectInputs } from "../engineering/opportunity";
import { classifyBasin, loeMidpoint } from "../trrc/basin-benchmarks";
import { FIXED_OPERATING_FLOOR_USD_PER_WELL_MONTH } from "../trrc/economics";
import { getPriceDeck } from "../trrc/eia-pricing";
import { NOT_RESERVES } from "../engineering/recovery";
import { collect, recordEngineering, reservesRefusal, type NamedRef, type RequesterValue } from "./tools-engineering";
import { err, int, json, num, obj, str, strs, type ToolContext, type ToolDef } from "./tool-kit";
import type { EvidenceItem } from "./ledger";
import type { JsonSchema } from "./schema";

const USD = "USD" as unknown as Unit, USD_BBL = "USD/bbl" as unknown as Unit;
const RESERVES_WORDS = /\breserves\b|\b(?:proved|proven|probable|possible)\s+(?:developed\s+|undeveloped\s+)?reserve\b|\b(?:1P|2P|3P|PDP|PUD|PDNP)\b/i;
const refList = (names: readonly string[], d: string): JsonSchema => ({ type: "array", description: d, items: obj({ name: { type: "string", enum: [...names] }, evidence: str("Evidence id"), path: str("Field path in that evidence holding the value") }) });
const requesterList = (names: readonly string[]): JsonSchema => ({ type: "array", description: "Values the requester stated in the question itself (quote their words); empty when none. A number not in the requester's question is refused.",
  items: obj({ name: { type: "string", enum: [...names] }, value: { type: "number" }, unit: str("Unit as stated, e.g. USD, ft, USD/bbl, fraction"), quote: str("The requester's exact words stating it") }) });
const fmtUsd = (v: number) => `${v < 0 ? "−" : ""}$${Math.abs(v) >= 1e6 ? `${(Math.abs(v) / 1e6).toFixed(2)} MM` : Math.round(Math.abs(v)).toLocaleString("en-US")}`;
const answer = (e: EvidenceItem) => ({ content: json({ evidence: e.id, ...(e.data as object) }), evidence: [e.id] });

// ─── development_cost ───────────────────────────────────────────────────────

const COST_SPEC = { capex_usd: { label: "development cost", want: [USD] as readonly Unit[] }, tvd_ft: { label: "true vertical depth", want: ["ft"] as readonly Unit[] }, lateral_ft: { label: "lateral length", want: ["ft"] as readonly Unit[] } };

export const developmentCost: ToolDef = {
  spec: { name: "development_cost", description: "Cost of a development activity (recompletion or workover of an open wellbore, re-entry of a plugged wellbore, a new vertical or horizontal well) and its tier in the rock-first hierarchy. The dollar cost comes only from the operator's own figures in evidence (an AFE or filing), from the requester, or from a published cost reference (EIA/IHS 2016 upstream cost study) whose well type, basin and depth match within 30%; references are nominal dollars of their year and are not escalated. With none of these, the result is the tier and the nearest references as context, with no dollar figure.",
    parameters: obj({ subject: str("The opportunity, e.g. 'recompletion of 42-165-30001 in the Clear Fork'"), activity: { type: "string", enum: ["recompletion", "workover", "reentry_plugged", "new_vertical", "new_horizontal"], description: "The activity" },
      basin: { type: "string", enum: ["midland", "delaware", "permian_other", "other"], description: "Where the activity is: Midland Basin, Delaware Basin, elsewhere in the Permian Basin (shelves, Central Basin Platform), or outside the Permian" },
      basin_evidence: str("Evidence id that places the location in that basin (e.g. a regional_geology reading), or empty"),
      inputs: refList(Object.keys(COST_SPEC), "Documented inputs: the operator's cost (capex_usd), the depth (tvd_ft), the lateral length (lateral_ft)"), requester_assumptions: requesterList(Object.keys(COST_SPEC)) }) },
  async run(i: { subject: string; activity: Activity; basin: CostBasin; basin_evidence: string; inputs: NamedRef[]; requester_assumptions: RequesterValue[] }, ctx: ToolContext) {
    if (RESERVES_WORDS.test(i.subject)) return reservesRefusal("The subject");
    if (i.basin_evidence && !ctx.ledger.evidence.get(i.basin_evidence)) return err(`basin_evidence ${i.basin_evidence} is not in the ledger`);
    const { got, problems } = collect(ctx, COST_SPEC, i.inputs, i.requester_assumptions);
    if (problems.length) return err(`Inputs refused: ${problems.join("; ")}`);
    const tier = COST_TIER[i.activity], EQ = "cost = the operator's or requester's figure, else the range of matching published references";
    const used: UsedInput[] = Object.entries(got).map(([k, g]) => ({ name: COST_SPEC[k as keyof typeof COST_SPEC].label, symbol: k, value: g.input.value, unit: g.input.unit, source: g.input.source, ...(g.input.basis ? { basis: g.input.basis } : {}) }));
    const assumptions: Assumption[] = Object.values(got).map(g => g.assumption);
    const matches = matchCostReferences({ activity: i.activity, basin: i.basin, tvdFt: got.tvd_ft?.input.value ?? null, lateralFt: got.lateral_ft?.input.value ?? null });
    const range = referenceRange(matches);
    const context = matches.map(m => ({ id: m.reference.id, play: m.reference.well.play, year: m.reference.year, lowUsd: m.reference.lowUsd, highUsd: m.reference.highUsd, applicable: m.applicable, why: m.reasons, citation: `${m.reference.citation}, ${m.reference.page}`, url: m.reference.url }));
    let calc: Calc<unknown>; const flags: string[] = [];
    if (got.capex_usd) calc = { status: "calculated", quantity: "development cost", value: { tier, low: got.capex_usd.input.low ?? got.capex_usd.input.value, central: got.capex_usd.input.value, high: got.capex_usd.input.high ?? got.capex_usd.input.value, basis: got.capex_usd.assumption.basis }, unit: "USD", equation: EQ, method: "operator or requester figure", inputs: used, flags };
    else if (range) {
      flags.push(`Published reference(s) ${range.ids.join(", ")}: nominal ${range.years.join("/")} dollars, not escalated; the central figure is the midpoint of their range, not a cited value; costs have changed since (the study itself projected 7–22% lower costs for 2015). Replace with the operator's AFE.`);
      calc = { status: "calculated", quantity: "development cost (published reference range)", value: { tier, low: range.lowUsd, central: (range.lowUsd + range.highUsd) / 2, high: range.highUsd, basis: "published_regional", references: range.ids }, unit: "USD", equation: EQ, method: "range of applicable published references", inputs: used, flags };
    } else calc = stopped("development cost", EQ, [`a cost for this ${i.activity.replace("_", " ")} from the operator (AFE), the requester, or a published reference for this well type, basin and depth (none applies: ${matches.length ? matches.map(m => `${m.reference.id} — ${m.reasons.join("; ")}`).join(" | ") : "no published reference covers this activity"})`], []);
    const ev: EngineeringEvidence<unknown> = { group: "economics", title: `Development cost — ${i.subject}`, subject: i.subject, calc, assumptions, classification: "screening",
      applicability: [`Cost tier ${tier} (rock-first hierarchy: rock quality first, then this cost tier, then economics, then upside).`, "A screening cost, not a bid or an AFE."], table: { columns: ["Reference", "Play", "Year", "Low (USD)", "High (USD)", "Applies"], rows: context.map(c => [c.id, c.play, c.year, c.lowUsd, c.highUsd, c.applicable ? "yes" : c.why.join("; ")]) } };
    const v = calc.status === "calculated" ? (calc.value as { low: number; high: number }) : null;
    const e = recordEngineering(ctx, "development_cost", ev, { derivedFrom: [...Object.values(got).flatMap(g => (g.evidence ? [g.evidence.id] : [])), ...(i.basin_evidence ? [i.basin_evidence] : [])], units: { "calc.value.low": "USD", "calc.value.central": "USD", "calc.value.high": "USD" },
      summary: v ? `Development cost of ${i.subject}: ${fmtUsd(v.low)}–${fmtUsd(v.high)} (${tier})` : `Development cost of ${i.subject}: no applicable cost; tier ${tier}`, engine: "development cost", inputFlags: flags });
    return answer(e);
  },
};

// ─── opportunity_economics ──────────────────────────────────────────────────

const ECON_SPEC = { capex_usd: { label: "development cost", want: [USD] as readonly Unit[] }, failure_cost_usd: { label: "cost of a failed attempt", want: [USD] as readonly Unit[] }, oil_price_usd_bbl: { label: "oil price", want: [USD_BBL] as readonly Unit[] },
  net_revenue_interest: { label: "net revenue interest", want: ["fraction"] as readonly Unit[] }, working_interest: { label: "working interest", want: ["fraction"] as readonly Unit[] }, loe_usd_bbl: { label: "operating cost", want: [USD_BBL] as readonly Unit[] },
  chance_of_success: { label: "chance of success", want: ["fraction"] as readonly Unit[] } };
/** District-lease key as both lease tools write it (district case and leading zeros of the lease number vary). */
const leaseKey = (s: string) => s.trim().toUpperCase().replace(/-0+(\d)/, "-$1");
type Analog = { production_evidence: string; lease_wells_evidence: string; formation_evidence: string };

export const opportunityEconomics: ToolDef = {
  spec: { name: "opportunity_economics", description: "Risked economics of a capital opportunity (recompletion, re-entry, new well) in one formation: a P10/P50/P90 type curve from at least 3 analog wells that produced from the same formation (each a single-well lease, so lease production is that well's; monthly series from get_lease_production, well count from find_lease_wells), Arps-extended to the economic limit; a chance of success from offset outcomes (successes / attempts with an 80% Wilson interval) or the requester; the cost from development_cost evidence or the requester; prices from the requester, evidence or a live EIA deck. Returns NPV if successful, expected monetary value EMV = Pc·NPV − (1−Pc)·failure cost, payback and a tornado of the inputs' ranges. A screening of a hypothetical project, not reserves.",
    parameters: obj({ subject: str("The opportunity"), formation: str("The target formation"), county: str("County (for the basin operating-cost reference)"), field_name: str("TRRC field name, for the same, or empty"),
      analogs: { type: "array", description: "Analog wells in the same formation, one per single-well lease", items: obj({ production_evidence: str("get_lease_production evidence id"), lease_wells_evidence: str("find_lease_wells evidence id for the same lease (must show one well)"), formation_evidence: str("Evidence id showing the analog completed in the target formation (completion record, interval inventory)") }) },
      successes: int("Offset attempts in the formation that succeeded, by the definition stated in success_definition; 0 if using the requester's chance"), attempts: int("Offset attempts counted; 0 if using the requester's chance"),
      success_definition: str("What counts as a success (e.g. 'tested oil and produced 12+ months'), or empty"), outcome_evidence: strs("Evidence ids the counts come from"),
      inputs: refList(Object.keys(ECON_SPEC), "Documented inputs (capex_usd from development_cost evidence at calc.value.central, which carries its low/high range, etc.)"), requester_assumptions: requesterList(Object.keys(ECON_SPEC)),
      discount_rate_pct: num("Discount rate, percent (10 unless the requester states another)") }) },
  async run(i: { subject: string; formation: string; county: string; field_name: string; analogs: Analog[]; successes: number; attempts: number; success_definition: string; outcome_evidence: string[]; inputs: NamedRef[]; requester_assumptions: RequesterValue[]; discount_rate_pct: number }, ctx: ToolContext) {
    if (RESERVES_WORDS.test(i.subject)) return reservesRefusal("The subject");
    const { got, problems } = collect(ctx, ECON_SPEC, i.inputs, i.requester_assumptions);
    const missing: string[] = [], invalid: string[] = [...problems], flags: string[] = [], derived: string[] = [];
    // Analogs: single-well leases in the formation.
    const series: number[][] = [];
    for (const a of i.analogs) {
      const p = ctx.ledger.evidence.get(a.production_evidence), w = ctx.ledger.evidence.get(a.lease_wells_evidence), f = ctx.ledger.evidence.get(a.formation_evidence);
      if (!p || p.tool !== "get_lease_production") { invalid.push(`${a.production_evidence} is not get_lease_production evidence`); continue; }
      if (!w || w.tool !== "find_lease_wells") { invalid.push(`${a.lease_wells_evidence} is not find_lease_wells evidence`); continue; }
      if (!f) { invalid.push(`${a.formation_evidence} is not in the ledger`); continue; }
      if (leaseKey(w.scope.subject) !== leaseKey(p.scope.subject)) { invalid.push(`${a.lease_wells_evidence} (${w.scope.subject}) is not the lease of ${a.production_evidence} (${p.scope.subject})`); continue; }
      const total = (w.data as { total?: number }).total;
      if (total !== 1) { invalid.push(`lease ${p.scope.subject} carries ${total ?? "an unknown number of"} wells; its production cannot be attributed to one well`); continue; }
      const rows = ((p.data as { monthly?: { month: string; oilBbl: number | null }[] }).monthly ?? []).filter(r => typeof r.month === "string").sort((x, y) => x.month.localeCompare(y.month));
      series.push(rows.map(r => r.oilBbl ?? 0)); derived.push(p.id, w.id, f.id);
    }
    const tc = typeCurve(series);
    if (typeof tc === "string") missing.push(tc);
    // Chance of success.
    let pc: { p: number; low: number; high: number; basis: string } | null = null;
    if (got.chance_of_success) pc = { p: got.chance_of_success.input.value, low: got.chance_of_success.input.low ?? got.chance_of_success.input.value, high: got.chance_of_success.input.high ?? got.chance_of_success.input.value, basis: got.chance_of_success.assumption.source };
    else if (i.attempts >= 5 && i.successes >= 0 && i.successes <= i.attempts && i.success_definition.trim() && i.outcome_evidence.length && i.outcome_evidence.every(id => ctx.ledger.evidence.has(id))) {
      const w = wilson(i.successes, i.attempts); pc = { ...w, basis: `${i.successes} of ${i.attempts} offset attempts succeeded (${i.success_definition.trim()}), counted from ${i.outcome_evidence.join(", ")}; 80% Wilson interval` }; derived.push(...i.outcome_evidence);
      flags.push("The chance of success is the offset success rate: it assumes the subject is drawn from the same population as the offsets.");
    } else missing.push("a chance of success: at least 5 counted offset attempts with a stated success definition and their evidence, or the requester's value");
    if (!got.capex_usd) missing.push("the development cost (development_cost evidence at calc.value.central, or the requester)");
    if (!got.net_revenue_interest) missing.push("the net revenue interest (evidence or requester)");
    // Price.
    let price = got.oil_price_usd_bbl?.input.value ?? null, priceBasis = got.oil_price_usd_bbl?.assumption.source ?? "";
    if (price === null) {
      const deck = await getPriceDeck();
      if (deck.source === "static_fallback") missing.push("an oil price from the requester or evidence (no live EIA price is available)");
      else { const pe = ctx.ledger.addEvidence({ tool: "eia_price_deck", kind: "record", units: { wtiSpotUsdBbl: "USD/bbl" }, summary: `EIA WTI ${deck.wtiSpotUsdBbl} USD/bbl (${deck.asOf})`, source: { label: "U.S. Energy Information Administration spot prices", locator: deck.asOf }, scope: { level: "regional", subject: "WTI Cushing" }, data: deck }); derived.push(pe.id); price = deck.wtiSpotUsdBbl; priceBasis = `EIA WTI spot ${deck.asOf} [${pe.id}]`; flags.push("Benchmark spot price, not a realized price; no differential applied."); }
    }
    const basin = classifyBasin(i.field_name || null, i.county || null);
    const loe = got.loe_usd_bbl?.input.value ?? (basin ? loeMidpoint(basin) : null);
    if (loe === null) missing.push("an operating cost per barrel (evidence or requester): the county and field match no basin reference range");
    const EQ = "EMV = Pc · NPV(success) − (1 − Pc) · failure cost; NPV = Σ (revenue − Texas production taxes − operating cost)_t / (1+i)^(t/12) − capex";
    const assumptions: Assumption[] = Object.values(got).map(g => g.assumption);
    let calc: Calc<unknown>, table: EngineeringEvidence["table"] | undefined;
    if (missing.length || invalid.length || typeof tc === "string" || !pc || price === null || loe === null) calc = stopped("risked opportunity economics", EQ, missing, invalid);
    else {
      const terminal = 150, mid = extend(tc.mid, terminal), low = extend(tc.low, terminal), high = extend(tc.high, terminal);
      if (!mid || !low || !high) calc = stopped("risked opportunity economics", EQ, [], ["no Arps decline fits the analog type curve"]);
      else {
        if (!got.loe_usd_bbl) assumptions.push({ name: "operating cost", value: loe, unit: "USD/bbl", basis: "published_default", source: `MineralFlow internal basin reference midpoint (${basin!.name}), not a published cost survey or this lease's costs` });
        assumptions.push({ name: "fixed operating cost", value: FIXED_OPERATING_FLOOR_USD_PER_WELL_MONTH, unit: "USD/well-month", basis: "published_default", source: "MineralFlow screening standard" });
        if (!got.oil_price_usd_bbl) assumptions.push({ name: "oil price", value: price, unit: "USD/bbl", basis: "evidence", source: priceBasis });
        const capex = got.capex_usd!.input, wi = got.working_interest?.input.value ?? 1;
        if (!got.working_interest) assumptions.push({ name: "working interest", value: 1, unit: "fraction", basis: "published_default", source: "gross 8/8ths project (no working interest stated)" });
        const fail = got.failure_cost_usd?.input.value ?? capex.value;
        if (!got.failure_cost_usd) assumptions.push({ name: "cost of a failed attempt", value: fail, unit: "USD", basis: "published_default", source: "the full development cost is lost on failure (no salvage)" });
        const base: ProjectInputs = { oilBblPerMonth: mid, oilPriceUsdBbl: price, netRevenueInterest: got.net_revenue_interest!.input.value, workingInterest: wi, loeUsdPerBbl: loe, fixedUsdPerWellMonth: FIXED_OPERATING_FLOOR_USD_PER_WELL_MONTH, capexUsd: capex.value, failureCostUsd: fail, chanceOfSuccess: pc.p, discountRatePct: i.discount_rate_pct || 10 };
        const res = projectEconomics(base);
        const swings = tornado(base, [
          { name: "chance of success", low: { chanceOfSuccess: pc.low }, high: { chanceOfSuccess: pc.high }, lowValue: +pc.low.toFixed(3), highValue: +pc.high.toFixed(3) },
          { name: "type curve (10th–90th percentile of analogs)", low: { oilBblPerMonth: low }, high: { oilBblPerMonth: high }, lowValue: "10th percentile", highValue: "90th percentile" },
          { name: "oil price ±25%", low: { oilPriceUsdBbl: price * 0.75 }, high: { oilPriceUsdBbl: price * 1.25 }, lowValue: +(price * 0.75).toFixed(2), highValue: +(price * 1.25).toFixed(2) },
          ...(capex.low !== undefined && capex.high !== undefined ? [{ name: "development cost", low: { capexUsd: capex.high, failureCostUsd: got.failure_cost_usd ? fail : capex.high }, high: { capexUsd: capex.low, failureCostUsd: got.failure_cost_usd ? fail : capex.low }, lowValue: capex.high, highValue: capex.low }] : []),
        ]);
        flags.push(`Type curve from ${tc.analogs} analog wells over their first ${tc.observedMonths} months, then Arps-extended to ${terminal} bbl/month.`, "Oil only: gas and NGL revenue are not included.", "Analogs are offset_analog evidence: their performance is carried to the subject by analogy, not measured on it.", NOT_RESERVES);
        const value = { npvSuccessUsd: Math.round(res.npvSuccessUsd), emvUsd: Math.round(res.emvUsd), chanceOfSuccess: { p: +pc.p.toFixed(3), low: +pc.low.toFixed(3), high: +pc.high.toFixed(3), basis: pc.basis }, grossOilIfSuccessfulBbl: Math.round(res.grossOilBbl), lifeMonths: res.lifeMonths, paybackMonths: res.paybackMonths, tornado: swings.map(s => ({ ...s, lowEmvUsd: Math.round(s.lowEmvUsd), highEmvUsd: Math.round(s.highEmvUsd) })), typeCurve: { analogs: tc.analogs, observedMonths: tc.observedMonths } };
        calc = { status: "calculated", quantity: "risked opportunity economics", value, unit: "USD", equation: EQ, method: "analog type curve (P50) with Arps extension; monthly cash flow with Texas severance (4.6%) and ad valorem (2%); one-at-a-time tornado", inputs: Object.entries(got).map(([k, g]) => ({ name: ECON_SPEC[k as keyof typeof ECON_SPEC].label, symbol: k, value: g.input.value, unit: g.input.unit, source: g.input.source })), flags };
        table = { columns: ["Input", "Low value", "High value", "EMV at low (USD)", "EMV at high (USD)"], rows: swings.map(s => [s.input, s.lowValue, s.highValue, Math.round(s.lowEmvUsd), Math.round(s.highEmvUsd)]) };
      }
    }
    const ev: EngineeringEvidence<unknown> = { group: "economics", title: `Risked economics — ${i.subject}`, subject: i.subject, calc, assumptions, classification: "economic_screening", applicability: [`Target formation: ${i.formation}.`, "A screening of a hypothetical project from analogs, not an appraisal.", NOT_RESERVES], ...(table ? { table } : {}) };
    const v = calc.status === "calculated" ? (calc.value as { emvUsd: number; npvSuccessUsd: number; chanceOfSuccess: { p: number } }) : null;
    const e = recordEngineering(ctx, "opportunity_economics", ev, { derivedFrom: [...derived, ...Object.values(got).flatMap(g => (g.evidence ? [g.evidence.id] : []))], units: { "calc.value.npvSuccessUsd": "USD", "calc.value.emvUsd": "USD", "calc.value.grossOilIfSuccessfulBbl": "bbl", "calc.value.lifeMonths": "months", "calc.value.chanceOfSuccess.p": "fraction" },
      summary: v ? `Risked economics of ${i.subject}: EMV ${fmtUsd(v.emvUsd)} (NPV if successful ${fmtUsd(v.npvSuccessUsd)}, chance ${(v.chanceOfSuccess.p * 100).toFixed(0)}%)` : `Risked economics of ${i.subject}: not calculated`, engine: "opportunity economics", inputFlags: flags });
    return answer(e);
  },
};

export const OPPORTUNITY_TOOLS: readonly ToolDef[] = [developmentCost, opportunityEconomics];
