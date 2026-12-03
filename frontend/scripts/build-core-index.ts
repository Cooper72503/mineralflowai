/**
 * Core availability and core analyses from openly licensed public lists, for lib/intelligence/formation/cores.ts.
 *
 *   npx tsx scripts/build-core-index.ts --crc <usgs-crc-tx-cores.csv> --farnsworth <farnsworth-legacy-core.json> [--out lib/intelligence/formation/data]
 *
 * Inputs, each fetched by hand and recorded in cores.ts (CORE_DATASETS) with its terms, URL and SHA-256:
 *  - the USGS Core Research Center Well Catalog's CSV export of Texas cores (U.S. public domain);
 *  - the "Farnsworth Unit Legacy Core Data" workbook on NETL EDX (Open Data Commons Attribution License), converted
 *    to JSON of its cells (sheet → rows → {column letter: value}) without changing a value.
 * Well names, lease names and operators are not written (no personal names in committed data).
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { normaliseFormation } from "../lib/geology/formations";

const args = process.argv.slice(2);
const flag = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const out = flag("--out") ?? "lib/intelligence/formation/data";

function csv(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; continue; }
    if (ch === '"') q = true; else if (ch === ",") { row.push(cell); cell = ""; } else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(c => c.trim()));
}
const api10 = (s: string | null | undefined) => { const d = String(s ?? "").replace(/\D/g, ""); return d.length >= 10 ? d.slice(0, 10) : d.length === 8 ? `42${d}` : null; };
const num = (s: string | null | undefined) => { const t = String(s ?? "").trim(); return t && Number.isFinite(Number(t)) ? Number(t) : null; };

const crcPath = flag("--crc");
if (crcPath) {
  const [head, ...rows] = csv(readFileSync(crcPath, "utf8"));
  const col = (n: string) => head.indexOf(n);
  const yes = (s: string) => s === "T" || /^yes$/i.test(s);
  const cores = rows.map(r => {
    const filed = r[col("Formation")]?.trim() || null, n = filed && filed !== "UNKNOWN" ? normaliseFormation(filed.replace(/\//g, " ")) : null;
    return { library: r[col("Lib Num")], api10: api10(r[col("API Num")]), county: r[col("County")] || null, formationFiled: filed, canonical: n?.canonical ?? null, canonicalMatch: n?.match ?? null, age: r[col("Age")] || null,
      topFt: num(r[col("Min Depth")]), baseFt: num(r[col("Max Depth")]), type: r[col("Type")] || null, photos: yes(r[col("Photos")]), thinSections: yes(r[col("Thin Sec")]), analysis: yes(r[col("Analysis")]),
      lat: num(r[col("Latitude")]), lng: num(r[col("Longitude")]), coordinateSource: r[col("Source")] || null, restriction: r[col("Security Flag")] || null };
  });
  writeFileSync(path.join(out, "cores-usgs-crc-texas.json"), JSON.stringify({ dataset: "usgs-crc-texas-cores", rows: cores }, null, 0));
  console.log(`USGS CRC: ${cores.length} Texas core intervals, ${cores.filter(c => c.api10).length} with an API number, ${cores.filter(c => c.canonical).length} with a recognised formation`);
}

const fwPath = flag("--farnsworth");
if (fwPath) {
  const book = JSON.parse(readFileSync(fwPath, "utf8")) as Record<string, Record<string, string | null>[]>;
  // Summary sheet: well number (A) and API (B), from the first data row on.
  const wells = new Map<string, { api10: string | null }>();
  for (const r of book.Summary ?? []) { const w = r.A?.trim(); const a = api10(r.B); if (w && a && /^\d+-\d+$/.test(w)) wells.set(w, { api10: a }); }
  // Measurements: A well, B depth, C horizontal permeability (mD), D vertical permeability (mD), E porosity (%).
  // Only rows that fill column E are unambiguous: in rows without it, column D holds values the workbook's own
  // summary averages as vertical permeability although they sit in the porosity range, so neither reading is
  // safe and those rows are left out (counted).
  const samples: { well: string; depthFt: number; horizontalPermMd: number | null; verticalPermMd: number | null; porosityPct: number }[] = [];
  let ambiguous = 0, other = 0;
  for (const r of (book.Measurements ?? []).slice(5)) {
    const w = r.A?.trim(), d = num(r.B), e = num(r.E);
    if (!w || d === null) { other++; continue; }
    if (e === null) { ambiguous++; continue; }
    samples.push({ well: w, depthFt: d, horizontalPermMd: num(r.C), verticalPermMd: num(r.D), porosityPct: e });
  }
  const used = [...new Set(samples.map(s => s.well))].sort();
  writeFileSync(path.join(out, "core-analyses-farnsworth.json"), JSON.stringify({ dataset: "netl-edx-farnsworth-legacy-core", formation: "Morrow", wells: used.map(w => ({ well: w, api10: wells.get(w)?.api10 ?? null })), samples, leftOut: { ambiguousColumns: ambiguous, incomplete: other } }, null, 0));
  console.log(`Farnsworth: ${samples.length} samples from ${used.length} wells; left out ${ambiguous} rows with ambiguous columns and ${other} incomplete rows`);
}
