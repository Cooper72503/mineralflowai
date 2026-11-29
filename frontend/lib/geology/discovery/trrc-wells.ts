/**
 * Statewide TRRC well connectors: any Texas well's location and map status, the
 * wells around a point or inside a box, TRRC field names and numbers, and the
 * wells TRRC lists for a field or an API — without the county index the Mineral
 * Finder screens.
 *
 *  - TRRC public GIS (RRC_Public_Viewer_Srvs/MapServer): layer 1 Well Locations,
 *    layer 9 horizontal/directional surface locations. Symbols are TRRC's map
 *    classification (oil, gas, dry hole, plugged, injection, permitted …).
 *  - TRRC Wellbore Query (EWA): district, lease number, well number, field,
 *    operator, county, schedule and API depth per wellbore–lease association.
 *  - TRRC field search (EWA field query): field names and numbers statewide.
 *
 * Lease names are not returned: they are often family names and the lease
 * number identifies the lease.
 */
import * as cheerio from "cheerio";

export const GIS = "https://gis.rrc.texas.gov/server/rest/services/rrc_public/RRC_Public_Viewer_Srvs/MapServer";
const EWA = "https://webapps2.rrc.texas.gov/EWA/wellboreQueryAction.do";
const FIELD_QUERY = "https://webapps2.rrc.texas.gov/EWA/fieldQueryAction.do";
const HEADERS = { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36", Accept: "text/html,application/xhtml+xml,application/xml,application/json" };
export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

/** A TRRC request with a time limit, retried twice after a pause on a dropped connection or server error. TRRC can stall or reset connections under load. */
export async function request(fetcher: Fetcher, url: string, init: RequestInit = {}, timeoutMs = 45_000): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    try {
      const r = await fetcher(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
      if (r.status >= 500 && attempt < 3) { await new Promise(res => setTimeout(res, 2000 * attempt)); continue; }
      return r;
    } catch (e) {
      if (attempt >= 3) throw Error(`TRRC did not answer ${new URL(url).host} after three attempts (${e instanceof Error ? e.message : String(e)}).`);
      await new Promise(res => setTimeout(res, 2000 * attempt));
    }
  }
}

/** A fetcher whose every request gets the same time limit and retries. */
export const retrying = (fetcher: Fetcher, timeoutMs = 60_000): Fetcher => (url, init) => request(fetcher, url, init, timeoutMs);

export type WellCategory = "oil" | "gas" | "oil_gas" | "dry" | "plugged_oil" | "plugged_gas" | "plugged_oil_gas" | "plugged" | "shut_in" | "injection" | "water_supply" | "location_only" | "other";
/** TRRC map symbol → category. "Location only" is a permitted, cancelled or abandoned location that was never drilled. */
export function categorize(symbol: string): WellCategory {
  const s = symbol.toLowerCase();
  if (/dry hole/.test(s)) return "dry";
  if (/plugged/.test(s)) return /oil/.test(s) && /gas/.test(s) ? "plugged_oil_gas" : /oil/.test(s) ? "plugged_oil" : /gas/.test(s) ? "plugged_gas" : "plugged";
  if (/shut[- ]?in/.test(s)) return "shut_in";
  if (/injection|disposal/.test(s)) return "injection";
  if (/permitted|cancel|abandoned location/.test(s)) return "location_only";
  if (/water supply/.test(s)) return "water_supply";
  if (/oil\s*\/\s*gas/.test(s)) return "oil_gas";
  if (/\boil\b/.test(s)) return "oil";
  if (/\bgas\b/.test(s)) return "gas";
  return "other";
}

export interface GisWell { api10: string; lat: number; lng: number; symbol: string; category: WellCategory; locationSource: string | null; layer: 1 | 9 }

const MI_PER_DEG_LAT = 69.0;
export function milesBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 3958.8, toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat), dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
/** Compass bearing from a to b, degrees clockwise from north. */
export function bearingDeg(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const dx = (b.lng - a.lng) * Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180), dy = b.lat - a.lat;
  return Math.round(((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360);
}

interface ArcFeature { attributes: Record<string, unknown> }
async function arcQuery(layer: 1 | 9, params: Record<string, string>, fetcher: Fetcher): Promise<ArcFeature[]> {
  const out: ArcFeature[] = [];
  for (let offset = 0; offset < 20_000; offset += 1000) {
    const body = new URLSearchParams({ outFields: layer === 1 ? "API,GIS_SYMBOL_DESCRIPTION,GIS_LOCATION_SOURCE,GIS_LAT83,GIS_LONG83" : "API,GIS_SYMBOL_DESCRIPTION,GIS_LOCATION_SOURCE,GIS_LAT83,GIS_LONG83",
      returnGeometry: "false", f: "json", resultOffset: String(offset), resultRecordCount: "1000", orderByFields: "OBJECTID", ...params });
    const r = await request(fetcher, `${GIS}/${layer}/query`, { method: "POST", headers: { ...HEADERS, "Content-Type": "application/x-www-form-urlencoded" }, body });
    if (!r.ok) throw Error(`TRRC GIS layer ${layer} answered ${r.status}.`);
    const d = await r.json() as { error?: { message?: string }; features?: ArcFeature[]; exceededTransferLimit?: boolean };
    if (d.error || !Array.isArray(d.features)) throw Error(`TRRC GIS layer ${layer}: ${d.error?.message ?? "no features in the answer"}`);
    out.push(...d.features);
    if (!d.exceededTransferLimit || d.features.length < 1000) break;
  }
  return out;
}
function gisWell(f: ArcFeature, layer: 1 | 9): GisWell | null {
  const a = f.attributes, api8 = String(a.API ?? ""), lat = Number(a.GIS_LAT83), lng = Number(a.GIS_LONG83);
  if (!/^\d{8}$/.test(api8) || !Number.isFinite(lat) || !Number.isFinite(lng) || lat === 0) return null;
  const symbol = String(a.GIS_SYMBOL_DESCRIPTION ?? "");
  return { api10: `42${api8}`, lat, lng, symbol, category: categorize(symbol), locationSource: a.GIS_LOCATION_SOURCE ? String(a.GIS_LOCATION_SOURCE) : null, layer };
}
const dedupe = (wells: GisWell[]) => [...new Map(wells.sort((a, b) => a.layer - b.layer).map(w => [w.api10, w])).values()];

/** Locations and map status for the given wells (10-digit APIs). Layer 1 first; layer 9 for horizontal surface locations it lacks. */
export async function gisWellsByApi(api10s: string[], fetcher: Fetcher = fetch): Promise<Map<string, GisWell>> {
  const found = new Map<string, GisWell>();
  const ids = [...new Set(api10s.filter(a => /^42\d{8}$/.test(a)).map(a => a.slice(2)))];
  for (const layer of [1, 9] as const) {
    const missing = ids.filter(a => !found.has(`42${a}`));
    for (let i = 0; i < missing.length; i += 200) {
      const where = `API IN (${missing.slice(i, i + 200).map(a => `'${a}'`).join(",")})`;
      for (const f of await arcQuery(layer, { where }, fetcher)) { const w = gisWell(f, layer); if (w && !found.has(w.api10)) found.set(w.api10, w); }
    }
  }
  return found;
}

/** Every mapped well within `radiusMiles` of a point, nearest first. */
export async function gisWellsNear(lat: number, lng: number, radiusMiles: number, fetcher: Fetcher = fetch): Promise<(GisWell & { distanceMiles: number; bearingDeg: number })[]> {
  const params = { geometry: `${lng},${lat}`, geometryType: "esriGeometryPoint", inSR: "4326", distance: String(radiusMiles), units: "esriSRUnit_StatuteMile", spatialRel: "esriSpatialRelIntersects", where: "1=1" };
  const wells: GisWell[] = [];
  for (const layer of [1, 9] as const) for (const f of await arcQuery(layer, params, fetcher)) { const w = gisWell(f, layer); if (w) wells.push(w); }
  return dedupe(wells).map(w => ({ ...w, distanceMiles: Math.round(milesBetween({ lat, lng }, w) * 1000) / 1000, bearingDeg: bearingDeg({ lat, lng }, w) }))
    .filter(w => w.distanceMiles <= radiusMiles + 1e-9).sort((a, b) => a.distanceMiles - b.distanceMiles);
}

/** Every mapped well inside a latitude/longitude box. */
export async function gisWellsInBox(box: { latMin: number; latMax: number; lngMin: number; lngMax: number }, fetcher: Fetcher = fetch): Promise<GisWell[]> {
  const params = { geometry: JSON.stringify({ xmin: box.lngMin, ymin: box.latMin, xmax: box.lngMax, ymax: box.latMax, spatialReference: { wkid: 4326 } }), geometryType: "esriGeometryEnvelope", inSR: "4326", spatialRel: "esriSpatialRelIntersects", where: "1=1" };
  const wells: GisWell[] = [];
  for (const layer of [1, 9] as const) for (const f of await arcQuery(layer, params, fetcher)) { const w = gisWell(f, layer); if (w) wells.push(w); }
  return dedupe(wells);
}

/** A box `bufferMiles` beyond the extent of a set of points. */
export function bufferBox(points: { lat: number; lng: number }[], bufferMiles: number) {
  const lat = points.map(p => p.lat), lng = points.map(p => p.lng);
  const latMid = (Math.min(...lat) + Math.max(...lat)) / 2;
  const dLat = bufferMiles / MI_PER_DEG_LAT, dLng = bufferMiles / (MI_PER_DEG_LAT * Math.cos((latMid * Math.PI) / 180));
  return { latMin: Math.min(...lat) - dLat, latMax: Math.max(...lat) + dLat, lngMin: Math.min(...lng) - dLng, lngMax: Math.max(...lng) + dLng };
}

// ─── TRRC Wellbore Query and field search ──────────────────────────────────

export interface WellboreRow { api10: string; district: string; leaseNumber: string | null; wellNumber: string | null; field: string; operator: string | null; county: string | null; onSchedule: boolean | null; apiDepthFt: number | null }

/** Rows of the Wellbore Query result grid (one per wellbore–lease association). Lease names are dropped. */
export function parseWellboreTable(html: string): WellboreRow[] {
  const $ = cheerio.load(html);
  const grid = $("table.DataGrid").first();
  const rows: WellboreRow[] = [];
  grid.find("> tbody > tr, > tr").each((_, tr) => {
    const tds = $(tr).children("td");
    if (tds.length < 10) return;
    const cell = (i: number) => $(tds[i]).text().replace(/\s+/g, " ").trim();
    const api8 = cell(0).match(/\b(\d{8})\b/)?.[1];
    if (!api8) return;
    const depth = Number(cell(9).replace(/,/g, ""));
    rows.push({ api10: `42${api8}`, district: cell(1), leaseNumber: cell(2).match(/^(\d+)/)?.[1] ?? null, wellNumber: cell(4) || null, field: cell(5), operator: cell(6) || null, county: cell(7) || null,
      onSchedule: cell(8) === "Y" ? true : cell(8) === "N" ? false : null, apiDepthFt: cell(9) && Number.isFinite(depth) && depth > 0 ? depth : null });
  });
  return rows;
}
export const wellboreResultCount = (html: string) => { const m = html.match(/([\d,]+)\s+results?/); return m ? Number(m[1].replace(/,/g, "")) : null; };

/** A Wellbore Query session, reused for a few minutes: opening one is the slowest TRRC call. */
let session: { cookie: string; form: string; at: number; fetcher: Fetcher } | null = null;
async function ewaSession(fetcher: Fetcher, fresh = false): Promise<{ cookie: string; form: string }> {
  if (!fresh && session && session.fetcher === fetcher && Date.now() - session.at < 5 * 60_000) return session;
  const g = await request(fetcher, EWA, { headers: HEADERS });
  const id = g.headers.get("set-cookie")?.match(/JSESSIONID=([^;]+)/)?.[1];
  const form = await g.text();
  if (!id) throw Error("TRRC did not open a wellbore-query session.");
  session = { cookie: `JSESSIONID=${id}`, form, at: Date.now(), fetcher };
  return session;
}
/** One search, every page: TRRC serves at most 200 rows a page and pages by offset. */
async function ewaSearch(args: Record<string, string>, fetcher: Fetcher, maxRows = 5000, retried = false): Promise<{ rows: WellboreRow[]; reported: number | null }> {
  const { cookie } = await ewaSession(fetcher, retried);
  const rows: WellboreRow[] = [];
  let reported: number | null = null;
  for (let offset = 0; offset < maxRows; offset += 200) {
    const body = new URLSearchParams({ "searchArgs.scheduleTypeArg": "Both", methodToCall: "search", "pager.pageSize": "200", "pager.offset": String(offset), ...args });
    const r = await request(fetcher, EWA, { method: "POST", headers: { ...HEADERS, "Content-Type": "application/x-www-form-urlencoded", Cookie: cookie }, body });
    if (!r.ok) throw Error(`TRRC wellbore query answered ${r.status}.`);
    const html = await r.text();
    // An expired reused session returns the search form instead of a result grid: open a new one once.
    if (offset === 0 && !/DataGrid|results?\b/i.test(html) && !retried) return ewaSearch(args, fetcher, maxRows, true);
    reported ??= wellboreResultCount(html);
    const page = parseWellboreTable(html);
    rows.push(...page);
    if (!page.length || reported === null || rows.length >= reported) break;
  }
  return { rows, reported };
}

/** The Wellbore Query's rows for one API (every lease and field the wellbore is associated with). */
export async function wellboreByApi(api10: string, fetcher: Fetcher = fetch): Promise<WellboreRow[]> {
  if (!/^42\d{8}$/.test(api10)) throw Error("A Texas API is 10 digits beginning 42.");
  const args = { "searchArgs.apiNoPrefixArg": api10.slice(2, 5), "searchArgs.apiNoSuffixArg": api10.slice(5) };
  const first = (await ewaSearch(args, fetcher, 200)).rows;
  // Lookups can share one session concurrently; keep only rows for this API, and if another search's rows came back, ask again on a new session.
  const mine = first.filter(r => r.api10 === api10);
  return mine.length || !first.length ? mine : (await ewaSearch(args, fetcher, 200, true)).rows.filter(r => r.api10 === api10);
}

/** Every wellbore TRRC associates with a field, optionally within one county (3-digit county code). */
export async function wellboreByField(fieldNumber: string, countyCode: string | null, fetcher: Fetcher = fetch): Promise<{ rows: WellboreRow[]; reported: number | null }> {
  if (!/^\d{8}$/.test(fieldNumber)) throw Error("A TRRC field number is 8 digits.");
  return ewaSearch({ "searchArgs.fieldNumbersArg": fieldNumber, ...(countyCode ? { "searchArgs.countyCodeArg": countyCode } : {}) }, fetcher);
}

export interface TrrcField { name: string; number: string }
export function parseFieldSearch(xml: string): TrrcField[] {
  return [...xml.matchAll(/<FieldVO\s+FldNm_OgFld="([^"]*)"\s+FldNmbr_OgFld="(\d{8})"\s*\/>/g)].map(m => ({ name: m[1].replace(/&amp;/g, "&").replace(/&quot;/g, '"'), number: m[2] }));
}
/** TRRC oil and gas fields whose names begin with, contain or equal `name` (statewide). */
export async function searchFields(name: string, rule: "beginsWith" | "contains" | "exactMatch" = "contains", fetcher: Fetcher = fetch): Promise<TrrcField[]> {
  const q = new URLSearchParams({ methodToCall: "searchByName", name: name.trim().toUpperCase(), wildcard: rule, searchType: "" });
  const r = await request(fetcher, `${FIELD_QUERY}?${q}`, { headers: HEADERS });
  if (!r.ok) throw Error(`TRRC field search answered ${r.status}.`);
  const text = await r.text();
  if (!/<rrcResponse/.test(text)) throw Error("TRRC field search returned an unexpected page.");
  return parseFieldSearch(text);
}

let countyCodes: Map<string, string> | null = null;
/** County name → TRRC 3-digit county code, read from the Wellbore Query form. */
export async function countyCode(county: string, fetcher: Fetcher = fetch): Promise<string | null> {
  if (!countyCodes) {
    const { form } = await ewaSession(fetcher);
    countyCodes = new Map([...form.matchAll(/<option value="(\d{3})"[^>]*>\s*([A-Z][A-Z .'-]+?)\s*</g)].map(m => [m[2].trim().toUpperCase(), m[1]]));
    if (countyCodes.size < 200) { countyCodes = null; throw Error("TRRC county list could not be read from the wellbore query."); }
  }
  return countyCodes.get(county.replace(/\s*COUNTY$/i, "").trim().toUpperCase()) ?? null;
}
/** TRRC 3-digit county code (API digits 3–5) → county name. */
export async function countyName(code: string, fetcher: Fetcher = fetch): Promise<string | null> {
  if (!countyCodes) await countyCode("ANDREWS", fetcher);
  for (const [name, c] of countyCodes ?? []) if (c === code) return name;
  return null;
}
export const _resetCountyCodes = () => { countyCodes = null; session = null; };

/** Run `task` over `items` with at most `limit` in flight, keeping order. */
export async function mapLimit<T, R>(items: T[], limit: number, task: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => { while (next < items.length) { const k = next++; out[k] = await task(items[k]); } }));
  return out;
}
