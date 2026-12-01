/**
 * TRRC field files:
 *  - fldtpe: Oil and Gas Field Names and Numbers (manual OGA040; 80-byte fixed
 *    records: district 1–3, field number 4–11, county code 12–14, multi-county
 *    flag 15, classification 16–20, field name 21–52).
 *  - olf334*: Oil Annual Report Field Tables (manual OGA100; "}"-delimited:
 *    year, district, field name, county, multi-county flag, discovery date,
 *    depth, oil gravity, total wells, producing wells, casinghead gas production,
 *    oil production, cumulative oil production, remarks 1–7). The table has no
 *    field number; it is joined to fldtpe by district and exact field name.
 */
import type { FieldProductionSummary } from "../../brain/contracts";

/** District as filings write it: "01", "08", "8A", "7C", "6E". */
export function normDistrict(d: string): string {
  const t = d.trim().toUpperCase();
  if (/^\d$/.test(t)) return `0${t}`;
  const m = t.match(/^0(\d[A-Z])$/);
  return m ? m[1] : t;
}
export const normFieldName = (s: string) => s.toUpperCase().replace(/\s+/g, " ").trim();

export interface BulkField { district: string; number: string; county: string; multiCounty: boolean; classification: string; name: string }
export interface BulkFieldProduction extends FieldProductionSummary {
  year: number; county: string | null; multiCounty: boolean; gravityApi: number | null; totalWells: number | null; producingWells: number | null; remarks: string[];
}

export function parseFieldNames(text: string): BulkField[] {
  const out: BulkField[] = [];
  for (const l of text.split(/\r?\n/)) {
    if (l.length < 52) continue;
    const number = l.slice(3, 11);
    if (!/^\d{8}$/.test(number)) continue;
    out.push({ district: normDistrict(l.slice(0, 3)), number, county: l.slice(11, 14), multiCounty: l[14] === "*", classification: l.slice(15, 20).trim(), name: normFieldName(l.slice(20, 52)) });
  }
  return out;
}

const n = (s: string | undefined) => { const t = s?.trim().replace(/,/g, ""); if (!t || t === "N/A") return null; const v = Number(t); return Number.isFinite(v) ? v : null; };
const mdy = (s: string | undefined) => { const m = s?.trim().match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/); return m ? `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : null; };

export function parseOilFieldTable(text: string, names: BulkField[], source: { file: string; sha256: string }): BulkFieldProduction[] {
  const byName = new Map<string, BulkField>();
  for (const f of names) { const k = `${f.district}|${f.name}`; const o = byName.get(k); if (!o || (o.classification !== "OIL" && f.classification === "OIL")) byName.set(k, f); }
  const out: BulkFieldProduction[] = [];
  for (const l of text.split(/\r?\n/)) {
    const f = l.split("}");
    if (f.length < 13 || !/^\d{4}$/.test(f[0].trim())) continue;
    const year = Number(f[0]), district = normDistrict(f[1]), fieldName = normFieldName(f[2]);
    const hit = byName.get(`${district}|${fieldName}`);
    const oil = n(f[11]), gas = n(f[10]), producing = n(f[9]);
    out.push({
      fieldNo: hit?.number ?? "", fieldName, district, discoveryDate: mdy(f[5]), depthFt: n(f[6]),
      cumulativeOilBbl: n(f[12]), cumulativeGasMcf: null, asOf: String(year),
      annual: [{ year, oilBbl: oil, gasMcf: gas, wells: producing }],
      source: { dataset: "TRRC Oil Annual Report Field Tables (olf334)", file: source.file, sha256: source.sha256 },
      year, county: f[3]?.trim() && f[3].trim() !== "N/A" ? f[3].trim() : null, multiCounty: f[4]?.trim() === "M", gravityApi: n(f[7]), totalWells: n(f[8]), producingWells: producing,
      remarks: f.slice(13, 20).map(x => x.trim()).filter(Boolean),
    });
  }
  return out;
}
