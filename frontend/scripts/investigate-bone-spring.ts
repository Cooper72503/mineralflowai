/**
 * What makes EIA's First/Second/Third Bone Spring structure layers sit shallower than filed tops.
 * Implements docs/validation/bone-spring-discrepancy-protocol-2026-12-03.md (registered before this script was written).
 *
 *   NODE_OPTIONS=--max-old-space-size=8192 npx tsx scripts/investigate-bone-spring.ts [bulk-store-dir] --json out.json --md tables.md
 *
 * Read-only on the store; no TRRC query app is contacted; no map or filing is corrected. Output: aggregates and listed outliers.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import type { StoredCompletion, StoreManifest, WellLocation } from "../lib/geology/bulk/store";
import type { BulkWellbore } from "../lib/geology/bulk/full-wellbore";
import { datumOf } from "../lib/geology/depth";
import { loadRegional, valueAt, gradientAt, KM_PER_DEG_LAT, kmPerDegLng, type IndexedLayer } from "../lib/geology/regional/layers";
import { matchFiledName } from "../lib/geology/regional/sources";
import { normaliseFormation } from "../lib/geology/formations";
import { bestLocation, datumClassOf, type DatumClass } from "../lib/intelligence/formation/picks";
import { blockOf } from "../lib/intelligence/formation/surface";
import { COUNTY_DISTRICTS } from "../lib/trrc/county-districts";

const args = process.argv.slice(2);
const flag = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const dir = args.find((a, k) => !a.startsWith("--") && !["--json", "--md"].includes(args[k - 1] ?? "")) ?? path.join(os.homedir(), "Mineral-ai-worktrees/bulk-store");
const manifest = JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf8")) as StoreManifest;
const regional = loadRegional();
if (!regional) throw Error("regional-layers.json.gz not found");
const L = (id: string) => { const l = regional.layers.find(x => x.meta.id === id); if (!l) throw Error(`no layer ${id}`); return l; };
const BS = [L("eia-delaware-firstbonespring-structure"), L("eia-delaware-secondbonespring-structure"), L("eia-delaware-thirdbonespring-structure")];
const ISO = [L("eia-delaware-firstbonespring-isopach"), L("eia-delaware-secondbonespring-isopach"), L("eia-delaware-thirdbonespring-isopach")];
const DWCA = L("eia-delaware-wolfcamp-a-structure"), DMG = L("eia-delaware-delaware-mountain-group-structure");
const NEXT = [BS[1], BS[2], DWCA];
const PUB = "2019-03-25";
const CONTROL_WELLS = [650, 720, 1050]; // EIA July 2019 report, pp. 20, 22, 24

// ── counties: as in the name survey (every layer of EIA's Bone Spring zip) ──
const bbox = regional.layers.filter(l => l.meta.zip.startsWith("BoneSping")).reduce((e, l) => [Math.min(e[0], l.meta.bbox[0]), Math.min(e[1], l.meta.bbox[1]), Math.max(e[2], l.meta.bbox[2]), Math.max(e[3], l.meta.bbox[3])], [Infinity, Infinity, -Infinity, -Infinity]);
const counties = Object.entries(manifest.counties).filter(([, c]) => c.extent && c.extent[0] <= bbox[2] && c.extent[2] >= bbox[0] && c.extent[1] <= bbox[3] && c.extent[3] >= bbox[1]).map(([k]) => k).sort();
// Reference layers (T3b) are scored on their 2 December set A population: every county within 0.2° of the layer.
const near = (l: IndexedLayer) => Object.entries(manifest.counties).filter(([, c]) => c.extent && c.extent[0] <= l.meta.bbox[2] + 0.2 && c.extent[2] >= l.meta.bbox[0] - 0.2 && c.extent[1] <= l.meta.bbox[3] + 0.2 && c.extent[3] >= l.meta.bbox[1] - 0.2).map(([k]) => k);
const refCounties = [...new Set([...near(DWCA), ...near(DMG)])].sort();

// ── name classes (protocol, "Name classes") ──────────────────────────────
export type Cls = "sand" | "carbonate" | "shale" | "mixed" | "unqualified" | "other";
const OTHER_UNITS = /\b(WOLFCAMP|DEAN|AVALON|CHERRY|BRUSHY|MORROW|PHANTOM)\b/;
const ORD: Record<number, Set<string>> = { 1: new Set(["1ST", "FIRST", "FRIST", "1"]), 2: new Set(["2ND", "SECOND", "SECONG", "2"]), 3: new Set(["3RD", "THIRD", "3"]) };
const SAND = new Set(["SAND", "SANDSTONE", "SD", "SS", "SN", "SNDST"]), CARB = new Set(["CARB", "CARBONATE", "LIME", "LIMESTONE", "LM", "LS", "DOLO", "DOLOMITE"]), SHALE = new Set(["SHALE", "SH"]);
const QUAL = new Set(["UPPER", "LOWER", "MIDDLE", "MID"]);
export function classify(raw: string): { cycle: 1 | 2 | 3 | null; cls: Cls | null; base: boolean; avalonBase: boolean; why?: string } {
  let n = raw.toUpperCase().replace(/[_\-/(),."']/g, " ").replace(/\s+/g, " ").trim();
  const avalonBase = /\bAVALON\b/.test(n) && /\b(BASE|LOWER|LWR)\b/.test(n);
  const sandCode = /\bBS[123]S\b/.test(n);
  n = n.replace(/\b([123])(BONE)\b/g, "$1 $2").replace(/\b(BSPG|BS)([123])(S?)\b/g, "$1 $2 $3").replace(/\b3 RD\b/g, "3RD").replace(/\s+/g, " ").trim();
  const t = n.split(" ");
  const base = t.some(x => x === "BASE" || x === "BASAL");
  if (!t.some(x => x === "BONE" || x === "BSPG" || x === "BS")) return { cycle: null, cls: null, base, avalonBase, why: "not Bone Spring" };
  if (OTHER_UNITS.test(n)) return { cycle: null, cls: null, base, avalonBase, why: "names another unit" };
  const cycles = ([1, 2, 3] as const).filter(k => t.some(x => ORD[k].has(x)));
  if (cycles.length !== 1) return { cycle: null, cls: null, base, avalonBase, why: cycles.length ? "several cycles" : "no cycle" };
  const lith = new Set<string>();
  for (const x of t) { if (SAND.has(x) || (sandCode && x === "S")) lith.add("sand"); if (CARB.has(x)) lith.add("carbonate"); if (SHALE.has(x)) lith.add("shale"); }
  const qualified = t.some(x => QUAL.has(x) || (/^[A-D]$/.test(x)));
  const cls: Cls = lith.size > 1 ? "mixed" : lith.size === 1 ? ([...lith][0] as Cls) : qualified ? "other" : "unqualified";
  return { cycle: cycles[0], cls, base, avalonBase };
}

// ── rows ─────────────────────────────────────────────────────────────────
interface Row { name: string; depthFt: number | null; mdFt: number | null; packetTvdFt: number | null; encountered: boolean | null; elevationFt: number | null; datum: DatumClass; datumCode: string; dataset: "completions" | "wellbore"; ref: string; date: string | null; approved: boolean }
function rowsOf(comps: StoredCompletion[], wb: BulkWellbore | null): Row[] {
  const out: Row[] = [];
  const pos = (v: number | null | undefined) => (typeof v === "number" && v > 0 ? v : null), elev = (v: number | null | undefined) => (typeof v === "number" && v !== 0 ? v : null);
  for (const c of comps) for (const f of c.formations ?? []) if (f.name?.trim()) {
    const d = datumOf(c.elevationDatum);
    out.push({ name: f.name.trim(), depthFt: pos(f.tvdFt), mdFt: pos(f.mdFt), packetTvdFt: pos(c.tvdFt), encountered: f.encountered, elevationFt: elev(c.elevationFt), datum: datumClassOf(d), datumCode: d, dataset: "completions", ref: `packet ${c.packetId}`, date: c.submittedOn ?? c.approvedOn ?? null, approved: c.status === "Approved" });
  }
  for (const f of wb?.completions ?? []) for (const x of f.formations ?? []) if (x.name?.trim()) {
    const d = f.elevationDatum ?? "unknown";
    out.push({ name: x.name.trim(), depthFt: pos(x.depthFt), mdFt: null, packetTvdFt: null, encountered: null, elevationFt: elev(f.elevationFt), datum: datumClassOf(d), datumCode: d, dataset: "wellbore", ref: `Full Wellbore filing ${f.filedOn ?? f.date ?? "?"}`, date: f.filedOn ?? f.date ?? null, approved: true });
  }
  return out;
}
const order = (a: Row, b: Row) => Number(b.elevationFt !== null) - Number(a.elevationFt !== null) || Number(b.dataset === "completions") - Number(a.dataset === "completions") || Number(b.approved) - Number(a.approved) || (b.date ?? "").localeCompare(a.date ?? "") || a.ref.localeCompare(b.ref);
/** One pick: the shallowest row per filing, then the reference filing (2 December R2 order). */
function pickOf(rows: Row[]): Row | null {
  const per = new Map<string, Row>();
  for (const r of rows) { const k = `${r.dataset}|${r.ref}`, cur = per.get(k); if (!cur || r.depthFt! < cur.depthFt!) per.set(k, r); }
  return [...per.values()].sort(order)[0] ?? null;
}

// ── statistics ───────────────────────────────────────────────────────────
const q = (a: number[], p: number) => a[Math.min(a.length - 1, Math.max(0, Math.ceil(p * a.length) - 1))];
const med = (xs: number[]) => (xs.length ? q([...xs].sort((a, b) => a - b), 0.5) : null);
interface Stats { n: number; medianBiasFt: number; meanBiasFt: number; p50AbsFt: number; p90AbsFt: number; dispersionP50Ft: number }
function stats(errors: number[]): Stats | null {
  if (!errors.length) return null;
  const s = [...errors].sort((a, b) => a - b), abs = errors.map(Math.abs).sort((a, b) => a - b), m = q(s, 0.5);
  const dev = errors.map(e => Math.abs(e - m)).sort((a, b) => a - b);
  return { n: errors.length, medianBiasFt: Math.round(m), meanBiasFt: Math.round(errors.reduce((a, b) => a + b, 0) / errors.length), p50AbsFt: Math.round(q(abs, 0.5)), p90AbsFt: Math.round(q(abs, 0.9)), dispersionP50Ft: Math.round(q(dev, 0.5)) };
}

// ── scoring ──────────────────────────────────────────────────────────────
type SetName = "A" | "all";
type Group = Cls | "sand+unqualified" | "avalonBase";
interface Rec { set: SetName; cycle: 1 | 2 | 3; group: Group; api10: string; county: string; lat: number; lng: number; errorFt: number; status: string; datum: DatumClass; datumCode: string; dataset: string; profile: string; mdCase: "md_gt_tvd" | "md_eq_tvd" | "md_lt_tvd" | "no_md" | "wellbore"; tvdBeyondTd: boolean; row: Row; mapFt: number }
const recs: Rec[] = [];
const excl: Record<string, number> = {};
const ex = (why: string) => { excl[why] = (excl[why] ?? 0) + 1; };
const thick: Record<number, { set: SetName; t: number }[]> = { 1: [], 2: [], 3: [] };
const inverted: Record<number, number> = { 1: 0, 2: 0, 3: 0 };
const nameCounts: Record<string, Record<string, number>> = {};
const refRecs: { layer: string; errorFt: number }[] = [];
const read = <T extends { api10: string }>(kind: string, c: string) => { const m = new Map<string, T[]>(), p = path.join(dir, kind, `${c}.ndjson.gz`); if (existsSync(p)) for (const l of gunzipSync(readFileSync(p)).toString("utf8").split("\n")) { if (!l) continue; const r = JSON.parse(l) as T; const a = m.get(r.api10); if (a) a.push(r); else m.set(r.api10, [r]); } return m; };

const bsCounties = new Set(counties);
for (const c of [...new Set([...counties, ...refCounties])].sort()) {
  process.stderr.write(`${c} `);
  const comps = read<StoredCompletion>("completions", c), wbs = read<BulkWellbore>("wellbore", c), locs = read<WellLocation>("locations", c);
  for (const api10 of new Set([...comps.keys(), ...wbs.keys()])) {
    const cs = comps.get(api10) ?? [], wb = wbs.get(api10)?.[0] ?? null;
    const rows = rowsOf(cs, wb);
    if (!rows.length) continue;
    const profile = cs.map(x => x.wellboreProfile).find(p => p && p !== "unknown") ?? "unknown";
    let loc: ReturnType<typeof bestLocation> | undefined;
    const where = () => (loc ??= bestLocation(locs.get(api10)?.[0] ?? null, wb, cs, manifest.datumShift));
    // Reference layers (T3b): Delaware Wolfcamp A and Delaware Mountain Group, set A, exact names, interpolated.
    for (const layer of [DWCA, DMG]) {
      const m = rows.filter(r => matchFiledName(r.name, layer.meta) === "exact" && r.depthFt !== null && r.encountered !== false && !/^\s*BASE\b/i.test(r.name) && normaliseFormation(r.name).boundary !== "base" && !!r.date && r.date > layer.meta.publishedOn);
      const p = pickOf(m);
      if (!p || p.elevationFt === null || !where()) continue;
      const v = valueAt(layer, loc!.lng, loc!.lat);
      if (v.value !== null && v.status === "interpolated") refRecs.push({ layer: layer.meta.id, errorFt: v.value - (p.elevationFt - p.depthFt!) });
    }
    if (!bsCounties.has(c)) continue;
    // Bone Spring rows by cycle and class.
    const classed: { r: Row; cycle: 1 | 2 | 3; group: Group }[] = [];
    for (const r of rows) {
      const k = classify(r.name);
      if (k.avalonBase) { if (r.depthFt !== null && r.encountered !== false) classed.push({ r, cycle: 1, group: "avalonBase" }); continue; }
      if (!k.cycle || !k.cls) continue;
      const key = `${k.cycle}|${k.cls}`; (nameCounts[key] ??= {})[r.name.toUpperCase()] = ((nameCounts[key] ??= {})[r.name.toUpperCase()] ?? 0) + 1;
      if (k.base) { ex("base pick"); continue; }
      if (r.depthFt === null) { ex("depth zero or missing"); continue; }
      if (r.encountered === false) { ex("marked not encountered"); continue; }
      classed.push({ r, cycle: k.cycle, group: k.cls });
      if (k.cls === "sand" || k.cls === "unqualified") classed.push({ r, cycle: k.cycle, group: "sand+unqualified" });
    }
    if (!classed.length) continue;
    for (const set of ["A", "all"] as SetName[]) {
      const inSet = classed.filter(x => set === "all" || (!!x.r.date && x.r.date > PUB));
      const keys = new Set(inSet.map(x => `${x.cycle}|${x.group}`));
      for (const key of keys) {
        const [cy, group] = key.split("|") as [string, Group];
        const cycle = Number(cy) as 1 | 2 | 3;
        const p = pickOf(inSet.filter(x => x.cycle === cycle && x.group === group).map(x => x.r));
        if (!p) continue;
        if (p.elevationFt === null) { ex(`${set}: no filed elevation`); continue; }
        if (!where()) { ex(`${set}: no location`); continue; }
        const v = valueAt(BS[cycle - 1], loc!.lng, loc!.lat);
        if (v.value === null) { ex(`${set}: outside the map`); continue; }
        const mdCase: Rec["mdCase"] = p.dataset === "wellbore" ? "wellbore" : p.mdFt === null ? "no_md" : p.mdFt > p.depthFt! + 10 ? "md_gt_tvd" : p.mdFt >= p.depthFt! - 10 ? "md_eq_tvd" : "md_lt_tvd";
        recs.push({ set, cycle, group, api10, county: c, lat: loc!.lat, lng: loc!.lng, errorFt: v.value - (p.elevationFt - p.depthFt!), status: v.status, datum: p.datum, datumCode: p.datumCode, dataset: p.dataset, profile, mdCase,
          tvdBeyondTd: p.packetTvdFt !== null && p.depthFt! > p.packetTvdFt + 10, row: p, mapFt: Math.round(v.value) });
      }
      // Within-well carbonate → sand thickness (T1): filings with both, reference filing by R2 order.
      for (const cycle of [1, 2, 3] as const) {
        const byFiling = new Map<string, { carb: Row | null; sand: Row | null }>();
        for (const x of inSet) if (x.cycle === cycle && (x.group === "carbonate" || x.group === "sand")) {
          const k = `${x.r.dataset}|${x.r.ref}`, e = byFiling.get(k) ?? { carb: null, sand: null };
          const slot = x.group === "carbonate" ? "carb" : "sand";
          if (!e[slot] || x.r.depthFt! < e[slot]!.depthFt!) e[slot] = x.r;
          byFiling.set(k, e);
        }
        const both = [...byFiling.values()].filter(e => e.carb && e.sand).sort((a, b) => order(a.carb!, b.carb!));
        if (!both.length) continue;
        const e = both[0];
        if (e.sand!.depthFt! > e.carb!.depthFt!) thick[cycle].push({ set, t: e.sand!.depthFt! - e.carb!.depthFt! }); else if (set === "all") inverted[cycle]++;
      }
    }
  }
}
process.stderr.write("\n");

// ── tests ────────────────────────────────────────────────────────────────
const sel = (o: Partial<Pick<Rec, "set" | "cycle" | "group" | "status">>) => recs.filter(r => (o.set === undefined || r.set === o.set) && (o.cycle === undefined || r.cycle === o.cycle) && (o.group === undefined || r.group === o.group) && (o.status === undefined || r.status === o.status));
const E = (rs: Rec[]) => stats(rs.map(r => r.errorFt));
const GROUPS: Group[] = ["carbonate", "sand", "unqualified", "shale", "sand+unqualified", "mixed", "other", "avalonBase"];
const out: Record<string, unknown> = { scoredAt: new Date().toISOString(), protocol: "docs/validation/bone-spring-discrepancy-protocol-2026-12-03.md", store: { builtAt: manifest.builtAt }, counties, referenceCounties: refCounties.length, excluded: excl };
const verdict = (ok: boolean | null, n: number[], min = 30) => (n.some(x => x < min) ? `inconclusive (n ${n.join("/")})` : ok ? "supported" : "not supported");
const T1: Record<string, unknown> = {}, T2: Record<string, unknown> = {}, T3: Record<string, unknown> = {}, T4: Record<string, unknown> = {};
for (const cycle of [1, 2, 3] as const) {
  const by: Record<string, Record<string, Stats | null>> = {};
  for (const set of ["A", "all"] as SetName[]) for (const g of GROUPS) {
    (by[`${set}`] ??= {})[g] = E(sel({ set, cycle, group: g, status: "interpolated" }));
    (by[`${set} extrapolated`] ??= {})[g] = E(sel({ set, cycle, group: g, status: "extrapolated" }));
  }
  const all = by.all, tk = thick[cycle].filter(x => x.set === "all").map(x => x.t), tA = thick[cycle].filter(x => x.set === "A").map(x => x.t);
  const EC = all.carbonate?.medianBiasFt ?? null, ES = all.sand?.medianBiasFt ?? null, EU = all.unqualified?.medianBiasFt ?? null, t = med(tk);
  const defOk = EC !== null && ES !== null ? Math.abs(EC) <= 100 && ES >= 150 && ES - EC >= 150 && (t === null || tk.length < 10 || Math.abs(ES - EC - t) <= 100) : null;
  const nomOk = EU !== null && ES !== null && EC !== null ? Math.abs(EU - ES) <= 75 && Math.abs(EU - EC) >= 150 : null;
  T1[cycle] = { byClass: by, thickness: { all: { n: tk.length, medianFt: t, p10Ft: tk.length ? q([...tk].sort((a, b) => a - b), 0.1) : null, p90Ft: tk.length ? q([...tk].sort((a, b) => a - b), 0.9) : null }, A: { n: tA.length, medianFt: med(tA) }, invertedFilings: inverted[cycle] },
    definition: { EC, ES, EU, sandMinusCarb: EC !== null && ES !== null ? ES - EC : null, thickness: t, verdict: verdict(defOk, [all.carbonate?.n ?? 0, all.sand?.n ?? 0]) },
    nomenclature: { verdict: verdict(nomOk, [all.carbonate?.n ?? 0, all.sand?.n ?? 0, all.unqualified?.n ?? 0]) } };
  // T2
  const su = (set: SetName) => sel({ set, cycle, group: "sand+unqualified", status: "interpolated" });
  const t2: Record<string, unknown> = {};
  for (const set of ["A", "all"] as SetName[]) {
    const rs = su(set);
    const g = E(rs.filter(r => r.datum === "ground")), r = E(rs.filter(r => r.datum === "rig"));
    const v = E(rs.filter(x => x.profile === "vertical")), h = E(rs.filter(x => x.profile === "horizontal"));
    const hp = rs.filter(x => x.profile === "horizontal" && x.dataset === "completions");
    const mdc = Object.fromEntries((["md_gt_tvd", "md_eq_tvd", "md_lt_tvd", "no_md"] as const).map(k => [k, E(hp.filter(x => x.mdCase === k))]));
    t2[set] = { ground: g, rig: r, groundMinusRig: g && r ? g.medianBiasFt - r.medianBiasFt : null, vertical: v, horizontal: h, horizontalMinusVertical: v && h ? h.medianBiasFt - v.medianBiasFt : null,
      horizontalPacketRows: { n: hp.length, ...mdc }, tvdBeyondPacketTd: rs.filter(x => x.tvdBeyondTd).length, byDataset: { completions: E(rs.filter(x => x.dataset === "completions")), wellbore: E(rs.filter(x => x.dataset === "wellbore")) },
      byProfile: Object.fromEntries([...new Set(rs.map(x => x.profile))].map(p => [p, E(rs.filter(x => x.profile === p))])) };
  }
  const a2 = t2.all as { ground: Stats | null; rig: Stats | null; groundMinusRig: number | null; vertical: Stats | null; horizontal: Stats | null; horizontalMinusVertical: number | null; horizontalPacketRows: Record<string, Stats | null> };
  const eq = a2.horizontalPacketRows.md_eq_tvd as Stats | null, gt = a2.horizontalPacketRows.md_gt_tvd as Stats | null;
  t2.datumVerdict = a2.groundMinusRig === null ? "inconclusive (no rig or ground filings)" : verdict(a2.groundMinusRig >= 100, [a2.ground?.n ?? 0, a2.rig?.n ?? 0]);
  const mdA = a2.horizontalMinusVertical !== null && (a2.vertical?.n ?? 0) >= 30 && (a2.horizontal?.n ?? 0) >= 30 ? a2.horizontalMinusVertical >= 100 : null;
  const mdB = eq && gt && eq.n >= 30 && gt.n >= 30 ? eq.medianBiasFt - gt.medianBiasFt >= 100 : null;
  t2.mdTvdVerdict = mdA === null && mdB === null ? "inconclusive (n)" : mdA || mdB ? "supported" : "not supported";
  T2[cycle] = t2;
  // T3
  const rs = su("all");
  const blocks = new Map<string, number[]>();
  for (const r of rs) { const b = blockOf(r.lat, r.lng, 6); const l = blocks.get(b) ?? []; l.push(r.errorFt); blocks.set(b, l); }
  const bm = [...blocks.values()].filter(l => l.length >= 5).map(l => med(l)!).sort((a, b) => a - b);
  const pos = bm.filter(x => x > 50).length / (bm.length || 1), neg = bm.filter(x => x < -50).length / (bm.length || 1);
  const grads: { g: number; e: number }[] = [];
  for (const r of rs) { const g = gradientAt(BS[cycle - 1], r.lng, r.lat, 0.8047); if (g) grads.push({ g: Math.hypot(g.dzdx, g.dzdy) * 1.609344, e: r.errorFt }); }
  grads.sort((a, b) => a.g - b.g);
  const terc = [0, 1, 2].map(i => grads.slice(Math.floor((i * grads.length) / 3), Math.floor(((i + 1) * grads.length) / 3)));
  const tercS = terc.map(x => ({ ...E(x.map(y => ({ errorFt: y.e }) as Rec)), gradientFtPerMi: x.length ? [Math.round(x[0].g), Math.round(x[x.length - 1].g)] : null }));
  T3[cycle] = {
    blocks: { n: bm.length, sharePositive: Math.round(pos * 100) / 100, shareNegative: Math.round(neg * 100) / 100, iqrFt: bm.length ? [Math.round(q(bm, 0.25)), Math.round(q(bm, 0.75))] : null, verdict: bm.length < 10 ? `inconclusive (${bm.length} blocks)` : pos >= 0.8 ? "systematic (supported)" : pos < 0.6 && neg < 0.6 ? "sign mix: points to interpolation" : "neither rule met" },
    dispersionP50Ft: E(rs)?.dispersionP50Ft ?? null,
    gradientTerciles: tercS, lowestTercileVerdict: tercS[0].n ? (tercS[0].medianBiasFt! >= 150 ? "steep-slope interpolation is not the cause" : "not ruled out") : "inconclusive",
    status: { interpolated: E(rs), extrapolated: E(sel({ set: "all", cycle, group: "sand+unqualified", status: "extrapolated" })) },
  };
  // T4a internal consistency
  const d: number[] = [];
  for (const r of rs) {
    const s1 = valueAt(BS[cycle - 1], r.lng, r.lat), s2 = valueAt(NEXT[cycle - 1], r.lng, r.lat), iso = valueAt(ISO[cycle - 1], r.lng, r.lat);
    if (s1.value !== null && s2.value !== null && iso.value !== null) d.push(s1.value - s2.value - iso.value);
  }
  const ad = d.map(Math.abs).sort((a, b) => a - b);
  const area = extentAreaKm2(BS[cycle - 1]) ?? ringAreaKm2(BS[cycle - 1].hull), hullArea = ringAreaKm2(BS[cycle - 1].hull);
  T4[cycle] = { consistency: { n: d.length, medianFt: med(d) === null ? null : Math.round(med(d)!), p50AbsFt: ad.length ? Math.round(q(ad, 0.5)) : null, p90AbsFt: ad.length ? Math.round(q(ad, 0.9)) : null, verdict: ad.length ? (q(ad, 0.9) > 250 ? "not mutually consistent (P90 > 250 ft)" : "consistent within half a contour interval") : "inconclusive", next: NEXT[cycle - 1].meta.id },
    control: { wells: CONTROL_WELLS[cycle - 1], mapPolygonAreaKm2: Math.round(area), dataHullAreaKm2: Math.round(hullArea), spacingKm: Math.round(Math.sqrt(area / CONTROL_WELLS[cycle - 1]) * 10) / 10, spacingMi: Math.round((Math.sqrt(area / CONTROL_WELLS[cycle - 1]) / 1.609344) * 10) / 10 } };
}
// T3b reference dispersion
const refStats = Object.fromEntries([DWCA, DMG].map(l => [l.meta.id, stats(refRecs.filter(r => r.layer === l.meta.id).map(r => r.errorFt))]));
for (const cycle of [1, 2, 3] as const) {
  const t3 = T3[cycle] as { dispersionP50Ft: number | null; dispersionVerdict?: string };
  const refMax = Math.max(...Object.values(refStats).map(s => s?.dispersionP50Ft ?? 0));
  t3.dispersionVerdict = t3.dispersionP50Ft === null ? "inconclusive" : t3.dispersionP50Ft <= 1.5 * refMax ? `within 1.5 × the reference layers (${refMax} ft): interpolation no worse than on layers that agree` : `more than 1.5 × the reference layers (${refMax} ft)`;
}
// T4c county × class
const byCounty: Record<string, unknown> = {};
for (const cycle of [1, 2, 3] as const) for (const set of ["all", "A"] as SetName[]) for (const g of ["sand", "carbonate", "unqualified", "shale"] as Group[]) {
  const rs = sel({ set, cycle, group: g, status: "interpolated" });
  for (const c of new Set(rs.map(r => r.county))) { const s = E(rs.filter(r => r.county === c)); if (s && s.n >= 10) ((byCounty[`${cycle}`] ??= {}) as Record<string, unknown>)[`${set}|${g}|${c} ${COUNTY_DISTRICTS[c]?.county ?? ""}`.trim()] = s; }
}
const loving = Object.fromEntries(([1, 2, 3] as const).map(cycle => {
  const s = E(sel({ set: "all", cycle, group: "sand", status: "interpolated" }).filter(r => r.county === "301"));
  return [cycle, { sand: s, verdict: !s || s.n < 10 ? `inconclusive (n ${s?.n ?? 0})` : s.medianBiasFt >= 150 ? "Loving's 2 December result came from the class mix of its filings" : "maps differ from filings in Loving (spatial or source-map effect)" }];
}));
// Outliers
const outliers = Object.fromEntries(([1, 2, 3] as const).map(cycle => [cycle, sel({ set: "A", cycle, group: "sand+unqualified", status: "interpolated" }).sort((a, b) => Math.abs(b.errorFt) - Math.abs(a.errorFt)).slice(0, 10)
  .map(r => ({ api10: r.api10, county: `${r.county} ${COUNTY_DISTRICTS[r.county]?.county ?? ""}`.trim(), filedName: r.row.name, depthFt: r.row.depthFt, mdFt: r.row.mdFt, elevationFt: r.row.elevationFt, datum: r.datumCode, mapFt: r.mapFt, errorFt: Math.round(r.errorFt), dataset: r.dataset, profile: r.profile }))]));
// Name lists per class (counts), so the class rules can be audited.
const names = Object.fromEntries(Object.entries(nameCounts).map(([k, v]) => [k, Object.entries(v).sort((a, b) => b[1] - a[1]).slice(0, 25)]));
Object.assign(out, { T1, T2, T3, referenceDispersion: refStats, T4, byCounty, loving, outliers, classNames: names });

/** Published-extent area: outer rings minus holes is not distinguished in the data, so rings are summed by signed area. */
function extentAreaKm2(l: IndexedLayer): number | null {
  if (!l.extent?.length) return null;
  return Math.abs(l.extent.reduce((s, r) => s + signedKm2(r), 0));
}
function ringAreaKm2(h: [number, number][]): number { return Math.abs(signedKm2(h)); }
function signedKm2(h: [number, number][]): number {
  if (h.length < 3) return 0;
  const lat0 = h.reduce((s, p) => s + p[1], 0) / h.length, kx = kmPerDegLng(lat0), ky = KM_PER_DEG_LAT;
  let a = 0; for (let i = 0, j = h.length - 1; i < h.length; j = i++) a += (h[j][0] * kx) * (h[i][1] * ky) - (h[i][0] * kx) * (h[j][1] * ky);
  return a / 2;
}

const jsonPath = flag("--json");
if (jsonPath) writeFileSync(jsonPath, JSON.stringify(out, null, 1));
const mdPath = flag("--md");
if (mdPath) {
  const row = (label: string, s: Stats | null | undefined) => `| ${label} | ${s ? [s.n, s.medianBiasFt, s.meanBiasFt, s.p50AbsFt, s.p90AbsFt, s.dispersionP50Ft].join(" | ") : "0 | | | | |"} |`;
  const head = "| | n | median bias | mean bias | P50 abs | P90 abs | P50 abs dev. from median |\n| --- | --- | --- | --- | --- | --- | --- |";
  const md: string[] = [];
  for (const cycle of [1, 2, 3] as const) {
    const t1 = T1[cycle] as { byClass: Record<string, Record<string, Stats | null>>; thickness: { all: { n: number; medianFt: number | null; p10Ft: number | null; p90Ft: number | null }; A: { n: number; medianFt: number | null }; invertedFilings: number }; definition: Record<string, unknown>; nomenclature: Record<string, unknown> };
    md.push(`### ${["First", "Second", "Third"][cycle - 1]} Bone Spring (\`${BS[cycle - 1].meta.id}\`)`, "", "T1, by name class:", "", head);
    for (const set of ["all", "A", "all extrapolated", "A extrapolated"]) for (const g of GROUPS) if (t1.byClass[set]?.[g]) md.push(row(`${set}, ${g}`, t1.byClass[set][g]));
    md.push("", `Within-well carbonate → sand thickness (same filing): set all n ${t1.thickness.all.n}, median ${t1.thickness.all.medianFt ?? "n/a"} ft (P10 ${t1.thickness.all.p10Ft ?? "n/a"}, P90 ${t1.thickness.all.p90Ft ?? "n/a"}); set A n ${t1.thickness.A.n}, median ${t1.thickness.A.medianFt ?? "n/a"} ft; filings with the sand at or above the carbonate: ${t1.thickness.invertedFilings}.`,
      `Definition test: E_C ${t1.definition.EC}, E_S ${t1.definition.ES}, E_U ${t1.definition.EU}, E_S − E_C ${t1.definition.sandMinusCarb}, thickness ${t1.definition.thickness ?? "n/a"} → **${t1.definition.verdict}**. Nomenclature test (unqualified = sand) → **${t1.nomenclature.verdict}**.`, "");
    const t2 = T2[cycle] as Record<string, Record<string, unknown> | string>;
    md.push("T2, depth reference (sand + unqualified, interpolated):", "", head);
    for (const set of ["all", "A"]) {
      const x = t2[set] as Record<string, unknown>;
      md.push(row(`${set}, ground datum`, x.ground as Stats), row(`${set}, rig datum`, x.rig as Stats), row(`${set}, vertical wells`, x.vertical as Stats), row(`${set}, horizontal wells`, x.horizontal as Stats));
      const hp = x.horizontalPacketRows as Record<string, Stats | null>;
      md.push(row(`${set}, horizontal, packet MD > TVD`, hp.md_gt_tvd), row(`${set}, horizontal, packet MD = TVD`, hp.md_eq_tvd), row(`${set}, horizontal, packet MD < TVD (reported only)`, hp.md_lt_tvd), row(`${set}, horizontal, packet no MD`, hp.no_md));
      const ds = x.byDataset as Record<string, Stats | null>;
      md.push(row(`${set}, packets`, ds.completions), row(`${set}, Full Wellbore`, ds.wellbore));
    }
    const xa = t2.all as Record<string, unknown>;
    md.push("", `Ground − rig (all): ${xa.groundMinusRig ?? "n/a"} ft → datum **${t2.datumVerdict}**. Horizontal − vertical (all): ${xa.horizontalMinusVertical ?? "n/a"} ft; filed formation TVD deeper than the packet's total TVD: ${xa.tvdBeyondPacketTd} picks → MD/TVD **${t2.mdTvdVerdict}**.`, "");
    const t3 = T3[cycle] as { blocks: Record<string, unknown>; dispersionP50Ft: number | null; dispersionVerdict: string; gradientTerciles: (Stats & { gradientFtPerMi: number[] | null })[]; lowestTercileVerdict: string; status: Record<string, Stats | null> };
    md.push("T3, spatial interpolation (sand + unqualified, set all):", "", `6-mile blocks with ≥ 5 wells: ${t3.blocks.n}; share with median > +50 ft ${t3.blocks.sharePositive}, < −50 ft ${t3.blocks.shareNegative}; IQR of block medians ${JSON.stringify(t3.blocks.iqrFt)} ft → **${t3.blocks.verdict}**.`,
      `Dispersion about the median (P50 |e − median|): ${t3.dispersionP50Ft} ft → ${t3.dispersionVerdict}.`, "", head);
    t3.gradientTerciles.forEach((s, i) => md.push(row(`gradient tercile ${i + 1} (${s.gradientFtPerMi?.join("–") ?? "?"} ft/mi)`, s)));
    md.push(row("interpolated", t3.status.interpolated), row("extrapolated", t3.status.extrapolated), "", `Lowest-gradient tercile: **${t3.lowestTercileVerdict}**.`, "");
    const t4 = T4[cycle] as { consistency: Record<string, unknown>; control: Record<string, unknown> };
    md.push(`T4: structure(k) − structure(next: \`${t4.consistency.next}\`) − isopach(k) at the scored wells: n ${t4.consistency.n}, median ${t4.consistency.medianFt} ft, P50 |·| ${t4.consistency.p50AbsFt} ft, P90 |·| ${t4.consistency.p90AbsFt} ft → **${t4.consistency.verdict}**. Control: ${t4.control.wells} wells over the map polygon of ${t4.control.mapPolygonAreaKm2} km² (data hull ${t4.control.dataHullAreaKm2} km²), average spacing ${t4.control.spacingKm} km (${t4.control.spacingMi} mi).`,
      `Loving County, sand class (all): ${JSON.stringify((loving as Record<string, unknown>)[cycle])}.`, "");
    md.push("By county × class (n ≥ 10):", "", head);
    for (const [k, s] of Object.entries((byCounty[`${cycle}`] ?? {}) as Record<string, Stats>)) md.push(row(k.replace(/\|/g, ", "), s));
    md.push("", "Ten largest absolute errors (sand + unqualified, set A, interpolated):", "", "| API | county | filed name | depth ft | MD ft | elevation ft | datum | map ft | error ft | dataset | profile |", "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
    for (const o of (outliers as Record<number, Record<string, unknown>[]>)[cycle]) md.push(`| ${[o.api10, o.county, o.filedName, o.depthFt, o.mdFt ?? "", o.elevationFt, o.datum, o.mapFt, o.errorFt, o.dataset, o.profile].join(" | ")} |`);
    md.push("");
  }
  md.push("### Reference layers (T3b): set A, exact names, interpolated", "", head);
  for (const [k, s] of Object.entries(refStats)) md.push(row(k, s));
  md.push("", `Excluded rows and picks: ${Object.entries(excl).map(([k, v]) => `${k} ${v}`).join("; ")}.`, "", "### Names in each class (most frequent 25)", "");
  for (const [k, v] of Object.entries(names).sort()) md.push(`- cycle ${k.replace("|", ", ")}: ${v.map(([n, c]) => `${n} (${c})`).join("; ")}`);
  writeFileSync(mdPath, md.join("\n"));
}
console.log(JSON.stringify({ T1: Object.fromEntries(Object.entries(T1).map(([k, v]) => [k, (v as { definition: unknown }).definition])), refStats }, null, 1));
