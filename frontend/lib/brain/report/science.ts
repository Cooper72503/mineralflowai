/**
 * Report readers for the science evidence: petrophysical intervals
 * (PetroIntervalEvidence), digitized scans (DigitizedCurveEvidence),
 * reservoir-engineering results (EngineeringEvidence), field production, data
 * requests on gaps, and the assessment-component checklist. Each reader formats
 * what the evidence states; nothing is recomputed, defaulted or inferred.
 * Browser-safe: imported by the website's report view.
 */
import type { Assumption, DataRequest, DigitizedCurveEvidence, EngineeringEvidence, EngineeringGroup, FieldProductionSummary, PetroIntervalEvidence, Stats } from "../contracts";
import type { Calc, UsedInput } from "../../engineering/evidence";

type EvLike = { id: string; tool: string; kind: string; summary: string; scope: { level: string; subject: string }; data: unknown; derivedFrom?: string[] };
type EntryLike = { seq: number; type: string; [k: string]: unknown };

// ─── formatting ───────────────────────────────────────────────────────────
/** A number as a reader expects it: thousands separated, small values to three significant figures. */
export function fmtNum(v: number): string {
  if (!Number.isFinite(v)) return String(v);
  const a = Math.abs(v);
  if (a >= 1000) return Math.round(v).toLocaleString("en-US");
  if (a >= 100) return String(Math.round(v * 10) / 10);
  if (a === 0) return "0";
  return String(Number(v.toPrecision(3)));
}
const withUnit = (v: string, unit: string) => (unit && unit !== "dimensionless" ? `${v} ${unit}` : v);
/** First letter capitalised, for quantities stated in lower case by the engines. */
export const sentence = (q: string) => q.charAt(0).toUpperCase() + q.slice(1);
const humanize = (k: string) => k.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ").replace(/^./, c => c.toUpperCase());

/** A calculation's value of any shape: a number, a low/central/high envelope, or a small record of named numbers. */
export function fmtValue(v: unknown, unit: string): string {
  if (typeof v === "number") return withUnit(fmtNum(v), unit);
  if (typeof v === "string") return withUnit(v, unit);
  if (v && typeof v === "object" && !Array.isArray(v)) {
    const o = v as Record<string, unknown>;
    if (typeof o.central === "number") {
      const lo = typeof o.low === "number" ? fmtNum(o.low) : null, hi = typeof o.high === "number" ? fmtNum(o.high) : null;
      const fixed = Array.isArray(o.fixedAtCentral) && o.fixedAtCentral.length ? `; held at central: ${o.fixedAtCentral.join(", ")}` : "";
      return `${withUnit(fmtNum(o.central), unit)} central${lo !== null || hi !== null ? ` (low ${lo ?? "not stated"}, high ${hi ?? "not stated"})` : ""}${fixed}`;
    }
    const parts = Object.entries(o).filter(([, x]) => typeof x === "number" || typeof x === "string").slice(0, 8).map(([k, x]) => `${humanize(k)} ${typeof x === "number" ? fmtNum(x) : x}`);
    return parts.length ? `${parts.join("; ")}${unit ? ` (${unit})` : ""}` : "recorded (see the evidence item)";
  }
  if (Array.isArray(v)) return `${v.length} values (see the evidence item)`;
  return "not stated";
}
const cell = (v: string | number | null) => (v === null ? "—" : typeof v === "number" ? fmtNum(v) : v);

// ─── reservoir engineering ────────────────────────────────────────────────
export const CLASSIFICATION_LABEL: Record<EngineeringEvidence["classification"], string> = {
  in_place: "In place", technically_recoverable: "Technically recoverable", historical: "Historical", screening: "Screening", economic_screening: "Economic screening", forecast: "Forecast",
};
export const GROUP_LABEL: Record<EngineeringGroup, string> = {
  acreage: "Reservoir area", thickness: "Thickness and net pay", volumetrics: "Volumetrics", depletion: "Historical depletion", material_balance: "Material balance",
  recovery: "Recovery", eor: "Enhanced oil recovery", forecast: "Production forecast", economics: "Economic screening", sensitivity: "Sensitivity",
};
const GROUP_ORDER: EngineeringGroup[] = ["acreage", "thickness", "volumetrics", "depletion", "material_balance", "recovery", "eor", "forecast", "economics", "sensitivity"];
const BASIS_LABEL: Record<Assumption["basis"], string> = { evidence: "Evidence", requester: "Requester", published_default: "Published default" };

export interface EngineeringItem {
  ref: string; tool: string; group: EngineeringGroup | "legacy_oip"; groupLabel: string; title: string; subject: string;
  classification: EngineeringEvidence["classification"]; classificationLabel: string;
  status: "calculated" | "stopped"; quantity: string; equation: string; method: string | null; result: string | null;
  inputs: { name: string; symbol: string; value: string; source: string; basis: string | null }[];
  assumptions: { name: string; value: string; basis: string; source: string; ref: string | null }[];
  applicability: string[]; flags: string[];
  stop: { reason: string; missing: string[]; invalid: string[] } | null;
  table: { columns: string[]; rows: string[][] } | null;
  series: { name: string; unit: string; points: [string, number][] }[];
}

const isCalc = (c: unknown): c is Calc<unknown> => !!c && typeof c === "object" && ((c as { status?: string }).status === "calculated" || (c as { status?: string }).status === "stopped") && typeof (c as { equation?: unknown }).equation === "string";
export const isEngineering = (d: unknown): d is EngineeringEvidence => !!d && typeof d === "object" && GROUP_ORDER.includes((d as { group?: EngineeringGroup }).group as EngineeringGroup) && isCalc((d as { calc?: unknown }).calc);

function fromCalc(c: Calc<unknown>) {
  if (c.status === "stopped") return { status: "stopped" as const, quantity: c.quantity, equation: c.equation, method: null, result: null, inputs: [], flags: [], stop: { reason: c.reason, missing: c.missing, invalid: c.invalid } };
  return { status: "calculated" as const, quantity: c.quantity, equation: c.equation, method: c.method, result: fmtValue(c.value, c.unit), flags: c.flags ?? [], stop: null,
    inputs: (c.inputs ?? []).map((x: UsedInput) => ({ name: x.name, symbol: x.symbol, value: withUnit(fmtNum(x.value), x.unit), source: [x.source.citation, x.source.locator].filter(Boolean).join(", "), basis: x.basis ?? null })) };
}

/** Every reservoir-engineering result in the ledger, in engineering order, plus the volumetric engine's own oil-in-place results. */
export function engineeringItems(ev: EvLike[]): EngineeringItem[] {
  const out: EngineeringItem[] = [];
  for (const e of ev) {
    if (isEngineering(e.data)) {
      const d = e.data;
      out.push({ ref: e.id, tool: e.tool, group: d.group, groupLabel: GROUP_LABEL[d.group], title: d.title, subject: d.subject, classification: d.classification, classificationLabel: CLASSIFICATION_LABEL[d.classification] ?? d.classification, ...fromCalc(d.calc),
        assumptions: (d.assumptions ?? []).map(a => ({ name: a.name, value: typeof a.value === "number" ? withUnit(fmtNum(a.value), a.unit) : withUnit(a.value, a.unit), basis: BASIS_LABEL[a.basis] ?? a.basis, source: a.source, ref: a.evidence ?? null })),
        applicability: d.applicability ?? [], table: d.table ? { columns: d.table.columns, rows: d.table.rows.map(r => r.map(cell)) } : null, series: d.series ?? [] });
    } else if (e.tool === "oil_in_place" && isCalc(e.data)) {
      const d = e.data as Calc<unknown> & { inputFlags?: string[] };
      out.push({ ref: e.id, tool: e.tool, group: "legacy_oip", groupLabel: GROUP_LABEL.volumetrics, title: "Oil in place (volumetric engine)", subject: e.scope.subject, classification: "in_place", classificationLabel: CLASSIFICATION_LABEL.in_place,
        ...fromCalc(d), flags: [...(d.status === "calculated" ? d.flags ?? [] : []), ...(d.inputFlags ?? [])], assumptions: [], applicability: [], table: null, series: [] });
    } else if (e.tool === "co2_eor_screening" && isCalc(e.data)) {
      // The CO2-miscible screen records its Calc directly, not as EngineeringEvidence; it belongs with the EOR results.
      const d = e.data as Calc<{ overall: string; criteria: { criterion: string; status: string; detail: string }[] }> & { regionalInputs?: boolean };
      const base = fromCalc(d), v = d.status === "calculated" ? d.value : null;
      const verdict = (s: string) => (s === "meets" ? "Meets" : s === "fails" ? "Fails" : "Undetermined against");
      out.push({ ref: e.id, tool: e.tool, group: "eor", groupLabel: GROUP_LABEL.eor, title: "CO2 miscible-flood screening", subject: e.scope.subject, classification: "screening", classificationLabel: CLASSIFICATION_LABEL.screening,
        ...base, result: v ? `${verdict(v.overall)} the published CO2-miscible criteria (${v.criteria.filter(c => c.status === "meets").length} of ${v.criteria.length} met)` : null,
        flags: [...base.flags, ...(d.regionalInputs ? ["One or more inputs are regional values, not measurements of this reservoir."] : [])], assumptions: [], applicability: [],
        table: v ? { columns: ["Criterion", "Result", "Detail"], rows: v.criteria.map(c => [c.criterion, c.status, c.detail]) } : null, series: [] });
    }
  }
  const rank = (g: EngineeringItem["group"]) => (g === "legacy_oip" ? GROUP_ORDER.indexOf("volumetrics") : GROUP_ORDER.indexOf(g));
  return out.map((x, k) => ({ x, k })).sort((a, b) => rank(a.x.group) - rank(b.x.group) || a.k - b.k).map(({ x }) => x);
}

// ─── petrophysics ─────────────────────────────────────────────────────────
const PARAM_LABEL: Record<string, string> = {
  matrixDensity: "Matrix density", fluidDensity: "Fluid density", a: "Archie a (tortuosity)", m: "Archie m (cementation)", n: "Archie n (saturation)", rw: "Formation-water resistivity Rw",
  grClean: "Clean gamma ray", grShale: "Shale gamma ray", porosityCutoff: "Porosity cutoff", swCutoff: "Water-saturation cutoff", vshaleCutoff: "Shale-volume cutoff", rsh: "Shale resistivity Rsh",
  matrixSonic: "Matrix sonic transit time", fluidSonic: "Fluid sonic transit time", matrixPe: "Matrix photoelectric factor",
};
const fr = (v: number | null | undefined) => (v === null || v === undefined ? "—" : fmtNum(v));
export interface PetroInterval {
  ref: string; panelId: string; title: string; well: string; logId: string; digitized: boolean; formation: string; topFt: number; baseFt: number; grossFt: number;
  models: { label: string; value: string }[];
  parameters: { name: string; value: string; source: string; ref: string }[];
  samples: string; stats: { property: string; mean: string; p10: string; p50: string; p90: string }[];
  lithology: string | null; netReservoir: string; netPay: string; flags: string[]; validation: string;
}
type PetroLike = Partial<PetroIntervalEvidence> & { log: PetroIntervalEvidence["log"]; interval: Omit<PetroIntervalEvidence["interval"], "grossFt"> & { grossFt?: number }; porosity: Partial<Stats> };

export function petroIntervals(ev: EvLike[]): PetroInterval[] {
  return ev.filter(e => e.tool === "evaluate_log_interval").map((e, k) => {
    const d = e.data as PetroLike, iv = d.interval, gross = iv.grossFt ?? iv.baseFt - iv.topFt;
    const st = (property: string, s: Partial<Stats> | null | undefined) => (s ? [{ property, mean: fr(s.mean), p10: fr(s.p10), p50: fr(s.p50), p90: fr(s.p90) }] : []);
    const np = d.netPay;
    const smp = d.samples;
    return {
      ref: e.id, panelId: `logs-${k + 1}`, title: `${iv.formation} ${fmtNum(iv.topFt)}–${fmtNum(iv.baseFt)} ft`, well: d.log.api10 ? `API ${d.log.api10.replace(/^42(\d{3})(\d{5})$/, "42-$1-$2")}` : "well not identified in the log header", logId: d.log.id ?? "—", digitized: !!d.log.digitized,
      formation: iv.formation, topFt: iv.topFt, baseFt: iv.baseFt, grossFt: gross,
      models: d.models ? [{ label: "Porosity", value: d.models.porosity ?? "not computed" }, { label: "Shale volume", value: d.models.shale ?? "not computed" }, { label: "Water saturation", value: d.models.saturation ?? "not computed" }, { label: "Lithology", value: d.models.lithology ?? "not identified" }] : [],
      parameters: Object.entries(d.parameters ?? {}).map(([k2, p]) => ({ name: PARAM_LABEL[k2] ?? humanize(k2), value: withUnit(fmtNum(p.value), p.unit), source: p.source, ref: (p as { evidence?: string }).evidence ?? "" })),
      samples: smp ? `${smp.evaluated} samples at ${fmtNum(smp.stepFt ?? 0)} ft${smp.badHole ? `; ${smp.badHole} bad-hole samples excluded` : ""}${smp.withoutDensity ? `; ${smp.withoutDensity} without density` : ""}${smp.withSaturation !== undefined ? `; saturation computed on ${smp.withSaturation}` : ""}` : "not recorded",
      stats: [...st("Porosity (fraction)", d.porosity), ...st("Water saturation (fraction)", d.waterSaturation), ...st("Oil saturation (fraction)", d.oilSaturation), ...st("Shale volume (fraction)", d.shaleVolume)],
      lithology: d.lithology?.length ? d.lithology.map(l => `${l.label} ${Math.round(l.fraction * 100)}%`).join(", ") : null,
      netReservoir: d.netReservoirFt != null ? `${fmtNum(d.netReservoirFt)} ft` : "not computed",
      netPay: !np ? "Not computed: no pay cutoffs were supplied." : np.netFt !== undefined ? `${fmtNum(np.netFt)} ft${np.grossEvaluatedFt !== undefined ? ` of ${fmtNum(np.grossEvaluatedFt)} ft evaluated` : ""}${np.netToGross != null ? `; net-to-gross ${fmtNum(np.netToGross)}` : ""}${np.netPorosity != null ? `; mean porosity ${fmtNum(np.netPorosity)}` : ""}${np.netSw != null ? `; mean Sw ${fmtNum(np.netSw)}` : ""}${np.method ? ` (${np.method})` : ""}` : `Not computed: ${np.stopped ?? "no reason recorded"}`,
      flags: d.flags ?? [], validation: d.validation ?? "No validation is recorded for this method.",
    };
  });
}

export interface HcRow { formation: string; well: string; topFt: number; baseFt: number; thicknessFt: number; meanPorosity: string; meanSw: string; fluidEvidence: string; ref: string }
/** Contiguous intervals meeting the stated pay cutoffs, with the fluid evidence the evaluation cited; an interval without fluid evidence is a log indication only. */
export function hydrocarbonRows(ev: EvLike[]): HcRow[] {
  return ev.filter(e => e.tool === "evaluate_log_interval").flatMap(e => {
    const d = e.data as PetroLike;
    return (d.hydrocarbonIntervals ?? []).map(h => ({ formation: d.interval.formation, well: d.log.api10 ? d.log.api10.replace(/^42(\d{3})(\d{5})$/, "42-$1-$2") : "—", topFt: h.topFt, baseFt: h.baseFt, thicknessFt: h.thicknessFt,
      meanPorosity: fmtNum(h.meanPorosity), meanSw: h.meanSw === null ? "not computed" : fmtNum(h.meanSw), fluidEvidence: h.fluidEvidence.length ? h.fluidEvidence.join("; ") : "None cited: log indication only (porosity and saturation), not proof of oil.", ref: e.id }));
  });
}

// ─── digitized scans ──────────────────────────────────────────────────────
export const isDigitized = (d: unknown): d is DigitizedCurveEvidence => !!d && typeof d === "object" && !!(d as { scan?: unknown }).scan && Array.isArray((d as { curves?: unknown }).curves) && typeof (d as { usable?: unknown }).usable === "boolean";
export interface DigitizedRow { ref: string; scan: string; well: string; curves: string; calibration: string; confidence: string; usable: boolean; qc: string; validation: string }
export function digitizedRows(ev: EvLike[]): DigitizedRow[] {
  return ev.filter(e => e.tool === "digitize_scanned_log" || isDigitized(e.data)).filter(e => isDigitized(e.data)).map(e => {
    const d = e.data as DigitizedCurveEvidence;
    return { ref: e.id, scan: `${d.scan.id}, page ${d.scan.page}`, well: /^42\d{8}$/.test(e.scope.subject) ? e.scope.subject.replace(/^42(\d{3})(\d{5})$/, "42-$1-$2") : "—",
      curves: d.curves.map(c => `${c.mnemonic} (${c.unit}, track ${c.track}, ${c.scale.left}–${c.scale.right}${c.scale.log ? " log" : ""})`).join("; "),
      calibration: `${d.depthCalibration.method}; ${d.depthCalibration.tiePoints} tie points; residual ${fmtNum(d.depthCalibration.residualFt)} ft`, confidence: fmtNum(d.confidence), usable: d.usable,
      qc: d.qc.map(q => `${q.passed ? "passed" : "FAILED"}: ${q.check} (${q.detail})`).join("; "), validation: d.validation };
  });
}

// ─── field production ─────────────────────────────────────────────────────
export const isFieldProduction = (d: unknown): d is FieldProductionSummary => !!d && typeof d === "object" && typeof (d as { fieldNo?: unknown }).fieldNo === "string" && Array.isArray((d as { annual?: unknown }).annual);

// ─── data requests ────────────────────────────────────────────────────────
export interface RequestRow { item: string; from: string; why: string; wouldChange: string; gap: string; seq: number }
export function dataRequests(entries: EntryLike[]): RequestRow[] {
  // The ledger stores a gap's request under `request` (ledger.ts); `dataRequest` is read too for older stored ledgers.
  const reqOf = (x: EntryLike) => { const r = (x as { request?: unknown }).request ?? x.dataRequest; return r && typeof r === "object" ? r as DataRequest : null; };
  return entries.filter(x => x.type === "gap" && reqOf(x)).map(x => { const r = reqOf(x)!; return { item: r.item, from: r.from, why: r.why, wouldChange: r.wouldChange, gap: String(x.missing ?? ""), seq: x.seq }; });
}

// ─── assessment components ────────────────────────────────────────────────
export type ComponentStatus = "completed" | "partial" | "not_completed";
export interface AssessmentComponent { key: string; name: string; status: ComponentStatus; detail: string; refs: string[] }
export const STATUS_LABEL: Record<ComponentStatus, string> = { completed: "Completed", partial: "Partial", not_completed: "Not completed" };
export interface Assessment { components: AssessmentComponent[]; completed: number; total: number; partial: boolean; label: string; statement: string; declared: { name: string; status: string; note: string }[] }

export function summarizeAssessment(components: AssessmentComponent[], declaredRaw: unknown): Assessment {
  const done = components.filter(c => c.status === "completed").length, partial = done < components.length;
  const missing = components.filter(c => c.status !== "completed").map(c => `${c.name.toLowerCase()} (${STATUS_LABEL[c.status].toLowerCase()})`);
  const declared = Array.isArray(declaredRaw) ? declaredRaw.filter((x): x is Record<string, unknown> => !!x && typeof x === "object").map(x => ({ name: String(x.name ?? x.component ?? ""), status: String(x.status ?? ""), note: String(x.note ?? x.reason ?? "") })).filter(x => x.name && x.status) : [];
  return { components, completed: done, total: components.length, partial, label: partial ? "Partial assessment" : "All components assessed",
    statement: partial ? `Partial assessment: ${done} of ${components.length} assessment components were completed from evidence. Incomplete: ${missing.join("; ")}. This report is not a complete reservoir assessment.`
      : `All ${components.length} assessment components have evidence-based results. Each section states the limits of its evidence; this is a screening assessment, not a reserves report or an appraisal.`, declared };
}
