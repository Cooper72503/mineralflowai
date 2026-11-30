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
) & { logs?: AttachedLog[] };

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
  const extra = (r.question?.trim() ? `\n\nThe requester also asks: ${r.question.trim()}` : "") + logs;
  const recommend = "Finish with a recommendation to pursue, investigate further, or reject, stating what it rests on. Do not estimate reserves or economics unless the evidence supports them.";
  switch (r.kind) {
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
export const subjectApi = (r?: InvestigationRequest) => r && (r.kind === "well" || r.kind === "prospect") ? r.api10 : null;
