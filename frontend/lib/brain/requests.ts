/**
 * What the product asks the Brain to investigate, and the question text the
 * reasoning model receives. Screening context from the Mineral Finder is passed
 * as context to verify, never as evidence.
 */
/** A digital log (LAS) the requester uploaded and attached; stored privately under brain-uploads/<user>/. */
export interface AttachedLog { sha256: string; name: string; path: string; bytes: number }

export type InvestigationRequest = (
  | { kind: "well"; api10: string; question?: string }
  | { kind: "field"; field: string; county: string; question?: string }
  | { kind: "discover"; county: string; field?: string; formation?: string; question?: string }
  | { kind: "prospect"; api10: string; finderRunId: string; question?: string; screening?: { field?: string | null; formation?: string | null; status?: string | null; score?: number | null; summary?: string | null } }
  /** A subject the requester names by what they have — an API number, an RRC lease, or a location — with their objective. */
  | { kind: "api"; api10: string; objective: string }
  | { kind: "lease"; district: string; lease: string; leaseType: "oil" | "gas"; objective: string }
  | { kind: "location"; lat: number; lng: number; radiusMiles: number; objective: string }
) & { logs?: AttachedLog[] };

export const REQUEST_KINDS = ["well", "field", "discover", "prospect", "api", "lease", "location"] as const;
/** RRC districts as TRRC writes them. */
export const RRC_DISTRICTS = ["01", "02", "03", "04", "05", "06", "6E", "7B", "7C", "08", "8A", "09", "10"] as const;
export const OBJECTIVE_MIN = 10, OBJECTIVE_MAX = 1500, MAX_RADIUS_MILES = 5;
/** Texas, generously bounded (WGS84). */
const TEXAS = { latMin: 25.8, latMax: 36.6, lngMin: -106.7, lngMax: -93.4 };

/** "8a", "08", "8" (→ "08"), "6e" → TRRC's form; null when not a district. */
export function normalizeDistrict(input: string): string | null {
  const s = input.trim().toUpperCase().replace(/^DISTRICT\s*/, "");
  const d = /^\d$/.test(s) ? `0${s}` : s;
  return (RRC_DISTRICTS as readonly string[]).includes(d) ? d : null;
}
/** An RRC oil lease number or gas well identifier: digits only, at most six. */
export const normalizeLease = (input: string) => { const s = input.trim().replace(/^0+(?=\d)/, ""); return /^\d{1,6}$/.test(s) ? s : null; };

export type SubjectInput = { kind: "api"; api?: string; objective?: string } | { kind: "lease"; district?: string; lease?: string; leaseType?: string; objective?: string } | { kind: "location"; lat?: number; lng?: number; radiusMiles?: number; objective?: string };

/** Validates an API, lease or location request and builds it with its title, or says what to fix. */
export function subjectRequest(i: SubjectInput): { ok: true; request: InvestigationRequest; title: string } | { ok: false; error: string } {
  const objective = (i.objective ?? "").trim().replace(/\s+/g, " ");
  if (objective.length < OBJECTIVE_MIN) return { ok: false, error: "Describe the objective: what the investigation should answer." };
  if (objective.length > OBJECTIVE_MAX) return { ok: false, error: `Keep the objective under ${OBJECTIVE_MAX} characters.` };
  let request: InvestigationRequest;
  if (i.kind === "api") {
    const api10 = normalizeApi(i.api ?? "");
    if (!api10) return { ok: false, error: "Enter a Texas API number, for example 42-165-00002." };
    request = { kind: "api", api10, objective };
  } else if (i.kind === "lease") {
    const district = normalizeDistrict(i.district ?? ""), lease = normalizeLease(i.lease ?? "");
    if (!district) return { ok: false, error: `Enter the RRC district (${RRC_DISTRICTS.join(", ")}).` };
    if (!lease) return { ok: false, error: "Enter the RRC lease number (oil) or gas well ID: digits only." };
    if (i.leaseType !== "oil" && i.leaseType !== "gas") return { ok: false, error: "Say whether it is an oil lease or a gas well ID." };
    request = { kind: "lease", district, lease, leaseType: i.leaseType, objective };
  } else {
    const { lat, lng, radiusMiles } = i;
    if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng) || lat < TEXAS.latMin || lat > TEXAS.latMax || lng < TEXAS.lngMin || lng > TEXAS.lngMax)
      return { ok: false, error: "Enter a location in Texas as decimal latitude and longitude, for example 32.71, -102.65." };
    if (typeof radiusMiles !== "number" || !(radiusMiles >= 0.1 && radiusMiles <= MAX_RADIUS_MILES)) return { ok: false, error: `Enter a radius between 0.1 and ${MAX_RADIUS_MILES} miles.` };
    request = { kind: "location", lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6, radiusMiles: Math.round(radiusMiles * 100) / 100, objective };
  }
  return { ok: true, request, title: titleFor(request) };
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
/** The investigation's title (at most 200 characters). */
export function titleFor(r: InvestigationRequest): string {
  const t = (() => {
    switch (r.kind) {
      case "well": return `Well ${fmtApi(r.api10)}`;
      case "prospect": return `Prospect ${fmtApi(r.api10)}${r.screening?.field ? ` · ${r.screening.field}` : ""}`;
      case "field": return `${r.field} · ${titleCounty(r.county)} County`;
      case "discover": return `Opportunities · ${r.field ? `${r.field}, ` : ""}${titleCounty(r.county)} County${r.formation ? ` · ${r.formation}` : ""}`;
      case "api": return `Well ${fmtApi(r.api10)} · ${clip(r.objective, 90)}`;
      case "lease": return `${r.leaseType === "oil" ? "Oil lease" : "Gas well ID"} ${r.district}-${r.lease} · ${clip(r.objective, 90)}`;
      case "location": return `${r.lat.toFixed(5)}, ${r.lng.toFixed(5)} · ${r.radiusMiles} mi · ${clip(r.objective, 80)}`;
    }
  })();
  return clip(t, 200);
}

export const fmtApi = (a: string) => a.replace(/^42(\d{3})(\d{5})$/, "42-$1-$2");
/** "42-165-00002", "4216500002", "165-00002" or "16500002" → "4216500002". */
export function normalizeApi(input: string): string | null {
  const d = input.replace(/[^0-9]/g, "");
  if (/^42\d{8}$/.test(d)) return d;
  if (/^\d{8}$/.test(d)) return `42${d}`;
  return null;
}

const WELL_SCOPE = [
  "the well's drilling, completion and plugging history from TRRC records",
  "the intervals it produced from and the intervals it penetrated but never completed",
  "the geology of its offset wells and whether the reservoir is continuous between them",
  "the structure of the producing and candidate formations and their reservoir characteristics",
  "potential bypassed pay and undeveloped formations, judged from offset completions and tests",
  "remaining hydrocarbon potential, only as far as the evidence supports it",
  "whether a residual oil zone applies, using published studies",
  "technically feasible redevelopment options",
];

export function questionFor(r: InvestigationRequest): string {
  const logs = r.logs?.length ? `\n\nThe requester attached ${r.logs.length} digital log file${r.logs.length > 1 ? "s" : ""} (LAS: ${r.logs.map(l => l.name).join(", ")}). Read them with list_uploaded_logs and evaluate the rock quality of the relevant intervals with evaluate_log_interval, taking every petrophysical parameter from evidence.` : "";
  const asked = "question" in r && r.question?.trim() ? `\n\nThe requester also asks: ${r.question.trim()}` : "";
  const objective = "objective" in r ? `\n\nThe requester's objective (what to answer; a request, not evidence): ${r.objective}` : "";
  const extra = asked + objective + logs;
  const recommend = "Finish with a recommendation to pursue, investigate further, or reject, stating what it rests on. Estimate volumes or economics only where the evidence supports them, and never call an estimate reserves.";
  const assess = "Assess it as far as the objective requires and the evidence allows — formations penetrated, completion history, hydrocarbon evidence, rock quality, overlooked pay, volumes and recovery where their inputs exist, development potential and economics — testing competing interpretations and turning evidence you cannot obtain into targeted data requests. State in your conclusion which assessment components you completed.";
  switch (r.kind) {
    case "api":
      return `Investigate Texas well API ${fmtApi(r.api10)}. Establish from the records what the well is — location, status, depth, field and lease — what it penetrated and completed, and what its offsets show. ${assess} ${recommend}${extra}`;
    case "lease":
      return `Investigate RRC District ${r.district} ${r.leaseType === "oil" ? `oil lease ${r.lease}` : `gas well ID ${r.lease}`}. Establish from TRRC records the ${r.leaseType === "oil" ? "lease's wells" : "well"}, ${r.leaseType === "oil" ? "their" : "its"} locations, field and status, the production history, and the reservoirs produced from and penetrated. ${assess} ${recommend}${extra}`;
    case "location":
      return `Investigate the subsurface within ${r.radiusMiles} miles of latitude ${r.lat}, longitude ${r.lng} (WGS84), Texas. Establish from the records the wells within that radius — producers, dry holes, plugged wells and permitted locations — their fields, the formations they penetrated and completed, and the published regional geology at the location. ${assess} ${recommend}${extra}`;
    case "well":
    case "prospect": {
      const ctx = r.kind === "prospect" && r.screening ? `\n\nScreening context from the Mineral Finder (context to verify, not evidence): ${[
        r.screening.field && `field of record ${r.screening.field}`, r.screening.formation && `named formation ${r.screening.formation}`, r.screening.status && `status ${r.screening.status}`,
        r.screening.score != null && `screening score ${r.screening.score} of 90`, r.screening.summary].filter(Boolean).join("; ")}.` : "";
      return `Investigate Texas well API ${fmtApi(r.api10)} as a redevelopment prospect. Independently establish ${WELL_SCOPE.join("; ")}. Pursue missing information through alternative sources before recording it as a gap. ${recommend}${ctx}${extra}`;
    }
    case "field":
      return `Investigate the ${r.field} field in ${titleCounty(r.county)} County, Texas. Independently identify the producing reservoir, geological formation, reservoir depth, structural configuration and geological trapping mechanism, and any overlooked opportunities (bypassed pay, undeveloped formations, residual oil zone). Produce a scientifically defensible interpretation supported by independently retrieved evidence. ${recommend}${extra}`;
    case "discover": {
      const scope = [r.field && `the ${r.field} field`, `${titleCounty(r.county)} County, Texas`, r.formation && `the ${r.formation} formation`].filter(Boolean).join(", ");
      return `Search ${scope} for geological and redevelopment opportunities other operators may have overlooked: inactive, plugged or shut-in wells with productive offsets, intervals penetrated but never completed that produce nearby, and undeveloped formations. Identify candidates from TRRC records, investigate the strongest ones in depth, and rank them. For each, state what the evidence establishes and what it does not. ${recommend}${extra}`;
    }
  }
}

const titleCounty = (c: string) => c.replace(/\s*COUNTY$/i, "").toLowerCase().replace(/\b\w/g, m => m.toUpperCase());
export const subjectApi = (r?: InvestigationRequest) => r && (r.kind === "well" || r.kind === "prospect" || r.kind === "api") ? r.api10 : null;
/** Kinds whose subject is one well, a lease or a point — a prospect to recommend on, as opposed to a field research question. */
export const isSubjectKind = (k?: string) => k === "well" || k === "prospect" || k === "api" || k === "lease" || k === "location";
