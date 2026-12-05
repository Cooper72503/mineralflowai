/**
 * What MineralFlow holds for one county, formation by formation: filed tops, TRRC-listed well logs over each
 * formation's filed top, completions and field production, and public core. Read-only on the bulk store.
 *
 *   npx tsx scripts/county-coverage.ts 151 [bulk-store-dir] --json out.json --md out.md \
 *     [--log-manifest logs.csv] [--wells-manifest wells.csv]
 *
 * --log-manifest: every log on TRRC's Well Log Lists for the county, in the Energy-Depot request manifest format.
 * --wells-manifest: every wellbore in the county with its completion date, filed tops, listed logs and the era
 *   that says where its logs would be held (for a Central Records request).
 *
 * Output: aggregates, TRRC field names and API numbers only (no lease, operator or survey names).
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import type { StoredCompletion } from "../lib/geology/bulk/store";
import type { BulkWellbore } from "../lib/geology/bulk/full-wellbore";
import { normaliseFormation } from "../lib/geology/formations";
import { fieldFormation } from "../lib/intelligence/formation/profile";
import { parseFieldName } from "../lib/geology/san-andres-roz";
import coreIndex from "../lib/intelligence/formation/data/cores-usgs-crc-texas.json";
import { COUNTY_DISTRICTS } from "../lib/trrc/county-districts";
import { regionalGeologyAt } from "../lib/geology/regional/query";
import { measuredError } from "../lib/geology/regional/measured-error";

const args = process.argv.slice(2);
const flag = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const pos = args.filter((a, k) => !a.startsWith("--") && !["--json", "--md", "--log-manifest", "--wells-manifest"].includes(args[k - 1] ?? ""));
const county = pos[0] ?? "151", dir = pos[1] ?? path.join(os.homedir(), "Mineral-ai-worktrees/bulk-store");
const countyName = COUNTY_DISTRICTS[county]?.county ?? county;
const lines = <T>(p: string): T[] => (existsSync(p) ? gunzipSync(readFileSync(p)).toString("utf8").split("\n").filter(Boolean).map(l => JSON.parse(l) as T) : []);
const json = <T>(p: string): T => JSON.parse(gunzipSync(readFileSync(p)).toString("utf8")) as T;

interface LogRow { id: string; api10: string; format: string; families: string[]; topFt: number | null; bottomFt: number | null; imageMb: number | null; logDate: string | null; fieldName: string | null; typeLabel: string | null; listing?: { month: string }; listedIn: string[] }
const comps = lines<StoredCompletion>(path.join(dir, "completions", `${county}.ndjson.gz`));
const wbs = lines<BulkWellbore>(path.join(dir, "wellbore", `${county}.ndjson.gz`));
const logs = lines<LogRow>(path.join(dir, "welllogs/by-county", `${county}.ndjson.gz`));
const fieldIdx = json<Record<string, { name: string; district: string; counties: Record<string, number> }>>(path.join(dir, "index/fields.json.gz"));
const prod = json<{ fieldNo: string; fieldName: string; discoveryDate: string | null; depthFt: number | null; cumulativeOilBbl: number | null; annual: { year: number; oilBbl: number; gasMcf: number; wells: number }[]; county: string | null; multiCounty: boolean; totalWells: number | null; producingWells: number | null }[]>(path.join(dir, "fields/production.json.gz"));

const q = (a: number[], p: number) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1))] : null; };
const OPEN_HOLE = new Set(["resistivity", "neutron", "density", "sonic", "gamma_ray", "sp", "pe"]);

// ── filed tops per well and canonical formation (shallowest) ─────────────
const tops = new Map<string, Map<string, number>>(); // api10 → formation → depth
const otherTops = new Map<string, Map<string, number>>(); // api10 → filed unit the nomenclature does not recognise → depth
const unmatched = new Map<string, number>();
const addTop = (api: string, name: string, d: number | null | undefined) => {
  if (!name?.trim() || typeof d !== "number" || d <= 0) return;
  const n = normaliseFormation(name);
  if (n.boundary === "base") return;
  if (!n.canonical) {
    const k = name.trim().toUpperCase(); unmatched.set(k, (unmatched.get(k) ?? 0) + 1);
    const u = n.name.replace(/^T\//, "").trim(); if (!u) return;
    const m = otherTops.get(api) ?? new Map<string, number>(); const cur = m.get(u); if (cur === undefined || d < cur) m.set(u, d); otherTops.set(api, m);
    return;
  }
  const m = tops.get(api) ?? new Map<string, number>(); const cur = m.get(n.canonical);
  if (cur === undefined || d < cur) m.set(n.canonical, d);
  tops.set(api, m);
};
for (const c of comps) for (const f of c.formations ?? []) addTop(c.api10, f.name, f.tvdFt);
for (const w of wbs) for (const s of w.completions ?? []) for (const f of s.formations ?? []) addTop(w.api10, f.name, f.depthFt);

// ── logs per well ────────────────────────────────────────────────────────
const logsBy = new Map<string, LogRow[]>();
for (const l of logs) { const a = logsBy.get(l.api10) ?? []; a.push(l); logsBy.set(l.api10, a); }

// ── completions: wells completed per formation (field name of the completion) ──
const completedIn = new Map<string, Set<string>>(), completedField = new Map<string, Set<string>>();
const addCompletion = (api: string, fieldName: string | null | undefined) => {
  if (!fieldName) return;
  const f = fieldFormation(fieldName) ?? "(field name names no unit)";
  (completedIn.get(f) ?? completedIn.set(f, new Set()).get(f)!).add(api);
  (completedField.get(fieldName) ?? completedField.set(fieldName, new Set()).get(fieldName)!).add(api);
};
for (const c of comps) if ((c.perforations ?? []).length) addCompletion(c.api10, c.fieldName);
for (const w of wbs) for (const s of w.completions ?? []) if ((s.perforations ?? []).length) addCompletion(w.api10, s.fieldNo ? fieldIdx[s.fieldNo]?.name : null);

// ── formation table ──────────────────────────────────────────────────────
const tableOf = (src: Map<string, Map<string, number>>) => { const out = new Map<string, { wells: string[]; depths: number[] }>(); for (const [api, m] of src) for (const [f, d] of m) { const e = out.get(f) ?? { wells: [], depths: [] }; e.wells.push(api); e.depths.push(d); out.set(f, e); } return out; };
const formations = tableOf(tops), others = tableOf(otherTops);
const crc = (coreIndex as { rows: { library: string; api10: string | null; county: string | null; formationFiled: string | null; canonical: string | null; age: string | null; topFt: number | null; baseFt: number | null; type: string | null; photos: boolean; thinSections: boolean; analysis: boolean }[] }).rows.filter(r => r.county === countyName.toUpperCase() || r.api10?.slice(2, 5) === county);
const rowsOf = (src: Map<string, { wells: string[]; depths: number[] }>) => [...src.entries()].map(([f, e]) => {
  let any = 0, las = 0, openHole = 0;
  for (const [i, api] of e.wells.entries()) {
    const over = (logsBy.get(api) ?? []).filter(l => l.topFt !== null && l.bottomFt !== null && l.topFt <= e.depths[i] && l.bottomFt >= e.depths[i]);
    if (over.length) any++;
    if (over.some(l => l.format === "las")) las++;
    if (over.some(l => l.families.some(x => OPEN_HOLE.has(x)))) openHole++;
  }
  return { formation: f, wellsWithFiledTop: e.wells.length, depthP10: q(e.depths, 0.1), depthP50: q(e.depths, 0.5), depthP90: q(e.depths, 0.9), wellsWithListedLogOverTop: any, ofWhichOpenHoleFamily: openHole, ofWhichLas: las,
    wellsCompleted: completedIn.get(f)?.size ?? 0, publicCores: crc.filter(c => c.canonical === f || (c.formationFiled ?? "").toUpperCase() === f).length };
}).sort((a, b) => (a.depthP50 ?? 0) - (b.depthP50 ?? 0));
const fTable = rowsOf(formations), oTable = rowsOf(others).filter(r => r.wellsWithFiledTop >= 10);
const completedOnly = [...completedIn.entries()].filter(([f]) => !formations.has(f)).map(([f, s]) => ({ formation: f, wellsCompleted: s.size }));

// ── fields and production (olf334, oil, 2025) ────────────────────────────
// A field is the county's own when the field list (fldtpe) gives this county and not "multi-county", or the oil annual
// report does; otherwise its production is the field's total over several counties and is not this county's.
const fldtpe = json<{ district: string; number: string; county: string; multiCounty: boolean; classification: string; name: string }[]>(path.join(dir, "fields/fields.json.gz"));
const ft = new Map(fldtpe.map(f => [f.number, f]));
const prodBy = new Map(prod.map(p => [p.fieldNo, p]));
// The unit a field name gives, read more loosely than fieldFormation: the nomenclature's canonical unit at any match
// class (fieldFormation rejects interpretive matches such as "UPPER CANYON"), else the reservoir text without depths.
const namedUnitOf = (name: string) => {
  const r = parseFieldName(name).reservoir?.replace(/[\d,.]+\s*(FT\.?)?/g, " ").replace(/\s+/g, " ").trim() || null;
  if (!r) return null;
  return normaliseFormation(r).canonical ?? r.toUpperCase();
};
const fieldNos = new Set([...fldtpe.filter(f => f.county === county).map(f => f.number), ...prod.filter(p => (p.county ?? "").toUpperCase() === countyName.toUpperCase()).map(p => p.fieldNo), ...Object.entries(fieldIdx).filter(([, v]) => v.counties[county]).map(([k]) => k)]);
const fieldRows = [...fieldNos].map(no => {
  const f = ft.get(no), p = prodBy.get(no), ix = fieldIdx[no], y = p?.annual.find(a => a.year === 2025), name = f?.name ?? p?.fieldName ?? ix?.name ?? no;
  const own = (!!f && f.county === county && !f.multiCounty) || (!!p && (p.county ?? "").toUpperCase() === countyName.toUpperCase() && !p.multiCounty);
  return { fieldNo: no, field: name, classification: f?.classification ?? null, formation: fieldFormation(name), namedUnit: namedUnitOf(name), countyOwn: own, wellsHereInIndex: ix?.counties[county] ?? 0, otherCountiesInIndex: ix ? Object.keys(ix.counties).filter(c => c !== county).length : 0,
    inOilAnnualReport: !!p, discovery: p?.discoveryDate ?? null, depthFt: p?.depthFt ?? null, oil2025Bbl: y?.oilBbl ?? null, cumulativeOilBbl: p?.cumulativeOilBbl ?? null, producingWells: p?.producingWells ?? null };
}).sort((a, b) => Number(b.countyOwn) - Number(a.countyOwn) || (b.oil2025Bbl ?? -1) - (a.oil2025Bbl ?? -1) || b.wellsHereInIndex - a.wellsHereInIndex);
const byFormationProd = new Map<string, { fields: number; inReport: number; withOil2025: number; oil2025: number; cum: number }>();
for (const r of fieldRows.filter(x => x.countyOwn)) { const k = r.formation ?? "(field name names no unit)"; const e = byFormationProd.get(k) ?? { fields: 0, inReport: 0, withOil2025: 0, oil2025: 0, cum: 0 }; e.fields++; if (r.inOilAnnualReport) e.inReport++; if (r.oil2025Bbl) { e.withOil2025++; e.oil2025 += r.oil2025Bbl; } e.cum += r.cumulativeOilBbl ?? 0; byFormationProd.set(k, e); }
const byNamedUnit = new Map<string, { fields: number; inReport: number; withOil2025: number; oil2025: number; cum: number }>();
for (const r of fieldRows.filter(x => x.countyOwn)) { const k = r.namedUnit ?? "(field name names no unit)"; const e = byNamedUnit.get(k) ?? { fields: 0, inReport: 0, withOil2025: 0, oil2025: 0, cum: 0 }; e.fields++; if (r.inOilAnnualReport) e.inReport++; if (r.oil2025Bbl) { e.withOil2025++; e.oil2025 += r.oil2025Bbl; } e.cum += r.cumulativeOilBbl ?? 0; byNamedUnit.set(k, e); }

// ── logs overall ─────────────────────────────────────────────────────────
const fam = new Map<string, Set<string>>();
for (const l of logs) for (const f of l.families) (fam.get(f) ?? fam.set(f, new Set()).get(f)!).add(l.api10);
const wellsAll = new Set([...wbs.map(w => w.api10), ...comps.map(c => c.api10)]);
const logWells = new Set(logs.map(l => l.api10));
// ── regional map coverage at each located well (published contour maps) ──
const locs = lines<{ api10: string; lat: number; lng: number }>(path.join(dir, "locations", `${county}.ndjson.gz`));
const regional = { locatedWells: locs.length, inPermianBasinExtent: 0, bySubBasin: {} as Record<string, number>, byFormation: {} as Record<string, { layer: string; interpolated: number; extrapolated: number; measuredError: { interpolated: unknown; extrapolated: unknown } }> };
for (const l of locs) {
  const g = regionalGeologyAt(l.lat, l.lng, null);
  if (g.setting.inPermianBasin) regional.inPermianBasinExtent++;
  const sb = g.setting.subBasin ?? "none"; regional.bySubBasin[sb] = (regional.bySubBasin[sb] ?? 0) + 1;
  for (const f of g.formations) {
    if (!f.top || (f.top.status !== "interpolated" && f.top.status !== "extrapolated")) continue;
    const e = regional.byFormation[f.formation] ??= { layer: f.top.layer, interpolated: 0, extrapolated: 0, measuredError: { interpolated: measuredError(f.top.layer, { county, status: "interpolated" }), extrapolated: measuredError(f.top.layer, { county, status: "extrapolated" }) } };
    e[f.top.status]++;
  }
}
const out = {
  county, countyName, builtFrom: dir,
  wells: { fullWellbore: wbs.length, packets: comps.length, packetWells: new Set(comps.map(c => c.api10)).size, any: wellsAll.size, withFiledTop: tops.size, withAnyFormationRecord: wbs.filter(w => (w.completions ?? []).some(s => (s.formations ?? []).length)).length, plugged: wbs.filter(w => w.plugged).length,
    completionYears: Object.fromEntries(Object.entries(wbs.reduce((m, w) => { const y = (w.originalCompletionDate ?? w.completions?.[0]?.date ?? "").slice(0, 3); const k = y ? `${y}0s` : "unknown"; m[k] = (m[k] ?? 0) + 1; return m; }, {} as Record<string, number>)).sort()) },
  logs: { records: logs.length, wells: logWells.size, wellsInStore: [...logWells].filter(a => wellsAll.has(a)).length, las: logs.filter(l => l.format === "las").length, lasWells: new Set(logs.filter(l => l.format === "las").map(l => l.api10)).size, tiff: logs.filter(l => l.format === "tiff").length, tiffMb: Math.round(logs.filter(l => l.format === "tiff").reduce((s, l) => s + (l.imageMb ?? 0), 0)), lasMb: Math.round(logs.filter(l => l.format === "las").reduce((s, l) => s + (l.imageMb ?? 0), 0) * 10) / 10,
    families: Object.fromEntries([...fam].map(([k, v]) => [k, v.size]).sort((a, b) => (b[1] as number) - (a[1] as number))), wellsWithFiledTopAndLog: [...tops.keys()].filter(a => logWells.has(a)).length },
  formations: fTable, unrecognisedUnits: oTable, completedOnly, unmatchedNames: [...unmatched].sort((a, b) => b[1] - a[1]).slice(0, 30),
  fields: { count: fieldRows.length, countyOwn: fieldRows.filter(r => r.countyOwn).length, ownInOilAnnualReport: fieldRows.filter(r => r.countyOwn && r.inOilAnnualReport).length, ownWithOil2025: fieldRows.filter(r => r.countyOwn && (r.oil2025Bbl ?? 0) > 0).length, ownOil2025Bbl: fieldRows.filter(r => r.countyOwn).reduce((s, r) => s + (r.oil2025Bbl ?? 0), 0),
    ownGasOnly: fieldRows.filter(r => r.countyOwn && !r.inOilAnnualReport).length, classifications: fieldRows.filter(r => r.countyOwn).reduce((m, r) => { const k = r.classification ?? "?"; m[k] = (m[k] ?? 0) + 1; return m; }, {} as Record<string, number>),
    rows: fieldRows, byFormation: Object.fromEntries([...byFormationProd].sort((a, b) => b[1].oil2025 - a[1].oil2025)), byNamedUnit: Object.fromEntries([...byNamedUnit].sort((a, b) => b[1].cum - a[1].cum)) },
  completedFields: [...completedField].map(([f, s]) => ({ field: f, wells: s.size })).sort((a, b) => b.wells - a.wells).slice(0, 30),
  regional,
  publicCores: crc.map(c => ({ library: c.library, api10: c.api10, formationFiled: c.formationFiled, age: c.age, topFt: c.topFt, baseFt: c.baseFt, type: c.type, photos: c.photos, thinSections: c.thinSections, analysis: c.analysis })),
};
const jp = flag("--json"); if (jp) writeFileSync(jp, JSON.stringify(out, null, 1));
const mp = flag("--md");
if (mp) {
  const md: string[] = [];
  md.push("| Formation (canonical) | Wells with a filed top | Filed depth P10 / P50 / P90 ft | Wells with a TRRC-listed log over the top | of which open-hole family | of which LAS | Wells completed (by field name) | Public cores |", "| --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const r of fTable) md.push(`| ${r.formation} | ${r.wellsWithFiledTop} | ${r.depthP10} / ${r.depthP50} / ${r.depthP90} | ${r.wellsWithListedLogOverTop} | ${r.ofWhichOpenHoleFamily} | ${r.ofWhichLas} | ${r.wellsCompleted} | ${r.publicCores} |`);
  md.push("", "Filed under names the nomenclature does not recognise (10 or more wells):", "", "| Filed unit | Wells with a filed top | Filed depth P10 / P50 / P90 ft | Wells with a TRRC-listed log over the top | of which open-hole family | of which LAS | Public cores |", "| --- | --- | --- | --- | --- | --- | --- |");
  for (const r of oTable) md.push(`| ${r.formation} | ${r.wellsWithFiledTop} | ${r.depthP10} / ${r.depthP50} / ${r.depthP90} | ${r.wellsWithListedLogOverTop} | ${r.ofWhichOpenHoleFamily} | ${r.ofWhichLas} | ${r.publicCores} |`);
  md.push("", "Completed in formations with no filed top in the county: " + (completedOnly.map(x => `${x.formation} ${x.wellsCompleted}`).join("; ") || "none"), "");
  md.push("County's own fields (single-county), by the formation the field name gives:", "", "| Formation named by the field | Fields | In the 2025 oil annual report | With 2025 oil | 2025 oil bbl | Cumulative oil bbl |", "| --- | --- | --- | --- | --- | --- |");
  for (const [k, v] of byFormationProd) md.push(`| ${k} | ${v.fields} | ${v.inReport} | ${v.withOil2025} | ${v.oil2025.toLocaleString("en-US")} | ${v.cum.toLocaleString("en-US")} |`);
  md.push("", "The same fields by the unit the field name gives, read loosely (any nomenclature match, else the name's reservoir text):", "", "| Unit named by the field | Fields | In the 2025 oil annual report | With 2025 oil | 2025 oil bbl | Cumulative oil bbl |", "| --- | --- | --- | --- | --- | --- |");
  for (const [k, v] of [...byNamedUnit].sort((a, b) => b[1].cum - a[1].cum)) md.push(`| ${k} | ${v.fields} | ${v.inReport} | ${v.withOil2025} | ${v.oil2025.toLocaleString("en-US")} | ${v.cum.toLocaleString("en-US")} |`);
  md.push("", "| Field (TRRC) | Number | Class | County's own | Wells here (index) | Discovery | Depth ft | 2025 oil bbl (field total) | Cumulative oil bbl (field total) | Producing wells |", "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const r of fieldRows.filter(x => x.inOilAnnualReport || x.wellsHereInIndex)) md.push(`| ${r.field} | ${r.fieldNo} | ${r.classification ?? ""} | ${r.countyOwn ? "yes" : "no (multi-county)"} | ${r.wellsHereInIndex} | ${r.discovery ?? ""} | ${r.depthFt ?? ""} | ${r.oil2025Bbl?.toLocaleString("en-US") ?? "not in olf334"} | ${r.cumulativeOilBbl?.toLocaleString("en-US") ?? ""} | ${r.producingWells ?? ""} |`);
  md.push("", `Regional contour maps at the county's ${regional.locatedWells} located wells (${regional.inPermianBasinExtent} inside the Permian Basin framework extent):`, "", "| Formation | Layer | Interpolated | Extrapolated | Measured error (interpolated reading): area, n, P50 / P90 ft, median bias ft |", "| --- | --- | --- | --- | --- |");
  for (const [f, v] of Object.entries(regional.byFormation)) { const m = v.measuredError.interpolated as { area: string; n: number; p50AbsFt: number; p90AbsFt: number; medianBiasFt: number } | null; md.push(`| ${f} | ${v.layer} | ${v.interpolated} | ${v.extrapolated} | ${m ? `${m.area}, n ${m.n}, ${m.p50AbsFt} / ${m.p90AbsFt}, ${m.medianBiasFt}` : "none"} |`); }
  writeFileSync(mp, md.join("\n") + "\n");
}
// ── request manifests: API numbers, dates, TRRC field names and filed units only ──
const csv = (rows: (string | number | null | undefined)[][]) => rows.map(r => r.map(v => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(",")).join("\n") + "\n";
const lmp = flag("--log-manifest");
if (lmp) writeFileSync(lmp, csv([["trrc_file", "api10", "county", "field_name", "log_date", "format", "type_label", "top_ft", "bottom_ft", "image_mb", "list_month"],
  ...[...logs].sort((a, b) => a.api10.localeCompare(b.api10) || (a.logDate ?? "").localeCompare(b.logDate ?? "") || a.id.localeCompare(b.id))
    .map(l => [l.id, l.api10, countyName.toUpperCase(), l.fieldName, l.logDate, l.format, l.typeLabel, l.topFt, l.bottomFt, l.imageMb, l.listing?.month ?? l.listedIn[0]])]));
/**
 * Where a well's logs would be held, by its completion date (TRRC "Oil and Gas Well Records" page and BEG Geophysical Log
 * Facility page, read 4 December 2026): TRRC has imaged logs since July 2004 and lists them monthly from July 2006; logs
 * from September 1985 are also on paper and microfiche at TRRC; Texas required a log for each new, deepened or plugged
 * well from 1985, and BEG's GLF holds the RRC log collection since then. Before 1985 that requirement did not apply.
 * A well with a listed log may still have older logs that are not listed.
 */
const eraOf = (date: string | null, listed: number) => {
  if (listed) return "listed";
  if (!date) return "date_unknown";
  const k = date.length === 4 ? `${date}-00` : date.slice(0, 7);
  return k >= "2006-07" ? "2006_on_not_listed" : k >= "2004-07" ? "2004_2006_imaged_not_listed" : k >= "1985-00" ? "1985_2004_paper_or_glf" : "before_1985";
};
const wmp = flag("--wells-manifest");
if (wmp) {
  const wbBy = new Map(wbs.map(w => [w.api10, w])), commonOther = new Set(oTable.map(r => r.formation));
  const compBy = new Map<string, StoredCompletion[]>(); for (const c of comps) (compBy.get(c.api10) ?? compBy.set(c.api10, []).get(c.api10)!).push(c);
  const rows = [...wellsAll].sort().map(api => {
    const w = wbBy.get(api), pk = compBy.get(api) ?? [];
    const date = w?.originalCompletionDate ?? (w?.completions ?? []).map(s => s.date).filter((d): d is string => !!d).sort()[0] ?? pk.map(c => c.completedOn ?? c.approvedOn).filter((d): d is string => !!d).sort()[0] ?? null;
    const listed = logsBy.get(api) ?? [];
    // Unrecognised units only where 10 or more wells file them: free text filed once can carry anything.
    const filed = [...(tops.get(api)?.keys() ?? [])], other = [...(otherTops.get(api)?.keys() ?? [])].filter(u => commonOther.has(u));
    return [api, county, date, w ? (w.plugged ? "y" : "n") : "", w?.totalDepthFt ?? null, filed.join(";"), other.join(";"), pk.length, listed.length, listed.filter(l => l.format === "las").length, eraOf(date, listed.length)];
  });
  writeFileSync(wmp, csv([["api10", "county_code", "completion_date", "plugged", "total_depth_ft", "filed_tops_canonical", "filed_tops_other_units", "completion_packets_2020_on", "logs_on_trrc_lists", "las_on_trrc_lists", "log_era"], ...rows]));
}
console.log(JSON.stringify({ wells: out.wells, logs: out.logs, fields: { count: out.fields.count, countyOwn: out.fields.countyOwn, ownInOilAnnualReport: out.fields.ownInOilAnnualReport, ownWithOil2025: out.fields.ownWithOil2025, ownOil2025Bbl: out.fields.ownOil2025Bbl, ownGasOnly: out.fields.ownGasOnly, classifications: out.fields.classifications }, formations: fTable.length, cores: out.publicCores }, null, 1));
