/**
 * Read a Railroad Commission Form W-2 (oil well completion or recompletion
 * report) from its electronic filing, as TRRC renders it to PDF.
 *
 * Input is the page text with one line per printed row (pdfjs text items grouped
 * by baseline). Every value is taken from its labelled field; a blank field stays
 * null and is listed, never filled. The result is well-level evidence: the
 * operator's completion record for one wellbore on one date.
 */

export interface W2Perforation { fromFt: number; toFt: number; openHole: boolean }
export interface W2FormationTop { formation: string; encountered: boolean | null; tvdFt: number | null; mdFt: number | null; remarks: string }
export interface W2Record {
  api10: string | null; wellNo: string | null; lease: string | null; field: string | null; rrcLease: string | null; fieldNumber: string | null; district: string | null;
  location: { section: string; block: string; survey: string; abstract: string | null } | null;
  filingStatus: string | null; filedOn: string | null; wellType: string | null; completedOn: string | null;
  spudOn: string | null; firstProductionOn: string | null;
  producingWellsOnLease: number | null; leaseAcres: number | null;
  elevation: { ft: number; datum: string } | null;
  totalDepthTvdFt: number | null; totalDepthMdFt: number | null; plugBackTvdFt: number | null;
  recompletion: boolean | null;
  logsRun: string[];
  perforations: W2Perforation[];
  formationTops: W2FormationTop[];
  potentialTest: { testedOn: string | null; hours: number | null; oilBopd: number | null; gasMcfd: number | null; waterBwpd: number | null; gravityApi: number | null; gor: number | null } | null;
  /** Labelled fields the filing leaves blank or "N/A". */
  blank: string[];
}

const num = (s: string | undefined) => { const v = s === undefined ? NaN : Number(s.replace(/,/g, "")); return Number.isFinite(v) ? v : null; };
const date = (s: string | undefined) => { const m = s?.match(/^(\d{2})\/(\d{2})\/(\d{4})$/); return m ? `${m[3]}-${m[1]}-${m[2]}` : null; };

/** Lines between a section heading and the first of the given stop patterns. */
function section(lines: string[], start: RegExp, stops: RegExp[]): string[] {
  const i = lines.findIndex(l => start.test(l));
  if (i < 0) return [];
  const out: string[] = [];
  for (const l of lines.slice(i + 1)) { if (stops.some(s => s.test(l))) break; out.push(l); }
  return out;
}

export function parseW2(text: string): W2Record {
  const lines = text.split("\n").map(l => l.trim()).filter(Boolean);
  const all = lines.join("\n");
  const get = (re: RegExp) => all.match(re)?.[1]?.trim();
  const blank: string[] = [];
  const need = <T,>(label: string, v: T | null | undefined): T | null => { if (v === null || v === undefined || v === "") { blank.push(label); return null; } return v; };

  const leaseLine = all.match(/^Lease\s+(.+?)\s+Field\s+(.+)$/m);
  // Location: the labelled Section/Block/Survey fields, or — on filings that leave
  // them empty — the same facts written into the Survey field ("SEC. 278, BLOCK G, WT RR CO.").
  const fields = all.match(/Section:[ \t]*([^,\n]*),[ \t]*Block:[ \t]*([^,\n]*),[ \t]*Survey:[ \t]*([^\n]*?),[ \t]*Abstract:[ \t]*([^\s,]*)/);
  const written = fields?.[3].match(/^SEC(?:TION)?\.?[ \t]*([\w-]+),[ \t]*(?:BLOCK|BLK)\.?[ \t]*([\w-]+),[ \t]*(.+?)\.?$/i);
  const loc = fields && fields[1].trim() && fields[2].trim() ? [fields[1], fields[2], fields[3], fields[4]] : written && fields ? [written[1], written[2], written[3], fields[4]] : null;
  const elev = all.match(/Elevation\s+(\d+(?:\.\d+)?)\s+(GL|GR|KB|RKB|DF)\b/);
  const logs = [get(/Type\(s\) of electric or other log\(s\)[ \t]+(.+)$/m), get(/Electric Log Other Description:[ \t]*(.+)$/m)].filter((x): x is string => !!x && !/^(N\/A|None)$/i.test(x)).flatMap(s => s.split(/\s*,\s*/)).filter(Boolean);

  const perforations = section(lines, /^PRODUCING\/INJECTION\/DISPOSAL INTERVAL$/, [/^Page \d+ of \d+/, /^ACID, FRACTURE/])
    .map(l => l.match(/^\d+\s+(Yes|No)\s+L?\s*(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)$/))
    .filter((m): m is RegExpMatchArray => !!m)
    .map(m => ({ fromFt: Number(m[2]), toFt: Number(m[3]), openHole: m[1] === "Yes" }))
    .sort((a, b) => a.fromFt - b.fromFt);

  const formationTops = section(lines, /^FORMATION RECORD$/, [/^Do the producing interval/, /^REMARKS$/])
    .filter(l => !/^(Is formation|Formations Encountere|N\/A)$/i.test(l) && !/^Formations\s+Encountere/i.test(l))
    .map(l => l.match(/^(.+?)\s+(Yes|No)\s+(\d+(?:\.\d+)?)(?:\s+(\d+(?:\.\d+)?))?\s*(.*)$/))
    .filter((m): m is RegExpMatchArray => !!m)
    .map(m => ({ formation: m[1].trim(), encountered: m[2] === "Yes", tvdFt: num(m[3]), mdFt: num(m[4]), remarks: m[5].trim() }));

  const ip = section(lines, /^CALCULATED 24-HOUR RATE$/, [/^CASING RECORD$/]).join("\n");
  const ipOil = num(ip.match(/^Oil\s+(\d+(?:\.\d+)?)/m)?.[1]), ipGas = num(ip.match(/Gas\s+(\d+(?:\.\d+)?)/m)?.[1]);
  const ipWater = num(ip.match(/^Water\s+(\d+(?:\.\d+)?)/m)?.[1]), gravity = num(ip.match(/Oil Gravity - API - 60\.:\s*(\d+(?:\.\d+)?)/)?.[1]);
  const testedOn = date(get(/Date of Production\s+(\d{2}\/\d{2}\/\d{4})/));
  const gor = num(get(/Gas - Oil\s+(\d+(?:\.\d+)?)/) ?? undefined);
  const potentialTest = ipOil !== null || ipGas !== null || ipWater !== null || gravity !== null ? { testedOn, hours: num(get(/Number of hours\s+(\d+(?:\.\d+)?)/)), oilBopd: ipOil, gasMcfd: ipGas, waterBwpd: ipWater, gravityApi: gravity, gor: gor && gor > 0 ? gor : null } : null;
  if (!potentialTest) blank.push("initial potential test");
  if (!perforations.length) blank.push("producing interval (perforations)");
  if (!formationTops.length) blank.push("formation record (tops)");
  if (!logs.length) blank.push("logs run");

  const wellType = all.match(/Well Type:\s*(.+?)\s+Completion or Recompletion\s+(\d{2}\/\d{2}\/\d{4})/);
  const apiM = all.match(/^API\s+42-(\d{3})-(\d{5})/m);
  return {
    api10: need("API", apiM ? `42${apiM[1]}${apiM[2]}` : null),
    wellNo: need("well number", get(/Well No\.:\s*(\S+)/)), lease: need("lease", leaseLine?.[1]?.trim()), field: need("field", leaseLine?.[2]?.trim()),
    rrcLease: need("RRC lease", get(/RRC Lease\s+(\d+)/)), fieldNumber: need("field number", get(/Field No\.:\s*(\d+)/)), district: need("district", get(/RRC District\s+(\w+)/)),
    location: loc ? { section: loc[0].trim(), block: loc[1].trim(), survey: loc[2].trim(), abstract: loc[3] || null } : need("survey location", null),
    filingStatus: get(/Status:\s*(\w+)/) ?? null, filedOn: date(get(/^.*Date:\s*(\d{2}\/\d{2}\/\d{4})$/m)),
    wellType: wellType?.[1]?.trim() ?? null, completedOn: date(wellType?.[2]),
    spudOn: need("spud date", date(get(/Spud\s+(\d{2}\/\d{2}\/\d{4})/))), firstProductionOn: need("first production date", date(get(/Date of first production after rig\s+(\d{2}\/\d{2}\/\d{4})/))),
    producingWellsOnLease: need("producing wells on lease", num(get(/this field \(reservoir\) including this\s+(\d+)/))), leaseAcres: need("lease acres", num(get(/Total number of acres in\s+([\d,]+(?:\.\d+)?)/))),
    elevation: elev ? { ft: Number(elev[1]), datum: elev[2] } : need("elevation", null),
    totalDepthTvdFt: need("total depth (TVD)", num(get(/Total depth TVD\s+(\d+(?:\.\d+)?)/))), totalDepthMdFt: num(get(/Total depth MD\s+(\d+(?:\.\d+)?)/)),
    plugBackTvdFt: num(get(/Plug back depth TVD\s+(\d+(?:\.\d+)?)/)),
    recompletion: /Recompletion or\s+Yes/.test(all) ? true : /Recompletion or\s+No/.test(all) ? false : null,
    logsRun: logs, perforations, formationTops, potentialTest, blank,
  };
}
