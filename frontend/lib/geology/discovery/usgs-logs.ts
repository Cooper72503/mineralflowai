/**
 * USGS scanned historical well and geophysical logs, Texas (ScienceBase data
 * release 10.5066/P973SMX5, version 2.1, September 2025; CC0). The index lists
 * each scanned log with its county, well name, operator, log type, depth range
 * and survey location; the scans ship in county archives of several gigabytes.
 *
 * The index carries no API numbers or coordinates for Gaines County, so logs are
 * matched to a field by survey block, section and survey name — the same legal
 * location TRRC records for each well.
 */
export const USGS_LOG_RELEASE = {
  itemId: "64da9e5fd34ef477cf3ee769",
  doi: "10.5066/P973SMX5",
  title: "A dataset of scanned historical well and geophysical logs from 229 counties in Texas, 1918–2020 (ver. 2.1, September 2025)",
  rights: "Creative Commons Zero v1.0 Universal (public domain)",
  indexFile: "Log_Scan_Database.csv",
} as const;

/**
 * MineralFlow's archived copy of the release's index (Log_Scan_Database.csv), retrieved from ScienceBase on
 * 2026-11-23. Used when ScienceBase is unreachable (since late November 2026 it answers scripted requests with a
 * bot challenge, which MineralFlow does not work around). The scans themselves remain on the release's public S3
 * archive. SHA-256 of the uncompressed CSV below.
 */
export const ARCHIVED_INDEX = { file: "data/usgs-log-index.csv.gz", sha256: "dcebc193fb536c616d27cd5e803ffdba27d067f067b387ef7dcef5104d01feeb", retrieved: "2026-11-23" } as const;
/** Public S3 location of a county archive in the release. */
export const archiveUrl = (name: string) => `https://prod-is-usgs-sb-prod-publish.s3.amazonaws.com/${USGS_LOG_RELEASE.itemId}/${name}.zip`;

export interface UsgsLogRow { scanId: string; county: string; wellName: string; owner: string; recorded: string | null; category: string; type: string; topFt: number | null; bottomFt: number | null; totalDepthFt: number | null; kbFt: number | null; dfFt?: number | null; glFt?: number | null; lat?: number | null; lng?: number | null; section: string | null; block: string | null; survey: string | null; location: string; archive: string; row: number }
export interface SurveyCell { survey: string; block: string; section: string }

/** "W. T. RR.", "WTRR", "WT RR CO", "W.T.R.R. Co." → "WTRR". */
export const surveyKey = (s: string) => s.toUpperCase().replace(/\bCO(MPANY)?\b\.?/g, "").replace(/[^A-Z0-9]/g, "");

function csvRows(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = [], field = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { field += '"'; i++; } else if (c === '"') q = false; else field += c; }
    else if (c === '"') q = true; else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(field); rows.push(row); row = []; field = ""; }
    else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

export function parseUsgsIndex(text: string): UsgsLogRow[] {
  const [head, ...body] = csvRows(text.replace(/^﻿/, ""));
  const col = (n: string) => { const i = head.indexOf(n); if (i < 0) throw Error(`USGS index lacks the ${n} column; its layout changed.`); return i; };
  const ix = Object.fromEntries(["county_scan_id", "County", "Well_Name", "Owner", "Record_Date", "Log_Category", "Log_Type", "Top_Depth", "Bottom_Depth", "Well_Total_Depth", "Elev_KB", "Survey_Section", "Survey_Block", "Survey_Name", "Location_Of_Well", "Scan_File_Location"].map(n => [n, col(n)]));
  for (const n of ["Elev_DF", "Elev_GL", "Latitude", "Longitude"]) { const i = head.indexOf(n); if (i >= 0) ix[n] = i; }
  const val = (r: string[], n: string) => { if (ix[n] === undefined) return null; const v = (r[ix[n]] ?? "").trim(); return v === "" || v === "-999" ? null : v; };
  const n = (r: string[], k: string) => { const v = Number(val(r, k)); return Number.isFinite(v) && val(r, k) !== null ? v : null; };
  return body.filter(r => r.length > 1).map((r, i) => ({ scanId: val(r, "county_scan_id") ?? "", county: val(r, "County") ?? "", wellName: val(r, "Well_Name") ?? "", owner: val(r, "Owner") ?? "", recorded: val(r, "Record_Date"),
    category: val(r, "Log_Category") ?? "", type: val(r, "Log_Type") ?? "", topFt: n(r, "Top_Depth"), bottomFt: n(r, "Bottom_Depth"), totalDepthFt: n(r, "Well_Total_Depth"), kbFt: n(r, "Elev_KB"), dfFt: n(r, "Elev_DF"), glFt: n(r, "Elev_GL"), lat: n(r, "Latitude"), lng: n(r, "Longitude"),
    section: val(r, "Survey_Section"), block: val(r, "Survey_Block"), survey: val(r, "Survey_Name"), location: val(r, "Location_Of_Well") ?? "", archive: val(r, "Scan_File_Location") ?? "", row: i + 2 }));
}

/** Logs in the given county whose survey block and section hold the field's wells; those crossing `depthFt` are flagged as covering the target interval. */
export function usgsLogsForField(rows: UsgsLogRow[], county: string, cells: SurveyCell[], interval?: { topFt: number; baseFt: number }) {
  const keys = new Set(cells.map(c => `${surveyKey(c.survey)}|${c.block.toUpperCase()}|${c.section}`));
  return rows.filter(r => r.county.toUpperCase() === county.toUpperCase() && r.section && r.block && r.survey && keys.has(`${surveyKey(r.survey)}|${r.block.toUpperCase()}|${r.section}`))
    .map(r => ({ ...r, coversInterval: interval && r.topFt !== null && r.bottomFt !== null ? r.topFt <= interval.topFt && r.bottomFt >= interval.baseFt : null }));
}
