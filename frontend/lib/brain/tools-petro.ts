/**
 * Rock-quality tools: digital well logs (LAS files the user attached, or curves
 * digitized from a scanned log by digitize_scanned_log) evaluated with
 * MineralFlow's petrophysics engines (petrophysics.ts, petrophysics-logs.ts):
 * density, neutron, neutron–density and sonic porosity, shale volume, mineral
 * (lithology) solution, Archie / variable-m / Simandoux / Indonesia saturation,
 * net reservoir and net pay, hydrocarbon-bearing intervals with formation and
 * completion status — and the existing CO2-EOR screening.
 *
 * Every parameter (matrix values, Archie a, m, n and Rw, gamma-ray baselines,
 * end members, tolerances, cutoffs, minimum thickness) is read from an evidence
 * item and its field path: a published calibration, the LAS file's own parameter
 * section, a filing, or a calculation. Models are chosen by explicit arguments.
 * Nothing is assumed; a missing parameter stops the step and says which. */
import { createHash } from "node:crypto";
import { archieSaturation, netPay, type Cutoff, type PayInterval } from "../engineering/petrophysics";
import { apparentDensityPorosity, archieVariableM, assignFormations, completionStatus, hydrocarbonIntervals, indonesiaSaturation, lithologyFromLogs, netReservoirAndPay, neutronDensityPorosity, neutronPorosity, oilSaturation, separateVugPorosity, shaleVolume, simandouxSaturation, sonicPorosity, SHALE_MODELS,
  type FluidEvidence, type FluidKind, type FormationTop, type LithologySolution, type LogMeasure, type NeutronBasis, type Perforation, type ShaleModel, type SonicModel } from "../engineering/petrophysics-logs";
import { co2Screening } from "../engineering/eor";
import { stopped, type Calc, type Input, type SourceKind, type SourceRef, type Unit } from "../engineering/evidence";
import { parseLas, type LasFile } from "../geology/ingest/las";
import { curveFamily, RASTER_VALIDATION } from "../geology/ingest/raster-log";
import { normalizeLog, ROLE_LABEL, type CurveRole, type NormalizedLog } from "../geology/ingest/curves";
import type { DigitizedCurveEvidence, PetroIntervalEvidence, PetroParameter, Stats } from "./contracts";
import type { JsonSchema } from "./schema";
import { normUnit, unitOf, valueAt, type EvidenceItem } from "./ledger";
import { err, json, notAnInput, num, obj, str, type ToolContext, type ToolDef } from "./tool-kit";

/** A digital log the user attached to the investigation. */
export interface UploadedLog {
  name: string; sha256: string; bytes: number; text: string;
  /** Where the file came from when it was not attached by the requester (e.g. acquired from TRRC through MineralFlow's log library). */
  provenance?: string;
}

const SOURCE_KIND: Record<EvidenceItem["kind"], SourceKind> = { published: "published_study", record: "production_record", measurement: "well_log", calculated: "calculated", index: "user_entry" };
const UNIT_OF: Record<string, Unit> = { "g/cm3": "g/cm3", "g/cc": "g/cm3", "g/c3": "g/cm3", "gm/cc": "g/cm3", "gr/cc": "g/cm3", "ohm-m": "ohm-m", ohmm: "ohm-m", "ohm.m": "ohm-m", ohm: "ohm-m", dimensionless: "dimensionless", fraction: "fraction", "v/v": "fraction", "%": "percent", percent: "percent", pu: "percent", gapi: "dimensionless", api: "dimensionless", "us/ft": "us/ft", "usec/ft": "us/ft", "µs/ft": "us/ft", ft: "ft", "b/e": "dimensionless", "barns/e": "dimensionless" };
const canon = (u: string | undefined) => (u ? UNIT_OF[normUnit(u)] ?? UNIT_OF[u.trim().toLowerCase()] : undefined);

type ParsedLog = { id: string; up: UploadedLog; las: LasFile; norm: NormalizedLog };
/**
 * The investigation's digital logs, parsed once per investigation. Held on the investigation's own context:
 * the worker runs several investigations in one process, so a module-level cache would hand one
 * requester's logs to the next investigation.
 */
async function logsOf(ctx: ToolContext): Promise<ParsedLog[]> {
  const c = ctx.cache;
  // Files the requester attached, then files acquire_well_logs loaded from MineralFlow's log library (same file → one log).
  c.parsedLogs ??= (ctx.adapters.uploadedLogs ? ctx.adapters.uploadedLogs() : Promise.resolve([] as UploadedLog[]))
    .then(ups => [...new Map([...ups, ...(c.acquiredLogs ?? [])].map(up => [up.sha256, up])).values()])
    .then(ups => ups.map(up => { const las = parseLas(up.text); return { id: up.sha256.slice(0, 12), up, las, norm: normalizeLog(las) }; }));
  try { return await (c.parsedLogs as Promise<ParsedLog[]>); } catch (e) { delete c.parsedLogs; throw e; }
}
/** Kept for tests written against the old module cache; the cache now lives on each investigation's context. */
export const _resetLogCache = () => {};

/** An engine Input from an evidence item's field, or the reason it cannot be one. */
function inputFrom(ctx: ToolContext, name: string, ref: { evidence: string; path: string }, want: Unit[]): { input: Input; e: EvidenceItem } | string | null {
  if (!ref.evidence) return null;
  const e = ctx.ledger.evidence.get(ref.evidence);
  if (!e) return `${name}: ${ref.evidence} is not in the ledger`;
  const v = valueAt(e.data, ref.path), u = canon(unitOf(e, ref.path));
  if (typeof v !== "number") return `${name}: ${ref.evidence} has no number at "${ref.path}"`;
  if (!u || !want.includes(u)) return `${name}: ${ref.evidence} "${ref.path}" is in ${unitOf(e, ref.path) ?? "an undeclared unit"}; ${name} needs ${want.join(" or ")}`;
  if (e.comparisonOnly) return `${name}: ${ref.evidence} is comparison-only and cannot be an input`;
  if (e.tool === "regional_geology" || e.tool === "regional_cross_section") return `${name}: ${ref.evidence} is a regional map reading, not a rock or fluid property`;
  { const no = notAnInput(e, name); if (no) return no; }
  const source: SourceRef = { kind: SOURCE_KIND[e.kind], citation: `${e.source.label} [${e.id}]`, locator: `${e.source.locator ? `${e.source.locator}; ` : ""}${ref.path}` };
  return { input: { value: v, unit: u, source }, e };
}

const pct = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : null; };
const r3 = (v: number | null) => (v === null ? null : Math.round(v * 1000) / 1000);

const listUploadedLogs: ToolDef = {
  spec: { name: "list_uploaded_logs", description: "List the digital well logs (LAS files) in this investigation — those the requester attached and those acquire_well_logs loaded from MineralFlow's log library (with their provenance): well identity from the header, depth range and step, the curves recognised by role (bulk density, neutron, sonic, deep resistivity, gamma ray, caliper) with their units, the logging company's parameter section (e.g. mud and formation-water resistivity, bottom-hole temperature, matrix density), and any reading problems. Returns nothing when no digital logs are loaded.", parameters: obj({}) },
  async run(_i: Record<string, never>, ctx) {
    const logs = await logsOf(ctx);
    if (!logs.length) return { content: json({ logs: [], note: "No digital logs are loaded in this investigation. Log-based porosity, saturation and net pay need one: use find_well_logs to see which logs TRRC holds for the wells, and acquire_well_logs to load any MineralFlow holds. Scanned images are not curves until digitized and validated." }), evidence: [] };
    const out = logs.map(({ id, up, las, norm }) => {
      // Listing again after acquire_well_logs loads more files must not duplicate the evidence of logs already listed.
      const prior = [...ctx.ledger.evidence.values()].find(e => e.tool === "list_uploaded_logs" && (e.data as { id?: string }).id === id);
      if (prior) return { evidence: prior.id, ...(prior.data as Record<string, unknown>) };
      const params: Record<string, { value: number; unit: string; description: string }> = {}, units: Record<string, string> = { "depth.startFt": "ft", "depth.stopFt": "ft", "depth.stepFt": "ft", samples: "count" };
      for (const [k, p] of Object.entries(las.parameters)) { const v = Number(p.value); if (Number.isFinite(v)) { params[k] = { value: v, unit: p.unit, description: p.description }; units[`parameters.${k}.value`] = p.unit || "dimensionless"; } }
      const d = norm.depthFt, step = d.length > 1 ? Math.abs(d[1] - d[0]) : null;
      const data = { id, file: up.name, sha256: up.sha256, bytes: up.bytes, version: las.version, well: { api10: las.api10, name: las.wellName, logDate: las.date, company: las.well.COMP?.value ?? null, serviceCompany: las.well.SRVC?.value ?? null },
        depth: { unit: las.depthUnit, startFt: d.length ? Math.round(Math.min(d[0], d.at(-1)!) * 10) / 10 : null, stopFt: d.length ? Math.round(Math.max(d[0], d.at(-1)!) * 10) / 10 : null, stepFt: step ? Math.round(step * 1000) / 1000 : null },
        samples: d.length, curves: norm.mapping.map(m => ({ role: m.role, label: ROLE_LABEL[m.role], mnemonic: m.mnemonic, unit: m.unit })), unavailable: norm.unavailable, neutronMatrix: norm.neutronMatrix,
        parameters: params, errors: las.errors, warnings: las.warnings };
      const e = ctx.ledger.addEvidence({ tool: "list_uploaded_logs", kind: "measurement", units, summary: `Digital log ${up.name}${las.api10 ? ` (API ${las.api10})` : ""}: ${norm.mapping.map(m => m.mnemonic).join(", ") || "no recognised curves"}`,
        source: { label: `Digital log file ${up.name} ${up.provenance ? `(${up.provenance})` : "attached by the requester"}${data.well.serviceCompany ? `, run by ${data.well.serviceCompany}` : ""}${las.date ? `, ${las.date}` : ""}`, sha256: up.sha256 }, scope: { level: "well", subject: las.api10 ?? up.name }, data });
      return { evidence: e.id, ...data };
    });
    return { content: json({ logs: out, note: "Parameters from a log's own header are the logging company's values; say so when you use them. Use evaluate_log_interval for porosity, saturation and net pay." }), evidence: out.map(o => o.evidence) };
  },
};

const ref = (d: string) => obj({ evidence: str(`${d}: evidence id, or empty if not available`), path: str("Field path in that evidence holding the value, or empty") });
type Ref = { evidence: string; path: string };
const NONE: Ref = { evidence: "", path: "" };
const opt = (s: JsonSchema, ...extra: string[]): JsonSchema => ({ ...s, description: [s.description, ...extra].filter(Boolean).join(" ") });
const en = (values: string[], description: string): JsonSchema => ({ type: "string", enum: values, description });
const endmember = (what: string) => obj({ density: ref(`${what} bulk density, g/cm3`), neutron: ref(`${what} neutron value on the log's matrix scale (pu or fraction)`), sonic: ref(`${what} transit time, us/ft`), pe: ref(`${what} photoelectric factor, barns/electron`) });

/** Where the method has been checked (see lib/engineering/__tests__/petro-validation.md). */
export const PETRO_VALIDATION = "Equations reproduce published worked values (Lucia, Wang and Kerans 1995 p. 24 Wyllie line; Kerans 1992 Table 9 neutron shift within 0.25–1.1 pu). Mineral solution scored against independent FORCE 2020 lithology labels (CC BY 4.0, North Sea): density–neutron recall dolomite 93.5%, anhydrite 47.5%, limestone 51.8% (shaly limestone reads as dolomite); density–PE unreliable where PEF is contaminated. Porosity and Sw not validated against core or an independent interpretation. The published separate-vug equation as printed gives negligible vugs (see petro-validation.md).";

const LEGACY_REQUIRED = ["log_id", "top_ft", "base_ft", "formation", "matrix_density", "fluid_density", "archie_a", "archie_m", "archie_n", "rw", "gr_clean", "gr_shale", "porosity_cutoff", "sw_cutoff", "vshale_cutoff"];
const EVAL_PROPS: Record<string, JsonSchema> = {
  log_id: str("Log id from list_uploaded_logs, or the evidence id of a usable digitize_scanned_log result (curves traced from a scan)"), top_ft: num("Top of the interval, ft (log depth)"), base_ft: num("Base of the interval, ft (log depth)"), formation: str("Formation name for the interval, as the evidence names it"),
  matrix_density: ref("Matrix density, g/cm3"), fluid_density: ref("Fluid (mud filtrate) density, g/cm3"),
  archie_a: ref("Archie tortuosity a"), archie_m: ref("Archie cementation exponent m"), archie_n: ref("Archie saturation exponent n"), rw: ref("Formation-water resistivity at formation temperature, ohm-m"),
  gr_clean: ref("Clean-rock gamma ray, API"), gr_shale: ref("Shale gamma ray, API"),
  porosity_cutoff: ref("Minimum porosity for net reservoir and pay, fraction"), sw_cutoff: ref("Maximum water saturation for pay, fraction"), vshale_cutoff: ref("Maximum shale volume for net reservoir, fraction"),
  // ── model choices (optional; omitted = the original density/Archie/linear-index evaluation) ──
  porosity_model: en(["density", "neutron", "neutron-density", "sonic"], "Porosity model. density: bulk density with matrix_density/fluid_density. neutron: neutron log rescaled to the matrix with neutron_matrix/neutron_fluid. neutron-density: both on one matrix (nd_method). sonic: transit time (sonic_model, dt_matrix, dt_fluid)."),
  nd_method: en(["average", "root_mean_square", "mineral_solution"], "Neutron–density combination: average, root_mean_square (gas form), or mineral_solution (porosity from the lithology end members)"),
  matrix_name: str("Name of the matrix the matrix values describe (e.g. dolomite), so density and neutron porosity are checked to be on one matrix"),
  neutron_matrix: ref("Matrix neutron value on the log's scale, pu or fraction (e.g. Kerans 1992 Table 9 CNL dolomite)"), neutron_fluid: ref("Fluid neutron value on the log's scale, pu or fraction"),
  neutron_values_basis: en(["limestone", "sandstone", "dolomite"], "Matrix scale the neutron end-member values are stated on"),
  neutron_log_basis: en(["limestone", "sandstone", "dolomite"], "The neutron log's matrix scale, when the log header does not state it"), neutron_log_basis_evidence: str("Evidence id that states the neutron log's matrix scale"),
  sonic_model: en(["wyllie", "raymer_hunt_gardner"], "Sonic porosity model"), dt_matrix: ref("Matrix transit time, us/ft"), dt_fluid: ref("Fluid transit time, us/ft"),
  shale_model: en(["linear", "larionov_older", "larionov_tertiary", "clavier", "steiber"], "Shale-volume model on the gamma-ray index (needs gr_clean, gr_shale)"),
  saturation_model: en(["archie", "archie_variable_m", "simandoux", "indonesia"], "Water-saturation model. archie_variable_m: m = slope·(φsv/φt) + intercept from a published calibration (m_slope, m_intercept, and vug_ratio or the vug_* calibration with a sonic curve). simandoux/indonesia need rsh and a shale model."),
  rsh: ref("Shale resistivity, ohm-m"), m_slope: ref("Variable-m slope on φsv/φt"), m_intercept: ref("Variable-m intercept"), vug_ratio: ref("Separate-vug ratio φsv/φt, fraction (e.g. from core description)"),
  vug_coefficient: ref("Separate-vug calibration coefficient c"), vug_exponent_slope: ref("Separate-vug calibration exponent slope s"), vug_porosity_factor: ref("Separate-vug calibration porosity factor f"),
  lithology_method: en(["density-neutron", "density-neutron-pe", "neutron-sonic", "density-sonic", "density-neutron-sonic"], "Logs used for the mineral solution"),
  lithology_minerals: { type: "array", items: obj({ name: str("Mineral name, e.g. dolomite"), ...endmember("Mineral").properties! }), description: "Mineral end members in priority order (ties go to the earlier set); every value an evidence reference" },
  lithology_fluid: opt(endmember("Pore fluid"), "Pore-fluid end member"),
  density_tolerance: ref("Density measurement tolerance, g/cm3"), neutron_tolerance: ref("Neutron tolerance, pu or fraction"), sonic_tolerance: ref("Sonic tolerance, us/ft"), pe_tolerance: ref("PE tolerance, barns/electron"),
  separation_tolerance: ref("Neutron–density separation beyond which gas or shale/heavy-mineral is flagged, fraction"),
  min_thickness: ref("Minimum thickness of a hydrocarbon-bearing interval, ft"),
  fluid_evidence: { type: "array", items: obj({ evidence: str("Evidence id showing oil (test, production, show, core)"), path: str("Field holding the oil rate or show description"), kind: en(["test_recovered_oil", "oil_production", "oil_show", "core_oil_saturation"], "What the evidence shows"), top: ref("Top of the tested or shown interval, ft"), base: ref("Base, ft") }), description: "Evidence that the hydrocarbon is oil; oil saturation is reported only with it" },
  tops: ref("Formation tops: path to an array of picks (formation/name and mdFt/depthFt/tvdFt), e.g. formationTops"),
  perforations: ref("Perforations: path to an array of {fromFt,toFt} or {topFt,baseFt}, e.g. perforations"),
};
const EVAL_SCHEMA: JsonSchema = { type: "object", properties: EVAL_PROPS, required: LEGACY_REQUIRED, additionalProperties: false };
type MineralArg = { name: string; density: Ref; neutron: Ref; sonic: Ref; pe: Ref };
type FluidArg = { evidence: string; path: string; kind: FluidKind; top: Ref; base: Ref };
type EvalArgs = { log_id: string; top_ft: number; base_ft: number; formation: string; matrix_density: Ref; fluid_density: Ref; archie_a: Ref; archie_m: Ref; archie_n: Ref; rw: Ref; gr_clean: Ref; gr_shale: Ref; porosity_cutoff: Ref; sw_cutoff: Ref; vshale_cutoff: Ref;
  porosity_model?: "density" | "neutron" | "neutron-density" | "sonic"; nd_method?: "average" | "root_mean_square" | "mineral_solution"; matrix_name?: string; neutron_matrix?: Ref; neutron_fluid?: Ref; neutron_values_basis?: NeutronBasis; neutron_log_basis?: NeutronBasis; neutron_log_basis_evidence?: string;
  sonic_model?: SonicModel; dt_matrix?: Ref; dt_fluid?: Ref; shale_model?: ShaleModel; saturation_model?: "archie" | "archie_variable_m" | "simandoux" | "indonesia"; rsh?: Ref; m_slope?: Ref; m_intercept?: Ref; vug_ratio?: Ref; vug_coefficient?: Ref; vug_exponent_slope?: Ref; vug_porosity_factor?: Ref;
  lithology_method?: string; lithology_minerals?: MineralArg[]; lithology_fluid?: Omit<MineralArg, "name">; density_tolerance?: Ref; neutron_tolerance?: Ref; sonic_tolerance?: Ref; pe_tolerance?: Ref; separation_tolerance?: Ref; min_thickness?: Ref; fluid_evidence?: FluidArg[]; tops?: Ref; perforations?: Ref };

type LogSource = { id: string; name: string; sha256: string; las: LasFile; norm: NormalizedLog; evidenceId: string; digitized: boolean; api10: string | null; note: string | null };
async function resolveLog(ctx: ToolContext, logId: string): Promise<LogSource | string> {
  const ev = ctx.ledger.evidence.get(logId);
  if (ev && ev.tool === "digitize_scanned_log") {
    const d = ev.data as Partial<DigitizedCurveEvidence>;
    if (!d.usable || !d.lasText) return `${logId} is a digitized scan that is not usable (${(d.qc ?? []).filter(c => !c.passed).map(c => c.check).join(", ") || "no LAS text"}); its curves cannot be evaluated.`;
    const las = parseLas(d.lasText);
    if (las.errors.length) return `The digitized LAS in ${logId} cannot be read: ${las.errors.slice(0, 2).join("; ")}`;
    // Second gate, at the point of calculation: every digitized curve's family must have passed validation against
    // original digital logs now, whatever the evidence item says (it may predate a revocation).
    const families = [...(d.curves ?? []).map(c => curveFamily(c.mnemonic, c.unit)), ...las.curves.slice(1).map(c => curveFamily(c.mnemonic, c.unit))];
    const unvalidated = [...new Set(families.filter(f => RASTER_VALIDATION.passed[f] !== true))];
    if (!families.length || unvalidated.length) return `${logId} holds digitized ${unvalidated.join(", ") || "unidentified"} curves, which have not passed validation against original digital logs; digitized curves of that kind cannot enter reservoir calculations. ${RASTER_VALIDATION.summary}`;
    return { id: logId, name: `digitized scan ${d.scan?.source ?? logId}`, sha256: d.scan?.sha256 ?? "", las, norm: normalizeLog(las), evidenceId: ev.id, digitized: true, api10: las.api10, note: `Curves digitized from a raster scan (confidence ${d.confidence ?? "not stated"}); not an original digital recording. ${d.validation ?? ""}`.trim() };
  }
  const logs = await logsOf(ctx);
  const L = logs.find(l => l.id === logId);
  if (!L) return `No attached log has id ${logId}. Call list_uploaded_logs, or pass a usable digitize_scanned_log evidence id.`;
  const logEv = [...ctx.ledger.evidence.values()].find(e => e.tool === "list_uploaded_logs" && (e.data as { id?: string }).id === L.id);
  if (!logEv) return "Call list_uploaded_logs first, so the log itself is in the evidence.";
  return { id: L.id, name: L.up.name, sha256: L.up.sha256, las: L.las, norm: L.norm, evidenceId: logEv.id, digitized: false, api10: L.las.api10, note: null };
}

/** An array of objects at an evidence path, with the declared unit of one of its numeric fields. */
function arrayAt(ctx: ToolContext, name: string, r: Ref): { items: Record<string, unknown>[]; e: EvidenceItem } | string | null {
  if (!r?.evidence) return null;
  const e = ctx.ledger.evidence.get(r.evidence);
  if (!e) return `${name}: ${r.evidence} is not in the ledger`;
  { const no = notAnInput(e, name); if (no) return no; }
  const v = valueAt(e.data, r.path);
  if (!Array.isArray(v)) return `${name}: ${r.evidence} has no list at "${r.path}"`;
  return { items: v.filter(x => x && typeof x === "object") as Record<string, unknown>[], e };
}
const ftUnit = (e: EvidenceItem, path: string, field: string) => { const u = unitOf(e, `${path}[].${field}`); return u && normUnit(u) === "ft"; };

async function evaluate(i: EvalArgs, ctx: ToolContext, tool: string) {
  const L = await resolveLog(ctx, i.log_id);
  if (typeof L === "string") return err(L);
  if (!(i.base_ft > i.top_ft)) return err("base_ft must be deeper than top_ft.");
  const problems: string[] = [];
  const get = (name: string, r: Ref | undefined, want: Unit[]) => { if (!r) return null; const x = inputFrom(ctx, name, r, want); if (typeof x === "string") { problems.push(x); return null; } return x; };
  const legacy = !i.porosity_model;
  const pm = i.porosity_model ?? "density";
  const ma = get("matrix density", i.matrix_density, ["g/cm3"]), fl = get("fluid density", i.fluid_density, ["g/cm3"]);
  const a = get("Archie a", i.archie_a, ["dimensionless"]), m = get("Archie m", i.archie_m, ["dimensionless"]), n = get("Archie n", i.archie_n, ["dimensionless"]), rw = get("Rw", i.rw, ["ohm-m"]);
  const grc = get("clean gamma ray", i.gr_clean, ["dimensionless"]), grs = get("shale gamma ray", i.gr_shale, ["dimensionless"]);
  const cPhi = get("porosity cutoff", i.porosity_cutoff, ["fraction", "percent"]), cSw = get("Sw cutoff", i.sw_cutoff, ["fraction", "percent"]), cVsh = get("shale cutoff", i.vshale_cutoff, ["fraction", "percent"]);
  const nMa = get("neutron matrix", i.neutron_matrix, ["percent", "fraction"]), nFl = get("neutron fluid", i.neutron_fluid, ["percent", "fraction"]);
  const dtMa = get("matrix transit time", i.dt_matrix, ["us/ft"]), dtFl = get("fluid transit time", i.dt_fluid, ["us/ft"]);
  const rsh = get("Rsh", i.rsh, ["ohm-m"]), mS = get("m slope", i.m_slope, ["dimensionless"]), mI = get("m intercept", i.m_intercept, ["dimensionless"]), vr = get("vug ratio", i.vug_ratio, ["fraction", "percent"]);
  const vC = get("vug coefficient", i.vug_coefficient, ["dimensionless"]), vS = get("vug exponent slope", i.vug_exponent_slope, ["dimensionless"]), vF = get("vug porosity factor", i.vug_porosity_factor, ["dimensionless"]);
  const tol = { density: get("density tolerance", i.density_tolerance, ["g/cm3"]), neutron: get("neutron tolerance", i.neutron_tolerance, ["percent", "fraction"]), sonic: get("sonic tolerance", i.sonic_tolerance, ["us/ft"]), pe: get("PE tolerance", i.pe_tolerance, ["dimensionless"]) };
  const sepTol = get("separation tolerance", i.separation_tolerance, ["fraction", "percent"]), hmin = get("minimum thickness", i.min_thickness, ["ft"]);
  const minerals = (i.lithology_minerals ?? []).map(x => ({ name: x.name, density: get(`${x.name} density`, x.density, ["g/cm3"]), neutron: get(`${x.name} neutron`, x.neutron, ["percent", "fraction"]), sonic: get(`${x.name} transit time`, x.sonic, ["us/ft"]), pe: get(`${x.name} PE`, x.pe, ["dimensionless"]) }));
  const lf = i.lithology_fluid ? { density: get("fluid density (lithology)", i.lithology_fluid.density, ["g/cm3"]), neutron: get("fluid neutron (lithology)", i.lithology_fluid.neutron, ["percent", "fraction"]), sonic: get("fluid transit time (lithology)", i.lithology_fluid.sonic, ["us/ft"]), pe: get("fluid PE (lithology)", i.lithology_fluid.pe, ["dimensionless"]) } : null;
  // Fluid evidence: the referenced field must hold a positive number or a description.
  const fluids: FluidEvidence[] = [];
  for (const f of i.fluid_evidence ?? []) {
    const e = ctx.ledger.evidence.get(f.evidence);
    if (!e) { problems.push(`fluid evidence ${f.evidence} is not in the ledger`); continue; }
    { const no = notAnInput(e, "fluid evidence"); if (no) { problems.push(no); continue; } }
    const v = valueAt(e.data, f.path);
    if (!((typeof v === "number" && v > 0) || (typeof v === "string" && v.trim()))) { problems.push(`fluid evidence ${f.evidence} "${f.path}" holds no oil rate or description`); continue; }
    const t = get("fluid evidence top", f.top, ["ft"]), b = get("fluid evidence base", f.base, ["ft"]);
    fluids.push({ kind: f.kind, description: `${f.path} = ${v}`, source: { kind: SOURCE_KIND[e.kind], citation: `${e.source.label} [${e.id}]`, locator: f.path }, ...(t && b ? { topFt: t.input.value, baseFt: b.input.value } : {}) });
  }
  // Neutron matrix scale: the log header, or an argument backed by evidence.
  let nBasis: NeutronBasis | null = L.norm.neutronMatrix;
  if (i.neutron_log_basis) {
    if (nBasis && nBasis !== i.neutron_log_basis) problems.push(`neutron_log_basis ${i.neutron_log_basis} contradicts the log header (${nBasis})`);
    else if (!nBasis && !ctx.ledger.evidence.has(i.neutron_log_basis_evidence ?? "")) problems.push("neutron_log_basis needs neutron_log_basis_evidence: an evidence id that states the log's matrix scale");
    else nBasis = i.neutron_log_basis;
  }
  if (problems.length) return err(`Parameters refused: ${problems.join("; ")}`);

  const { depthFt: D, curves: C } = L.norm;
  const idx = D.map((_, k) => k).filter(k => D[k] >= i.top_ft && D[k] <= i.base_ft);
  if (!idx.length) return err(`The log has no samples between ${i.top_ft} and ${i.base_ft} ft (it covers ${Math.min(...D)}–${Math.max(...D)} ft).`);
  const need: Record<string, CurveRole[]> = { density: ["rhob"], neutron: ["nphi"], "neutron-density": ["rhob", "nphi"], sonic: ["dt"] };
  for (const role of need[pm]) if (!C[role]) return err(`The log has no recognised ${ROLE_LABEL[role]} curve${L.norm.unavailable.find(u => u.role === role) ? ` (${L.norm.unavailable.find(u => u.role === role)!.reason})` : ""}; ${pm} porosity cannot be computed.`);
  const mn = (r: CurveRole) => L.norm.mapping.find(x => x.role === r)?.mnemonic ?? r;
  const logIn = (r: CurveRole, k: number, unit: Unit, value = C[r]![k]): Input => ({ value, unit, source: { kind: "well_log", citation: `${L.name} [${L.evidenceId}]`, locator: `${mn(r)} at ${D[k]} ft` } });
  const calcIn = (value: number, citation: string): Input => ({ value, unit: "fraction", source: { kind: "calculated", citation } });
  const frac = (x: { input: Input } | null) => (x ? (x.input.unit === "percent" ? x.input.value / 100 : x.input.value) : null);
  const step = D.length > 1 ? Math.abs(D[1] - D[0]) : 0.5;
  const skipped = { noDensity: 0, badHole: 0, noPorosityCurve: 0, belowZero: 0 };
  const stops: string[] = [], vugs: number[] = [];
  type S = { d: number; phi: number; sw: number | null; vsh: number | null; gr: number | null; rt: number | null; rhob: number | null; nphi: number | null; lith: string | null; fractions: { label: string; fraction: number }[] | null; confidence: number | null; feasible: boolean | null; nd: string | null };
  const samples: S[] = [];
  const nInputs = { logBasis: nBasis, valuesBasis: i.neutron_values_basis, matrixNeutron: nMa?.input, fluidNeutron: nFl?.input };
  const useLith = !!i.lithology_method;
  const lithMeasures: LogMeasure[] = useLith ? (i.lithology_method!.split("-").map(x => (x === "pe" ? "pe" : x)) as LogMeasure[]) : [];
  const roleOf: Record<LogMeasure, CurveRole> = { density: "rhob", neutron: "nphi", sonic: "dt", pe: "pe" };
  if (useLith) for (const mm of lithMeasures) if (!C[roleOf[mm]]) return err(`The ${i.lithology_method} lithology method needs a ${ROLE_LABEL[roleOf[mm]]} curve, which the log lacks.`);
  if (pm === "neutron-density" && i.nd_method === "mineral_solution" && !useLith) return err("nd_method mineral_solution needs lithology_method, lithology_minerals and lithology_fluid.");

  for (const k of idx) {
    const has = (r: CurveRole) => !!C[r] && Number.isFinite(C[r]![k]);
    if (need[pm].some(r => !has(r))) { skipped.noPorosityCurve++; if (need[pm].includes("rhob") && !has("rhob")) skipped.noDensity++; continue; }
    if (need[pm].includes("rhob") && C.drho && Number.isFinite(C.drho[k]) && Math.abs(C.drho[k]) > 0.15) { skipped.badHole++; continue; }
    // Lithology first: its porosity can be the porosity model.
    let lith: Calc<LithologySolution> | null = null;
    if (useLith && lithMeasures.every(mm => has(roleOf[mm]))) {
      const readings = Object.fromEntries(lithMeasures.map(mm => [mm, logIn(roleOf[mm], k, mm === "density" ? "g/cm3" : mm === "neutron" ? "fraction" : mm === "sonic" ? "us/ft" : "dimensionless")]));
      lith = lithologyFromLogs({ readings, minerals: minerals.map(x => ({ name: x.name, density: x.density?.input, neutron: x.neutron?.input, sonic: x.sonic?.input, pe: x.pe?.input })), fluid: lf ? { name: "pore fluid", density: lf.density?.input, neutron: lf.neutron?.input, sonic: lf.sonic?.input, pe: lf.pe?.input } : undefined,
        neutronBasis: { log: nBasis, values: i.neutron_values_basis }, tolerances: Object.values(tol).some(Boolean) ? Object.fromEntries(lithMeasures.filter(mm => tol[mm]).map(mm => [mm, tol[mm]!.input])) : undefined });
      if (lith.status === "stopped") return err(`Lithology not evaluated: ${lith.reason}`);
    }
    let phiC: Calc<number> | Calc<{ phi: number; separation: number; indication: string | null }>;
    let nd: string | null = null;
    if (pm === "density") {
      if (!ma || !fl) { stops.push("matrix and fluid density are needed for porosity"); break; }
      phiC = apparentDensityPorosity({ matrixDensity: ma.input, bulkDensity: logIn("rhob", k, "g/cm3"), fluidDensity: fl.input });
    } else if (pm === "neutron") phiC = neutronPorosity({ reading: logIn("nphi", k, "fraction"), ...nInputs });
    else if (pm === "sonic") phiC = sonicPorosity({ model: i.sonic_model, transitTime: logIn("dt", k, "us/ft"), matrixTransitTime: dtMa?.input, fluidTransitTime: dtFl?.input });
    else if (i.nd_method === "mineral_solution") phiC = lith && lith.status === "calculated" ? { ...lith, value: lith.value.porosity } as Calc<number> : stopped("porosity", "mineral solution", ["lithology readings at this depth"], []);
    else {
      const dP = ma && fl ? apparentDensityPorosity({ matrixDensity: ma.input, bulkDensity: logIn("rhob", k, "g/cm3"), fluidDensity: fl.input }) : stopped("density porosity", "", ["matrix and fluid density"], []);
      const nP = neutronPorosity({ reading: logIn("nphi", k, "fraction"), ...nInputs });
      if (dP.status === "stopped" || nP.status === "stopped") { stops.push(`neutron–density: ${dP.status === "stopped" ? dP.reason : ""} ${nP.status === "stopped" ? nP.reason : ""}`.trim()); continue; }
      phiC = neutronDensityPorosity({ densityPorosity: calcIn(dP.value, "density porosity"), neutronPorosity: calcIn(nP.value, "neutron porosity"), densityMatrix: i.matrix_name, neutronMatrix: i.matrix_name, method: i.nd_method === "root_mean_square" ? "root_mean_square" : i.nd_method === "average" ? "average" : undefined, separationTolerance: sepTol?.input });
    }
    if (phiC.status === "stopped") { stops.push(`at ${D[k]} ft: ${phiC.reason}`); continue; }
    const rawPhi = typeof phiC.value === "number" ? phiC.value : phiC.value.phi;
    if (typeof phiC.value !== "number") nd = phiC.value.indication;
    if (rawPhi < 0) skipped.belowZero++;
    const phi = Math.max(0, rawPhi);
    const gr = has("gr") ? C.gr![k] : null, rt = has("rt") ? C.rt![k] : null;
    let vsh: number | null = null;
    if (gr !== null && grc && grs) {
      if (i.shale_model) { const v = shaleVolume({ model: i.shale_model, gr: logIn("gr", k, "dimensionless"), grClean: grc.input, grShale: grs.input }); if (v.status === "calculated") vsh = v.value.vsh; }
      else { const gc = frac(grc)!, gs = frac(grs)!; vsh = gs > gc ? Math.max(0, Math.min(1, (gr - gc) / (gs - gc))) : null; }
    }
    let sw: number | null = null;
    if (rt !== null && phi > 0.005) {
      const rtIn = logIn("rt", k, "ohm-m"), porIn = calcIn(phi, `${pm} porosity`);
      const sm = i.saturation_model ?? (a && m && n && rw ? "archie" : null);
      let s: Calc<{ sw: number }> | null = null;
      if (sm === "archie" && a && m && n && rw) s = archieSaturation({ a: a.input, m: m.input, n: n.input, rw: rw.input, rt: rtIn, porosity: porIn });
      else if (sm === "archie_variable_m") {
        let ratio = vr ? calcIn(frac(vr)!, "separate-vug ratio") : null;
        if (!ratio && vC && vS && vF && has("dt")) {
          const sv = separateVugPorosity({ coefficient: vC.input, exponentSlope: vS.input, porosityFactor: vF.input, transitTime: logIn("dt", k, "us/ft"), totalPorosity: porIn });
          if (sv.status === "calculated") { vugs.push(sv.value); ratio = calcIn(sv.value / phi, "separate-vug porosity / total porosity"); } else stops.push(`at ${D[k]} ft: ${sv.reason}`);
        }
        if (ratio) {
          const noA = !a && /Sw\s*=\s*\(\s*Rw/i.test(String((mS?.e.data as { expression?: string })?.expression ?? ""));
          s = archieVariableM({ slope: mS?.input, intercept: mI?.input, vugRatio: ratio, n: n?.input, rw: rw?.input, rt: rtIn, porosity: porIn, ...(a ? { a: a.input } : {}), equationHasNoA: noA });
        }
      } else if ((sm === "simandoux" || sm === "indonesia") && vsh !== null) {
        const args = { a: a?.input, m: m?.input, n: n?.input, rw: rw?.input, rt: rtIn, porosity: porIn, vshale: calcIn(vsh, "shale volume"), rsh: rsh?.input };
        s = sm === "simandoux" ? simandouxSaturation(args) : indonesiaSaturation(args);
      }
      if (s?.status === "calculated") sw = s.value.sw; else if (s) stops.push(`saturation at ${D[k]} ft: ${s.reason}`);
    }
    const lv = lith?.status === "calculated" ? lith.value : null;
    samples.push({ d: D[k], phi, sw, vsh, gr, rt, rhob: has("rhob") ? C.rhob![k] : null, nphi: has("nphi") ? C.nphi![k] : null, lith: lv?.label ?? null, fractions: lv?.fractions ?? null, confidence: lv?.confidence ?? null, feasible: lv?.feasible ?? null, nd });
  }
  if (!samples.length) return err(`No sample in the interval could be evaluated: ${[...new Set(stops)].slice(0, 3).join("; ") || `${skipped.noPorosityCurve} without the porosity curve(s), ${skipped.badHole} with bad hole`}`);

  const stats = (xs: number[]): Stats | null => (xs.length ? { mean: r3(xs.reduce((s, x) => s + x, 0) / xs.length), p10: r3(pct(xs, 0.1)), p50: r3(pct(xs, 0.5)), p90: r3(pct(xs, 0.9)) } : null);
  const phis = samples.map(s => s.phi), sws = samples.map(s => s.sw).filter((x): x is number => x !== null), vshs = samples.map(s => s.vsh).filter((x): x is number => x !== null);
  const cut = (x: { input: Input } | null, basis: string): Cutoff | undefined => (x ? { value: frac(x)!, source: x.input.source, basis } : undefined);
  const cutoffs = { porosityMin: cut(cPhi, "porosity cutoff"), swMax: cut(cSw, "water-saturation cutoff"), vshaleMax: cut(cVsh, "shale cutoff") };
  const intervals: PayInterval[] = samples.map(s => ({ topFt: s.d - step / 2, baseFt: s.d + step / 2, porosity: s.phi, ...(s.sw !== null ? { sw: s.sw } : {}), ...(s.vsh !== null ? { vshale: s.vsh } : {}), source: { kind: "well_log", citation: `${L.name} [${L.evidenceId}]`, locator: `${s.d} ft` } }));
  const anyCutoff = Object.values(cutoffs).some(Boolean);
  const nrp = netReservoirAndPay(intervals, cutoffs);
  // Original behaviour without a porosity cutoff: net pay from whichever cutoffs were supplied.
  const np = !anyCutoff ? null : cutoffs.porosityMin ? nrp.netPay : netPay(intervals, cutoffs);
  const hc = hmin && cutoffs.porosityMin && cutoffs.swMax ? hydrocarbonIntervals(samples.map(s => ({ depthFt: s.d, porosity: s.phi, sw: s.sw, vshale: s.vsh })), { ...cutoffs, minThickness: hmin.input, fluidEvidence: fluids }) : null;
  // Oil saturation only with fluid evidence that overlaps the interval.
  const so = sws.length && fluids.length ? oilSaturation({ waterSaturation: calcIn(sws.reduce((s, x) => s + x, 0) / sws.length, "mean Sw"), fluidEvidence: fluids, topFt: i.top_ft, baseFt: i.base_ft }) : null;
  // Formation assignment and completion status of the hydrocarbon intervals.
  const extra: string[] = [];
  const topsArr = arrayAt(ctx, "tops", i.tops ?? NONE), perfArr = arrayAt(ctx, "perforations", i.perforations ?? NONE);
  if (typeof topsArr === "string") return err(topsArr);
  if (typeof perfArr === "string") return err(perfArr);
  let tops: FormationTop[] | undefined, perfs: Perforation[] | undefined;
  if (topsArr) {
    const p = i.tops!.path;
    tops = topsArr.items.flatMap(t => { const field = ["mdFt", "depthFt", "tvdFt"].find(f => typeof t[f] === "number" && ftUnit(topsArr.e, p, f)); const name = (t.formation ?? t.name ?? t.canonical) as string | undefined; return field && name ? [{ formation: name, depthFt: t[field] as number, depthBasis: field === "tvdFt" ? "tvd" as const : field === "mdFt" ? "md" as const : "unknown" as const, source: { kind: SOURCE_KIND[topsArr.e.kind], citation: `${topsArr.e.source.label} [${topsArr.e.id}]`, locator: p } }] : []; });
    if (!tops.length) return err(`tops: ${i.tops!.evidence} "${p}" holds no picks with a name and a depth in ft`);
  }
  if (perfArr) {
    const p = i.perforations!.path;
    perfs = perfArr.items.flatMap(x => { const [t, b] = typeof x.fromFt === "number" ? ["fromFt", "toFt"] : ["topFt", "baseFt"]; return typeof x[t] === "number" && typeof x[b] === "number" && ftUnit(perfArr.e, p, t) ? [{ topFt: x[t] as number, baseFt: x[b] as number, source: { kind: SOURCE_KIND[perfArr.e.kind], citation: `${perfArr.e.source.label} [${perfArr.e.id}]`, locator: p } }] : []; });
  }
  const hcList = hc?.status === "calculated" ? hc.value : [];
  const fa = tops ? assignFormations(hcList.map(h => (h.topFt + h.baseFt) / 2), tops) : null;
  const cs = perfArr ? completionStatus(hcList, perfs) : null;
  if (fa?.status === "stopped") extra.push(`Formation assignment stopped: ${fa.reason}`);
  if (cs?.status === "stopped" && hcList.length) extra.push(`Completion status stopped: ${cs.reason}`);

  // Lithology summary: mean matrix fractions and the share of samples by dominant mineral.
  const lithS = samples.filter(s => s.fractions);
  const lithology = lithS.length ? minerals.map(x => ({ label: x.name, fraction: r3(lithS.reduce((t, s) => t + (s.fractions!.find(f => f.label === x.name)?.fraction ?? 0), 0) / lithS.length)! })) : null;
  const every = Math.max(1, Math.ceil(samples.length / 1200));
  const curve = samples.filter((_, k) => k % every === 0).map(s => ({ d: Math.round(s.d * 10) / 10, phi: r3(s.phi), sw: r3(s.sw), vsh: r3(s.vsh), gr: s.gr === null ? null : Math.round(s.gr * 10) / 10, rt: s.rt === null ? null : Math.round(s.rt * 100) / 100, rhob: r3(s.rhob), nphi: r3(s.nphi), lith: s.lith }));
  const sm = i.saturation_model ?? (a && m && n && rw ? "archie" : null);
  const flags = [
    ...(L.note ? [L.note] : []),
    ...(ma && ma.input.source.kind === "published_study" && ma.e.scope.level !== "well" ? [`Matrix density is a published value for ${ma.e.scope.subject}, not a measurement of this well's rock.`] : []),
    ...(pm !== "sonic" && pm !== "neutron" && ma && ma.input.source.kind !== "core_analysis" ? ["Log porosity is not calibrated to core for this well; anhydrite, gypsum, gas or bad hole bias density porosity."] : []),
    ...(pm === "neutron" || pm === "sonic" ? [`Porosity is from the ${pm} log alone and is not calibrated to core for this well.`] : []),
    ...(skipped.belowZero ? [`${skipped.belowZero} sample(s) read below zero porosity on the stated matrix (a denser mineral such as anhydrite, or the wrong matrix); counted as zero porosity.`] : []),
    ...(sws.length ? ["Saturation is as of the log run, not necessarily the original saturation."] : sm ? ["No saturation could be computed in the interval (missing resistivity or model parameters)."] : ["Archie parameters were not all supplied; saturation not computed."]),
    ...(vshs.length && !i.shale_model ? ["The shale index is a linear gamma-ray index with the supplied baselines; it is not a shale volume model."] : []),
    ...(vugs.length && Math.max(...vugs) < 0.001 ? ["Separate-vug porosity from the supplied calibration is below 0.1 porosity percent at every sample, so m equals the calibration intercept throughout. As printed (Lucia, Wang and Kerans 1995, p. 24, eq. 1) the calibration gives far less separate-vug porosity than the same report's Fig. 13 (p. 25) shows at these transit times; check the coefficient before relying on variable m."] : []),
    ...(sws.length && !fluids.length ? ["No fluid evidence was supplied: 1 − Sw is hydrocarbon saturation of unknown phase and no oil saturation is reported."] : []),
    ...(so?.status === "stopped" ? [`Oil saturation not reported: ${so.reason}`] : so?.status === "calculated" ? so.flags : []),
    ...(hc?.status === "calculated" ? hc.flags : !hmin ? ["Hydrocarbon-bearing intervals not identified: no minimum thickness was supplied."] : hc?.status === "stopped" ? [`Hydrocarbon-bearing intervals not identified: ${hc.reason}`] : []),
    ...(lithS.length ? [`Lithology by ${i.lithology_method} mineral solution: ${lithS.filter(s => s.feasible === false).length} of ${lithS.length} samples fall outside the supplied end members; mean confidence ${r3(lithS.reduce((t, s) => t + (s.confidence ?? 0), 0) / lithS.length)}.`] : []),
    ...(fa?.status === "calculated" ? fa.flags.slice(0, 2) : []), ...(cs?.status === "calculated" && hcList.length ? cs.flags.slice(-1) : []), ...extra,
  ];
  const params: Record<string, PetroParameter> = {};
  const addP = (k: string, x: { input: Input; e: EvidenceItem } | null) => { if (x) params[k] = { value: x.input.value, unit: x.input.unit, source: x.input.source.citation, evidence: x.e.id }; };
  Object.entries({ matrixDensity: ma, fluidDensity: fl, a, m, n, rw, grClean: grc, grShale: grs, porosityCutoff: cPhi, swCutoff: cSw, vshaleCutoff: cVsh, neutronMatrix: nMa, neutronFluid: nFl, dtMatrix: dtMa, dtFluid: dtFl, rsh, mSlope: mS, mIntercept: mI, vugRatio: vr, vugCoefficient: vC, vugExponentSlope: vS, vugPorosityFactor: vF, separationTolerance: sepTol, minThickness: hmin, densityTolerance: tol.density, neutronTolerance: tol.neutron, sonicTolerance: tol.sonic, peTolerance: tol.pe })
    .forEach(([k, x]) => addP(k, x));
  minerals.forEach(x => (["density", "neutron", "sonic", "pe"] as const).forEach(f => addP(`${x.name}.${f}`, x[f])));
  if (lf) (["density", "neutron", "sonic", "pe"] as const).forEach(f => addP(`fluid.${f}`, lf[f]));
  const npOut = np ? (np.status === "calculated" ? { netFt: Math.round(np.value.netFt * 10) / 10, grossEvaluatedFt: Math.round(np.value.grossFt * 10) / 10, netToGross: r3(np.value.netToGross), netPorosity: r3(np.value.netPorosity), netSw: r3(np.value.netSw), method: np.method } : { stopped: np.reason }) : null;
  const shaleLabel = i.shale_model ?? (vshs.length ? "linear gamma-ray index" : null);
  const data: PetroData = {
    log: { id: L.id, file: L.name, api10: L.api10, digitized: L.digitized }, interval: { formation: i.formation, topFt: i.top_ft, baseFt: i.base_ft, grossFt: Math.round((i.base_ft - i.top_ft) * 10) / 10 },
    models: { porosity: pm === "neutron" ? "neutron" : pm, porosityDetail: pm === "sonic" ? i.sonic_model ?? null : pm === "neutron-density" ? i.nd_method ?? null : null, shale: shaleLabel, saturation: sws.length ? sm : null, lithology: lithS.length ? i.lithology_method! : null },
    parameters: params,
    samples: { evaluated: samples.length, stepFt: step, badHole: skipped.badHole, withoutDensity: skipped.noDensity, withSaturation: sws.length, withoutPorosityCurve: skipped.noPorosityCurve, belowZeroPorosity: skipped.belowZero },
    porosity: stats(phis)!, waterSaturation: stats(sws), oilSaturation: so?.status === "calculated" ? stats(sws.map(x => 1 - x)) : null, shaleVolume: stats(vshs),
    lithology, lithologyDetail: lithS.length ? { method: i.lithology_method!, samples: lithS.length, outsideEndMembers: lithS.filter(s => s.feasible === false).length, meanConfidence: r3(lithS.reduce((t, s) => t + (s.confidence ?? 0), 0) / lithS.length), dominantShare: [...new Set(lithS.map(s => s.lith!))].map(l => ({ label: l, fraction: r3(lithS.filter(s => s.lith === l).length / lithS.length)! })) } : null,
    netReservoirFt: nrp.netReservoir.status === "calculated" ? Math.round(nrp.netReservoir.value.netFt * 10) / 10 : null,
    netPay: npOut,
    hydrocarbonIntervals: hcList.map((h, k) => ({ topFt: Math.round(h.topFt * 10) / 10, baseFt: Math.round(h.baseFt * 10) / 10, thicknessFt: Math.round(h.thicknessFt * 10) / 10, meanPorosity: r3(h.meanPorosity)!, meanSw: r3(h.meanSw), fluidEvidence: h.fluidEvidence,
      formation: fa?.status === "calculated" ? fa.value.assignments[k] : null, completion: cs?.status === "calculated" ? { status: cs.value[k].status, completedFt: Math.round(cs.value[k].completedFt * 10) / 10, uncompletedFt: Math.round(cs.value[k].uncompletedFt * 10) / 10 } : null })),
    oilSaturationSupport: so?.status === "calculated" ? so.value.supportedBy : [],
    equations: { porosity: pm === "density" ? "φD = (ρma − ρb) / (ρma − ρf)" : pm === "neutron" ? "φN = (N − Nma) / (Nfl − Nma)" : pm === "sonic" ? (i.sonic_model === "raymer_hunt_gardner" ? "1/Δt = (1 − φ)²/Δtma + φ/Δtf" : "φS = (Δt − Δtma) / (Δtf − Δtma)") : i.nd_method === "mineral_solution" ? "Σ Vi·Xi + φ·Xfl = Xlog, φ + Σ Vi = 1" : i.nd_method === "root_mean_square" ? "φND = √((φN² + φD²)/2)" : "φND = (φN + φD)/2",
      saturation: sm === "simandoux" ? "1/Rt = φ^m·Sw^n/(a·Rw) + Vsh·Sw/Rsh" : sm === "indonesia" ? "1/√Rt = [Vsh^(1 − Vsh/2)/√Rsh + φ^(m/2)/√(a·Rw)]·Sw^(n/2)" : sm === "archie_variable_m" ? "Sw = (a·Rw / (φ^m·Rt))^(1/n), m = slope·(φsv/φt) + intercept" : "Sw = (a·Rw / (φ^m·Rt))^(1/n)",
      shaleIndex: i.shale_model ? SHALE_MODELS[i.shale_model].equation : "IGR = (GR − GRclean) / (GRshale − GRclean)" },
    flags, curve, validation: PETRO_VALIDATION,
  };
  const S = (p: string) => ["mean", "p10", "p50", "p90"].map(x => [`${p}.${x}`, "fraction"]);
  const units = Object.fromEntries([["interval.topFt", "ft"], ["interval.baseFt", "ft"], ["interval.grossFt", "ft"], ["samples.evaluated", "count"], ["samples.stepFt", "ft"], ...S("porosity"), ...S("waterSaturation"), ...S("oilSaturation"), ...S("shaleVolume"),
    ["netPay.netFt", "ft"], ["netPay.grossEvaluatedFt", "ft"], ["netPay.netToGross", "fraction"], ["netPay.netPorosity", "fraction"], ["netPay.netSw", "fraction"], ["netReservoirFt", "ft"], ["lithology[].fraction", "fraction"],
    ["hydrocarbonIntervals[].topFt", "ft"], ["hydrocarbonIntervals[].baseFt", "ft"], ["hydrocarbonIntervals[].thicknessFt", "ft"], ["hydrocarbonIntervals[].meanPorosity", "fraction"], ["hydrocarbonIntervals[].meanSw", "fraction"]]);
  const derivedFrom = [...new Set([L.evidenceId, ...Object.values(params).map(p => p.evidence), ...(i.fluid_evidence ?? []).map(f => f.evidence), ...(topsArr ? [topsArr.e.id] : []), ...(perfArr ? [perfArr.e.id] : [])])];
  const e = ctx.ledger.addEvidence({ tool, kind: "calculated", units, summary: `${i.formation} ${i.top_ft}–${i.base_ft} ft on ${L.name}: ${pm} porosity mean ${data.porosity.mean}${data.waterSaturation ? `, Sw mean ${data.waterSaturation.mean}` : ""}${data.netPay && "netFt" in data.netPay ? `, net pay ${data.netPay.netFt} ft` : ""}${hcList.length ? `, ${hcList.length} hydrocarbon-bearing interval(s)` : ""}`,
    source: { label: `MineralFlow petrophysics engine on ${L.digitized ? "curves digitized from a scanned log" : "an attached digital log"}`, sha256: createHash("sha256").update(JSON.stringify([L.sha256, i])).digest("hex") }, scope: { level: "well", subject: L.api10 ?? L.name }, data, derivedFrom });
  const { curve: _c, ...brief } = data;
  return { content: json({ evidence: e.id, ...brief, stoppedSamples: [...new Set(stops)].slice(0, 3) }), evidence: [e.id] };
}

/** PetroIntervalEvidence, with neutron-only porosity (old gamma-ray/neutron logs) and a few extra detail fields. */
type PetroData = Omit<PetroIntervalEvidence, "models" | "hydrocarbonIntervals"> & {
  models: Omit<PetroIntervalEvidence["models"], "porosity"> & { porosity: PetroIntervalEvidence["models"]["porosity"] | "neutron"; porosityDetail: string | null };
  hydrocarbonIntervals: (PetroIntervalEvidence["hydrocarbonIntervals"][number] & { formation: string | null; completion: { status: string; completedFt: number; uncompletedFt: number } | null })[];
  lithologyDetail: { method: string; samples: number; outsideEndMembers: number; meanConfidence: number | null; dominantShare: { label: string; fraction: number }[] } | null;
  oilSaturationSupport: string[]; equations: Record<string, string>;
  samples: PetroIntervalEvidence["samples"] & { withoutPorosityCurve: number; belowZeroPorosity: number };
};

const evaluateLogInterval: ToolDef = {
  spec: { name: "evaluate_log_interval", description: "Evaluate a depth interval of a digital log (attached LAS, or curves digitized from a scan) with MineralFlow's petrophysics engine, sample by sample. Choose the models explicitly: porosity (density, neutron with its matrix scale, neutron-density, or sonic Wyllie/Raymer–Hunt–Gardner), shale volume (linear, Larionov, Clavier, Steiber), water saturation (Archie, Archie with variable m from a published calibration, Simandoux, Indonesia) and lithology (mineral solution from density, neutron, sonic and PE with end members from evidence). Every parameter is an evidence id and field path (a published calibration, the log header, a filing, or a calculation); leave one empty if you have none and the step that needs it is skipped with the reason. Net reservoir (porosity/shale cutoffs) is reported apart from net pay (plus a saturation cutoff); contiguous hydrocarbon-bearing intervals need a minimum thickness; oil saturation is reported only with fluid evidence (a test or production recovering oil, shows); tops and perforations from evidence place each interval in a formation and mark it completed or not. Results are log-derived estimates for this well, not core measurements.",
    parameters: EVAL_SCHEMA },
  async run(i: EvalArgs, ctx) { return evaluate(i, ctx, "evaluate_log_interval"); },
};

const identifyHydrocarbonIntervals: ToolDef = {
  spec: { name: "identify_hydrocarbon_intervals", description: "Scan a whole log (or a long depth range) for contiguous hydrocarbon-bearing intervals with the same models and evidence-referenced parameters as evaluate_log_interval, then place each interval in a formation from evidence tops and mark it completed, partly completed or uncompleted against filed perforations. Needs porosity and saturation cutoffs and a minimum thickness from evidence; overlooked (uncompleted) intervals are candidates to investigate, not pay by themselves.",
    parameters: { ...EVAL_SCHEMA, required: [...LEGACY_REQUIRED, "min_thickness", "tops", "perforations"] } },
  async run(i: EvalArgs, ctx) { return evaluate(i, ctx, "identify_hydrocarbon_intervals"); },
};

const co2ScreeningTool: ToolDef = {
  spec: { name: "co2_eor_screening", description: "Screen a reservoir for CO2 miscible flooding against documented criteria with MineralFlow's EOR engine: oil gravity, reservoir oil viscosity, oil saturation and depth, each from an evidence id and field path. Criteria without evidence stay undetermined rather than passed. A regional depth estimate may be used for depth and is flagged as regional.",
    parameters: obj({ api_gravity: ref("Oil gravity, degAPI"), viscosity: ref("Reservoir oil viscosity, cp"), oil_saturation: ref("Oil saturation, fraction"), depth: ref("Reservoir depth, ft") }) },
  async run(i: { api_gravity: Ref; viscosity: Ref; oil_saturation: Ref; depth: Ref }, ctx) {
    const problems: string[] = [];
    const want: Record<string, Unit[]> = { api_gravity: ["degAPI"], viscosity: ["cp"], oil_saturation: ["fraction", "percent"], depth: ["ft"] };
    const got: Record<string, { input: Input; e: EvidenceItem }> = {};
    for (const k of Object.keys(want) as (keyof typeof want)[]) {
      const r = (i as Record<string, Ref>)[k]; if (!r.evidence) continue;
      const e = ctx.ledger.evidence.get(r.evidence); if (!e) { problems.push(`${k}: ${r.evidence} is not in the ledger`); continue; }
      { const no = notAnInput(e, k); if (no) { problems.push(no); continue; } }
      const v = valueAt(e.data, r.path), u = unitOf(e, r.path);
      if (typeof v !== "number") { problems.push(`${k}: no number at "${r.path}"`); continue; }
      const unit = want[k].find(w => normUnit(w) === normUnit(u ?? "")) ?? (k === "api_gravity" && /api/i.test(u ?? "") ? "degAPI" : undefined);
      if (!unit) { problems.push(`${k}: "${r.path}" is in ${u ?? "an undeclared unit"}, needs ${want[k].join(" or ")}`); continue; }
      got[k] = { input: { value: v, unit, source: { kind: SOURCE_KIND[e.kind], citation: `${e.source.label} [${e.id}]`, locator: r.path } }, e };
    }
    if (problems.length) return err(`Inputs refused: ${problems.join("; ")}`);
    const calc = co2Screening({ apiGravity: got.api_gravity?.input, reservoirViscosity: got.viscosity?.input, oilSaturation: got.oil_saturation?.input, depthFt: got.depth?.input });
    const regional = Object.values(got).some(x => x.e.scope.level === "regional");
    const e = ctx.ledger.addEvidence({ tool: "co2_eor_screening", kind: "calculated", units: {}, summary: calc.status === "calculated" ? `CO2 screening: ${calc.value.overall}` : `CO2 screening not performed: ${calc.reason}`,
      source: { label: "MineralFlow EOR engine (documented CO2-miscible screening criteria)" }, scope: { level: regional ? "regional" : "well", subject: "CO2 EOR screening" }, data: { ...calc, regionalInputs: regional }, derivedFrom: Object.values(got).map(x => x.e.id) });
    return { content: json({ evidence: e.id, ...calc, regionalInputs: regional }), evidence: [e.id] };
  },
};

export const PETRO_TOOLS: readonly ToolDef[] = [listUploadedLogs, evaluateLogInterval, identifyHydrocarbonIntervals, co2ScreeningTool];
