/**
 * Reader for TRRC's Full Wellbore file (dbf900, "Well Bore Database", ASCII
 * fixed-width, one 247-byte segment per line with trailing blanks trimmed; the
 * first two bytes name the segment). Positions below are the manual's 1-based
 * POS column, verified against real records (e.g. API 42-003-43984: segment 03
 * elevation 3097 GR and plug-back 11,436 ft, segment 07 perforations
 * 8,490–11,330 ft — the same values as the operator's electronic W-2).
 *
 * Segments are hierarchical and appear in order: 01 root (one per wellbore) →
 * 02 completion (oil lease or gas well id) → 03 dates of one filing (W-2/G-1)
 * → 07 perforations and 09 formations of that filing; 13 new location
 * (WGS84 lat/long), 14 plugging (W-3) → 16 plug records.
 *
 * Districts in segment 02 are TRRC's internal numbers (10 = 08, 11 = 8A …);
 * DISTRICT maps them to the names on filings.
 */
import type { DepthReference, HistoricalWellbore } from "../../brain/contracts";
import { datumOf } from "../depth";

/** TRRC internal district numbers → district names. 10 → 08 and 11 → 8A are verified against W-2 filings; the build cross-checks the rest against packet data. */
export const DISTRICT: Record<string, string> = { "01": "01", "02": "02", "03": "03", "04": "04", "05": "05", "06": "06", "07": "6E", "08": "7B", "09": "7C", "10": "08", "11": "8A", "13": "09", "14": "10" };

export interface BulkWellbore extends HistoricalWellbore {
  plugged: boolean;
  leases: { district: string; leaseNo: string; wellNo: string | null; type: "oil" | "gas" }[];
  completions: (HistoricalWellbore["completions"][number] & { district: string | null; wellNo: string | null; filedOn: string | null; plugBackFt: number | null; elevationFt: number | null; elevationDatum: DepthReference | null; formations: { name: string; depthFt: number }[] })[];
  /** Surface location from the new-location segment (WGS84, as TRRC stores it). */
  location: { lat: number; lng: number; datum: "WGS84"; verified: boolean } | null;
  plugs: { number: number; topFt: number | null; bottomFt: number | null; sacks: number | null }[];
}

const at = (l: string, pos: number, len: number) => l.substr(pos - 1, len);
const int = (s: string) => { const t = s.trim(); return /^\d+$/.test(t) ? Number(t) : null; };
const pos = (s: string) => { const v = int(s); return v && v > 0 ? v : null; };
/** CCYYMMDD → ISO; zeros → null; a zero month/day keeps the year only. */
export function fwDate(s: string): string | null {
  const t = s.trim();
  if (!/^\d{8}$/.test(t) || /^0+$/.test(t)) return null;
  const y = t.slice(0, 4), m = t.slice(4, 6), d = t.slice(6, 8);
  if (Number(y) < 1850) return null;
  if (m === "00") return y;
  return d === "00" ? `${y}-${m}` : `${y}-${m}-${d}`;
}

const OVERPUNCH: Record<string, [number, number]> = { "{": [0, 1], A: [1, 1], B: [2, 1], C: [3, 1], D: [4, 1], E: [5, 1], F: [6, 1], G: [7, 1], H: [8, 1], I: [9, 1], "}": [0, -1], J: [1, -1], K: [2, -1], L: [3, -1], M: [4, -1], N: [5, -1], O: [6, -1], P: [7, -1], Q: [8, -1], R: [9, -1] };
/** COBOL signed zoned decimal S9(n)V9(d): the last character carries the last digit and the sign. */
export function zoned(s: string, decimals: number): number | null {
  const t = s.trim();
  if (!t || !/^\d*[\d{}A-R]$/.test(t)) return null;
  const last = t.at(-1)!, op = OVERPUNCH[last];
  const digits = op ? t.slice(0, -1) + op[0] : t, sign = op ? op[1] : 1;
  return (sign * Number(digits)) / 10 ** decimals;
}

/** One wellbore from its consecutive lines (the first is the 01 root). Null when the root is unreadable. */
export function parseWellbore(lines: string[], source: HistoricalWellbore["source"]): BulkWellbore | null {
  const root = lines[0];
  if (!root?.startsWith("01")) return null;
  const api8 = at(root, 3, 8);
  if (!/^\d{8}$/.test(api8)) return null;
  const w: BulkWellbore = {
    api10: `42${api8}`, county: api8.slice(0, 3), totalDepthFt: pos(at(root, 29, 5)), originalCompletionDate: fwDate(at(root, 21, 8)), plugDate: null,
    elevations: [], formations: [], completions: [], plugging: null, source, plugged: at(root, 91, 1) === "Y", leases: [], location: null, plugs: [],
  };
  let lease: BulkWellbore["leases"][number] | null = null;
  let filing: BulkWellbore["completions"][number] | null = null;
  for (const l of lines.slice(1)) {
    const id = l.slice(0, 2);
    if (id === "02") {
      const code = at(l, 3, 1);
      if (code === "O") lease = { district: DISTRICT[at(l, 4, 2)] ?? at(l, 4, 2), leaseNo: String(int(at(l, 6, 5)) ?? at(l, 6, 5).trim()), wellNo: at(l, 11, 6).trim() || null, type: "oil" };
      else if (code === "G") lease = { district: DISTRICT[at(l, 17, 2)] ?? at(l, 17, 2), leaseNo: String(int(at(l, 4, 6)) ?? at(l, 4, 6).trim()), wellNo: at(l, 19, 6).trim() || null, type: "gas" };
      else lease = null;
      if (lease && !w.leases.some(x => x.district === lease!.district && x.leaseNo === lease!.leaseNo && x.type === lease!.type)) w.leases.push(lease);
      filing = null;
    } else if (id === "03") {
      const elev = pos(at(l, 86, 4)), datum = at(l, 90, 2).trim();
      const date = fwDate(at(l, 40, 8)) ?? fwDate(at(l, 32, 8)) ?? fwDate(at(l, 11, 8));
      filing = { date, fieldNo: null, leaseNo: lease?.leaseNo ?? null, wellType: lease?.type ?? null, perforations: [], potential: null,
        district: lease?.district ?? null, wellNo: lease?.wellNo ?? null, filedOn: fwDate(at(l, 11, 8)), plugBackFt: pos(at(l, 56, 5)),
        elevationFt: elev, elevationDatum: elev ? datumOf(datum) : null, formations: [] };
      w.completions.push(filing);
      if (elev) w.elevations.push({ ft: elev, datum: datumOf(datum), date });
    } else if (id === "07" && filing) {
      const from = int(at(l, 6, 5)), to = int(at(l, 11, 5));
      if (from !== null && to !== null && (from > 0 || to > 0)) filing.perforations.push({ fromFt: from, toFt: to });
    } else if (id === "09") {
      const name = at(l, 6, 32).trim(), depth = pos(at(l, 38, 5));
      if (name && depth) { w.formations.push({ name, depthFt: depth, date: filing?.date ?? null }); filing?.formations.push({ name, depthFt: depth }); }
    } else if (id === "13") {
      const lat = zoned(at(l, 133, 10), 7), lngRaw = zoned(at(l, 143, 10), 7);
      // TRRC stores west longitude unsigned; Texas lies entirely in the western hemisphere.
      const lng = lngRaw === null ? null : -Math.abs(lngRaw);
      if (lat !== null && lng !== null && lat > 25 && lat < 37 && lng < -93 && lng > -107) w.location = { lat, lng, datum: "WGS84", verified: at(l, 178, 1) === "Y" };
    } else if (id === "14") {
      const date = fwDate(at(l, 11, 8)) ?? fwDate(at(l, 3, 8));
      w.plugDate = w.plugDate ?? date;
      w.plugging = { date, depthsFt: w.plugging?.depthsFt ?? [] };
    } else if (id === "16") {
      const top = pos(at(l, 11, 5)) ?? pos(at(l, 21, 5));
      w.plugs.push({ number: int(at(l, 3, 3)) ?? w.plugs.length + 1, topFt: top, bottomFt: pos(at(l, 16, 5)), sacks: pos(at(l, 6, 5)) });
    }
  }
  if (w.plugging) w.plugging.depthsFt = w.plugs.map(p => p.topFt).filter((v): v is number => v !== null).sort((a, b) => a - b);
  return w;
}

/** Whether a wellbore carries anything worth storing (drilled depth, a filing, a plug, a location). */
export const hasRecord = (w: BulkWellbore) => !!(w.totalDepthFt || w.completions.length || w.plugging || w.location || w.formations.length);
