/**
 * LAS (Log ASCII Standard) reader, versions 1.2 and 2.0 (CWLS).
 *
 * Every header item is kept with its unit and description; data rows keep their
 * depth and the null value becomes NaN. Anything the reader cannot interpret with
 * certainty — LAS 3.0, a wrong column count, a non-numeric value, depths out of
 * order — is an error, and the file is not used.
 */
import { parseApiInput } from "../../trrc/title/api-input";

export interface LasItem { mnemonic: string; unit: string; value: string; description: string }
export interface LasCurve { mnemonic: string; unit: string; description: string }

export interface LasFile {
  version: "1.2" | "2.0";
  wrap: boolean;
  well: Record<string, LasItem>;
  parameters: Record<string, LasItem>;
  curves: LasCurve[];
  /** One row per depth step, in curve order; nulls are NaN. */
  rows: number[][];
  nullValue: number | null;
  depthUnit: "ft" | "m" | null;
  /** API-10 from the UWI or API header item, when it parses as a Texas API. */
  api10: string | null;
  wellName: string | null;
  /** Log run date as printed in the DATE item, if any. */
  date: string | null;
  errors: string[];
  warnings: string[];
}

function headerLine(line: string): LasItem | null {
  const dot = line.indexOf(".");
  if (dot < 0) return null;
  const mnemonic = line.slice(0, dot).trim().toUpperCase();
  const rest = line.slice(dot + 1);
  const unitEnd = rest.search(/\s/);
  const unit = unitEnd < 0 ? rest.split(":")[0].trim() : rest.slice(0, unitEnd).trim();
  const afterUnit = unitEnd < 0 ? rest.slice(unit.length) : rest.slice(unitEnd);
  const colon = afterUnit.lastIndexOf(":");
  if (colon < 0 || !mnemonic) return null;
  return { mnemonic, unit, value: afterUnit.slice(0, colon).trim(), description: afterUnit.slice(colon + 1).trim() };
}

const DEPTH_UNITS: Record<string, "ft" | "m"> = { F: "ft", FT: "ft", FEET: "ft", M: "m", METER: "m", METERS: "m", METRE: "m", METRES: "m" };
/** LAS 1.2 well items whose value is printed in the description field. */
const V12_VALUE_IN_DESCRIPTION = new Set(["COMP", "WELL", "FLD", "LOC", "PROV", "CNTY", "STAT", "CTRY", "SRVC", "DATE", "UWI", "API", "LIC"]);

export function parseLas(text: string): LasFile {
  const out: LasFile = { version: "2.0", wrap: false, well: {}, parameters: {}, curves: [], rows: [], nullValue: null, depthUnit: null, api10: null, wellName: null, date: null, errors: [], warnings: [] };
  let section = "", data: string[] = [];
  const version: Record<string, LasItem> = {};
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.replace(/\t/g, " ");
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    if (line.trimStart().startsWith("~")) { section = line.trimStart().slice(1, 2).toUpperCase(); continue; }
    if (section === "A") { data.push(line); continue; }
    if (!"VWCPO".includes(section) || section === "O") continue;
    const item = headerLine(line);
    if (!item) { out.errors.push(`Unreadable header line in ~${section}: ${line.trim().slice(0, 60)}`); continue; }
    if (section === "V") version[item.mnemonic] = item;
    else if (section === "W") out.well[item.mnemonic] = item;
    else if (section === "C") out.curves.push({ mnemonic: item.mnemonic, unit: item.unit, description: item.description });
    else if (section === "P") out.parameters[item.mnemonic] = item;
  }
  const vers = Number.parseFloat(version.VERS?.value ?? "");
  if (vers >= 3) { out.errors.push(`LAS ${version.VERS?.value} is not supported; only versions 1.2 and 2.0 are read.`); return out; }
  if (vers !== 1.2 && vers !== 2) out.errors.push(`Missing or unknown LAS version (VERS = ${version.VERS?.value ?? "absent"}).`);
  out.version = vers === 1.2 ? "1.2" : "2.0";
  out.wrap = /^Y/i.test(version.WRAP?.value ?? "");
  if (out.version === "1.2") for (const it of Object.values(out.well)) if (V12_VALUE_IN_DESCRIPTION.has(it.mnemonic) && it.description) [it.value, it.description] = [it.description, it.value];

  const num = (s: string | undefined) => (s === undefined || s.trim() === "" ? NaN : Number(s));
  out.nullValue = Number.isFinite(num(out.well.NULL?.value)) ? num(out.well.NULL.value) : null;
  if (out.nullValue === null) out.warnings.push("No NULL value is declared; no reading is treated as missing.");
  out.depthUnit = DEPTH_UNITS[(out.well.STRT?.unit ?? out.curves[0]?.unit ?? "").toUpperCase()] ?? null;
  if (!out.depthUnit) out.errors.push(`Depth unit "${out.well.STRT?.unit ?? out.curves[0]?.unit ?? ""}" is not feet or metres.`);
  const apiItem = out.well.UWI?.value || out.well.API?.value;
  if (apiItem) { const p = parseApiInput(apiItem); if (p.ok) out.api10 = p.api10; else out.warnings.push(`UWI/API "${apiItem}" is not a Texas API number.`); }
  out.wellName = out.well.WELL?.value || null;
  out.date = out.well.DATE?.value || null;
  if (!out.curves.length) { out.errors.push("No ~Curve section."); return out; }

  const n = out.curves.length;
  const tokens = data.flatMap(l => l.trim().split(/\s+/));
  if (!out.wrap) {
    for (const [i, l] of data.entries()) {
      const t = l.trim().split(/\s+/);
      if (t.length !== n) { out.errors.push(`Data line ${i + 1} has ${t.length} values; ${n} curves are declared.`); continue; }
      out.rows.push(t.map(Number));
    }
  } else {
    if (tokens.length % n) out.errors.push(`Wrapped data holds ${tokens.length} values, not a multiple of the ${n} curves.`);
    for (let i = 0; i + n <= tokens.length; i += n) out.rows.push(tokens.slice(i, i + n).map(Number));
  }
  for (const [i, r] of out.rows.entries()) {
    if (r.some(v => Number.isNaN(v))) { out.errors.push(`Data row ${i + 1} holds a non-numeric value.`); break; }
  }
  if (out.nullValue !== null) for (const r of out.rows) for (let j = 0; j < r.length; j++) if (Math.abs(r[j] - out.nullValue) < 1e-9) r[j] = NaN;
  const depths = out.rows.map(r => r[0]);
  const dir = Math.sign((depths.at(-1) ?? 0) - (depths[0] ?? 0));
  for (let i = 1; i < depths.length; i++) if (Number.isNaN(depths[i]) || Math.sign(depths[i] - depths[i - 1]) !== dir) { out.errors.push(`Depth is not monotonic at row ${i + 1}.`); break; }
  const strt = num(out.well.STRT?.value), stop = num(out.well.STOP?.value);
  if (out.rows.length && Number.isFinite(strt) && Math.abs(depths[0] - strt) > 1e-6) out.warnings.push(`First data depth ${depths[0]} differs from STRT ${strt}.`);
  if (out.rows.length && Number.isFinite(stop) && Math.abs((depths.at(-1) ?? NaN) - stop) > 1e-6) out.warnings.push(`Last data depth ${depths.at(-1)} differs from STOP ${stop}.`);
  return out;
}
