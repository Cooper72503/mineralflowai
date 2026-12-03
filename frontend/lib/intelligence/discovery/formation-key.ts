/**
 * One identity per formation for screening: the canonical unit when lib/geology/formations.ts knows the filed name,
 * otherwise the filed name itself with lithology words and part qualifiers removed ("NOODLE CREEK LIME" and
 * "NOODLE CREEK B" → NOODLE CREEK, as filed). Base picks are not tops and return null. A filing remark that marks the
 * formation a disposal or injection zone ("FLIPPEN - DISPOSAL") is kept as a flag and removed from the name.
 */
import { isWithin, normaliseFormation } from "../../geology/formations";

export interface FormationKey {
  /** Canonical unit name, or "~" + the cleaned filed name. */
  key: string;
  /** What to show: the canonical name, or the cleaned filed name. */
  label: string;
  canonical: string | null;
  asFiled: boolean;
  /** The filing marks the formation a disposal or injection zone ("SAN ANDRES - DISPOSAL"). */
  disposal: boolean;
}

const DROP = new Set(["SAND", "SANDS", "SANDSTONE", "SD", "SDS", "SS", "SH", "SHALE", "LIME", "LIMESTONE", "LM", "LS", "DOLOMITE", "DOLO", "DOL", "REEF", "ZONE", "CARBONATE", "CARB", "CONGL", "CONGLOMERATE", "CHERT", "PAY", "MBR", "MEMBER", "FM", "FORMATION", "GROUP", "GRP",
  "UPPER", "LOWER", "MIDDLE", "MID", "UP", "UPR", "LWR", "LO", "U", "L", "M", "A", "B", "C", "D", "E", "F", "1ST", "2ND", "3RD", "4TH", "I", "II", "III", "IV", "1", "2", "3", "4", "5", "UP.", "LO.",
  "DISPOSAL", "DISP", "INJECTION", "INJ", "SWD"]);
const JUNK = /^(N\/?A|NONE|UNKNOWN|SURFACE|TD|TOTAL DEPTH|PBTD|CASING|SHOE|KOP|LANDING|LATERAL|HEEL|TOE|RED ?BEDS?|ANHYDRITE|ANHY|SALT|GRANITE WASH)$/;

export function formationKey(filed: string): FormationKey | null {
  const raw = (filed ?? "").toUpperCase().trim();
  if (!raw || /^B\s*\/|^BASE\b|^BTM\b/.test(raw)) return null;
  const disposal = /DISPOS|INJECT|\bSWD\b/.test(raw);
  const m = normaliseFormation(raw.replace(/\s*-?\s*\b(DISPOSAL|INJECTION|SWD)\b.*$/, "").trim() || raw);
  if (m.boundary === "base") return null;
  if (m.canonical) return { key: m.canonical, label: m.canonical, canonical: m.canonical, asFiled: false, disposal };
  const words = m.name.replace(/[^A-Z0-9 ]+/g, " ").split(/\s+/).filter(w => w && !DROP.has(w));
  const name = words.join(" ");
  if (!name || !/[A-Z]{3}/.test(name) || JUNK.test(name)) return null;
  return { key: `~${name}`, label: name, canonical: null, asFiled: true, disposal };
}

/** Whether a screened formation is (inside) one the request names. As-filed names match only themselves. */
export function keyMatches(k: Pick<FormationKey, "key" | "canonical">, requested: string[]): boolean {
  if (!requested.length) return true;
  return requested.some(r => k.key === r || (!!k.canonical && isWithin(k.canonical, r)));
}

/** Whether `inner` lies inside `outer` (same unit, or a member/bench of it). */
export const within = (inner: Pick<FormationKey, "key" | "canonical">, outer: Pick<FormationKey, "key" | "canonical">) =>
  inner.key === outer.key || (!!inner.canonical && !!outer.canonical && isWithin(inner.canonical, outer.canonical));

/** The formation a TRRC field name denotes ("PARDUE (SWASTIKA)" → SWASTIKA as filed; "SEMINOLE (SAN ANDRES)" → San Andres). */
export function fieldFormation(fieldName: string): FormationKey | null {
  const open = fieldName.indexOf("(");
  if (open < 0) return null;
  const inner = fieldName.slice(open + 1).replace(/\).*$/, "").trim();
  // Consolidated or multi-zone fields name no single formation.
  if (!inner || /\b(CONSOL\w*|CONS|COMBINED|ALL ZONES|MULTI\w*)\b/.test(inner.toUpperCase())) return null;
  return formationKey(inner.toUpperCase().replace(/\b(SHALLOW|DEEP|OIL|GAS)\b/g, " ").replace(/\s+/g, " ").trim());
}
