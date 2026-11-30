/**
 * Read the Railroad Commission's bulk "Completion Information in Data Format"
 * files (one zip per day on mft.rrc.texas.gov; manual: Completion Data
 * Subscriptions, 2017-11-01). Each packet file is "{"-delimited lines, one
 * tagged record per line: PACKET, W-2 or G-1, and their formation, casing and
 * other tables.
 *
 * This is the bulk channel TRRC provides for volume use; the public query
 * system (webapps) is not meant for automated retrieval.
 *
 * Fields are read by the manual's column order. The G-1 line in the files
 * carries one column more than the 2017 manual lists, so elevation and depths
 * on W-2 and G-1 lines are located by their structure (elevation, elevation
 * code 1–5, directional-survey flag Y/N, top of pay, MD, TVD) near the
 * manual's position, and a line that does not fit is reported, not guessed.
 */
import { readFileSync } from "node:fs";
import { extractZipEntry, readZipDirectory, type RangeFetcher } from "./remote-zip";

export const ELEVATION_DATUM: Record<string, string> = { "1": "GL", "2": "GR", "3": "DF", "4": "RT", "5": "RKB" };
export const WELLBORE_PROFILE: Record<string, string> = { "1": "horizontal", "2": "directional", "3": "vertical", "4": "sidetrack", "999": "unknown" };
const PURPOSE: Record<string, string> = { "1": "initial potential", "2": "retest", "3": "reclass oil to gas", "4": "reclass gas to oil", "5": "reclass injection to producing", "6": "reclass producing to injection", "7": "well record only" };

/** PACKET line, by the manual's column order (index 0 is the tag). */
const P = { tracking: 1, packet: 2, submitted: 3, approved: 4, operatorNo: 5, api8: 6, permit: 7, lease: 8, well: 9, wellType: 10, purpose: 11, completionType: 12, completedOn: 21, fieldNo: 25, leaseName: 26, district: 27, county: 28, fieldName: 29, profile: 40, spud: 54 };

export interface BulkFormationTop { row: number; name: string; tvdFt: number | null; mdFt: number | null; encountered: boolean | null; remark: string; isolated: boolean | null }
export interface BulkCompletion {
  status: "Approved" | "Submitted"; trackingNo: string; packetId: string; submittedOn: string | null; approvedOn: string | null;
  api10: string; district: string; county: string; fieldNo: string; fieldName: string; leaseNo: string; wellNo: string;
  purpose: string | null; wellboreProfile: string | null; spudOn: string | null; completedOn: string | null;
  form: "W-2" | "G-1" | null; elevationFt: number | null; elevationDatum: string | null; mdFt: number | null; tvdFt: number | null;
  formations: BulkFormationTop[]; problems: string[];
}

const iso = (s: string | undefined) => { const m = s?.trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/); return m ? `${m[3]}-${m[1]}-${m[2]}` : null; };
const num = (s: string | undefined) => { const t = s?.trim(); if (!t) return null; const v = Number(t.replace(/,/g, "")); return Number.isFinite(v) ? v : null; };
const yn = (s: string | undefined) => (s?.trim() === "Y" ? true : s?.trim() === "N" ? false : null);

/** Elevation, datum, MD and TVD from a W-2 or G-1 line: the structure is elevation, code 1–5, Y/N, top of pay, MD, TVD. */
function depthsOf(f: string[], expected: number): { elevationFt: number | null; datum: string | null; mdFt: number | null; tvdFt: number | null } | null {
  for (const d of [0, 1, -1, 2, -2]) {
    const i = expected + d;
    if (i < 1 || i + 5 >= f.length) continue;
    const elev = num(f[i]), code = f[i + 1]?.trim(), survey = f[i + 2]?.trim();
    if (elev !== null && ELEVATION_DATUM[code] && (survey === "Y" || survey === "N" || survey === "")) return { elevationFt: elev, datum: ELEVATION_DATUM[code], mdFt: num(f[i + 4]), tvdFt: num(f[i + 5]) };
  }
  return null;
}

/** One packet data file (packetData_<id>_<Approved|Submitted>.dat). */
export function parsePacketData(text: string, status: "Approved" | "Submitted"): BulkCompletion | null {
  const lines = text.split(/\r?\n/).filter(l => l.trim());
  const pk = lines.find(l => l.startsWith("PACKET{"))?.split("{");
  if (!pk) return null;
  const problems: string[] = [];
  const api8 = pk[P.api8]?.trim() ?? "";
  if (!/^\d{8}$/.test(api8)) problems.push(`API "${api8}" is not 8 digits`);
  const out: BulkCompletion = {
    status, trackingNo: pk[P.tracking], packetId: pk[P.packet], submittedOn: iso(pk[P.submitted]), approvedOn: iso(pk[P.approved]),
    api10: `42${api8}`, district: pk[P.district]?.trim() ?? "", county: pk[P.county]?.trim().padStart(3, "0") ?? "", fieldNo: pk[P.fieldNo]?.trim() ?? "", fieldName: pk[P.fieldName]?.trim() ?? "",
    leaseNo: pk[P.lease]?.trim() ?? "", wellNo: pk[P.well]?.trim() ?? "", purpose: PURPOSE[pk[P.purpose]?.trim()] ?? null, wellboreProfile: WELLBORE_PROFILE[pk[P.profile]?.trim()] ?? null,
    spudOn: iso(pk[P.spud]), completedOn: iso(pk[P.completedOn]), form: null, elevationFt: null, elevationDatum: null, mdFt: null, tvdFt: null, formations: [], problems,
  };
  const w2 = lines.find(l => l.startsWith("W-2{")), g1 = lines.find(l => l.startsWith("G-1{"));
  const main = w2 ?? g1;
  if (main) {
    out.form = w2 ? "W-2" : "G-1";
    // Manual positions (tag at 0): W-2 elevation at 34; G-1 elevation at 24 (one column later in the files).
    const d = depthsOf(main.split("{"), w2 ? 34 : 25);
    if (d) { out.elevationFt = d.elevationFt; out.elevationDatum = d.datum; out.mdFt = d.mdFt; out.tvdFt = d.tvdFt; }
    else problems.push(`${out.form} line: elevation, datum and depths could not be located`);
  }
  for (const l of lines) {
    if (!/^(W-2|G-1) Formation Data\{/.test(l)) continue;
    const f = l.split("{");
    out.formations.push({ row: Number(f[4]), name: f[5]?.trim() ?? "", tvdFt: num(f[6]), mdFt: num(f[7]), encountered: yn(f[8]), remark: f[9]?.trim() ?? "", isolated: yn(f[10]) });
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
