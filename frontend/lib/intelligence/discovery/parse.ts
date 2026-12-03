/**
 * Deterministic parser of a plain-language discovery request into a CampaignSpec
 * (docs/architecture/reservoir-intelligence-2026-12-02.md, "Discovery campaigns").
 *
 * The request is read against fixed vocabularies (vocab.ts): Texas counties, RRC districts, TRRC field names (quoted,
 * or "<name> field"), canonical formations and their aliases (lib/geology/formations.ts), opportunity, status and
 * hydrocarbon terms. Every word the parser does not use is returned in `notUnderstood` and shown to the requester.
 * A model is never asked to write or interpret the query.
 *
 * Area: an area drawn on the map (circle or polygon) is passed in by the UI. Well-level screens need an area; when the
 * request names none, the result asks for one instead of guessing. Field-level screens (secondary and tertiary
 * recovery, residual oil zone, marginal production) may run statewide.
 */
import type { CampaignArea, CampaignSpec, OpportunityType } from "../contracts";
import { OPPORTUNITY_TYPES } from "../contracts";
import { normaliseFormation } from "../../geology/formations";
import { normalizeDistrict } from "../../brain/requests";
import { COUNTIES, countyByName, GENERIC_TERMS, isFieldLevel, OPPORTUNITY_LABEL, OPPORTUNITY_TERMS, STATUS_TERMS, STOPWORDS, WELL_LEVEL, type WellStatus } from "./vocab";

export const LIMITS = {
  candidates: { default: 25, max: 100 },
  deepInvestigations: { default: 3, max: 5 },
  /** Each Brain investigation keeps its own $5 cap; the campaign budget is the number of investigations × $5. */
  usdPerInvestigation: 5,
  radiusMiles: { default: 2, min: 0.25, max: 10 },
} as const;
export const QUERY_MAX = 2000;
/** Drawn areas: a circle up to 25 miles in radius, a polygon of 3 to 200 vertices inside Texas. */
export const MAP_AREA = { maxRadiusMiles: 25, maxVertices: 200 } as const;
const TEXAS = { latMin: 25.8, latMax: 36.6, lngMin: -106.7, lngMax: -93.4 };

export interface UsedTerm { text: string; meaning: string }
export type MapArea = Extract<CampaignArea, { kind: "circle" } | { kind: "polygon" }>;
export interface ParseOptions {
  /** Area drawn on the map, passed in by the UI. */
  mapArea?: MapArea | null;
  /** Limits chosen in the UI; the request text may also state them ("top 10", "2 deep investigations"). */
  limits?: { candidates?: number; deepInvestigations?: number };
  /** TRRC field-name search (the bulk store's, on the worker). Without it, field names are kept as typed and resolved when the screen runs. */
  fieldLookup?: (name: string) => { name: string; number: string }[];
}
export type ParseResult =
  | { ok: true; spec: CampaignSpec; used: UsedTerm[]; notes: string[] }
  | { ok: false; reason: "needs_area" | "invalid"; message: string; draft: Omit<CampaignSpec, "area"> & { area: CampaignArea | null }; used: UsedTerm[]; notes: string[] };

const inTexas = (lat: number, lng: number) => Number.isFinite(lat) && Number.isFinite(lng) && lat >= TEXAS.latMin && lat <= TEXAS.latMax && lng >= TEXAS.lngMin && lng <= TEXAS.lngMax;

/** Whether a drawn area is usable: inside Texas, a circle of 0.1–25 miles, or a simple polygon of 3–200 vertices. Null when valid, else what to fix. */
export function mapAreaProblem(a: MapArea): string | null {
  if (a.kind === "circle") {
    if (!inTexas(a.lat, a.lng)) return "The circle's centre must be in Texas.";
    if (!(a.radiusMiles >= 0.1 && a.radiusMiles <= MAP_AREA.maxRadiusMiles)) return `Draw a circle between 0.1 and ${MAP_AREA.maxRadiusMiles} miles in radius.`;
    return null;
  }
  if (!Array.isArray(a.ring) || a.ring.length < 3) return "Draw a polygon with at least three points.";
  if (a.ring.length > MAP_AREA.maxVertices) return `Draw a polygon with at most ${MAP_AREA.maxVertices} points.`;
  // Ring vertices are [lng, lat] (GeoJSON order).
  if (!a.ring.every(p => Array.isArray(p) && p.length === 2 && inTexas(p[1], p[0]))) return "Every point of the polygon must be in Texas.";
  return null;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A phrase as a whole-word pattern; group 1 is the boundary character before it (kept out of the match span). */
const phraseRe = (p: string) => new RegExp(`(^|[^a-z0-9])(${escape(p).replace(/ /g, "\\s+")})(?=[^a-z0-9]|$)`, "g");
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(v)));

/** Parse a discovery request. Pure and deterministic. */
export function parseCampaignRequest(query: string, o: ParseOptions = {}): ParseResult {
  const used: UsedTerm[] = [], notes: string[] = [];
  let text = (query ?? "").replace(/\s+/g, " ").trim();
  if (text.length > QUERY_MAX) text = text.slice(0, QUERY_MAX);
  // Positions of the lower-case copy must match the original; fold anything that changes length.
  if (text.toLowerCase().length !== text.length) text = text.normalize("NFKD").replace(/[^\x00-\x7F]/g, " ");
  const original = text.replace(/[“”]/g, "\"").replace(/[‘’]/g, "'");
  let low = original.toLowerCase();
  const blank = (start: number, end: number) => { low = low.slice(0, start) + " ".repeat(end - start) + low.slice(end); };
  /** Run a pattern over what is not yet used; `take` returns the meaning (the span is then used) or null (left alone). */
  const consume = (re: RegExp, take: (m: RegExpMatchArray, span: string) => string | null, boundaryGroup = false) => {
    const hits = [...low.matchAll(re)];
    for (const m of hits) {
      const start = m.index! + (boundaryGroup ? m[1].length : 0), end = m.index! + m[0].length;
      if (/^\s*$/.test(low.slice(start, end))) continue;
      if (low.slice(start, end) !== m[0].slice(boundaryGroup ? m[1].length : 0)) continue; // overlapped an earlier use
      const span = original.slice(start, end);
      const meaning = take(m, span);
      if (meaning !== null) { used.push({ text: span.trim(), meaning }); blank(start, end); }
    }
  };

  const fields: { name: string; number?: string | null }[] = [];
  const formations: string[] = [];
  const counties: string[] = [], districts: string[] = [];
  let circle: Extract<CampaignArea, { kind: "circle" }> | null = null, statewide = false, areaWords = false;
  const types = new Set<OpportunityType>(); let generic = false;
  const statuses = new Set<WellStatus>();
  let oil = false, gas = false, conventional = false, radiusMiles: number | null = null;
  let candidates: number | null = null, deep: number | null = null;

  const addFormation = (canonical: string) => { if (!formations.includes(canonical)) formations.push(canonical); };
  const addField = (name: string): string => {
    const upper = name.toUpperCase().replace(/\s+/g, " ").trim();
    if (!o.fieldLookup) { fields.push({ name: upper, number: null }); return `TRRC field ${upper} (matched to TRRC's field names when the screen runs)`; }
    const hits = o.fieldLookup(upper);
    const exact = hits.filter(h => h.name === upper);
    const chosen = exact.length ? exact : hits.slice(0, 20);
    if (!chosen.length) { notes.push(`No TRRC field is named "${upper}"; the name was not used.`); return `not a TRRC field name`; }
    for (const h of chosen) if (!fields.some(f => f.number === h.number)) fields.push({ name: h.name, number: h.number });
    if (!exact.length && hits.length > 1) notes.push(`"${upper}" matches ${hits.length} TRRC field names${hits.length > 20 ? " (the first 20 are used)" : ""}: ${chosen.map(h => h.name).join("; ")}.`);
    return `TRRC field${chosen.length > 1 ? "s" : ""} ${chosen.map(h => `${h.name} (${h.number})`).join(", ")}`;
  };

  // 1. Quoted names: a formation if the dictionary knows it, otherwise a TRRC field name.
  consume(/"([^"]{2,80})"|'([^']{2,80})'/g, m => {
    const inner = (m[1] ?? m[2]).trim();
    const f = normaliseFormation(inner);
    if (f.canonical && f.boundary === "top" && (f.match === "exact" || f.match === "alias") && !f.fuzzy) { addFormation(f.canonical); return `formation ${f.canonical}`; }
    return addField(inner);
  });
  // 2. A circle given in words: "within 3 miles of 32.71, -102.65".
  consume(/within\s+(\d+(?:\.\d+)?)\s*(?:mi|miles?)\s+of\s+(?:lat(?:itude)?\s*)?(-?\d{2}\.\d+)\s*,?\s*(?:lon(?:g|gitude)?\s*)?(-?\d{2,3}\.\d+)/g, m => {
    const r = Number(m[1]), lat = Number(m[2]); let lng = Number(m[3]);
    if (lng > 0) lng = -lng; // Texas is west of Greenwich; "102.65" means -102.65.
    if (!inTexas(lat, lng) || !(r >= 0.1 && r <= MAP_AREA.maxRadiusMiles)) return null;
    circle = { kind: "circle", lat, lng, radiusMiles: r };
    return `area: ${r} mile circle around ${lat}, ${lng}`;
  });
  // 3. RRC districts.
  consume(/\b(?:rrc\s+|railroad\s+commission\s+)?districts?\s+((?:\d{1,2}[a-e]?)(?:\s*(?:,|and|&|or)\s*\d{1,2}[a-e]?)*)\b/g, m => {
    const ds = m[1].split(/\s*(?:,|and|&|or)\s*/).map(d => normalizeDistrict(d)).filter((d): d is string => !!d);
    if (!ds.length) return null;
    for (const d of ds) if (!districts.includes(d)) districts.push(d);
    return `RRC district${ds.length > 1 ? "s" : ""} ${ds.join(", ")}`;
  });
  // 4. Counties: "Fisher County", "Fisher Co.", "Fisher and Nolan counties", "counties of Fisher and Nolan".
  const names = COUNTIES.map(c => c.upper.toLowerCase()).sort((a, b) => b.length - a.length);
  const alt = names.map(n => escape(n).replace(/ /g, "\\s+")).join("|");
  const list = `(?:\\b(?:${alt})\\b(?:\\s*,\\s*(?:and\\s+)?|\\s+and\\s+|\\s*&\\s*|\\s+or\\s+)?)+`;
  const takeCounties = (chunk: string) => {
    const found: string[] = [];
    for (const m of chunk.matchAll(new RegExp(`\\b(${alt})\\b`, "g"))) { const c = countyByName(m[1]); if (c && !found.includes(c.upper)) found.push(c.upper); }
    for (const c of found) if (!counties.includes(c)) counties.push(c);
    return found.length ? `${found.length > 1 ? "counties" : "county"} ${found.map(c => countyByName(c)!.name).join(", ")}` : null;
  };
  consume(new RegExp(`(${list})\\s*count(?:y|ies)\\b`, "g"), m => takeCounties(m[1]));
  consume(new RegExp(`\\bcount(?:y|ies)\\s+(?:of\\s+)?(${list})`, "g"), m => takeCounties(m[1]));
  consume(new RegExp(`\\b(${alt})\\s+co\\.?(?=\\s|,|$)`, "g"), m => takeCounties(m[1]));
  // 5. Statewide.
  consume(/\b(?:statewide|state-wide|state\s+wide|all\s+of\s+texas|across\s+texas|throughout\s+texas|in\s+texas)\b/g, () => { statewide = true; return "statewide (field-level screens only)"; });
  // 6. Drawn-area references: "this area", "the drawn area", "this geographic area", "on the map".
  consume(/\b(?:within\s+|in\s+|inside\s+)?(?:this|the|my)\s+(?:drawn\s+|selected\s+|geographic(?:al)?\s+|map\s+)*(?:area|region|polygon|circle)\b|\bon\s+the\s+map\b/g, () => {
    areaWords = true;
    return o.mapArea ? `the area drawn on the map (${o.mapArea.kind})` : "an area drawn on the map (none drawn yet)";
  });
  // 7. Limits ("investigate the top 3", "2 deep investigations", "top 10", "50 candidates") and the screening radius.
  consume(/\b(?:no|zero)\s+deep\s+investigations?\b/g, () => { deep = 0; return "no deep investigations"; });
  consume(/\b(\d{1,2})\s+deep(?:\s+investigations?)?\b|\binvestigate\s+(?:the\s+)?(?:top\s+|best\s+|strongest\s+)?(\d{1,2})\b/g, m => { deep = Number(m[1] ?? m[2]); return `${deep} deep investigation${deep === 1 ? "" : "s"} (at most ${LIMITS.deepInvestigations.max})`; });
  consume(/\b(?:top|up\s+to|at\s+most|max(?:imum)?(?:\s+of)?)\s+(\d{1,3})(?:\s+(?:candidates|leads|results|opportunities|prospects|wells))?\b|\b(\d{1,3})\s+(?:candidates|leads|results)\b/g, m => { candidates = Number(m[1] ?? m[2]); return `${candidates} candidates (at most ${LIMITS.candidates.max})`; });
  consume(/\b(?:within|radius\s+of)\s+(\d+(?:\.\d+)?)\s*(?:mi|miles?)\b|\b(\d+(?:\.\d+)?)[\s-]*mile\s+radius\b/g, m => { radiusMiles = Number(m[1] ?? m[2]); return `offset evidence within ${radiusMiles} miles`; });

  // 8. Opportunity terms (longest first), generic words, statuses, the inherent "productive" requirement.
  for (const [p, ts] of [...OPPORTUNITY_TERMS].sort((a, b) => b[0].length - a[0].length)) consume(phraseRe(p), () => {
    ts.forEach(t => types.add(t));
    if (/\boil\b/.test(p)) oil = true; // "additional oil recovery", "residual oil zone"
    return ts.map(t => OPPORTUNITY_LABEL[t].toLowerCase()).join(", ") + (/\boil\b/.test(p) ? " (oil)" : "");
  }, true);
  consume(/(^|[^a-z0-9])(productive|producing\s+formations?|produces|produce)(?=[^a-z0-9]|$)/g, () => "the formation must produce nearby (every screen requires it)", true);
  for (const [p, s] of [...STATUS_TERMS].sort((a, b) => b[0].length - a[0].length)) consume(phraseRe(p), () => { statuses.add(s); return `well status: ${s.replace("_", " ")}`; }, true);
  for (const g of GENERIC_TERMS) consume(phraseRe(g), () => { generic = true; return "any opportunity type"; }, true);
  consume(/(^|[^a-z0-9])(oil\s+(?:and|or|&)\s+gas|gas\s+(?:and|or|&)\s+oil)(?=[^a-z0-9]|$)/g, () => { oil = gas = true; return "oil or gas"; }, true);
  consume(/(^|[^a-z0-9])(oil)(?=[^a-z0-9]|$)/g, () => { oil = true; return "oil"; }, true);
  consume(/(^|[^a-z0-9])(gas)(?=[^a-z0-9]|$)/g, () => { gas = true; return "gas"; }, true);
  consume(/(^|[^a-z0-9])(conventional)(?=[^a-z0-9]|$)/g, () => { conventional = true; return "conventional: vertical wellbores and vertical offset completions only"; }, true);

  // 9. Formations: windows of up to four adjacent unused words, read with normaliseFormation.
  const tokens = [...low.matchAll(/[a-z0-9][a-z0-9'&.\/-]*/g)].map(m => ({ start: m.index!, end: m.index! + m[0].length, word: m[0].replace(/[.']+$/, "") }));
  for (let n = 4; n >= 1; n--) {
    for (let i = 0; i + n <= tokens.length; i++) {
      const win = tokens.slice(i, i + n);
      if (win.some(t => /^\s*$/.test(low.slice(t.start, t.end)))) continue; // already used
      if (win.slice(1).some((t, k) => !/^[\s-]*$/.test(original.slice(win[k].end, t.start)))) continue;
      if (STOPWORDS.has(win[0].word) || STOPWORDS.has(win[n - 1].word)) continue;
      const span = original.slice(win[0].start, win[n - 1].end);
      const next = tokens[i + n]?.word;
      if (next === "basin" || next === "basins") continue; // "Permian Basin", "Delaware Basin": areas, not formations
      const f = normaliseFormation(span);
      if (!f.canonical || f.boundary !== "top" || f.remark) continue;
      const capital = /^[A-Z]/.test(span);
      if (f.fuzzy && !capital) continue;
      if (f.match === "interpretive" && n === 1 && !capital) continue;
      if (n === 1 && !capital && span.length < 7) continue; // "canyon", "queen", "bend" in lower case are ordinary words
      addFormation(f.canonical);
      used.push({ text: span, meaning: `formation ${f.canonical}${f.match === "exact" ? "" : ` (${f.match === "alias" ? "alias" : "interpreted"} of "${f.name}")`}` });
      blank(win[0].start, win[n - 1].end);
    }
  }
  // 10. "<name> field": up to four unused words before the word "field".
  for (const m of [...low.matchAll(/(^|[^a-z0-9])field(?=[^a-z0-9]|$)/g)]) {
    const at = m.index! + m[1].length;
    const before = tokens.filter(t => t.end <= at && !/^\s*$/.test(low.slice(t.start, t.end)));
    const words: typeof tokens = [];
    for (let k = before.length - 1; k >= 0 && words.length < 4; k--) {
      const t = before[k];
      const gap = original.slice(t.end, (words[0] ?? { start: at }).start);
      if (!/^[\s,.-]*$/.test(gap) || /^\s*$/.test(low.slice(t.start, t.end)) || STOPWORDS.has(t.word)) break;
      words.unshift(t);
    }
    if (!words.length) continue;
    const span = original.slice(words[0].start, at + 5);
    used.push({ text: span, meaning: addField(original.slice(words[0].start, words[words.length - 1].end)) });
    blank(words[0].start, at + 5);
  }

  // Words not used.
  const notUnderstood: string[] = [];
  for (const m of low.matchAll(/[a-z0-9][a-z0-9'&.\/-]*/g)) {
    const w = m[0].replace(/[.,;:!?'"]+$/, "");
    if (!w || STOPWORDS.has(w)) continue;
    const orig = original.slice(m.index!, m.index! + w.length);
    if (!notUnderstood.includes(orig)) notUnderstood.push(orig);
  }

  // Opportunity types.
  const statusList = [...statuses];
  let typeList: OpportunityType[] = types.size ? OPPORTUNITY_TYPES.filter(t => types.has(t)) : [];
  const pluggedOnly = statusList.length > 0 && statusList.every(s => s === "plugged" || s === "dry");
  if (!typeList.length) {
    typeList = pluggedOnly ? ["plugged_redevelopment"] : statusList.length ? ["bypassed_pay", "untested_formation"] : [...OPPORTUNITY_TYPES];
    notes.push(generic || !statusList.length ? "No opportunity type named: every type applicable to the area is screened." : `Opportunity type taken from the well status asked for (${statusList.join(", ")}).`);
  }
  if (pluggedOnly && (typeList.includes("untested_formation") || typeList.includes("bypassed_pay"))) {
    typeList = OPPORTUNITY_TYPES.filter(t => t === "plugged_redevelopment" || (typeList.includes(t) && t !== "untested_formation" && t !== "bypassed_pay"));
    notes.push("Plugged wellbores only: uncompleted formations in them are screened as plugged-well redevelopment.");
  }
  const hydrocarbon: CampaignSpec["hydrocarbon"] = oil && !gas ? "oil" : gas && !oil ? "gas" : "either";

  // Limits.
  const cands = clamp(o.limits?.candidates ?? candidates ?? LIMITS.candidates.default, 1, LIMITS.candidates.max);
  const deepN = clamp(o.limits?.deepInvestigations ?? deep ?? LIMITS.deepInvestigations.default, 0, LIMITS.deepInvestigations.max);
  if ((candidates ?? 0) > LIMITS.candidates.max) notes.push(`At most ${LIMITS.candidates.max} candidates are kept.`);
  if ((deep ?? 0) > LIMITS.deepInvestigations.max) notes.push(`At most ${LIMITS.deepInvestigations.max} deep investigations run per campaign.`);
  const limits = { candidates: cands, deepInvestigations: deepN, budgetUsd: deepN * LIMITS.usdPerInvestigation };

  // Area: the drawn area, else a circle in words, else fields, counties, districts, statewide.
  let area: CampaignArea | null = null;
  const named = [fields.length && "field", counties.length && "county", districts.length && "district", circle && "circle"].filter(Boolean) as string[];
  if (o.mapArea) {
    const problem = mapAreaProblem(o.mapArea);
    if (problem) return { ok: false, reason: "invalid", message: problem, draft: draft(), used, notes };
    area = o.mapArea;
    if (named.length) notes.push(`The area drawn on the map is used; the ${named.join(" and ")} named in the request ${named.length > 1 ? "are" : "is"} not.`);
  } else if (circle) area = circle;
  else if (fields.length) { area = { kind: "field", fields }; if (counties.length || districts.length) notes.push("The named field defines the area; the county or district named with it is not used separately."); }
  else if (counties.length) { area = { kind: "county", counties }; if (districts.length) notes.push("The named counties define the area; the district is not used separately."); }
  else if (districts.length) area = { kind: "district", districts };
  else if (statewide) area = { kind: "statewide" };

  const wellLevel = typeList.filter(t => WELL_LEVEL.includes(t));
  function draft(): Omit<CampaignSpec, "area"> & { area: CampaignArea | null } {
    return { query: text, area, formations, opportunityTypes: typeList, wellStatuses: statusList, hydrocarbon, notUnderstood, limits, ...(conventional ? { conventional } : {}), ...(radiusMiles !== null ? { radiusMiles: Math.min(LIMITS.radiusMiles.max, Math.max(LIMITS.radiusMiles.min, radiusMiles)) } : {}) };
  }
  if (!area || (area.kind === "statewide" && wellLevel.length)) {
    if (!wellLevel.length) { area = { kind: "statewide" }; notes.push("No area named: the field-level screen runs statewide."); }
    else {
      const asked = areaWords ? "The request refers to a drawn area, but none is drawn. " : "";
      const message = `${asked}Choose an area: a county, an RRC district, a TRRC field, or an area drawn on the map (circle or polygon). ${wellLevel.map(t => OPPORTUNITY_LABEL[t]).join(", ")} ${wellLevel.length > 1 ? "are" : "is"} screened well by well and ${wellLevel.length > 1 ? "are" : "is"} not run statewide.`;
      return { ok: false, reason: "needs_area", message, draft: { ...draft(), area: null }, used, notes };
    }
  }
  if (typeList.some(isFieldLevel) && wellLevel.length && (area.kind === "circle" || area.kind === "polygon")) notes.push("Field-level screens in a drawn area use the fields with completion filings (2020 onward) inside it.");
  if (radiusMiles !== null && (radiusMiles < LIMITS.radiusMiles.min || radiusMiles > LIMITS.radiusMiles.max)) notes.push(`The screening radius is kept between ${LIMITS.radiusMiles.min} and ${LIMITS.radiusMiles.max} miles.`);
  return { ok: true, spec: { ...draft(), area }, used, notes };
}

/** One line describing a spec's area, for titles and the confirmation panel. */
export function describeArea(a: CampaignArea): string {
  switch (a.kind) {
    case "county": return `${a.counties.map(c => countyByName(c)?.name ?? c).join(", ")} ${a.counties.length > 1 ? "counties" : "County"}`;
    case "district": return `RRC district${a.districts.length > 1 ? "s" : ""} ${a.districts.join(", ")}`;
    case "field": return `${a.fields.map(f => f.name).join("; ")} field${a.fields.length > 1 ? "s" : ""}`;
    case "circle": return `${a.radiusMiles} mile circle around ${a.lat.toFixed(4)}, ${a.lng.toFixed(4)}`;
    case "polygon": return `drawn polygon (${a.ring.length} points)`;
    case "statewide": return "statewide";
  }
}
