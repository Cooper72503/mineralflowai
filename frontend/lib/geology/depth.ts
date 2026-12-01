/**
 * Depth and datum handling for formation picks.
 *
 * A filed depth is measured down from a reference point on the rig: kelly
 * bushing (KB, also RKB), derrick floor (DF), rotary table (RT), or the ground
 * (GL, GR). TRRC's W-2/G-1 state the elevation and which of these it is, but not
 * the point the depths were measured from; logging and drilling convention is
 * KB, so a pick's reference is KB unless the source says otherwise.
 *
 * Subsea elevation of a pick = elevation − TVD (feet, positive above sea level).
 * It is exact only when the elevation is of the depth reference itself. When
 * the filing gives the ground elevation (GL/GR) and the depths are from KB, the
 * subsea value is too deep by the KB height above ground (typically 10–30 ft on
 * land rigs); `datumMismatch` says so, and nothing here guesses that height.
 */
import type { DepthPick, DepthReference } from "../brain/contracts";
import { normaliseFormation } from "./formations";

const CODES: Record<string, DepthReference> = {
  KB: "KB", "K B": "KB", "KELLY BUSHING": "KB", RKB: "RKB", "R K B": "RKB", "ROTARY KELLY BUSHING": "RKB",
  DF: "DF", "D F": "DF", "DERRICK FLOOR": "DF", RT: "RT", "R T": "RT", "ROTARY TABLE": "RT",
  GL: "GL", "G L": "GL", "GROUND LEVEL": "GL", GR: "GR", "G R": "GR", GROUND: "GR",
  // TRRC completion-data codes (W-2/G-1 ELEVATION_CODE).
  "1": "GL", "2": "GR", "3": "DF", "4": "RT", "5": "RKB",
};

/** A datum code or label as written (KB, K.B., RKB, GL, "Ground Level", TRRC code 1–5) → DepthReference. */
export function datumOf(code: string | null | undefined): DepthReference {
  if (!code) return "unknown";
  const c = code.toUpperCase().replace(/[.\-_]/g, " ").replace(/\s+/g, " ").trim();
  return CODES[c] ?? CODES[c.replace(/ /g, "")] ?? "unknown";
}

/** True for the ground datums (GL, GR). */
export const isGround = (d: DepthReference) => d === "GL" || d === "GR";
/** True for rig-floor datums a depth is measured from (KB, RKB, DF, RT). */
export const isRigFloor = (d: DepthReference) => d === "KB" || d === "RKB" || d === "DF" || d === "RT";

export interface PickInput {
  formation: string;
  tvdFt: number | null;
  mdFt?: number | null;
  /** Depth reference when the source states it; KB otherwise. */
  reference?: DepthReference | null;
  elevationFt: number | null;
  elevationDatum: string | DepthReference | null;
  source: string;
  evidence?: string | null;
  filedOn?: string | null;
}

const positive = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);

/**
 * One formation pick, normalised. A zero or negative depth is treated as not
 * filed. A "BASE …" pick keeps its filed name but no canonical unit (it is not
 * the unit's top).
 */
export function depthPick(i: PickInput): DepthPick {
  const n = normaliseFormation(i.formation);
  const tvdFt = positive(i.tvdFt), mdFt = positive(i.mdFt ?? null);
  const elevationDatum = typeof i.elevationDatum === "string" ? datumOf(i.elevationDatum) : "unknown";
  const elevationFt = typeof i.elevationFt === "number" && Number.isFinite(i.elevationFt) && i.elevationFt !== 0 ? i.elevationFt : null;
  const base = n.boundary === "base";
  return {
    formation: i.formation.trim(),
    canonical: base ? null : n.canonical, match: base ? null : n.match,
    tvdFt, mdFt, reference: i.reference ?? "KB",
    elevationFt, elevationDatum,
    subseaFt: elevationFt !== null && tvdFt !== null ? Math.round((elevationFt - tvdFt) * 10) / 10 : null,
    source: i.source, evidence: i.evidence ?? null, filedOn: i.filedOn ?? null,
  };
}

/**
 * Whether the pick's subsea value mixes datums: the elevation is of the ground
 * while depths are from the rig floor (or the reverse). Returns a sentence for
 * limitations text, or null when the datums agree or cannot be compared.
 */
export function datumMismatch(p: Pick<DepthPick, "reference" | "elevationDatum" | "subseaFt">): string | null {
  if (p.subseaFt === null || p.elevationDatum === "unknown" || p.reference === "unknown") return null;
  if (isGround(p.elevationDatum) && isRigFloor(p.reference)) return `Elevation is ${p.elevationDatum} but depths are from ${p.reference}: the subsea value is too deep by the rig-floor height above ground (not filed).`;
  if (isRigFloor(p.elevationDatum) && isGround(p.reference)) return `Elevation is ${p.elevationDatum} but depths are from ${p.reference}: the subsea value is too shallow by the rig-floor height above ground (not filed).`;
  return null;
}

/** Subsea elevation (ft) of a depth below a reference at a known elevation. */
export const subsea = (elevationFt: number, depthFt: number) => elevationFt - depthFt;
/** Depth (ft) below a reference at a known elevation, of a subsea elevation. */
export const depthBelow = (elevationFt: number, subseaFt: number) => elevationFt - subseaFt;

/**
 * Convert a depth measured from one reference to another, given both
 * reference elevations (e.g. a log measured from KB to depth below ground).
 */
export function convertDepth(depthFt: number, from: { elevationFt: number }, to: { elevationFt: number }): number {
  return depthFt - (from.elevationFt - to.elevationFt);
}
