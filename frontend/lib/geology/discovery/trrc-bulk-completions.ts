/**
 * Read the Railroad Commission's bulk "Completion Information in Data Format"
 * files (one zip per day on mft.rrc.texas.gov; manual: Completion Data
 * Subscriptions, 2017-11-01). Each packet file is "{"-delimited lines, one
 * tagged record per line: PACKET, W-2 or G-1, and their formation, production
 * interval, casing and other tables.
 *
 * This is the bulk channel TRRC provides for volume use; the public query
 * system (webapps) is not meant for automated retrieval.
 *
 * Fields are read by the manual's column order, verified against the files
 * (2,108 daily zips, 2020-08-31 → 2026-11-29):
 *  - W-2 line: DATE_OF_TEST at 4, HOURS_TESTED 5, PROD_METHOD 6, CHOKE_SIZE 9,
 *    production during test (oil 10, gas 11, flowing tubing pressure 12, water 13),
 *    calculated 24-hour rates (oil 14, gas 15, casing pressure 16, water 17),
 *    oil gravity 18; ELEVATION at 34 (tag at 0).
 *  - G-1 line: DATE_OF_TEST 4, TEST_GAS_PRODUCTION 5, dry-gas gravity 7,
 *    gas/liquid hydrocarbon ratio 8, liquid hydrocarbon gravity 10, bottom-hole
 *    temperature 12 and its depth 13; ELEVATION at 25 — exactly the manual's
 *    order (an earlier reading of this file counted one column more).
 *  Elevation and depths are still located by their structure (elevation, code
 *  1–5, directional-survey flag Y/N, top of pay, MD, TVD, plug-back) near the
 *  expected position, and a line that does not fit is reported, not guessed.
 *  - Production Interval rows: ROW_NO, FROM, TO, BOTTOM_HOLE_LABEL, LATERAL_LABEL,
 *    OPEN_HOLE (e.g. `{1{9264{16918{2{1{N` → 9,264–16,918 ft, horizontal, lateral 1).
 *
 * Free-text fields (remarks) can contain line breaks, which split one record
 * over several physical lines; a physical line starts a new record only when
 * it begins with a tag followed by the packet's own tracking number.
 */
import { readFileSync } from "node:fs";
import { extractZipEntry, readZipDirectory, type RangeFetcher } from "./remote-zip";

export const ELEVATION_DATUM: Record<string, string> = { "1": "GL", "2": "GR", "3": "DF", "4": "RT", "5": "RKB" };
export const WELLBORE_PROFILE: Record<string, string> = { "1": "horizontal", "2": "directional", "3": "vertical", "4": "sidetrack", "999": "unknown" };
const PURPOSE: Record<string, string> = { "1": "initial potential", "2": "retest", "3": "reclass oil to gas", "4": "reclass gas to oil", "5": "reclass injection to producing", "6": "reclass producing to injection", "7": "well record only" };
const LATLONG_DATUM: Record<string, string> = { "1": "NAD27", "2": "NAD83", "3": "WGS84", "4": "other", "5": "unknown" };
const BOTTOM_HOLE: Record<string, string> = { "1": "vertical", "2": "horizontal", "3": "directional", "4": "sidetrack", "5": "ports", "6": "n/a" };
const PROD_METHOD: Record<string, string> = { "1": "flowing", "2": "gas lift", "3": "jetting", "4": "pumping" };

/** PACKET line, by the manual's column order (index 0 is the tag). */
const P = { tracking: 1, packet: 2, submitted: 3, approved: 4, operatorNo: 5, api8: 6, permit: 7, lease: 8, well: 9, wellType: 10, purpose: 11, completionType: 12, completedOn: 21, fieldNo: 25, leaseName: 26, district: 27, county: 28, fieldName: 29, packetType: 32, lat: 36, lng: 37, electricLog: 38, profile: 40, latLongCode: 44, spud: 54 };

export interface BulkFormationTop { row: number; name: string; tvdFt: number | null; mdFt: number | null; encountered: boolean | null; remark: string; isolated: boolean | null }
/** One producing/injection interval row (perforations, open hole or ports). Depths as filed, feet. */
export interface BulkPerforation { row: number; fromFt: number; toFt: number; bottomHole: string | null; lateral: number | null; openHole: boolean | null }
/**
 * The filed test. W-2: oil-well potential test — calculated 24-hour rates and the
 * production during the test as filed. G-1: gas-well back-pressure test — the
 * filed test gas production (TRRC's manual gives no period for it), the gas/liquid
 * hydrocarbon ratio and liquid gravity.
 */
export interface BulkPotentialTest {
  form: "W-2" | "G-1"; testedOn: string | null; hours: number | null; method: string | null; choke: string | null;
  oilBopd: number | null; gasMcfd: number | null; waterBwpd: number | null; gravityApi: number | null;
  duringTest: { oilBbl: number | null; gasMcf: number | null; waterBbl: number | null } | null;
  flowingTubingPsi: number | null; casingPsi: number | null;
  /** G-1 only. */
  testGasMcf?: number | null; gasLiquidRatio?: number | null; liquidGravityApi?: number | null; dryGasGravity?: number | null; bottomHoleTempF?: number | null; bottomHoleTempDepthFt?: number | null;
}
export interface BulkCompletion {
  status: "Approved" | "Submitted"; trackingNo: string; packetId: string; submittedOn: string | null; approvedOn: string | null;
  api10: string; district: string; county: string; fieldNo: string; fieldName: string; leaseNo: string; wellNo: string;
  purpose: string | null; wellboreProfile: string | null; spudOn: string | null; completedOn: string | null;
  form: "W-2" | "G-1" | null; elevationFt: number | null; elevationDatum: string | null; mdFt: number | null; tvdFt: number | null;
  formations: BulkFormationTop[]; problems: string[];
  /** Added with the bulk store (absent in records built before it). */
  topOfPayFt?: number | null; plugBackFt?: number | null; leaseAcres?: number | null; producingWellsOnLease?: number | null; workCompletedOn?: string | null;
  lat?: number | null; lng?: number | null; latLongDatum?: string | null;
  perforations?: BulkPerforation[]; potentialTest?: BulkPotentialTest | null;
}

const iso = (s: string | undefined) => { const m = s?.trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/); return m ? `${m[3]}-${m[1]}-${m[2]}` : null; };
const num = (s: string | undefined) => { const t = s?.trim(); if (!t) return null; const v = Number(t.replace(/,/g, "")); return Number.isFinite(v) ? v : null; };
const yn = (s: string | undefined) => (s?.trim() === "Y" ? true : s?.trim() === "N" ? false : null);

/** Elevation, datum, top of pay, MD, TVD and plug-back from a W-2 or G-1 line: elevation, code 1–5, Y/N, top of pay, MD, TVD, plug-back. */
function depthsOf(f: string[], expected: number): { at: number; elevationFt: number | null; datum: string | null; topOfPayFt: number | null; mdFt: number | null; tvdFt: number | null; plugBackFt: number | null } | null {
  for (const d of [0, 1, -1, 2, -2]) {
    const i = expected + d;
    if (i < 1 || i + 5 >= f.length) continue;
    const elev = num(f[i]), code = f[i + 1]?.trim(), survey = f[i + 2]?.trim();
    if (elev !== null && ELEVATION_DATUM[code] && (survey === "Y" || survey === "N" || survey === "")) return { at: i, elevationFt: elev, datum: ELEVATION_DATUM[code], topOfPayFt: num(f[i + 3]), mdFt: num(f[i + 4]), tvdFt: num(f[i + 5]), plugBackFt: num(f[i + 6]) };
  }
  // Elevation and its code left blank on the filing (common on well-record-only and reclass packets): the
  // survey flag still anchors the depths at the manual's position.
  const i = expected, survey = f[i + 2]?.trim();
  if (i + 5 < f.length && !f[i]?.trim() && !f[i + 1]?.trim() && (survey === "Y" || survey === "N")) return { at: i, elevationFt: null, datum: null, topOfPayFt: num(f[i + 3]), mdFt: num(f[i + 4]), tvdFt: num(f[i + 5]), plugBackFt: num(f[i + 6]) };
  return null;
}

/** Physical lines joined into records: a record starts with "<tag>{<tracking>{"; anything else continues the previous record. */
export function packetRecords(text: string): string[] {
  const lines = text.split(/\r?\n/);
  const tracking = lines[0]?.split("{")[0]?.trim();
  const out: string[] = [];
  for (const l of lines) {
    const m = l.match(/^([^{]+)\{(\d+)\{/);
    if (m && m[2] === tracking && !/^\d+$/.test(m[1])) out.push(l);
    else if (out.length && l.trim()) out[out.length - 1] += `\n${l}`;
  }
  return out;
}

function w2Test(f: string[]): BulkPotentialTest | null {
  const t: BulkPotentialTest = { form: "W-2", testedOn: iso(f[4]), hours: num(f[5]), method: PROD_METHOD[f[6]?.trim()] ?? null, choke: f[9]?.trim() || null,
    oilBopd: num(f[14]), gasMcfd: num(f[15]), waterBwpd: num(f[17]), gravityApi: num(f[18]),
    duringTest: { oilBbl: num(f[10]), gasMcf: num(f[11]), waterBbl: num(f[13]) }, flowingTubingPsi: num(f[12]), casingPsi: num(f[16]) };
  return t.testedOn || t.oilBopd !== null || t.gasMcfd !== null || t.waterBwpd !== null || t.gravityApi !== null ? t : null;
}

function g1Test(f: string[]): BulkPotentialTest | null {
  const t: BulkPotentialTest = { form: "G-1", testedOn: iso(f[4]), hours: null, method: null, choke: null, oilBopd: null, gasMcfd: null, waterBwpd: null, gravityApi: null, duringTest: null, flowingTubingPsi: null, casingPsi: null,
    testGasMcf: num(f[5]), dryGasGravity: num(f[7]), gasLiquidRatio: num(f[8]), liquidGravityApi: num(f[10]), bottomHoleTempF: num(f[12]), bottomHoleTempDepthFt: num(f[13]) };
  return t.testedOn || t.testGasMcf !== null ? t : null;
}

/** One packet data file (packetData_<id>_<Approved|Submitted>.dat). */
export function parsePacketData(text: string, status: "Approved" | "Submitted"): BulkCompletion | null {
  const lines = packetRecords(text);
  const pk = lines.find(l => l.startsWith("PACKET{"))?.split("{");
  if (!pk) return null;
  const problems: string[] = [];
  const api8 = pk[P.api8]?.trim() ?? "";
  if (!/^\d{8}$/.test(api8)) problems.push(`API "${api8}" is not 8 digits`);
  const lat = num(pk[P.lat]), lng = num(pk[P.lng]);
  const located = lat !== null && lng !== null && lat > 25 && lat < 37 && lng < -93 && lng > -107;
  const out: BulkCompletion = {
    status, trackingNo: pk[P.tracking], packetId: pk[P.packet], submittedOn: iso(pk[P.submitted]), approvedOn: iso(pk[P.approved]),
    api10: `42${api8}`, district: pk[P.district]?.trim() ?? "", county: pk[P.county]?.trim().padStart(3, "0") ?? "", fieldNo: pk[P.fieldNo]?.trim() ?? "", fieldName: pk[P.fieldName]?.trim() ?? "",
    leaseNo: pk[P.lease]?.trim() ?? "", wellNo: pk[P.well]?.trim() ?? "", purpose: PURPOSE[pk[P.purpose]?.trim()] ?? null, wellboreProfile: WELLBORE_PROFILE[pk[P.profile]?.trim()] ?? null,
    spudOn: iso(pk[P.spud]), completedOn: iso(pk[P.completedOn]), form: null, elevationFt: null, elevationDatum: null, mdFt: null, tvdFt: null, formations: [], problems,
    topOfPayFt: null, plugBackFt: null, leaseAcres: null, producingWellsOnLease: null, workCompletedOn: null,
    lat: located ? lat : null, lng: located ? lng : null, latLongDatum: located ? LATLONG_DATUM[pk[P.latLongCode]?.trim()] ?? null : null,
    perforations: [], potentialTest: null,
  };
  const w2 = lines.find(l => l.startsWith("W-2{")), g1 = lines.find(l => l.startsWith("G-1{"));
  const main = w2 ?? g1;
  if (main) {
    out.form = w2 ? "W-2" : "G-1";
    const f = main.split("{");
    const d = depthsOf(f, w2 ? 34 : 25);
    if (d) {
      out.elevationFt = d.elevationFt; out.elevationDatum = d.datum; out.mdFt = d.mdFt; out.tvdFt = d.tvdFt; out.topOfPayFt = d.topOfPayFt; out.plugBackFt = d.plugBackFt;
      // Lease acres, producing wells and work-completed date sit at fixed offsets before the elevation (W-2: 34−9, −10, −7; G-1: 25−9, −10, −7).
      out.producingWellsOnLease = num(f[d.at - 10]); out.leaseAcres = num(f[d.at - 9]); out.workCompletedOn = iso(f[d.at - 7]);
      if (d.at !== (w2 ? 34 : 25)) problems.push(`${out.form} line: elevation found at column ${d.at}, not ${w2 ? 34 : 25}`);
    } else problems.push(`${out.form} line: elevation, datum and depths could not be located`);
    out.potentialTest = w2 ? w2Test(f) : g1Test(f);
  }
  for (const l of lines) {
    if (/^(W-2|G-1) Formation Data\{/.test(l)) {
      const f = l.split("{");
      out.formations.push({ row: Number(f[4]), name: f[5]?.trim() ?? "", tvdFt: num(f[6]), mdFt: num(f[7]), encountered: yn(f[8]), remark: f[9]?.trim() ?? "", isolated: yn(f[10]) });
    } else if (/^(W-2|G-1) Production Interval Data\{/.test(l)) {
      const f = l.split("{");
      const from = num(f[5]), to = num(f[6]);
      if (from === null || to === null) { problems.push(`production interval row ${f[4]}: from/to not numeric`); continue; }
      out.perforations!.push({ row: Number(f[4]), fromFt: from, toFt: to, bottomHole: BOTTOM_HOLE[f[7]?.trim()] ?? null, lateral: num(f[8]), openHole: yn(f[9]) });
    }
  }
  return out;
}

/** A byte-range source over a local file, so the archive reader (with its CRC checks) works on downloaded zips. */
export function localRanges(path: string): RangeFetcher {
  const buf = readFileSync(path);
  return async (_url, init) => {
    const h = new Headers(init?.headers);
    const m = h.get("Range")?.match(/bytes=(\d+)-(\d+)/);
    if (!m) return new Response(buf, { status: 200 });
    const from = Number(m[1]), to = Math.min(Number(m[2]), buf.length - 1);
    return new Response(buf.subarray(from, to + 1), { status: 206, headers: { "Content-Range": `bytes ${from}-${to}/${buf.length}` } });
  };
}

/** Every packet in one daily zip. */
export async function readDailyZip(path: string): Promise<{ completions: BulkCompletion[]; unreadable: string[] }> {
  const f = localRanges(path);
  const dir = await readZipDirectory(`file://${path}`, f);
  const completions: BulkCompletion[] = [], unreadable: string[] = [];
  for (const e of dir.entries) {
    const m = e.name.match(/packetData_\d+_(Approved|Submitted)\.dat$/);
    if (!m) continue;
    try {
      const c = parsePacketData((await extractZipEntry(dir, e, f)).toString("latin1"), m[1] as "Approved" | "Submitted");
      if (c) completions.push(c); else unreadable.push(e.name);
    } catch (err) { unreadable.push(`${e.name}: ${err instanceof Error ? err.message : String(err)}`); }
  }
  return { completions, unreadable };
}

/**
 * Several filings of one packet (submitted, then approved; re-approved after a
 * correction) collapse to one per tracking number: the approved version if any,
 * else the latest submitted; among equals, the later packet id.
 */
export function latestPerTracking(cs: BulkCompletion[]): BulkCompletion[] {
  const by = new Map<string, BulkCompletion>();
  const rank = (c: BulkCompletion) => (c.status === "Approved" ? 1 : 0);
  for (const c of cs) {
    const k = `${c.api10}|${c.trackingNo}`, o = by.get(k);
    if (!o || rank(c) > rank(o) || (rank(c) === rank(o) && Number(c.packetId) >= Number(o.packetId))) by.set(k, c);
  }
  return [...by.values()].sort((a, b) => (a.completedOn ?? a.approvedOn ?? "").localeCompare(b.completedOn ?? b.approvedOn ?? "") || Number(a.packetId) - Number(b.packetId));
}
