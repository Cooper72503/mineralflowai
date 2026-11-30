/**
 * Rock-quality tools: digital well logs (LAS files the user attached to the
 * investigation) evaluated with MineralFlow's existing petrophysics engine —
 * density porosity, Archie water saturation and interval net pay — and the
 * existing CO2-EOR screening.
 *
 * Every parameter (matrix and fluid density, Archie a, m, n and Rw, gamma-ray
 * baselines, cutoffs) is read from an evidence item and its field path: a
 * published calibration, the LAS file's own parameter section, or a calculation.
 * Nothing is assumed; a missing parameter stops the calculation and says which.
 */
import { createHash } from "node:crypto";
import { archieSaturation, densityPorosity, netPay, type Cutoff, type PayInterval } from "../engineering/petrophysics";
import { co2Screening } from "../engineering/eor";
import type { Input, SourceKind, SourceRef, Unit } from "../engineering/evidence";
import { parseLas, type LasFile } from "../geology/ingest/las";
import { normalizeLog, ROLE_LABEL, type NormalizedLog } from "../geology/ingest/curves";
import { normUnit, unitOf, valueAt, type EvidenceItem } from "./ledger";
import { err, json, num, obj, str, type ToolContext, type ToolDef } from "./tool-kit";

/** A digital log the user attached to the investigation. */
export interface UploadedLog { name: string; sha256: string; bytes: number; text: string }

const SOURCE_KIND: Record<EvidenceItem["kind"], SourceKind> = { published: "published_study", record: "production_record", measurement: "well_log", calculated: "calculated", index: "user_entry" };
const UNIT_OF: Record<string, Unit> = { "g/cm3": "g/cm3", "g/cc": "g/cm3", "g/c3": "g/cm3", "gm/cc": "g/cm3", "gr/cc": "g/cm3", "ohm-m": "ohm-m", ohmm: "ohm-m", "ohm.m": "ohm-m", ohm: "ohm-m", dimensionless: "dimensionless", fraction: "fraction", "v/v": "fraction", "%": "percent", percent: "percent", pu: "percent", gapi: "dimensionless", api: "dimensionless" };
const canon = (u: string | undefined) => (u ? UNIT_OF[normUnit(u)] ?? UNIT_OF[u.trim().toLowerCase()] : undefined);

let cache: { logs: { id: string; up: UploadedLog; las: LasFile; norm: NormalizedLog }[] } | null = null;
async function logsOf(ctx: ToolContext) {
  if (!ctx.adapters.uploadedLogs) return [];
  if (!cache) {
    const ups = await ctx.adapters.uploadedLogs();
    cache = { logs: ups.map(up => { const las = parseLas(up.text); return { id: up.sha256.slice(0, 12), up, las, norm: normalizeLog(las) }; }) };
  }
  return cache.logs;
}
export const _resetLogCache = () => { cache = null; };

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
  const source: SourceRef = { kind: SOURCE_KIND[e.kind], citation: `${e.source.label} [${e.id}]`, locator: `${e.source.locator ? `${e.source.locator}; ` : ""}${ref.path}` };
  return { input: { value: v, unit: u, source }, e };
}

const pct = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : null; };
const r3 = (v: number | null) => (v === null ? null : Math.round(v * 1000) / 1000);

const listUploadedLogs: ToolDef = {
  spec: { name: "list_uploaded_logs", description: "List the digital well logs (LAS files) the requester attached to this investigation: well identity from the header, depth range and step, the curves recognised by role (bulk density, neutron, sonic, deep resistivity, gamma ray, caliper) with their units, the logging company's parameter section (e.g. mud and formation-water resistivity, bottom-hole temperature, matrix density), and any reading problems. Returns nothing when no logs were attached.", parameters: obj({}) },
  async run(_i: Record<string, never>, ctx) {
    const logs = await logsOf(ctx);
    if (!logs.length) return { content: json({ logs: [], note: "No digital logs were attached to this investigation. Log-based porosity, saturation and net pay need one; the scanned USGS logs are images and are not read as curves." }), evidence: [] };
    const out = logs.map(({ id, up, las, norm }) => {
      const params: Record<string, { value: number; unit: string; description: string }> = {}, units: Record<string, string> = { "depth.startFt": "ft", "depth.stopFt": "ft", "depth.stepFt": "ft", samples: "count" };
      for (const [k, p] of Object.entries(las.parameters)) { const v = Number(p.value); if (Number.isFinite(v)) { params[k] = { value: v, unit: p.unit, description: p.description }; units[`parameters.${k}.value`] = p.unit || "dimensionless"; } }
      const d = norm.depthFt, step = d.length > 1 ? Math.abs(d[1] - d[0]) : null;
      const data = { id, file: up.name, sha256: up.sha256, bytes: up.bytes, version: las.version, well: { api10: las.api10, name: las.wellName, logDate: las.date, company: las.well.COMP?.value ?? null, serviceCompany: las.well.SRVC?.value ?? null },
        depth: { unit: las.depthUnit, startFt: d.length ? Math.round(Math.min(d[0], d.at(-1)!) * 10) / 10 : null, stopFt: d.length ? Math.round(Math.max(d[0], d.at(-1)!) * 10) / 10 : null, stepFt: step ? Math.round(step * 1000) / 1000 : null },
        samples: d.length, curves: norm.mapping.map(m => ({ role: m.role, label: ROLE_LABEL[m.role], mnemonic: m.mnemonic, unit: m.unit })), unavailable: norm.unavailable, neutronMatrix: norm.neutronMatrix,
        parameters: params, errors: las.errors, warnings: las.warnings };
      const e = ctx.ledger.addEvidence({ tool: "list_uploaded_logs", kind: "measurement", units, summary: `Digital log ${up.name}${las.api10 ? ` (API ${las.api10})` : ""}: ${norm.mapping.map(m => m.mnemonic).join(", ") || "no recognised curves"}`,
        source: { label: `Digital log file ${up.name} attached by the requester${data.well.serviceCompany ? `, run by ${data.well.serviceCompany}` : ""}${las.date ? `, ${las.date}` : ""}`, sha256: up.sha256 }, scope: { level: "well", subject: las.api10 ?? up.name }, data });
      return { evidence: e.id, ...data };
    });
    return { content: json({ logs: out, note: "Parameters from a log's own header are the logging company's values; say so when you use them. Use evaluate_log_interval for porosity, saturation and net pay." }), evidence: out.map(o => o.evidence) };
  },
};

const ref = (d: string) => obj({ evidence: str(`${d}: evidence id, or empty if not available`), path: str("Field path in that evidence holding the value, or empty") });
type Ref = { evidence: string; path: string };

const evaluateLogInterval: ToolDef = {
  spec: { name: "evaluate_log_interval", description: "Evaluate a depth interval of an attached digital log with MineralFlow's petrophysics engine, sample by sample: density porosity from bulk density (needs matrix and fluid density), water saturation by Archie (needs deep resistivity plus a, m, n and Rw), a linear gamma-ray shale index (needs clean and shale gamma-ray values), and net pay from the cutoffs you supply. Every parameter is an evidence id and field path (a published calibration, the log header, or a calculation); leave a parameter's evidence empty if you have none and the step that needs it is skipped with the reason. Samples with no bulk density, or a density correction beyond ±0.15 g/cm3 (bad hole), are excluded and counted. Results are log-derived estimates for this well, not core measurements.",
    parameters: obj({ log_id: str("Log id from list_uploaded_logs"), top_ft: num("Top of the interval, ft (log depth)"), base_ft: num("Base of the interval, ft (log depth)"), formation: str("Formation name for the interval, as the evidence names it"),
      matrix_density: ref("Matrix density, g/cm3"), fluid_density: ref("Fluid (mud filtrate) density, g/cm3"),
      archie_a: ref("Archie tortuosity a"), archie_m: ref("Archie cementation exponent m"), archie_n: ref("Archie saturation exponent n"), rw: ref("Formation-water resistivity at formation temperature, ohm-m"),
      gr_clean: ref("Clean-rock gamma ray, API"), gr_shale: ref("Shale gamma ray, API"),
      porosity_cutoff: ref("Minimum porosity for pay, fraction"), sw_cutoff: ref("Maximum water saturation for pay, fraction"), vshale_cutoff: ref("Maximum shale index for pay, fraction") }) },
  async run(i: { log_id: string; top_ft: number; base_ft: number; formation: string; matrix_density: Ref; fluid_density: Ref; archie_a: Ref; archie_m: Ref; archie_n: Ref; rw: Ref; gr_clean: Ref; gr_shale: Ref; porosity_cutoff: Ref; sw_cutoff: Ref; vshale_cutoff: Ref }, ctx) {
    const logs = await logsOf(ctx);
    const L = logs.find(l => l.id === i.log_id);
    if (!L) return err(`No attached log has id ${i.log_id}. Call list_uploaded_logs.`);
    if (!(i.base_ft > i.top_ft)) return err("base_ft must be deeper than top_ft.");
    const logEv = [...ctx.ledger.evidence.values()].find(e => e.tool === "list_uploaded_logs" && (e.data as { id?: string }).id === L.id);
    if (!logEv) return err("Call list_uploaded_logs first, so the log itself is in the evidence.");
    const problems: string[] = [];
    const get = (name: string, r: Ref, want: Unit[]) => { const x = inputFrom(ctx, name, r, want); if (typeof x === "string") { problems.push(x); return null; } return x; };
    const ma = get("matrix density", i.matrix_density, ["g/cm3"]), fl = get("fluid density", i.fluid_density, ["g/cm3"]);
    const a = get("Archie a", i.archie_a, ["dimensionless"]), m = get("Archie m", i.archie_m, ["dimensionless"]), n = get("Archie n", i.archie_n, ["dimensionless"]), rw = get("Rw", i.rw, ["ohm-m"]);
    const grc = get("clean gamma ray", i.gr_clean, ["dimensionless"]), grs = get("shale gamma ray", i.gr_shale, ["dimensionless"]);
    const cPhi = get("porosity cutoff", i.porosity_cutoff, ["fraction", "percent"]), cSw = get("Sw cutoff", i.sw_cutoff, ["fraction", "percent"]), cVsh = get("shale-index cutoff", i.vshale_cutoff, ["fraction", "percent"]);
    if (problems.length) return err(`Parameters refused: ${problems.join("; ")}`);

    const { depthFt: D, curves: C } = L.norm;
    const idx = D.map((d, k) => k).filter(k => D[k] >= i.top_ft && D[k] <= i.base_ft);
    if (!idx.length) return err(`The log has no samples between ${i.top_ft} and ${i.base_ft} ft (it covers ${Math.min(...D)}–${Math.max(...D)} ft).`);
    if (!C.rhob) return err(`The log has no recognised bulk-density curve${L.norm.unavailable.find(u => u.role === "rhob") ? ` (${L.norm.unavailable.find(u => u.role === "rhob")!.reason})` : ""}; density porosity cannot be computed.`);
    const step = D.length > 1 ? Math.abs(D[1] - D[0]) : 0.5;
    const skipped = { noDensity: 0, badHole: 0 };
    const samples: { d: number; phi: number; sw: number | null; vsh: number | null; gr: number | null; rt: number | null; rhob: number }[] = [];
    const stops: string[] = [];
    const frac = (x: { input: Input } | null) => (x ? (x.input.unit === "percent" ? x.input.value / 100 : x.input.value) : null);
    for (const k of idx) {
      const rhob = C.rhob[k];
      if (!Number.isFinite(rhob)) { skipped.noDensity++; continue; }
      if (C.drho && Number.isFinite(C.drho[k]) && Math.abs(C.drho[k]) > 0.15) { skipped.badHole++; continue; }
      if (!ma || !fl) { stops.push("matrix and fluid density are needed for porosity"); break; }
      const bulk: Input = { value: rhob, unit: "g/cm3", source: { kind: "well_log", citation: `${L.up.name} [${logEv.id}]`, locator: `${C.rhob ? L.norm.mapping.find(x => x.role === "rhob")!.mnemonic : "RHOB"} at ${D[k]} ft` } };
      const p = densityPorosity({ matrixDensity: ma.input, bulkDensity: bulk, fluidDensity: fl.input });
      if (p.status !== "calculated") { stops.push(`at ${D[k]} ft: ${p.reason}`); continue; }
      const phi = p.value, gr = C.gr && Number.isFinite(C.gr[k]) ? C.gr[k] : null, rt = C.rt && Number.isFinite(C.rt[k]) ? C.rt[k] : null;
      let sw: number | null = null;
      if (a && m && n && rw && rt !== null && phi > 0.005) {
        const s = archieSaturation({ a: a.input, m: m.input, n: n.input, rw: rw.input, rt: { value: rt, unit: "ohm-m", source: { kind: "well_log", citation: `${L.up.name} [${logEv.id}]`, locator: `deep resistivity at ${D[k]} ft` } }, porosity: { value: phi, unit: "fraction", source: { kind: "calculated", citation: "density porosity" } } });
        if (s.status === "calculated") sw = s.value.sw;
      }
      const gc = frac(grc), gs = frac(grs);
      const vsh = gr !== null && gc !== null && gs !== null && gs > gc ? Math.max(0, Math.min(1, (gr - gc) / (gs - gc))) : null;
      samples.push({ d: D[k], phi, sw, vsh, gr, rt, rhob });
    }
    if (!samples.length) return err(`No sample in the interval could be evaluated: ${[...new Set(stops)].slice(0, 3).join("; ") || `${skipped.noDensity} without density, ${skipped.badHole} with bad hole`}`);
    const phis = samples.map(s => s.phi), sws = samples.map(s => s.sw).filter((x): x is number => x !== null);
    // Net pay from the engine, with one interval per sample step.
    const cut = (x: { input: Input; e: EvidenceItem } | null, basis: string): Cutoff | undefined => (x ? { value: frac(x)!, source: x.input.source, basis } : undefined);
    const cutoffs = { porosityMin: cut(cPhi, "porosity cutoff"), swMax: cut(cSw, "water-saturation cutoff"), vshaleMax: cut(cVsh, "shale-index cutoff") };
    const anyCutoff = Object.values(cutoffs).some(Boolean);
    const intervals: PayInterval[] = samples.map(s => ({ topFt: s.d - step / 2, baseFt: s.d + step / 2, porosity: s.phi, ...(s.sw !== null ? { sw: s.sw } : {}), ...(s.vsh !== null ? { vshale: s.vsh } : {}), source: { kind: "well_log", citation: `${L.up.name} [${logEv.id}]`, locator: `${s.d} ft` } }));
    const np = anyCutoff ? netPay(intervals, cutoffs) : null;
    // Decimated curves for the report's log panel.
    const every = Math.max(1, Math.ceil(samples.length / 1200));
    const curve = samples.filter((_, k) => k % every === 0).map(s => ({ d: Math.round(s.d * 10) / 10, phi: r3(s.phi), sw: r3(s.sw), vsh: r3(s.vsh), gr: s.gr === null ? null : Math.round(s.gr * 10) / 10, rt: s.rt === null ? null : Math.round(s.rt * 100) / 100, rhob: r3(s.rhob) }));
    const flags = [
      ...(ma && ma.input.source.kind === "published_study" && ma.e.scope.level !== "well" ? [`Matrix density is a published value for ${ma.e.scope.subject}, not a measurement of this well's rock.`] : []),
      ...(ma && ma.input.source.kind !== "core_analysis" ? ["Log porosity is not calibrated to core for this well; anhydrite, gypsum, gas or bad hole bias density porosity."] : []),
      ...(sws.length ? ["Saturation is as of the log run, not necessarily the original saturation."] : a && m && n && rw ? ["No deep-resistivity values in the interval; saturation not computed."] : ["Archie parameters were not all supplied; saturation not computed."]),
      ...(samples.some(s => s.vsh !== null) ? ["The shale index is a linear gamma-ray index with the supplied baselines; it is not a shale volume model."] : []),
    ];
    const data = { log: { id: L.id, file: L.up.name, api10: L.las.api10 }, interval: { formation: i.formation, topFt: i.top_ft, baseFt: i.base_ft, grossFt: Math.round((i.base_ft - i.top_ft) * 10) / 10 },
      samples: { evaluated: samples.length, stepFt: step, withoutDensity: skipped.noDensity, badHole: skipped.badHole, withSaturation: sws.length },
      porosity: { mean: r3(phis.reduce((s, x) => s + x, 0) / phis.length), p10: r3(pct(phis, 0.1)), p50: r3(pct(phis, 0.5)), p90: r3(pct(phis, 0.9)) },
      waterSaturation: sws.length ? { mean: r3(sws.reduce((s, x) => s + x, 0) / sws.length), p10: r3(pct(sws, 0.1)), p50: r3(pct(sws, 0.5)), p90: r3(pct(sws, 0.9)) } : null,
      netPay: np ? (np.status === "calculated" ? { netFt: Math.round(np.value.netFt * 10) / 10, grossEvaluatedFt: Math.round(np.value.grossFt * 10) / 10, netToGross: r3(np.value.netToGross), netPorosity: r3(np.value.netPorosity), netSw: r3(np.value.netSw), method: np.method } : { stopped: np.reason }) : null,
      equations: { porosity: "φD = (ρma − ρb) / (ρma − ρf)", saturation: "Sw = (a·Rw / (φ^m·Rt))^(1/n)", shaleIndex: "IGR = (GR − GRclean) / (GRshale − GRclean)" },
      parameters: Object.fromEntries(Object.entries({ matrixDensity: ma, fluidDensity: fl, a, m, n, rw, grClean: grc, grShale: grs, porosityCutoff: cPhi, swCutoff: cSw, vshaleCutoff: cVsh }).filter(([, v]) => v).map(([k, v]) => [k, { value: v!.input.value, unit: v!.input.unit, source: v!.input.source.citation }])),
      flags, curve };
    const units = { "interval.topFt": "ft", "interval.baseFt": "ft", "interval.grossFt": "ft", "samples.evaluated": "count", "samples.stepFt": "ft", "porosity.mean": "fraction", "porosity.p10": "fraction", "porosity.p50": "fraction", "porosity.p90": "fraction",
      "waterSaturation.mean": "fraction", "waterSaturation.p10": "fraction", "waterSaturation.p50": "fraction", "waterSaturation.p90": "fraction", "netPay.netFt": "ft", "netPay.grossEvaluatedFt": "ft", "netPay.netToGross": "fraction", "netPay.netPorosity": "fraction", "netPay.netSw": "fraction" };
    const derivedFrom = [logEv.id, ...[ma, fl, a, m, n, rw, grc, grs, cPhi, cSw, cVsh].filter(Boolean).map(x => x!.e.id)];
    const e = ctx.ledger.addEvidence({ tool: "evaluate_log_interval", kind: "calculated", units, summary: `${i.formation} ${i.top_ft}–${i.base_ft} ft on ${L.up.name}: porosity mean ${data.porosity.mean}${data.waterSaturation ? `, Sw mean ${data.waterSaturation.mean}` : ""}${data.netPay && "netFt" in data.netPay ? `, net pay ${data.netPay.netFt} ft` : ""}`,
      source: { label: "MineralFlow petrophysics engine on an attached digital log", sha256: createHash("sha256").update(JSON.stringify([L.up.sha256, i])).digest("hex") }, scope: { level: "well", subject: L.las.api10 ?? L.up.name }, data, derivedFrom });
    const { curve: _c, ...brief } = data;
    return { content: json({ evidence: e.id, ...brief, stoppedSamples: [...new Set(stops)].slice(0, 3) }), evidence: [e.id] };
  },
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

export const PETRO_TOOLS: readonly ToolDef[] = [listUploadedLogs, evaluateLogInterval, co2ScreeningTool];
