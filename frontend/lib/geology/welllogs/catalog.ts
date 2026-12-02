/**
 * The TRRC statewide well-log catalog, built from the Commission's monthly Well Log Lists
 * ("Well Records – GIS Well Logs" page). Each list names the well logs the Commission
 * imaged that month: the well (API, district, county, field, lease, operator, survey),
 * the logged interval, the date the log was run, its description and the name of the
 * stored file (TIFF image, or since about 2019 also the operator's original LAS file).
 *
 * The lists are metadata. The files themselves are served by TRRC only through its
 * imaged-records portal (Neubus), which requires a person to pass a CAPTCHA, or by volume
 * purchase through Energy-Depot. See acquisition.ts.
 *
 * Two column layouts exist: July 2006 – mid 2008 (database field names such as API_NO,
 * WLOG_TYPE, TOPLOGINTV) and the later layout (API Number, Log Description, Image path).
 * Columns are matched by header, so a reordered or extended list still reads.
 */
import type { Cell, Sheet } from "./sheets";

/** Normalized families of measurement a log record contains. */
export type LogFamily = "gamma_ray" | "resistivity" | "density" | "neutron" | "sonic" | "pe" | "spectral_gamma" | "caliper" | "sp" | "mwd" | "mud_log" | "lithology"
  | "bond" | "cased_hole" | "temperature" | "dipmeter" | "image" | "nmr" | "computed" | "directional" | "mit" | "other";

export type LogFileFormat = "las" | "tiff" | "pdf" | "dlis" | "lis" | "other" | "unknown";

export interface WellLogRecord {
  /** TRRC's stored file name (unique per imaged log); the catalog key. */
  id: string;
  api10: string | null;
  district: string | null;
  county: string | null;
  countyCode: string | null;
  fieldName: string | null;
  fieldNumber: string | null;
  leaseNumber: string | null;
  leaseName: string | null;
  wellNumber: string | null;
  operator: string | null;
  operatorNumber: string | null;
  permitNumber: string | null;
  survey: string | null;
  section: string | null;
  abstract: string | null;
  block: string | null;
  oilGasCode: string | null;
  topFt: number | null;
  bottomFt: number | null;
  totalDepthFt: number | null;
  /** Date the log was run by the logging company (TRRC "Document Date"). */
  logDate: string | null;
  /** Date TRRC scanned or received it. */
  scanDate: string | null;
  imageMb: number | null;
  description: string | null;
  /** WLOG_TYPE code (2006–2008 lists) and its glossary label. */
  typeCode: number | null;
  typeLabel: string | null;
  families: LogFamily[];
  format: LogFileFormat;
  /** Printed depth scales the 2006–2008 lists flag (SCALE_1 … SCALE_10). */
  scales: string[];
  /** Where this record was read. */
  listing: { month: string; sourceUrl: string; sourceSha256: string; file: string | null; sheet: string; row: number };
}

/** Glossary for the Well Log List (TRRC), WLOG_TYPE codes. */
export const WLOG_TYPES: Record<number, string> = {
  1: "Resistivity", 2: "Conductivity", 3: "Density Porosity", 4: "Acoustic Porosity", 5: "Neutron Porosity", 6: "Neutron/Density Porosity", 7: "Dip",
  9: "Computer Processed", 10: "Lithology", 11: "Bond", 12: "Surveys Cased Hole", 13: "MRI", 14: "Other", 15: "Combination: Resistivity/Neutron Density Porosity",
  16: "Combination: Resistivity/Acoustic Porosity", 17: "MIT",
};
const TYPE_FAMILIES: Record<number, LogFamily[]> = {
  1: ["resistivity"], 2: ["resistivity"], 3: ["density"], 4: ["sonic"], 5: ["neutron"], 6: ["neutron", "density"], 7: ["dipmeter"], 9: ["computed"], 10: ["lithology"],
  11: ["bond"], 12: ["cased_hole"], 13: ["nmr"], 14: ["other"], 15: ["resistivity", "neutron", "density"], 16: ["resistivity", "sonic"], 17: ["mit"],
};

/** Description patterns → families. Ordered; every match applies. */
const FAMILY_PATTERNS: [RegExp, LogFamily][] = [
  [/SPECTRAL\s*G|\bNGT\b|\bHNGS\b|\bSGR\b|SPECTRAL GAMMA/, "spectral_gamma"],
  [/GAMMA|\bGR\b/, "gamma_ray"],
  [/RESISTIV|INDUCTION|LATERO|LATERAL|\bDLL\b|\bAIT\b|\bHRLA\b|\bHRI\b|\bMSFL\b|\bSFL\b|MICRO.?(LOG|LATERO|SFL|RESIST)|\bLLD\b|ELECTRIC|\bIES\b|\bDIL\b|\bHDIL\b|CONDUCTIV|ARRAY\s+IND/, "resistivity"],
  [/DENSITY|\bLDT\b|\bFDC\b|\bZDL\b|\bSDL\b|\bLDL\b|\bTLD\b/, "density"],
  [/NEUTRON|\bCNL\b|\bDSN\b|\bCNT\b|\bCN\b|\bSNP\b/, "neutron"],
  [/SONIC|ACOUSTIC|\bBHC\b|DIPOLE|\bBCS\b|\bLSS\b|\bDAL\b|WAVE\s*FORM|FULL\s*WAVE|\bXMAC\b|\bDSI\b|\bMPAL\b/, "sonic"],
  [/PHOTOELECTRIC|\bPE\b|\bPEF\b|LITHO.?DENSITY|\bSPECTRAL\s+DENSITY/, "pe"],
  [/CALIPER|\bCAL\b/, "caliper"],
  [/SPONTANEOUS|\bSP\b/, "sp"],
  [/MWD|MEASURE(D|MENT)?\s*WHILE|\bLWD\b|LOGGING\s*WHILE/, "mwd"],
  [/MUD\s*LOG|MUDLOG|GEOLOGIC(AL)?\s*(LOG|REPORT)|SAMPLE\s*LOG|HYDROCARBON\s*(WELL\s*)?LOG/, "mud_log"],
  [/LITHOLOG|\bLITHOLOGY\b/, "lithology"],
  [/BOND|\bCBL\b|CEMENT|\bVDL\b|\bRBT\b|\bSBT\b|\bCET\b|ULTRASONIC\s*IMAG/, "bond"],
  [/CASED\s*HOLE|PRODUCTION\s*LOG|\bPNC\b|\bTDT\b|PULSED\s*NEUTRON|\bRST\b|CARBON.?OXYGEN|\bPDK\b|\bRMT\b|CASING\s*(COLLAR|INSPECT)|TRACER|SPINNER/, "cased_hole"],
  [/TEMPERATURE|\bTEMP\b/, "temperature"],
  [/DIPMETER|\bDIP\b(?!OLE)|\bSHDT\b|\bHDT\b/, "dipmeter"],
  [/\bFMI\b|\bFMS\b|\bSTAR\b|IMAGER|BOREHOLE\s*IMAGE|\bEMI\b|\bCAST\b|\bUBI\b/, "image"],
  [/\bMRI\b|\bNMR\b|MAGNETIC\s*RESONANCE|\bCMR\b|\bMREX\b/, "nmr"],
  [/COMPUTE[DR]|PROCESSED|\bELAN\b|\bCPI\b|INTERPRET|ANALYSIS|\bPETROPHYS/, "computed"],
  [/DIRECTIONAL|GYRO|DEVIATION|INCLINATION/, "directional"],
  [/\bMIT\b|MECHANICAL\s*INTEGRITY/, "mit"],
];

/** Families named in a log description (and implied by a WLOG_TYPE code). */
export function logFamilies(description: string | null, typeCode: number | null = null): LogFamily[] {
  const d = (description ?? "").toUpperCase().replace(/[_/,;:()-]+/g, " ");
  const out = new Set<LogFamily>(typeCode !== null ? TYPE_FAMILIES[typeCode] ?? [] : []);
  for (const [re, f] of FAMILY_PATTERNS) if (re.test(d)) out.add(f);
  // "Combination" lists of the later layout name their parts; a bare "POROSITY" names none.
  if (!out.size && d.trim()) out.add("other");
  return [...out];
}

/** What a log could support: porosity (density, neutron, sonic), saturation (resistivity), shale (gamma ray). */
export function petrophysicalUse(f: LogFamily[]): { porosity: boolean; saturation: boolean; shale: boolean } {
  return { porosity: f.some(x => x === "density" || x === "neutron" || x === "sonic"), saturation: f.includes("resistivity"), shale: f.includes("gamma_ray") || f.includes("spectral_gamma") };
}

export function fileFormat(name: string | null): LogFileFormat {
  const ext = (name ?? "").toLowerCase().match(/\.([a-z0-9]+)\s*$/)?.[1];
  if (!ext) return "unknown";
  return ext === "las" ? "las" : ext === "tif" || ext === "tiff" ? "tiff" : ext === "pdf" ? "pdf" : ext === "dlis" ? "dlis" : ext === "lis" ? "lis" : "other";
}

// ── header mapping ───────────────────────────────────────────────────────

const key = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]+/g, "");
type Field = keyof Omit<WellLogRecord, "id" | "families" | "format" | "scales" | "listing" | "typeLabel"> | "file" | "imageSize";
const ALIASES: Record<string, Field> = Object.fromEntries(Object.entries({
  api10: ["API Number", "API_NO", "API", "API NO", "APINUMBER"], district: ["District", "DIST"], county: ["County Name", "COUNTYNAME", "County"], countyCode: ["County Number", "COUNTY_NO", "County Code"],
  fieldName: ["Field Name", "FIELD_NAME"], fieldNumber: ["Field Number", "FIELD_NO"], leaseNumber: ["Lease/Gas ID", "LEASE_NO", "Lease Number", "Lease ID"], leaseName: ["Lease Name", "LEASE_NAME"],
  wellNumber: ["Well Number", "WELL_NO"], operator: ["Operator Name", "OPER_NAME"], operatorNumber: ["Operator Number", "OPER_NO"], permitNumber: ["Permit Number", "PERMIT_NO"],
  survey: ["Survey Name", "L1_SURVEY"], section: ["Survey Section Number", "SURVEY_NUM", "Section"], abstract: ["Abstract Number", "ABSTRACT"], block: ["Block", "BLOCK"],
  oilGasCode: ["O/G/D code", "OILGASCODE", "O/G code"], topFt: ["Top Log Interval", "TOPLOGINTV"], bottomFt: ["Bottom Total Depth", "BTMLOGINTV", "Bottom Log Interval"], totalDepthFt: ["TOTALDEPTH", "Total Depth"],
  logDate: ["Document Date", "DOC_DATE"], scanDate: ["Scan Date", "DOCSCAN_DT", "Date of Scan"], imageSize: ["Image Size"], description: ["Log Description", "COMMENTS", "Comments"], typeCode: ["WLOG_TYPE", "Well Log Type"],
  file: ["Image path", "IMAGE_FILE", "Image File Name", "Image Path Name"],
} as Record<Field, string[]>).flatMap(([f, names]) => names.map(n => [key(n), f as Field])));

const str = (v: Cell): string | null => { if (v === null || v === undefined) return null; const s = (typeof v === "number" ? (Number.isInteger(v) ? String(v) : String(v)) : String(v)).trim(); return s ? s : null; };
const numOf = (v: Cell): number | null => { if (typeof v === "number") return Number.isFinite(v) ? v : null; const s = str(v); if (!s) return null; const n = Number(s.replace(/,/g, "")); return Number.isFinite(n) ? n : null; };
/** A real calendar date between 1900 and 2100, else null (TRRC lists hold placeholders such as 0000-00-00). */
const validDate = (y: string, m: string, d: string): string | null => {
  const iso = `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`, t = Date.parse(`${iso}T00:00:00Z`);
  return Number.isFinite(t) && +y >= 1900 && +y <= 2100 && new Date(t).toISOString().slice(0, 10) === iso ? iso : null;
};
/** Excel serial day (1900 system) or a date string → YYYY-MM-DD; null when it is not a real date. */
export function dateOf(v: Cell): string | null {
  if (typeof v === "number" && v > 20000 && v < 80000) return new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 864e5).toISOString().slice(0, 10);
  const s = str(v);
  if (!s) return null;
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return validDate(m[1], m[2], m[3]);
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (m) return validDate(m[3].length === 2 ? (Number(m[3]) > 50 ? `19${m[3]}` : `20${m[3]}`) : m[3], m[1], m[2]);
  return null;
}
/** TRRC lists give the 8-digit API (county + unique number); numeric cells lose the leading zero. */
export function api10Of(v: Cell, countyCode: string | null = null): string | null {
  let s = str(v)?.replace(/[^0-9]/g, "") ?? "";
  if (!s) return null;
  if (s.length === 10 && s.startsWith("42")) return s;
  if (s.length === 12 && s.startsWith("42")) return s.slice(0, 10);
  if (s.length < 8) s = s.padStart(8, "0");
  if (s.length !== 8) return null;
  if (countyCode && /^\d+$/.test(countyCode) && s.slice(0, 3) !== countyCode.padStart(3, "0")) {
    // A numeric cell that dropped more than leading zeros cannot be repaired; keep it as filed.
  }
  return `42${s}`;
}
const mb = (v: Cell): number | null => { if (typeof v === "number") return v; const m = str(v)?.match(/([\d.]+)\s*(KB|MB|GB)?/i); if (!m) return null; const n = Number(m[1]); const u = (m[2] ?? "MB").toUpperCase(); return u === "KB" ? n / 1024 : u === "GB" ? n * 1024 : n; };

/** The header row of a sheet (the first row naming an API column) and its column map. */
export function headerOf(rows: Cell[][]): { row: number; columns: Map<number, Field>; scaleColumns: Map<number, string> } | null {
  for (let r = 0; r < Math.min(rows.length, 15); r++) {
    const columns = new Map<number, Field>(), scaleColumns = new Map<number, string>();
    (rows[r] ?? []).forEach((c, i) => {
      const k = typeof c === "string" ? key(c) : "";
      if (!k) return;
      const f = ALIASES[k];
      if (f && ![...columns.values()].includes(f)) columns.set(i, f);
      const sc = k.match(/^SCALE(\d+)$/);
      if (sc) scaleColumns.set(i, sc[1].length > 1 && sc[1].endsWith("5") && sc[1] !== "5" ? `${sc[1].slice(0, -1)}.5` : sc[1]);
    });
    if ([...columns.values()].includes("api10") && columns.size >= 5) return { row: r, columns, scaleColumns };
  }
  return null;
}

export interface ListSource { month: string; sourceUrl: string; sourceSha256: string; file: string | null }

/** Records of one sheet. Rows without an API or file name are skipped and counted. */
export function recordsOfSheet(sheet: Sheet, src: ListSource): { records: WellLogRecord[]; skipped: number; header: boolean } {
  const h = headerOf(sheet.rows);
  if (!h) return { records: [], skipped: sheet.rows.filter(r => r.some(c => c !== null && c !== "")).length, header: false };
  const records: WellLogRecord[] = [];
  let skipped = 0;
  for (let r = h.row + 1; r < sheet.rows.length; r++) {
    const row = sheet.rows[r] ?? [];
    if (!row.some(c => c !== null && c !== "")) continue;
    const g: Partial<Record<Field, Cell>> = {};
    for (const [i, f] of h.columns) g[f] = row[i] ?? null;
    const countyCode = str(g.countyCode ?? null);
    const api10 = api10Of(g.api10 ?? null, countyCode);
    const file = str(g.file ?? null);
    if (!api10 && !file) { skipped++; continue; }
    const typeCode = numOf(g.typeCode ?? null);
    const description = str(g.description ?? null);
    records.push({
      id: file ?? `${api10}:${src.month}:${sheet.name}:${r + 1}`,
      api10, district: str(g.district ?? null)?.padStart(2, "0") ?? null, county: str(g.county ?? null)?.toUpperCase() ?? null, countyCode: countyCode ? countyCode.padStart(3, "0") : null,
      fieldName: str(g.fieldName ?? null), fieldNumber: str(g.fieldNumber ?? null), leaseNumber: str(g.leaseNumber ?? null), leaseName: str(g.leaseName ?? null), wellNumber: str(g.wellNumber ?? null),
      operator: str(g.operator ?? null), operatorNumber: str(g.operatorNumber ?? null), permitNumber: str(g.permitNumber ?? null),
      survey: str(g.survey ?? null), section: str(g.section ?? null), abstract: str(g.abstract ?? null), block: str(g.block ?? null), oilGasCode: str(g.oilGasCode ?? null),
      topFt: numOf(g.topFt ?? null), bottomFt: numOf(g.bottomFt ?? null), totalDepthFt: numOf(g.totalDepthFt ?? null),
      logDate: dateOf(g.logDate ?? null), scanDate: dateOf(g.scanDate ?? null), imageMb: mb(g.imageSize ?? null),
      description, typeCode: typeCode !== null && Number.isInteger(typeCode) ? typeCode : null, typeLabel: typeCode !== null ? WLOG_TYPES[typeCode] ?? null : null,
      families: logFamilies(description, typeCode !== null && Number.isInteger(typeCode) ? typeCode : null), format: fileFormat(file),
      scales: [...h.scaleColumns].filter(([i]) => /^Y/i.test(String(row[i] ?? ""))).map(([, s]) => s),
      listing: { month: src.month, sourceUrl: src.sourceUrl, sourceSha256: src.sourceSha256, file: src.file, sheet: sheet.name, row: r + 1 },
    });
  }
  return { records, skipped, header: true };
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
/** "October 2026" → "2026-10". */
export function monthKey(label: string): string | null {
  const m = label.trim().match(/^([A-Za-z]+)\s+(\d{4})$/);
  const i = m ? MONTHS.indexOf(m[1].toLowerCase()) : -1;
  return m && i >= 0 ? `${m[2]}-${String(i + 1).padStart(2, "0")}` : null;
}

/** Month links on the TRRC "Well Records – GIS Well Logs" page. */
export function listLinks(html: string, base = "https://www.rrc.texas.gov"): { month: string; label: string; url: string }[] {
  const out: { month: string; label: string; url: string }[] = [], seen = new Set<string>();
  for (const m of html.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const label = m[2].replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
    const month = monthKey(label);
    if (!month || !/\/media\//.test(m[1])) continue;
    const url = new URL(m[1].replace(/&amp;/g, "&"), base).toString();
    if (seen.has(url)) continue;
    seen.add(url); out.push({ month, label, url });
  }
  return out;
}
